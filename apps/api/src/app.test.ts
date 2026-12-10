import { beforeAll, describe, expect, it } from "vitest";
import { createTestApp, testEnv as env } from "./testing/test-app.ts";

type App = Awaited<ReturnType<typeof createTestApp>>["app"];

describe("api", () => {
  let app: App;
  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  it("reports health", async () => {
    const res = await app.request("/api/health", {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "rekam-api" });
  });

  it("reports database health with the database's current time", async () => {
    const res = await app.request("/api/health/db", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; now: string };
    expect(body.ok).toBe(true);
    expect(body.now).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  });

  it.each([undefined, "", "false"])(
    "returns 404 for /api/debug/trace when ENABLE_DEBUG_ROUTES is %j",
    async (flag) => {
      const res = await app.request(
        "/api/debug/trace",
        { method: "POST" },
        { ...env, ENABLE_DEBUG_ROUTES: flag },
      );
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    },
  );

  it("runs a traced mock AI call and returns a traceId when ENABLE_DEBUG_ROUTES is true", async () => {
    const res = await app.request(
      "/api/debug/trace",
      { method: "POST" },
      { ...env, ENABLE_DEBUG_ROUTES: "true" },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { traceId: string };
    expect(body.traceId).toMatch(/^[0-9a-f]{32}$/);
  });
});
