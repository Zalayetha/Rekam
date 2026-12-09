/**
 * `pnpm eval`: runs the pipeline over a Langfuse dataset split and writes a
 * Markdown report. Graders and Langfuse dataset sync plug in here next.
 */
import { LangfuseClient } from "@langfuse/client";
import { loadCaseCards } from "./cases.ts";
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
  const cases = loadCaseCards(split);
  const redFlagCount = cases.filter((c) => c.expectedRedFlags.length > 0).length;
  const hardCount = cases.filter((c) => c.difficulty === "hard").length;
  console.log(
    `Eval split: ${split} (${cases.length} case cards, ${redFlagCount} red-flag, ${hardCount} hard).`,
  );
  void langfuse;
} finally {
  await tracing.shutdown();
}
