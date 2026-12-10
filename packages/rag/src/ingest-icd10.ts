/**
 * `pnpm --filter @rekam/mcp-medical ingest:icd10`
 *
 * Embeds the curated Kemenkes PPK-1 FKTP WHO ICD-10 catalog and upserts all
 * structured records into Qdrant (`rekam_fktp_icd10`) with dense + sparse
 * vectors for hybrid RRF search.
 */
import { z } from "zod";
import { loadFktpCatalog } from "./icd-catalog.ts";
import { createEmbedderFromEnv, ingestFktpToQdrant } from "./qdrant-icd.ts";

const env = z
  .object({
    QDRANT_URL: z.url(),
    QDRANT_API_KEY: z.string().optional(),
    EMBEDDING_BASE_URL: z.url().or(z.literal("")).optional(),
    EMBEDDING_API_KEY: z.string().optional(),
    EMBEDDING_MODEL: z.string().optional(),
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_COMPATIBLE_BASE_URL: z.url().or(z.literal("")).optional(),
    OPENAI_COMPATIBLE_API_KEY: z.string().optional(),
  })
  .parse(process.env);

const embed = createEmbedderFromEnv(env);
if (!embed) {
  console.error(
    "Missing embedding API key: set OPENAI_API_KEY (or OPENAI_COMPATIBLE_BASE_URL + OPENAI_COMPATIBLE_API_KEY).",
  );
  process.exit(1);
}

const entries = loadFktpCatalog();
console.log(`Ingesting ${entries.length} FKTP WHO ICD-10 records into ${env.QDRANT_URL}…`);
const result = await ingestFktpToQdrant({
  qdrantUrl: env.QDRANT_URL,
  qdrantApiKey: env.QDRANT_API_KEY,
  embed,
  entries,
});
console.log(`Done: upserted ${result.upsertedCount} records into "${result.collection}".`);
