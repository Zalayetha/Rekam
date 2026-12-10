import { beforeAll, describe, expect, it } from "vitest";
import { createTestApp, testEnv } from "./testing/test-app.ts";

type App = Awaited<ReturnType<typeof createTestApp>>["app"];

describe("consults", () => {
  let app: App;
  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  const post = (path: string, body: unknown) =>
    app.request(
      path,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      testEnv,
    );

  it("creates an empty active consult and reads it back", async () => {
    const created = await post("/api/consults", {});
    expect(created.status).toBe(201);
    const consult = (await created.json()) as { id: string; status: string; seededCaseId: unknown };
    expect(consult.status).toBe("active");
    expect(consult.seededCaseId).toBeNull();

    const read = await app.request(`/api/consults/${consult.id}`, {}, testEnv);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ id: consult.id, status: "active" });
  });

  it("returns 404 for a consult that does not exist", async () => {
    const res = await app.request(
      "/api/consults/00000000-0000-4000-8000-000000000000",
      {},
      testEnv,
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("returns 400 for a consult id that is not a UUID", async () => {
    const res = await app.request("/api/consults/not-a-uuid", {}, testEnv);
    expect(res.status).toBe(400);
  });
});
