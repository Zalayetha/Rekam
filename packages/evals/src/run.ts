/**
 * `pnpm eval [--tuning | --golden | --benchmark]`: runs the pipeline over a
 * Langfuse dataset split and writes a Markdown report. Graders and Langfuse
 * dataset runs plug in here next.
 */
import { LangfuseClient } from "@langfuse/client";
import type { EvalSplit } from "./case-card.ts";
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
  const split: EvalSplit = process.argv.includes("--benchmark")
    ? "benchmark"
    : process.argv.includes("--golden")
      ? "golden"
      : "tuning";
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
