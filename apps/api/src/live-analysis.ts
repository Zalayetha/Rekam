import { schema, type Db } from "@rekam/db";
import { runLivePipeline } from "@rekam/pipeline";
import { and, desc, eq, sql } from "drizzle-orm";
import type { AppDeps } from "./app.ts";
import { loadTranscript } from "./transcript.ts";

const { analysisRun } = schema;

/**
 * Runs live mode on the consult's whole transcript, and nothing else, then saves the
 * run as an analysis run. `throughMessageIndex` (in `metrics`) records the last
 * message it saw, so a slower, older run can't replace a newer one as "latest".
 */
export async function runLiveAnalysis(deps: AppDeps, consultId: string) {
  const transcript = (await loadTranscript(deps.db, consultId)).map(({ index, role, text }) => ({
    index,
    role,
    text,
  }));
  const throughMessageIndex = transcript.at(-1)?.index ?? -1;
  const { client, models } = deps.ai("live");

  const result = await runLivePipeline({ consultId, transcript, ai: client, models });
  const { traceId, promptVersions, stageLatenciesMs, totalLatencyMs } = result.metadata;

  await deps.db.insert(analysisRun).values({
    consultId,
    mode: "live",
    language: "id",
    models,
    promptVersions,
    langfuseTraceId: traceId,
    output: { facts: result.facts, redFlags: result.redFlags },
    metrics: { throughMessageIndex, stageLatenciesMs, totalLatencyMs },
  });

  return { facts: result.facts, redFlags: result.redFlags, traceId };
}

/** The consult's live analysis that saw the most messages, or null if there is none. */
export async function loadLatestLiveAnalysis(db: Db, consultId: string) {
  const [run] = await db
    .select()
    .from(analysisRun)
    .where(and(eq(analysisRun.consultId, consultId), eq(analysisRun.mode, "live")))
    .orderBy(
      desc(sql`(${analysisRun.metrics} ->> 'throughMessageIndex')::int`),
      desc(analysisRun.createdAt),
    )
    .limit(1);
  if (!run) return null;

  const output = run.output as { facts: unknown; redFlags: unknown };
  const metrics = run.metrics as { throughMessageIndex: number };
  return {
    facts: output.facts,
    redFlags: output.redFlags,
    traceId: run.langfuseTraceId,
    throughMessageIndex: metrics.throughMessageIndex,
    models: run.models,
    promptVersions: run.promptVersions,
    createdAt: run.createdAt,
  };
}
