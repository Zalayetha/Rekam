import { zValidator } from "@hono/zod-validator";
import { schema, type Db } from "@rekam/db";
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
import { z } from "zod";
import type { Bindings } from "./env.ts";
import { loadLatestLiveAnalysis, runLiveAnalysis } from "./live-analysis.ts";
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

/** An error's name and message, without request bodies or model output. */
function describeError(error: unknown) {
  return error instanceof Error
    ? { name: error.name, message: error.message.slice(0, 300) }
    : { name: "UnknownError", message: String(error).slice(0, 300) };
}

/** Pipeline mode, which picks the model config: cheap for live, stronger for final. */
export type AnalysisMode = "live" | "final";

/** Everything the routes need from outside. The Workers entry point builds the real ones. */
export interface AppDeps {
  db: Db;
  /** The AI client for a pipeline mode, and the model id it uses for each stage. */
  ai: (mode: AnalysisMode) => { client: AiClient; models: ModelConfig };
  /** The medical MCP tools, used by final mode. */
  mcpClient: () => Promise<McpToolCaller>;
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
    .post(
      "/api/consults",
      zValidator("json", z.object({ seededCaseId: z.string().optional() })),
      async (c) => {
        const { seededCaseId } = c.req.valid("json");
        const [row] = await deps.db.insert(schema.consult).values({ seededCaseId }).returning();
        return c.json(row, 201);
      },
    )
    .get("/api/consults/:id", zValidator("param", z.object({ id: z.uuid() })), async (c) => {
      const { id } = c.req.valid("param");
      const row = await deps.db.query.consult.findFirst({ where: eq(schema.consult.id, id) });
      if (!row) return c.json({ error: "not_found" }, 404);
      const [transcript, latestLiveAnalysis] = await Promise.all([
        loadTranscript(deps.db, id),
        loadLatestLiveAnalysis(deps.db, id),
      ]);
      return c.json({ ...row, transcript, latestLiveAnalysis });
    })
    .post(
      "/api/consults/:id/messages",
      zValidator("param", z.object({ id: z.uuid() })),
      zValidator("json", appendMessageSchema),
      async (c) => {
        const { id } = c.req.valid("param");
        const message = await appendMessage(deps.db, id, c.req.valid("json"));
        if (message?.role === "patient") {
          try {
            return c.json({ message, analysis: await runLiveAnalysis(deps, id) }, 201);
          } catch (error) {
            // The message is saved either way; the copilot panel just isn't updated.
            // Name and message only: AI SDK errors carry the prompt, which is patient text.
            console.error("Live analysis failed", { consultId: id, ...describeError(error) });
            return c.json({ message, analysis: null, analysisError: "live_analysis_failed" }, 201);
          }
        }
        if (message) return c.json({ message }, 201);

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
