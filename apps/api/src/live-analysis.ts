import { schema, type Db } from "@rekam/db";
import { runLivePipeline } from "@rekam/pipeline";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import type { AppDeps } from "./app.ts";
import { describeError } from "./errors.ts";
import { loadTranscript } from "./transcript.ts";

const { analysisRun, consult } = schema;

const LIVE_ANALYSIS_ERROR_CODE = "live_analysis_failed" as const;

export interface LiveAnalysisErrorRecord {
  error: typeof LIVE_ANALYSIS_ERROR_CODE;
  throughMessageIndex: number;
}

interface StoredLiveSuccessOutput {
  facts: unknown;
  redFlags: unknown;
  error?: undefined;
}

interface StoredLiveErrorOutput {
  error: typeof LIVE_ANALYSIS_ERROR_CODE;
}

type StoredLiveOutput = StoredLiveSuccessOutput | StoredLiveErrorOutput;

const throughMessageIndexExpr = sql`coalesce((${analysisRun.metrics} ->> 'throughMessageIndex')::int, -1)`;

/**
 * Inserts a live `analysis_run` row only if the consult isn't signed: a signed consult
 * gets no new analysis. One statement, so a sign-off can't slip in between.
 */
async function saveLiveRun(
  db: Db,
  run: {
    consultId: string;
    models: Record<string, string>;
    promptVersions: string[];
    traceId: string | null;
    output: StoredLiveOutput;
    metrics: Record<string, unknown>;
  },
) {
  await db.insert(analysisRun).select(
    db
      .select({
        id: sql`gen_random_uuid()`.as("id"),
        consultId: consult.id,
        mode: sql`'live'::analysis_mode`.as("mode"),
        language: sql`'id'::note_language`.as("language"),
        models: sql`${JSON.stringify(run.models)}::jsonb`.as("models"),
        promptVersions: sql`${JSON.stringify(run.promptVersions)}::jsonb`.as("prompt_versions"),
        langfuseTraceId: sql`${run.traceId}`.as("langfuse_trace_id"),
        output: sql`${JSON.stringify(run.output)}::jsonb`.as("output"),
        metrics: sql`${JSON.stringify(run.metrics)}::jsonb`.as("metrics"),
        createdAt: sql`now()`.as("created_at"),
      })
      .from(consult)
      .where(and(eq(consult.id, run.consultId), ne(consult.status, "signed")))
      // Waits for a sign-off in progress, then rechecks the status.
      .for("update"),
  );
}

/**
 * Runs live mode on the consult's whole transcript in the background and persists either
 * the extracted facts/red flags or a failure marker so `GET /api/consults/:id` can report
 * it. Never throws: designed for `executionCtx.waitUntil`.
 */
export async function runLiveAnalysisInBackground(
  deps: AppDeps,
  consultId: string,
  initialThroughMessageIndex = -1,
): Promise<void> {
  let throughMessageIndex = initialThroughMessageIndex;
  let models: Record<string, string> = {};
  try {
    const transcript = (await loadTranscript(deps.db, consultId)).map(({ index, role, text }) => ({
      index,
      role,
      text,
    }));
    throughMessageIndex = transcript.at(-1)?.index ?? initialThroughMessageIndex;
    const resolved = deps.ai("live");
    models = resolved.models;

    const result = await runLivePipeline({
      consultId,
      transcript,
      ai: resolved.client,
      models: resolved.models,
    });
    const { traceId, promptVersions, stageLatenciesMs, totalLatencyMs } = result.metadata;

    await saveLiveRun(deps.db, {
      consultId,
      models: resolved.models,
      promptVersions,
      traceId,
      output: { facts: result.facts, redFlags: result.redFlags },
      metrics: { throughMessageIndex, stageLatenciesMs, totalLatencyMs },
    });
  } catch (error) {
    console.error("Live analysis failed", { consultId, ...describeError(error) });
    try {
      await saveLiveRun(deps.db, {
        consultId,
        models,
        promptVersions: [],
        traceId: null,
        output: { error: LIVE_ANALYSIS_ERROR_CODE },
        metrics: { throughMessageIndex },
      });
    } catch (saveError) {
      console.error("Failed to record live analysis error", {
        consultId,
        ...describeError(saveError),
      });
    }
  }
}

function readThroughMessageIndex(metrics: unknown): number {
  if (metrics && typeof metrics === "object" && "throughMessageIndex" in metrics) {
    const value = (metrics as { throughMessageIndex?: unknown }).throughMessageIndex;
    if (typeof value === "number") return value;
  }
  return -1;
}

function formatLiveRun(run: typeof analysisRun.$inferSelect) {
  const output = run.output as StoredLiveSuccessOutput;
  return {
    facts: output.facts,
    redFlags: output.redFlags,
    traceId: run.langfuseTraceId,
    throughMessageIndex: readThroughMessageIndex(run.metrics),
    models: run.models,
    promptVersions: run.promptVersions,
    createdAt: run.createdAt,
  };
}

async function queryLatestLiveRun(db: Db, consultId: string, onlySuccessful = false) {
  const conditions = [eq(analysisRun.consultId, consultId), eq(analysisRun.mode, "live")];
  if (onlySuccessful) {
    conditions.push(sql`${analysisRun.output} ->> 'error' is null`);
  }
  const [row] = await db
    .select()
    .from(analysisRun)
    .where(and(...conditions))
    .orderBy(desc(throughMessageIndexExpr), desc(analysisRun.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * Returns the consult's latest successful live analysis plus `liveAnalysisError` when the
 * most recent live run (by highest `throughMessageIndex`, then `createdAt`) failed.
 */
export async function loadLiveAnalysisState(db: Db, consultId: string) {
  const latest = await queryLatestLiveRun(db, consultId);
  if (!latest) {
    return { latestLiveAnalysis: null, liveAnalysisError: null };
  }

  const output = latest.output as StoredLiveOutput;
  if ("error" in output && typeof output.error === "string") {
    const lastSuccess = await queryLatestLiveRun(db, consultId, true);
    return {
      latestLiveAnalysis: lastSuccess ? formatLiveRun(lastSuccess) : null,
      liveAnalysisError: {
        error: output.error,
        throughMessageIndex: readThroughMessageIndex(latest.metrics),
      } satisfies LiveAnalysisErrorRecord,
    };
  }

  return {
    latestLiveAnalysis: formatLiveRun(latest),
    liveAnalysisError: null,
  };
}
