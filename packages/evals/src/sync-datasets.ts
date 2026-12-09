/**
 * `pnpm eval:sync [--tuning] [--golden] [--benchmark]`
 *
 * Idempotently creates `rekam/tuning-v1`, `rekam/golden-v1`, and
 * `rekam/benchmark-v1` datasets in Langfuse and upserts their case cards.
 */
import { LangfuseClient } from "@langfuse/client";
import type { EvalSplit } from "./case-card.ts";
import { env } from "./env.ts";
import { syncDatasetsToLangfuse } from "./langfuse-sync.ts";

const requested: EvalSplit[] = [];
if (process.argv.includes("--tuning")) requested.push("tuning");
if (process.argv.includes("--golden")) requested.push("golden");
if (process.argv.includes("--benchmark")) requested.push("benchmark");
const splits: EvalSplit[] = requested.length > 0 ? requested : ["tuning", "golden", "benchmark"];

const langfuse = new LangfuseClient({
  publicKey: env.LANGFUSE_PUBLIC_KEY,
  secretKey: env.LANGFUSE_SECRET_KEY,
  baseUrl: env.LANGFUSE_BASE_URL,
});

console.log(`Syncing datasets [${splits.join(", ")}] to ${env.LANGFUSE_BASE_URL}…`);
const results = await syncDatasetsToLangfuse(langfuse, splits);
for (const r of results) {
  console.log(`Synced ${r.itemCount} case cards -> dataset "${r.datasetName}"`);
}
