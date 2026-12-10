/**
 * `pnpm eval [--golden | --tuning | --benchmark | --all] [--case <id>] [--model <provider:model>] [--limit <n>] [--no-report]`
 *
 * Runs `runFinalPipeline` across the chosen eval split (or all 52 cases with
 * `--all`), grades every case deterministically, attaches scores to each
 * Langfuse trace, and writes a Markdown report under `packages/evals/reports/`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { LangfuseClient } from "@langfuse/client";
import { createInProcessClient } from "@rekam/mcp-medical";
import {
  createAiClient,
  createModelRegistry,
  finalModels,
  providerKeysFromEnv,
  runFinalPipeline,
  type ModelConfig,
  withModelOverride,
} from "@rekam/pipeline";
import { createPgvectorSearcherFromEnv } from "@rekam/rag";
import type { EvalSplit } from "./case-card.ts";
import { loadCaseCards } from "./cases.ts";
import { env } from "./env.ts";
import { aggregateGrades, gradeCaseRun, type CaseGrade } from "./graders.ts";
import { formatMarkdownReport } from "./report.ts";
import { startTracing } from "./tracing.ts";

const { values: args } = parseArgs({
  options: {
    tuning: { type: "boolean", default: false },
    golden: { type: "boolean", default: false },
    benchmark: { type: "boolean", default: false },
    all: { type: "boolean", default: false },
    case: { type: "string" },
    model: { type: "string" },
    limit: { type: "string" },
    "no-report": { type: "boolean", default: false },
  },
});

const split: EvalSplit | "all" = args.all
  ? "all"
  : args.benchmark
    ? "benchmark"
    : args.golden
      ? "golden"
      : "tuning";

// --model wins, then FINAL_MODEL from env, then the pipeline's final-mode defaults.
const modelOverride = args.model ?? env.FINAL_MODEL;
const modelConfig: ModelConfig = withModelOverride(finalModels, modelOverride);

const modelLabel =
  modelOverride || `${finalModels.soapWriter} (verifier: ${finalModels.evidenceVerifier})`;

let cases = args.case
  ? loadCaseCards("all").filter((c) => c.id === args.case)
  : loadCaseCards(split);

if (cases.length === 0) {
  console.error(
    args.case ? `Case "${args.case}" not found.` : `No cases found for split "${split}".`,
  );
  process.exit(1);
}

if (args.limit) {
  const limit = Number.parseInt(args.limit, 10);
  if (Number.isFinite(limit) && limit > 0) {
    cases = cases.slice(0, limit);
  }
}

const tracing = startTracing();
const langfuse = new LangfuseClient({
  publicKey: env.LANGFUSE_PUBLIC_KEY,
  secretKey: env.LANGFUSE_SECRET_KEY,
  baseUrl: env.LANGFUSE_BASE_URL,
});

const registry = createModelRegistry(providerKeysFromEnv(env));
const ai = createAiClient({ config: modelConfig, registry });
const pgvectorSearcher = createPgvectorSearcherFromEnv({
  DATABASE_URL: env.DATABASE_URL || undefined,
  EMBEDDING_BASE_URL: env.EMBEDDING_BASE_URL || undefined,
  EMBEDDING_API_KEY: env.EMBEDDING_API_KEY,
  EMBEDDING_MODEL: env.EMBEDDING_MODEL,
  OPENAI_API_KEY: env.OPENAI_API_KEY,
  OPENAI_COMPATIBLE_BASE_URL: env.OPENAI_COMPATIBLE_BASE_URL || undefined,
  OPENAI_COMPATIBLE_API_KEY: env.OPENAI_COMPATIBLE_API_KEY,
});
const searchBackend = pgvectorSearcher ? "pgvector-hybrid" : "local-bm25";
const mcpClient = await createInProcessClient({ icdSearcher: pgvectorSearcher });

console.log(
  `Running eval on ${args.case ? `case ${args.case}` : `split "${split}"`} (${cases.length} cases) | model=${modelLabel} | search=${searchBackend}`,
);

const grades: CaseGrade[] = [];
let promptVersions: string[] = [];

try {
  // Run sequentially to respect provider rate limits and stream clear progress
  for (const [idx, card] of cases.entries()) {
    const label = `[${idx + 1}/${cases.length}] ${card.id}`;
    // eslint-disable-next-line no-await-in-loop
    const result = await runFinalPipeline({
      consultId: `eval-${card.id}-${Date.now()}`,
      transcript: card.transcript,
      ai,
      mcpClient,
      models: modelConfig,
    });
    promptVersions = result.metadata.promptVersions;
    const grade = gradeCaseRun(card, result);
    grades.push(grade);

    // Attach scores to Langfuse trace
    const traceId = grade.traceId;
    if (grade.redFlagRecall !== null) {
      langfuse.score.create({ traceId, name: "red_flag_recall", value: grade.redFlagRecall });
    }
    langfuse.score.create({ traceId, name: "icd_top1", value: grade.icdTop1 });
    langfuse.score.create({ traceId, name: "icd_top3", value: grade.icdTop3 });
    langfuse.score.create({
      traceId,
      name: "unsupported_claim_rate",
      value: grade.unsupportedClaimRate,
    });
    langfuse.score.create({ traceId, name: "soap_completeness", value: grade.soapCompleteness });
    langfuse.score.create({
      traceId,
      name: "forbidden_claim_pass",
      value: grade.forbiddenClaimViolations.length === 0 ? 1 : 0,
    });

    const rfStatus =
      grade.redFlagRecall !== null
        ? `RF=${(grade.redFlagRecall * 100).toFixed(0)}%`
        : grade.falsePositiveEmergency
          ? "RF=FP!"
          : "RF=OK";
    console.log(
      `${label} | ${rfStatus} | ICD1=${grade.icdTop1} ICD3=${grade.icdTop3} | Unsup=${(grade.unsupportedClaimRate * 100).toFixed(0)}% | ${grade.latencyMs}ms`,
    );
  }

  const summary = aggregateGrades(grades);
  const report = formatMarkdownReport(
    {
      split: args.case ? `case:${args.case}` : split,
      modelLabel,
      searchBackend,
      promptVersions,
      generatedAt: new Date().toISOString(),
    },
    summary,
    grades,
  );

  console.log(`\n${report}`);

  if (!args["no-report"]) {
    const reportsDir = fileURLToPath(new URL("../reports", import.meta.url));
    mkdirSync(reportsDir, { recursive: true });
    const outPath = join(reportsDir, `latest-${args.case ? "single" : split}.md`);
    writeFileSync(outPath, report);
    console.log(`Saved Markdown report -> ${outPath}`);
  }
} finally {
  await mcpClient.close();
  await langfuse.flush();
  await tracing.shutdown();
}
