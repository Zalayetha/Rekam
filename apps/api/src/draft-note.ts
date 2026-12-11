import { schema, type Db } from "@rekam/db";
import {
  runFinalPipeline,
  type FinalPipelineResult,
  type ModelConfig,
  type Transcript,
} from "@rekam/pipeline";
import type { SoapNoteOutput } from "@rekam/prompts";
import type { DeepPartial } from "ai";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import type { AppDeps } from "./app.ts";
import { loadNoteReviewActions } from "./review-signoff.ts";

const { analysisRun, consult, note } = schema;

export type NoteLanguage = (typeof schema.noteLanguage.enumValues)[number];

export type SoapNotePartial = DeepPartial<SoapNoteOutput>;

export type DraftNoteOutput = Omit<FinalPipelineResult, "metadata">;

export type SerializedDraftNote = Omit<typeof note.$inferSelect, "signedAt"> & {
  signedAt: string | null;
};

export interface DraftNoteDonePayload {
  note: SerializedDraftNote;
  output: DraftNoteOutput;
  traceId: string;
}

export type DraftNoteStreamErrorCode = "note_generation_failed" | "consult_signed";

export type DraftNoteStreamEvent =
  | { event: "soap_partial"; data: SoapNotePartial }
  | { event: "done"; data: DraftNoteDonePayload }
  | { event: "error"; data: { error: DraftNoteStreamErrorCode } };

export type DraftNoteResult =
  | { status: "consult_signed" }
  | {
      status: "created";
      note: SerializedDraftNote;
      output: DraftNoteOutput;
      traceId: string;
    };

export interface GenerateDraftNoteInput {
  consultId: string;
  transcript: Transcript;
  language: NoteLanguage;
  /** Called with each partial SOAP object as the SOAP writer streams. */
  onSoapPartial?: (partial: SoapNotePartial) => void;
}

/**
 * Runs final mode on the consult's transcript, then saves the analysis run and a draft
 * note pointing at it. Pipeline errors are thrown.
 */
export async function generateDraftNote(
  deps: AppDeps,
  input: GenerateDraftNoteInput,
): Promise<DraftNoteResult> {
  const { consultId, transcript, language, onSoapPartial } = input;
  const { client, models } = deps.ai("final");
  const result = await runFinalPipeline({
    consultId,
    transcript,
    ai: client,
    models,
    language,
    mcpClient: await deps.mcpClient(),
    onSoapPartial,
  });
  const { metadata, ...output } = result;

  const saved = await saveDraft(deps.db, {
    consultId,
    language,
    models,
    output,
    metadata,
    throughMessageIndex: transcript.at(-1)!.index,
  });
  if (!saved) return { status: "consult_signed" };
  return {
    status: "created",
    note: { ...saved, signedAt: saved.signedAt ? saved.signedAt.toISOString() : null },
    output,
    traceId: metadata.traceId,
  };
}

const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;

/**
 * Saves the analysis run and its draft note in one statement, and only if the consult
 * isn't signed: the models take seconds, and a sign-off can land meanwhile.
 * Returns the note, or undefined when nothing was saved.
 */
async function saveDraft(
  db: Db,
  run: {
    consultId: string;
    language: NoteLanguage;
    models: ModelConfig;
    output: Omit<FinalPipelineResult, "metadata">;
    metadata: FinalPipelineResult["metadata"];
    throughMessageIndex: number;
  },
) {
  const { traceId, promptVersions, stageLatenciesMs, totalLatencyMs } = run.metadata;

  const savedRun = db.$with("saved_run").as(
    db
      .insert(analysisRun)
      .select(
        db
          .select({
            id: sql`gen_random_uuid()`.as("id"),
            consultId: consult.id,
            mode: sql`'final'::analysis_mode`.as("mode"),
            language: sql`${run.language}::note_language`.as("language"),
            models: json(run.models).as("models"),
            promptVersions: json(promptVersions).as("prompt_versions"),
            langfuseTraceId: sql`${traceId}`.as("langfuse_trace_id"),
            output: json(run.output).as("output"),
            metrics: json({
              throughMessageIndex: run.throughMessageIndex,
              stageLatenciesMs,
              totalLatencyMs,
            }).as("metrics"),
            createdAt: sql`now()`.as("created_at"),
          })
          .from(consult)
          .where(and(eq(consult.id, run.consultId), ne(consult.status, "signed")))
          // Waits for a sign-off in progress, then rechecks the status.
          .for("update"),
      )
      .returning({ id: analysisRun.id, consultId: analysisRun.consultId }),
  );

  const [saved] = await db
    .with(savedRun)
    .insert(note)
    .select(
      db
        .select({
          id: sql`gen_random_uuid()`.as("id"),
          consultId: savedRun.consultId,
          analysisRunId: savedRun.id,
          aiDraft: json(run.output).as("ai_draft"),
          finalContent: sql`null::jsonb`.as("final_content"),
          status: sql`'draft'::note_status`.as("status"),
          signedAt: sql`null::timestamptz`.as("signed_at"),
          signer: sql`null::text`.as("signer"),
        })
        .from(savedRun),
    )
    .returning();
  return saved;
}

/**
 * The consult's signed note (if signed) or its draft note built from the most messages,
 * with how it was produced and any recorded review actions, or null.
 */
export async function loadLatestDraftNote(db: Db, consultId: string) {
  const [row] = await db
    .select({
      id: note.id,
      status: note.status,
      analysisRunId: note.analysisRunId,
      aiDraft: note.aiDraft,
      finalContent: note.finalContent,
      signedAt: note.signedAt,
      signer: note.signer,
      language: analysisRun.language,
      traceId: analysisRun.langfuseTraceId,
      models: analysisRun.models,
      promptVersions: analysisRun.promptVersions,
      createdAt: analysisRun.createdAt,
    })
    .from(note)
    .innerJoin(analysisRun, eq(note.analysisRunId, analysisRun.id))
    .where(eq(note.consultId, consultId))
    // Signed note always wins; otherwise most of the transcript first.
    .orderBy(
      desc(sql`case when ${note.status} = 'signed' then 1 else 0 end`),
      desc(sql`coalesce((${analysisRun.metrics} ->> 'throughMessageIndex')::int, -1)`),
      desc(analysisRun.createdAt),
    )
    .limit(1);
  if (!row) return null;
  const reviewActions = await loadNoteReviewActions(db, row.id);
  return {
    ...row,
    signedAt: row.signedAt ? row.signedAt.toISOString() : null,
    reviewActions,
  };
}
