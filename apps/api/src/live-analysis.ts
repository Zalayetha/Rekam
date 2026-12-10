import { schema, type Db } from "@rekam/db";
import { runLivePipeline } from "@rekam/pipeline";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import type { AppDeps } from "./app.ts";
import { loadTranscript } from "./transcript.ts";

const { analysisRun, consult } = schema;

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

  // Saved only if the consult wasn't signed while the models ran: a signed record
  // gets no new analysis. One statement, so a sign-off can't slip in between.
  await deps.db.insert(analysisRun).select(
    deps.db
      .select({
        id: sql`gen_random_uuid()`.as("id"),
        consultId: consult.id,
        mode: sql`'live'::analysis_mode`.as("mode"),
        language: sql`'id'::note_language`.as("language"),
        models: sql`${JSON.stringify(models)}::jsonb`.as("models"),
        promptVersions: sql`${JSON.stringify(promptVersions)}::jsonb`.as("prompt_versions"),
        langfuseTraceId: sql`${traceId}`.as("langfuse_trace_id"),
        output:
          sql`${JSON.stringify({ facts: result.facts, redFlags: result.redFlags })}::jsonb`.as(
            "output",
          ),
        metrics:
          sql`${JSON.stringify({ throughMessageIndex, stageLatenciesMs, totalLatencyMs })}::jsonb`.as(
            "metrics",
          ),
        createdAt: sql`now()`.as("created_at"),
      })
      .from(consult)
      .where(and(eq(consult.id, consultId), ne(consult.status, "signed")))
      // Waits for a sign-off in progress, then rechecks the status.
      .for("update"),
  );

  return { facts: result.facts, redFlags: result.redFlags, traceId };
}

/** The consult's live analysis that saw the most messages, or null if there is none. */
export async function loadLatestLiveAnalysis(db: Db, consultId: string) {
  const [run] = await db
    .select()
    .from(analysisRun)
    .where(and(eq(analysisRun.consultId, consultId), eq(analysisRun.mode, "live")))
    .orderBy(
      // coalesce: a run without the key must never rank as the newest.
      desc(sql`coalesce((${analysisRun.metrics} ->> 'throughMessageIndex')::int, -1)`),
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
