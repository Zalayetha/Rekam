import {
  entryToSearchText,
  loadFktpCatalog,
  type IcdCatalogEntry,
  type IcdScope,
} from "./icd-catalog.ts";
import { buildSparseVector, type IcdSearchCandidate, type IcdSearcher } from "./icd-searcher.ts";

export const QDRANT_ICD_COLLECTION = "rekam_fktp_icd10";
export const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";
export const DEFAULT_VECTOR_SIZE = 1536;

export type EmbedTextsFn = (texts: string[]) => Promise<number[][]>;

export interface OpenAiEmbedderOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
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
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Embedding request failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
    }
    const json = (await res.json()) as { data: { index: number; embedding: number[] }[] };
    return json.data.toSorted((a, b) => a.index - b.index).map((item) => item.embedding);
  };
}

export interface QdrantIcdSearcherOptions {
  qdrantUrl: string;
  qdrantApiKey?: string;
  collection?: string;
  embed: EmbedTextsFn;
  fetchFn?: typeof fetch;
}

interface QdrantQueryResponse {
  result?: {
    points?: {
      id: number | string;
      score: number;
      payload?: {
        code?: string;
        description?: string;
        indonesianName?: string;
        scope?: IcdScope;
      };
    }[];
  };
}

function qdrantHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["api-key"] = apiKey;
  return headers;
}

/**
 * Qdrant hybrid RAG searcher combining dense embeddings and deterministic
 * sparse vectors via Qdrant's native RRF prefetch fusion.
 */
export function createQdrantIcdSearcher(options: QdrantIcdSearcherOptions): IcdSearcher {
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

      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Qdrant query failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
      }

      const json = (await res.json()) as QdrantQueryResponse;
      const points = json.result?.points ?? [];
      const candidates: IcdSearchCandidate[] = [];
      for (const point of points) {
        const p = point.payload;
        if (!p?.code || !p.description || !p.indonesianName || !p.scope) continue;
        candidates.push({
          code: p.code,
          description: p.description,
          indonesianName: p.indonesianName,
          scope: p.scope,
          score: Number(point.score.toFixed(4)),
        });
      }
      return candidates;
    },
  };
}

export interface IngestFktpToQdrantOptions {
  qdrantUrl: string;
  qdrantApiKey?: string;
  collection?: string;
  vectorSize?: number;
  embed: EmbedTextsFn;
  entries?: readonly IcdCatalogEntry[];
  batchSize?: number;
  fetchFn?: typeof fetch;
}

export interface IngestResult {
  collection: string;
  upsertedCount: number;
}

/**
 * Idempotently ensures the Qdrant hybrid collection exists (dense + sparse
 * named vectors) and upserts all structured FKTP WHO ICD-10 records.
 */
export async function ingestFktpToQdrant(
  options: IngestFktpToQdrantOptions,
): Promise<IngestResult> {
  const baseUrl = options.qdrantUrl.replace(/\/+$/, "");
  const collection = options.collection ?? QDRANT_ICD_COLLECTION;
  const vectorSize = options.vectorSize ?? DEFAULT_VECTOR_SIZE;
  const entries = options.entries ?? loadFktpCatalog();
  const batchSize = options.batchSize ?? 64;
  const fetchFn = options.fetchFn ?? fetch;
  const headers = qdrantHeaders(options.qdrantApiKey);

  // Create collection if missing (Qdrant returns 409 if it already exists, which is fine)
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
  if (!createRes.ok && createRes.status !== 409) {
    const body = await createRes.text();
    throw new Error(
      `Qdrant collection setup failed (HTTP ${createRes.status}): ${body.slice(0, 200)}`,
    );
  }

  const batches: { startIndex: number; items: readonly IcdCatalogEntry[] }[] = [];
  for (let i = 0; i < entries.length; i += batchSize) {
    batches.push({ startIndex: i, items: entries.slice(i, i + batchSize) });
  }

  await Promise.all(
    batches.map(async ({ startIndex, items }) => {
      const texts = items.map(entryToSearchText);
      const embeddings = await options.embed(texts);
      const points = items.map((entry, idx) => ({
        id: startIndex + idx + 1,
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
      if (!upsertRes.ok) {
        const body = await upsertRes.text();
        throw new Error(`Qdrant upsert failed (HTTP ${upsertRes.status}): ${body.slice(0, 200)}`);
      }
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

/**
 * Returns a Qdrant hybrid searcher when Qdrant and embedding keys are configured,
 * or `undefined` so callers can fall back to the local BM25 searcher.
 */
export function createQdrantSearcherFromEnv(env: QdrantSearcherEnv): IcdSearcher | undefined {
  if (!env.QDRANT_URL) return undefined;
  const useCompat = Boolean(env.OPENAI_COMPATIBLE_BASE_URL && env.OPENAI_COMPATIBLE_API_KEY);
  const apiKey = useCompat ? env.OPENAI_COMPATIBLE_API_KEY : env.OPENAI_API_KEY;
  if (!apiKey) return undefined;

  return createQdrantIcdSearcher({
    qdrantUrl: env.QDRANT_URL,
    qdrantApiKey: env.QDRANT_API_KEY || undefined,
    embed: createOpenAiEmbedder({
      apiKey,
      baseUrl: useCompat ? env.OPENAI_COMPATIBLE_BASE_URL : undefined,
      model: env.EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL,
    }),
  });
}
