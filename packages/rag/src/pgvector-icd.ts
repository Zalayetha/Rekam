import { neon } from "@neondatabase/serverless";
import { z } from "zod";
import { createEmbedderFromEnv, type EmbedderEnv, type EmbedTextsFn } from "./embedder.ts";
import {
  entryToSearchText,
  icdScopeSchema,
  loadFktpCatalog,
  whoIcdCodeSchema,
  type IcdCatalogEntry,
} from "./icd-catalog.ts";
import {
  icdSearchCandidateSchema,
  type IcdSearchCandidate,
  type IcdSearcher,
} from "./icd-searcher.ts";

export const PGVECTOR_ICD_TABLE = "icd10_catalog";
const PGVECTOR_HNSW_MAX_DIMS = 2000;
const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export type SqlQueryFn = (query: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

export interface PgvectorConnectionOptions {
  /** Neon Postgres connection string (pooled for queries, direct/unpooled for ingest DDL). */
  databaseUrl?: string;
  /** Custom SQL executor (primarily for unit tests). Takes precedence over `databaseUrl`. */
  queryFn?: SqlQueryFn;
  table?: string;
  embed: EmbedTextsFn;
}

export interface IngestFktpToPgvectorOptions extends PgvectorConnectionOptions {
  entries?: readonly IcdCatalogEntry[];
  batchSize?: number;
}

export interface PgvectorIngestResult {
  table: string;
  upsertedCount: number;
}

export interface PgvectorSearcherEnv extends EmbedderEnv {
  DATABASE_URL?: string;
}

const pgvectorRowSchema = z.object({
  code: whoIcdCodeSchema,
  description: z.string().min(1),
  indonesian_name: z.string().min(1),
  scope: icdScopeSchema,
  score: z.coerce.number(),
});

function assertSafeTableName(table: string): string {
  if (!SAFE_IDENTIFIER.test(table)) {
    throw new Error(`Invalid Postgres table name: "${table}"`);
  }
  return table;
}

export function formatPgvectorLiteral(vector: readonly number[]): string {
  for (const v of vector) {
    if (!Number.isFinite(v)) {
      throw new Error("Embedding vector contains non-finite value.");
    }
  }
  return `[${vector.join(",")}]`;
}

function resolveQueryFn(
  options: Pick<PgvectorConnectionOptions, "databaseUrl" | "queryFn">,
): SqlQueryFn {
  if (options.queryFn) return options.queryFn;
  if (!options.databaseUrl) {
    throw new Error("Pgvector searcher requires either `databaseUrl` or `queryFn`.");
  }
  const sql = neon(options.databaseUrl);
  return async (query: string, params: unknown[] = []) => {
    const rows = await sql.query(query, params);
    return rows as Record<string, unknown>[];
  };
}

/**
 * Neon Postgres + pgvector hybrid RAG searcher combining dense cosine similarity
 * and Postgres full-text search (`simple` config for Indonesian + English clinical terms)
 * via Reciprocal Rank Fusion (RRF) in a single SQL query.
 */
export function createPgvectorIcdSearcher(options: PgvectorConnectionOptions): IcdSearcher {
  const table = assertSafeTableName(options.table ?? PGVECTOR_ICD_TABLE);
  const queryFn = resolveQueryFn(options);

  const hybridSql = `
WITH dense AS (
  SELECT code, ROW_NUMBER() OVER (ORDER BY embedding <=> $1::vector ASC) AS rank
  FROM ${table}
  ORDER BY embedding <=> $1::vector ASC
  LIMIT $3
),
lexical AS (
  SELECT code,
    ROW_NUMBER() OVER (
      ORDER BY
        (CASE WHEN LOWER(code) = LOWER($2) THEN 10.0 ELSE 0.0 END)
        + ts_rank_cd(search_tsv, plainto_tsquery('simple', $2)) DESC
    ) AS rank
  FROM ${table}
  WHERE LOWER(code) = LOWER($2)
     OR search_tsv @@ plainto_tsquery('simple', $2)
  ORDER BY
    (CASE WHEN LOWER(code) = LOWER($2) THEN 10.0 ELSE 0.0 END)
    + ts_rank_cd(search_tsv, plainto_tsquery('simple', $2)) DESC
  LIMIT $3
),
fused AS (
  SELECT
    COALESCE(d.code, l.code) AS code,
    COALESCE(1.0 / (60.0 + d.rank), 0.0) + COALESCE(1.0 / (60.0 + l.rank), 0.0) AS score
  FROM dense d
  FULL OUTER JOIN lexical l ON d.code = l.code
)
SELECT c.code, c.description, c.indonesian_name, c.scope, f.score
FROM fused f
JOIN ${table} c ON c.code = f.code
ORDER BY f.score DESC, c.code ASC
LIMIT $4
`.trim();

  return {
    async search(query, limit = 10): Promise<IcdSearchCandidate[]> {
      const trimmed = query.trim();
      if (!trimmed) return [];

      const [denseVector] = await options.embed([trimmed]);
      if (!denseVector || denseVector.length === 0) return [];

      const prefetchLimit = Math.max(limit * 3, 20);
      const rows = await queryFn(hybridSql, [
        formatPgvectorLiteral(denseVector),
        trimmed,
        prefetchLimit,
        limit,
      ]);

      return rows.map((row) => {
        const parsed = pgvectorRowSchema.parse(row);
        return icdSearchCandidateSchema.parse({
          code: parsed.code,
          description: parsed.description,
          indonesianName: parsed.indonesian_name,
          scope: parsed.scope,
          score: Number(parsed.score.toFixed(4)),
        });
      });
    },
  };
}

/**
 * Idempotently enables `pgvector`, creates the hybrid ICD-10 catalog table
 * (sizing the `vector` column from the actual embedding output), adds GIN/HNSW
 * indexes, and upserts all structured FKTP WHO ICD-10 records.
 */
export async function ingestFktpToPgvector(
  options: IngestFktpToPgvectorOptions,
): Promise<PgvectorIngestResult> {
  const table = assertSafeTableName(options.table ?? PGVECTOR_ICD_TABLE);
  const entries = options.entries ?? loadFktpCatalog();
  if (entries.length === 0) return { table, upsertedCount: 0 };

  const batchSize = options.batchSize ?? 64;
  const queryFn = resolveQueryFn(options);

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

  await queryFn("CREATE EXTENSION IF NOT EXISTS vector");
  await queryFn(
    `
CREATE TABLE IF NOT EXISTS ${table} (
  code TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  indonesian_name TEXT NOT NULL,
  synonyms TEXT[] NOT NULL DEFAULT '{}',
  scope TEXT NOT NULL,
  search_text TEXT NOT NULL,
  search_tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', search_text)) STORED,
  embedding vector(${vectorSize}) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
`.trim(),
  );
  await queryFn(`CREATE INDEX IF NOT EXISTS ${table}_tsv_idx ON ${table} USING GIN (search_tsv)`);
  if (vectorSize <= PGVECTOR_HNSW_MAX_DIMS) {
    await queryFn(
      `CREATE INDEX IF NOT EXISTS ${table}_embedding_idx ON ${table} USING hnsw (embedding vector_cosine_ops)`,
    );
  }

  await Promise.all(
    embeddedBatches.map(async ({ items, texts, embeddings }) => {
      const placeholders: string[] = [];
      const params: unknown[] = [];
      for (let idx = 0; idx < items.length; idx += 1) {
        const entry = items[idx];
        const embedding = embeddings[idx];
        if (!entry || !embedding) continue;
        const base = params.length;
        placeholders.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}::text[], $${base + 5}, $${base + 6}, $${base + 7}::vector)`,
        );
        params.push(
          entry.code,
          entry.description,
          entry.indonesianName,
          entry.synonyms,
          entry.scope,
          texts[idx] ?? "",
          formatPgvectorLiteral(embedding),
        );
      }

      if (placeholders.length === 0) return;

      await queryFn(
        `
INSERT INTO ${table} (code, description, indonesian_name, synonyms, scope, search_text, embedding)
VALUES ${placeholders.join(", ")}
ON CONFLICT (code) DO UPDATE SET
  description = EXCLUDED.description,
  indonesian_name = EXCLUDED.indonesian_name,
  synonyms = EXCLUDED.synonyms,
  scope = EXCLUDED.scope,
  search_text = EXCLUDED.search_text,
  embedding = EXCLUDED.embedding,
  updated_at = now()
`.trim(),
        params,
      );
    }),
  );

  return { table, upsertedCount: entries.length };
}

/**
 * Returns a Neon pgvector hybrid searcher when `DATABASE_URL` and embedding keys
 * are configured, or `undefined` so callers can fall back to the local BM25 searcher.
 */
export function createPgvectorSearcherFromEnv(env: PgvectorSearcherEnv): IcdSearcher | undefined {
  if (!env.DATABASE_URL) return undefined;
  const embed = createEmbedderFromEnv(env);
  if (!embed) return undefined;

  return createPgvectorIcdSearcher({
    databaseUrl: env.DATABASE_URL,
    embed,
  });
}
