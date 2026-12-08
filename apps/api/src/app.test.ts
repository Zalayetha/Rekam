import { describe, expect, it } from "vitest";
import { app } from "./app.ts";

const env = { CORS_ORIGIN: "http://localhost:5173" };

describe("api", () => {
  it("reports health", async () => {
    const res = await app.request("/api/health", {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "rekam-api" });
  });
});
