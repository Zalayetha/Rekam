import { zValidator } from "@hono/zod-validator";
import { createDb, schema } from "@rekam/db";
import { createAiClient, withPipelineTrace } from "@rekam/pipeline";
import { MockLanguageModelV4 } from "ai/test";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import type { Bindings } from "./env.ts";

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

export const app = new Hono<{ Bindings: Bindings }>()
  .use("/api/*", async (c, next) => cors({ origin: c.env.CORS_ORIGIN })(c, next))
  .get("/api/health", (c) => c.json({ ok: true, service: "rekam-api" }))
  .get("/api/health/db", async (c) => {
    const db = createDb(c.env.DATABASE_URL);
    const result = await db.execute<{ now: string }>(sql`select now() as now`);
    return c.json({ ok: true, now: result.rows[0]?.now });
  })
  .post(
    "/api/consults",
    zValidator("json", z.object({ seededCaseId: z.string().optional() })),
    async (c) => {
      const db = createDb(c.env.DATABASE_URL);
      const { seededCaseId } = c.req.valid("json");
      const [row] = await db.insert(schema.consult).values({ seededCaseId }).returning();
      return c.json(row, 201);
    },
  )
  .get("/api/consults/:id", zValidator("param", z.object({ id: z.uuid() })), async (c) => {
    const db = createDb(c.env.DATABASE_URL);
    const { id } = c.req.valid("param");
    const row = await db.query.consult.findFirst({ where: eq(schema.consult.id, id) });
    return row ? c.json(row) : c.json({ error: "not_found" }, 404);
  })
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

/** Typed client contract for the web app (hono/client). */
export type AppType = typeof app;
