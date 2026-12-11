import { zValidator } from "@hono/zod-validator";
import { schema, type Db } from "@rekam/db";
import { findSeededDemoCase, seededDemoCases } from "@rekam/evals/seeded-demo";
import {
  createAiClient,
  withPipelineTrace,
  type AiClient,
  type McpToolCaller,
  type ModelConfig,
} from "@rekam/pipeline";
import { MockLanguageModelV4 } from "ai/test";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  generateDraftNote,
  loadLatestDraftNote,
  type DraftNoteDonePayload,
  type DraftNoteOutput,
  type DraftNoteResult,
  type DraftNoteStreamErrorCode,
  type DraftNoteStreamEvent,
  type NoteLanguage,
  type SerializedDraftNote,
  type SoapNotePartial,
} from "./draft-note.ts";
import type { Bindings } from "./env.ts";
import { describeError } from "./errors.ts";
import type { ReviewScore, ScoreRecorder } from "./langfuse-scores.ts";
import { loadLiveAnalysisState, runLiveAnalysisInBackground } from "./live-analysis.ts";
import {
  icdSearchQuerySchema,
  recordReviewAction,
  reviewActionBodySchema,
  searchFktpIcd10,
  signDraftNote,
  signNoteBodySchema,
  type FinalNoteContent,
  type ReviewActionBody,
  type SerializedReviewAction,
  type SoapSectionKey,
} from "./review-signoff.ts";
import { createSeededConsult } from "./seeded-consult.ts";
import { appendMessage, loadTranscript } from "./transcript.ts";

const debugMockModel = new MockLanguageModelV4({
  doGenerate: {
    content: [{ type: "text", text: "ok" }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: {
      inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
    warnings: [],
  },
});

const nowResultSchema = z.object({ rows: z.array(z.object({ now: z.string() })) });

const appendMessageSchema = z.object({
  role: z.enum(schema.messageRole.enumValues),
  text: z.string().refine((text) => text.trim().length > 0, "Message text is empty."),
});

/** Pipeline mode, which picks the model config: cheap for live, stronger for final. */
export type AnalysisMode = "live" | "final";

/** Everything the routes need from outside. The Workers entry point builds the real ones. */
export interface AppDeps {
  db: Db;
  /** The AI client for a pipeline mode, and the model id it uses for each stage. */
  ai: (mode: AnalysisMode) => { client: AiClient; models: ModelConfig };
  /** The medical MCP tools, used by final mode and FKTP ICD-10 search. */
  mcpClient: () => Promise<McpToolCaller>;
  /** Best-effort Langfuse score recorder for doctor review actions and sign-off. */
  recordScore?: ScoreRecorder;
}

function scheduleBackground(
  c: { executionCtx: { waitUntil(promise: Promise<unknown>): void } },
  work: Promise<unknown>,
) {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    // Tests or non-Worker runtimes without an ExecutionContext still run the work.
    void work;
  }
}

/** Read `deps.db` inside handlers, not up front: the real one is built on first use. */
export function createApp(deps: AppDeps) {
  return new Hono<{ Bindings: Bindings }>()
    .use("/api/*", async (c, next) => cors({ origin: c.env.CORS_ORIGIN })(c, next))
    .get("/api/health", (c) => c.json({ ok: true, service: "rekam-api" }))
    .get("/api/health/db", async (c) => {
      const result = nowResultSchema.parse(await deps.db.execute(sql`select now()::text as now`));
      return c.json({ ok: true, now: result.rows[0]?.now });
    })
    .get("/api/seeded-cases", (c) => c.json({ cases: seededDemoCases }))
    .get("/api/icd10/search", zValidator("query", icdSearchQuerySchema), async (c) => {
      const { q, limit } = c.req.valid("query");
      const candidates = await searchFktpIcd10(await deps.mcpClient(), q, limit);
      return c.json({ candidates });
    })
    .post(
      "/api/consults",
      zValidator("json", z.object({ seededCaseId: z.string().optional() })),
      async (c) => {
        const { seededCaseId } = c.req.valid("json");
        if (seededCaseId === undefined) {
          const [row] = await deps.db.insert(schema.consult).values({}).returning();
          return c.json(row, 201);
        }
        // Only demo-marked tuning and golden cases; benchmark cases are never bundled.
        const seeded = findSeededDemoCase(seededCaseId);
        if (!seeded) return c.json({ error: "unknown_seeded_case" }, 400);
        return c.json(await createSeededConsult(deps.db, seeded), 201);
      },
    )
    .get("/api/consults/:id", zValidator("param", z.object({ id: z.uuid() })), async (c) => {
      const { id } = c.req.valid("param");
      const row = await deps.db.query.consult.findFirst({ where: eq(schema.consult.id, id) });
      if (!row) return c.json({ error: "not_found" }, 404);
      const [transcript, liveState, latestDraftNote] = await Promise.all([
        loadTranscript(deps.db, id),
        loadLiveAnalysisState(deps.db, id),
        loadLatestDraftNote(deps.db, id),
      ]);
      return c.json({
        ...row,
        transcript,
        latestLiveAnalysis: liveState.latestLiveAnalysis,
        liveAnalysisError: liveState.liveAnalysisError,
        latestDraftNote,
      });
    })
    .post(
      "/api/consults/:id/messages",
      zValidator("param", z.object({ id: z.uuid() })),
      zValidator("json", appendMessageSchema),
      async (c) => {
        const { id } = c.req.valid("param");
        const message = await appendMessage(deps.db, id, c.req.valid("json"));
        if (message?.role === "patient") {
          scheduleBackground(c, runLiveAnalysisInBackground(deps, id, message.index));
          return c.json({ message, analysisPending: true }, 201);
        }
        if (message) return c.json({ message, analysisPending: false }, 201);

        // Nothing saved: say why.
        const consult = await deps.db.query.consult.findFirst({
          columns: { status: true },
          where: eq(schema.consult.id, id),
        });
        return consult
          ? c.json({ error: "consult_signed" }, 409)
          : c.json({ error: "not_found" }, 404);
      },
    )
    .post(
      "/api/consults/:id/notes",
      zValidator("param", z.object({ id: z.uuid() })),
      zValidator(
        "json",
        z.object({ language: z.enum(schema.noteLanguage.enumValues).default("id") }),
      ),
      async (c) => {
        const { id } = c.req.valid("param");
        const { language } = c.req.valid("json");
        const consult = await deps.db.query.consult.findFirst({
          columns: { status: true },
          where: eq(schema.consult.id, id),
        });
        if (!consult) return c.json({ error: "not_found" }, 404);
        if (consult.status === "signed") return c.json({ error: "consult_signed" }, 409);

        const transcript = (await loadTranscript(deps.db, id)).map(({ index, role, text }) => ({
          index,
          role,
          text,
        }));
        if (transcript.length === 0) return c.json({ error: "empty_transcript" }, 400);

        return streamSSE(c, async (stream) => {
          const writeEvent = (frame: DraftNoteStreamEvent) =>
            stream.writeSSE({ event: frame.event, data: JSON.stringify(frame.data) });

          let writeChain = Promise.resolve();
          const onSoapPartial = (partial: SoapNotePartial) => {
            writeChain = writeChain
              .then(() => writeEvent({ event: "soap_partial", data: partial }))
              .catch(() => {});
          };

          let result: DraftNoteResult;
          try {
            result = await generateDraftNote(deps, {
              consultId: id,
              transcript,
              language,
              onSoapPartial,
            });
          } catch (error) {
            console.error("Note generation failed", { consultId: id, ...describeError(error) });
            await writeChain;
            await writeEvent({ event: "error", data: { error: "note_generation_failed" } });
            return;
          }

          await writeChain;
          if (result.status === "consult_signed") {
            await writeEvent({ event: "error", data: { error: "consult_signed" } });
            return;
          }
          const { note, output, traceId } = result;
          await writeEvent({ event: "done", data: { note, output, traceId } });
        });
      },
    )
    .post(
      "/api/consults/:id/notes/:noteId/review",
      zValidator("param", z.object({ id: z.uuid(), noteId: z.uuid() })),
      zValidator("json", reviewActionBodySchema),
      async (c) => {
        const { id, noteId } = c.req.valid("param");
        const result = await recordReviewAction(deps.db, id, noteId, c.req.valid("json"));
        if (result.status === "not_found") return c.json({ error: "not_found" }, 404);
        if (result.status === "consult_signed") return c.json({ error: "consult_signed" }, 409);
        if (result.score && deps.recordScore) {
          scheduleBackground(c, deps.recordScore(result.score));
        }
        return c.json({ action: result.action }, 201);
      },
    )
    .post(
      "/api/consults/:id/notes/:noteId/sign",
      zValidator("param", z.object({ id: z.uuid(), noteId: z.uuid() })),
      zValidator("json", signNoteBodySchema),
      async (c) => {
        const { id, noteId } = c.req.valid("param");
        const { finalContent } = c.req.valid("json");
        const result = await signDraftNote(deps.db, id, noteId, finalContent);
        if (result.status === "not_found") return c.json({ error: "not_found" }, 404);
        if (result.status === "consult_signed") return c.json({ error: "consult_signed" }, 409);
        if (result.status === "incomplete_review") {
          return c.json({ error: "incomplete_review", unreviewed: result.unreviewed }, 400);
        }
        if (result.score && deps.recordScore) {
          scheduleBackground(c, deps.recordScore(result.score));
        }
        return c.json({ note: result.note }, 200);
      },
    )
    .post("/api/debug/trace", async (c) => {
      if (c.env.ENABLE_DEBUG_ROUTES !== "true") {
        return c.json({ error: "not_found" }, 404);
      }
      const consultId = `debug-${crypto.randomUUID()}`;
      const ai = createAiClient(() => debugMockModel);
      const traceId = await withPipelineTrace(
        {
          consultId,
          mode: "live",
          models: { factExtraction: "mock:debug" },
          promptVersions: ["debug@v1"],
        },
        async (id) => {
          await ai.generate({ stage: "factExtraction", prompt: "Workers tracing check." });
          return id;
        },
      );
      return c.json({ traceId });
    });
}

/** Typed client contract for the web app (hono/client). */
export type AppType = ReturnType<typeof createApp>;

export type {
  DraftNoteDonePayload,
  DraftNoteOutput,
  DraftNoteStreamErrorCode,
  DraftNoteStreamEvent,
  FinalNoteContent,
  NoteLanguage,
  ReviewActionBody,
  ReviewScore,
  SerializedDraftNote,
  SerializedReviewAction,
  SoapNotePartial,
  SoapSectionKey,
};
