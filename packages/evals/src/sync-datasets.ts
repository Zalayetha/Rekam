/**
 * `pnpm eval:sync [--tuning] [--benchmark] [--golden]`
 *
 * Idempotently creates `rekam/tuning-v1`, `rekam/benchmark-v1`, and
 * `rekam/golden-v1` datasets in Langfuse and upserts their case cards.
 */
import { LangfuseClient } from "@langfuse/client";
import { env } from "./env.ts";
import { syncDatasetsToLangfuse, type DatasetTarget } from "./langfuse-sync.ts";

const requested: DatasetTarget[] = [];
if (process.argv.includes("--tuning")) requested.push("tuning");
if (process.argv.includes("--benchmark")) requested.push("benchmark");
if (process.argv.includes("--golden")) requested.push("golden");
const targets: DatasetTarget[] =
  requested.length > 0 ? requested : ["tuning", "benchmark", "golden"];

const langfuse = new LangfuseClient({
  publicKey: env.LANGFUSE_PUBLIC_KEY,
  secretKey: env.LANGFUSE_SECRET_KEY,
  baseUrl: env.LANGFUSE_BASE_URL,
});

console.log(`Syncing datasets [${targets.join(", ")}] to ${env.LANGFUSE_BASE_URL}…`);
const results = await syncDatasetsToLangfuse(langfuse, targets);
for (const r of results) {
  console.log(`Synced ${r.itemCount} case cards -> dataset "${r.datasetName}"`);
}
