import { schema, type Db } from "@rekam/db";
import { searchIcd10OutputSchema, type IcdSearchCandidate } from "@rekam/mcp-medical";
import type { McpToolCaller } from "@rekam/pipeline";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { ReviewScore } from "./langfuse-scores.ts";

const { analysisRun, consult, note, reviewAction } = schema;

export const SOAP_SECTION_KEYS = ["subjective", "objective", "assessment", "plan"] as const;
export type SoapSectionKey = (typeof SOAP_SECTION_KEYS)[number];

export const reviewActionBodySchema = z
  .object({
    target: z.enum(schema.reviewTarget.enumValues),
    targetKey: z.string().trim().min(1),
    action: z.enum(schema.reviewActionKind.enumValues),
    before: z.unknown().optional(),
    after: z.unknown().optional(),
    reason: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === "dismiss" && (!data.reason || data.reason.length === 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "A dismissal reason is required.",
      });
    }
    if (data.action === "edit" && data.after === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["after"],
        message: "Edited content is required in `after`.",
      });
    }
  });

export type ReviewActionBody = z.infer<typeof reviewActionBodySchema>;

export const finalIcdCodeSchema = z.object({
  code: z.string().trim().min(1),
  description: z.string().trim().min(1),
  role: z.enum(["primary", "secondary"]),
});

export const finalNoteContentSchema = z.object({
  soap: z.object({
    subjective: z.string(),
    objective: z.string(),
    assessment: z.string(),
    plan: z.string(),
  }),
  icdCodes: z.array(finalIcdCodeSchema),
  dismissedAlerts: z
    .array(
      z.object({
        key: z.string().min(1),
        reason: z.string().min(1),
      }),
    )
    .default([]),
});

export type FinalNoteContent = z.infer<typeof finalNoteContentSchema>;

export const signNoteBodySchema = z.object({
  finalContent: finalNoteContentSchema,
});

export const icdSearchQuerySchema = z.object({
  q: z.string().trim().min(1),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});

export interface SerializedReviewAction {
  id: string;
  noteId: string;
  target: (typeof schema.reviewTarget.enumValues)[number];
  targetKey: string;
  action: (typeof schema.reviewActionKind.enumValues)[number];
  before: unknown;
  after: unknown;
  reason: string | null;
  createdAt: string;
}

export function serializeReviewAction(
  row: typeof reviewAction.$inferSelect,
): SerializedReviewAction {
  return {
    id: row.id,
    noteId: row.noteId,
    target: row.target,
    targetKey: row.targetKey,
    action: row.action,
    before: row.before,
    after: row.after,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function loadNoteReviewActions(
  db: Db,
  noteId: string,
): Promise<SerializedReviewAction[]> {
  const rows = await db
    .select()
    .from(reviewAction)
    .where(eq(reviewAction.noteId, noteId))
    .orderBy(asc(reviewAction.createdAt));
  return rows.map(serializeReviewAction);
}

const aiDraftIcdSchema = z.object({
  icd: z
    .object({
      suggestions: z.array(z.object({ code: z.string() })).default([]),
    })
    .optional(),
});

/** Returns every required SOAP section or AI ICD suggestion that still lacks a review action. */
export function findUnreviewedItems(
  aiDraft: unknown,
  actions: readonly Pick<typeof reviewAction.$inferSelect, "target" | "targetKey">[],
): string[] {
  const reviewedSoap = new Set(
    actions.filter((a) => a.target === "soap_section").map((a) => a.targetKey),
  );
  const reviewedIcd = new Set(
    actions.filter((a) => a.target === "icd_code").map((a) => a.targetKey),
  );

  const missing: string[] = [];
  for (const section of SOAP_SECTION_KEYS) {
    if (!reviewedSoap.has(section)) missing.push(`soap_section:${section}`);
  }

  const parsed = aiDraftIcdSchema.safeParse(aiDraft);
  const suggestions = parsed.success ? (parsed.data.icd?.suggestions ?? []) : [];
  for (const suggestion of suggestions) {
    if (!reviewedIcd.has(suggestion.code)) missing.push(`icd_code:${suggestion.code}`);
  }
  return missing;
}

export type RecordReviewResult =
  | { status: "not_found" }
  | { status: "consult_signed" }
  | { status: "created"; action: SerializedReviewAction; score: ReviewScore | null };

export async function recordReviewAction(
  db: Db,
  consultId: string,
  noteId: string,
  input: ReviewActionBody,
): Promise<RecordReviewResult> {
  const [target] = await db
    .select({
      noteId: note.id,
      noteStatus: note.status,
      consultStatus: consult.status,
      traceId: analysisRun.langfuseTraceId,
    })
    .from(note)
    .innerJoin(consult, eq(note.consultId, consult.id))
    .innerJoin(analysisRun, eq(note.analysisRunId, analysisRun.id))
    .where(and(eq(note.id, noteId), eq(note.consultId, consultId)))
    .limit(1);

  if (!target) return { status: "not_found" };
  if (target.consultStatus === "signed" || target.noteStatus === "signed") {
    return { status: "consult_signed" };
  }

  const [saved] = await db
    .insert(reviewAction)
    .values({
      noteId,
      target: input.target,
      targetKey: input.targetKey,
      action: input.action,
      before: input.before ?? null,
      after: input.after ?? null,
      reason: input.reason ?? null,
    })
    .returning();

  const score: ReviewScore | null = target.traceId
    ? {
        traceId: target.traceId,
        name: `review.${input.target}`,
        value: input.action,
        dataType: "CATEGORICAL",
        comment: `${input.targetKey}${input.reason ? `: ${input.reason}` : ""}`,
      }
    : null;

  return { status: "created", action: serializeReviewAction(saved!), score };
}

export type SignNoteResult =
  | { status: "not_found" }
  | { status: "consult_signed" }
  | { status: "incomplete_review"; unreviewed: string[] }
  | {
      status: "signed";
      note: Omit<typeof note.$inferSelect, "signedAt"> & { signedAt: string };
      score: ReviewScore | null;
    };

export async function signDraftNote(
  db: Db,
  consultId: string,
  noteId: string,
  finalContent: FinalNoteContent,
  signer = "dr. Demo",
): Promise<SignNoteResult> {
  const [target] = await db
    .select({
      noteId: note.id,
      noteStatus: note.status,
      aiDraft: note.aiDraft,
      consultStatus: consult.status,
      traceId: analysisRun.langfuseTraceId,
    })
    .from(note)
    .innerJoin(consult, eq(note.consultId, consult.id))
    .innerJoin(analysisRun, eq(note.analysisRunId, analysisRun.id))
    .where(and(eq(note.id, noteId), eq(note.consultId, consultId)))
    .limit(1);

  if (!target) return { status: "not_found" };
  if (target.consultStatus === "signed" || target.noteStatus === "signed") {
    return { status: "consult_signed" };
  }

  const actions = await db
    .select({ target: reviewAction.target, targetKey: reviewAction.targetKey })
    .from(reviewAction)
    .where(eq(reviewAction.noteId, noteId));

  const unreviewed = findUnreviewedItems(target.aiDraft, actions);
  if (unreviewed.length > 0) {
    return { status: "incomplete_review", unreviewed };
  }

  // Atomically lock and sign both the consult and the note in one CTE statement.
  const finalJson = sql`${JSON.stringify(finalContent)}::jsonb`;
  const signedConsult = db.$with("signed_consult").as(
    db
      .update(consult)
      .set({ status: "signed" })
      .where(and(eq(consult.id, consultId), sql`${consult.status} <> 'signed'`))
      .returning({ id: consult.id }),
  );

  const [signedNote] = await db
    .with(signedConsult)
    .update(note)
    .set({
      status: "signed",
      finalContent: finalJson,
      signedAt: sql`now()`,
      signer,
    })
    .where(
      and(
        eq(note.id, noteId),
        eq(note.consultId, consultId),
        sql`exists (select 1 from ${signedConsult})`,
      ),
    )
    .returning();

  if (!signedNote) return { status: "consult_signed" };

  const score: ReviewScore | null = target.traceId
    ? {
        traceId: target.traceId,
        name: "review.sign_off",
        value: 1,
        dataType: "NUMERIC",
        comment: `Signed by ${signer}`,
      }
    : null;

  return {
    status: "signed",
    note: {
      ...signedNote,
      signedAt: signedNote.signedAt ? signedNote.signedAt.toISOString() : new Date().toISOString(),
    },
    score,
  };
}

const mcpToolResultSchema = z.object({
  structuredContent: z.unknown().optional(),
  content: z
    .array(
      z.object({
        type: z.string(),
        text: z.string().optional(),
      }),
    )
    .optional(),
});

/** Searches the 144 FKTP ICD-10 diagnoses via the MCP `search_icd10` tool. */
export async function searchFktpIcd10(
  mcpClient: McpToolCaller,
  query: string,
  limit = 10,
): Promise<IcdSearchCandidate[]> {
  const raw = await mcpClient.callTool({
    name: "search_icd10",
    arguments: { query, limit },
  });
  const parsedTool = mcpToolResultSchema.parse(raw);
  if (parsedTool.structuredContent !== undefined) {
    return searchIcd10OutputSchema.parse(parsedTool.structuredContent).candidates;
  }
  const textPart = parsedTool.content?.find((c) => c.type === "text" && typeof c.text === "string");
  if (!textPart?.text) return [];
  return searchIcd10OutputSchema.parse(JSON.parse(textPart.text)).candidates;
}
