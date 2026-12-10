/**
 * `pnpm --filter @rekam/rag ingest:icd10`
 *
 * Embeds the curated Kemenkes PPK-1 FKTP WHO ICD-10 catalog and upserts all
 * structured records into Neon Postgres (`icd10_catalog`) with pgvector +
 * Postgres full-text search for hybrid RRF retrieval.
 */
import { z } from "zod";
import { createEmbedderFromEnv } from "./embedder.ts";
import { loadFktpCatalog } from "./icd-catalog.ts";
import { ingestFktpToPgvector } from "./pgvector-icd.ts";

const env = z
  .object({
    /** Prefer direct (unpooled) connection for DDL (`CREATE EXTENSION` / `CREATE TABLE`). */
    DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
    DATABASE_URL: z.string().min(1).optional(),
    EMBEDDING_BASE_URL: z.url().or(z.literal("")).optional(),
    EMBEDDING_API_KEY: z.string().optional(),
    EMBEDDING_MODEL: z.string().optional(),
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_COMPATIBLE_BASE_URL: z.url().or(z.literal("")).optional(),
    OPENAI_COMPATIBLE_API_KEY: z.string().optional(),
  })
  .parse(process.env);

const databaseUrl = env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL;
if (!databaseUrl) {
  console.error("Missing database URL: set DATABASE_URL_UNPOOLED or DATABASE_URL.");
  process.exit(1);
}

const embed = createEmbedderFromEnv(env);
if (!embed) {
  console.error(
    "Missing embedding API key: set OPENAI_API_KEY (or OPENAI_COMPATIBLE_BASE_URL + OPENAI_COMPATIBLE_API_KEY).",
  );
  process.exit(1);
}

const entries = loadFktpCatalog();
console.log(`Ingesting ${entries.length} FKTP WHO ICD-10 records into Neon Postgres (pgvector)…`);
const result = await ingestFktpToPgvector({
  databaseUrl,
  embed,
  entries,
});
console.log(`Done: upserted ${result.upsertedCount} records into "${result.table}".`);
