/**
 * `pnpm eval`: runs the pipeline over a Langfuse dataset split and writes a
 * Markdown report. Case cards, graders and the dataset sync come next.
 */
import { LangfuseClient } from "@langfuse/client";
import { env } from "./env.ts";
import { startTracing } from "./tracing.ts";

const tracing = startTracing();
const langfuse = new LangfuseClient({
  publicKey: env.LANGFUSE_PUBLIC_KEY,
  secretKey: env.LANGFUSE_SECRET_KEY,
  baseUrl: env.LANGFUSE_BASE_URL,
});

try {
  const split = process.argv.includes("--test") ? "test" : "dev";
  console.log(`Eval split: ${split}. No case cards yet: add them under packages/evals/cases.`);
  void langfuse;
} finally {
  await tracing.shutdown();
}
