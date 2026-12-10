import { z } from "zod";
import {
  createEmbedderFromEnv,
  createOpenAiEmbedder,
  DEFAULT_EMBEDDING_MODEL,
  type EmbedderEnv,
  type EmbedTextsFn,
  type OpenAiEmbedderOptions,
} from "./embedder.ts";
import { deterministicUuid } from "./uuid.ts";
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

export {
  createEmbedderFromEnv,
  createOpenAiEmbedder,
  DEFAULT_EMBEDDING_MODEL,
  type EmbedderEnv,
  type EmbedTextsFn,
  type OpenAiEmbedderOptions,
};

export const QDRANT_ICD_COLLECTION = "rekam_fktp_icd10";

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

export interface QdrantSearcherEnv extends EmbedderEnv {
  QDRANT_URL?: string;
  QDRANT_API_KEY?: string;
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
