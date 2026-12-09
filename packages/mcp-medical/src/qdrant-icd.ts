import { z } from "zod";
import { deterministicUuid } from "./fhir-bundle.ts";
import {
  entryToSearchText,
  icdScopeSchema,
  loadFktpCatalog,
  whoIcdCodeSchema,
  type IcdCatalogEntry,
} from "./icd-catalog.ts";
import {
  buildSparseVector,
  icdSearchCandidateSchema,
  type IcdSearchCandidate,
  type IcdSearcher,
} from "./icd-searcher.ts";

export const QDRANT_ICD_COLLECTION = "rekam_fktp_icd10";
export const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";

export type EmbedTextsFn = (texts: string[]) => Promise<number[][]>;

export interface OpenAiEmbedderOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
}

const embeddingResponseSchema = z.object({
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.array(z.number()),
    }),
  ),
});

const qdrantPointSchema = z.object({
  id: z.union([z.number(), z.string()]),
  score: z.number(),
  payload: z
    .object({
      code: whoIcdCodeSchema,
      description: z.string().min(1),
      indonesianName: z.string().min(1),
      scope: icdScopeSchema,
    })
    .optional(),
});

const qdrantQueryResponseSchema = z.object({
  result: z
    .object({
      points: z.array(qdrantPointSchema).default([]),
    })
    .optional(),
});

async function assertOkResponse(res: Response, label: string, allowedStatuses: number[] = []) {
  if (res.ok || allowedStatuses.includes(res.status)) return;
  const body = await res.text();
  throw new Error(`${label} failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
}

function qdrantHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["api-key"] = apiKey;
  return headers;
}

/**
 * Calls an OpenAI or OpenAI-compatible `/embeddings` endpoint using standard
 * `fetch` (works in both Node and Cloudflare Workers).
 */
export function createOpenAiEmbedder(options: OpenAiEmbedderOptions): EmbedTextsFn {
  const baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = options.model ?? DEFAULT_EMBEDDING_MODEL;
  const fetchFn = options.fetchFn ?? fetch;

  return async (texts: string[]) => {
    const res = await fetchFn(`${baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({ model, input: texts }),
    });
    await assertOkResponse(res, "Embedding request");
    const parsed = embeddingResponseSchema.parse(await res.json());
    return parsed.data.toSorted((a, b) => a.index - b.index).map((item) => item.embedding);
  };
}

export interface QdrantConnectionOptions {
  qdrantUrl: string;
  qdrantApiKey?: string;
  collection?: string;
  embed: EmbedTextsFn;
  fetchFn?: typeof fetch;
}

/**
 * Qdrant hybrid RAG searcher combining dense embeddings and deterministic
 * sparse vectors via Qdrant's native RRF prefetch fusion.
 */
export function createQdrantIcdSearcher(options: QdrantConnectionOptions): IcdSearcher {
  const baseUrl = options.qdrantUrl.replace(/\/+$/, "");
  const collection = options.collection ?? QDRANT_ICD_COLLECTION;
  const fetchFn = options.fetchFn ?? fetch;

  return {
    async search(query, limit = 10): Promise<IcdSearchCandidate[]> {
      const trimmed = query.trim();
      if (!trimmed) return [];

      const [denseVector] = await options.embed([trimmed]);
      if (!denseVector) return [];
      const sparseVector = buildSparseVector(trimmed);

      const res = await fetchFn(`${baseUrl}/collections/${collection}/points/query`, {
        method: "POST",
        headers: qdrantHeaders(options.qdrantApiKey),
        body: JSON.stringify({
          prefetch: [
            { query: denseVector, using: "dense", limit: Math.max(limit * 3, 20) },
            { query: sparseVector, using: "sparse", limit: Math.max(limit * 3, 20) },
          ],
          query: { fusion: "rrf" },
          limit,
          with_payload: true,
        }),
      });
      await assertOkResponse(res, "Qdrant query");

      const parsed = qdrantQueryResponseSchema.parse(await res.json());
      const candidates: IcdSearchCandidate[] = [];
      for (const point of parsed.result?.points ?? []) {
        if (!point.payload) continue;
        candidates.push(
          icdSearchCandidateSchema.parse({
            code: point.payload.code,
            description: point.payload.description,
            indonesianName: point.payload.indonesianName,
            scope: point.payload.scope,
            score: Number(point.score.toFixed(4)),
          }),
        );
      }
      return candidates;
    },
  };
}

export interface IngestFktpToQdrantOptions extends QdrantConnectionOptions {
  entries?: readonly IcdCatalogEntry[];
  batchSize?: number;
}

export interface IngestResult {
  collection: string;
  upsertedCount: number;
}

/**
 * Idempotently ensures the Qdrant hybrid collection exists (dense + sparse
 * named vectors, sizing dense vectors from the actual embedding output) and
 * upserts all structured FKTP WHO ICD-10 records using stable code-derived UUIDs.
 */
export async function ingestFktpToQdrant(
  options: IngestFktpToQdrantOptions,
): Promise<IngestResult> {
  const baseUrl = options.qdrantUrl.replace(/\/+$/, "");
  const collection = options.collection ?? QDRANT_ICD_COLLECTION;
  const entries = options.entries ?? loadFktpCatalog();
  if (entries.length === 0) return { collection, upsertedCount: 0 };

  const batchSize = options.batchSize ?? 64;
  const fetchFn = options.fetchFn ?? fetch;
  const headers = qdrantHeaders(options.qdrantApiKey);

  const batches: (readonly IcdCatalogEntry[])[] = [];
  for (let i = 0; i < entries.length; i += batchSize) {
    batches.push(entries.slice(i, i + batchSize));
  }

  // Embed all batches first so we know the exact dense vector dimension for any embedding model
  const embeddedBatches = await Promise.all(
    batches.map(async (items) => {
      const texts = items.map(entryToSearchText);
      const embeddings = await options.embed(texts);
      return { items, texts, embeddings };
    }),
  );

  const vectorSize = embeddedBatches[0]?.embeddings[0]?.length;
  if (!vectorSize) {
    throw new Error("Embedding provider returned an empty vector.");
  }

  const createRes = await fetchFn(`${baseUrl}/collections/${collection}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      vectors: {
        dense: { size: vectorSize, distance: "Cosine" },
      },
      sparse_vectors: {
        sparse: { modifier: "idf" },
      },
    }),
  });
  await assertOkResponse(createRes, "Qdrant collection setup", [409]);

  await Promise.all(
    embeddedBatches.map(async ({ items, texts, embeddings }) => {
      const points = items.map((entry, idx) => ({
        id: deterministicUuid(`icd10:${entry.code}`),
        vector: {
          dense: embeddings[idx],
          sparse: buildSparseVector(texts[idx] ?? ""),
        },
        payload: {
          code: entry.code,
          description: entry.description,
          indonesianName: entry.indonesianName,
          synonyms: entry.synonyms,
          scope: entry.scope,
        },
      }));

      const upsertRes = await fetchFn(`${baseUrl}/collections/${collection}/points?wait=true`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ points }),
      });
      await assertOkResponse(upsertRes, "Qdrant upsert");
    }),
  );

  return { collection, upsertedCount: entries.length };
}

export interface QdrantSearcherEnv {
  QDRANT_URL?: string;
  QDRANT_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENAI_COMPATIBLE_BASE_URL?: string;
  OPENAI_COMPATIBLE_API_KEY?: string;
  EMBEDDING_MODEL?: string;
}

/** Builds an embedder from standard env vars, or `undefined` if no key is configured. */
export function createEmbedderFromEnv(env: QdrantSearcherEnv): EmbedTextsFn | undefined {
  const useCompat = Boolean(env.OPENAI_COMPATIBLE_BASE_URL && env.OPENAI_COMPATIBLE_API_KEY);
  const apiKey = useCompat ? env.OPENAI_COMPATIBLE_API_KEY : env.OPENAI_API_KEY;
  if (!apiKey) return undefined;

  return createOpenAiEmbedder({
    apiKey,
    baseUrl: useCompat ? env.OPENAI_COMPATIBLE_BASE_URL || undefined : undefined,
    model: env.EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL,
  });
}

/**
 * Returns a Qdrant hybrid searcher when Qdrant and embedding keys are configured,
 * or `undefined` so callers can fall back to the local BM25 searcher.
 */
export function createQdrantSearcherFromEnv(env: QdrantSearcherEnv): IcdSearcher | undefined {
  if (!env.QDRANT_URL) return undefined;
  const embed = createEmbedderFromEnv(env);
  if (!embed) return undefined;

  return createQdrantIcdSearcher({
    qdrantUrl: env.QDRANT_URL,
    qdrantApiKey: env.QDRANT_API_KEY || undefined,
    embed,
  });
}
