import { seededDemoCases } from "@rekam/evals/seeded-demo";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestApp, testEnv } from "./testing/test-app.ts";

type App = Awaited<ReturnType<typeof createTestApp>>["app"];

interface ConsultView {
  id: string;
  seededCaseId: string | null;
  transcript: { index: number; role: string; text: string }[];
}

describe("seeded consults", () => {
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
  const read = async (id: string) =>
    (await (await app.request(`/api/consults/${id}`, {}, testEnv)).json()) as ConsultView;

  const seeded = seededDemoCases[0]!;

  it("lists the seeded demo cases without benchmark cases", async () => {
    const res = await app.request("/api/seeded-cases", {}, testEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { cases: { id: string; title: string }[] };
    expect(body.cases.length).toBeGreaterThan(0);
    expect(body.cases.some((c) => c.id === seeded.id)).toBe(true);
    expect(body.cases.every((c) => !c.id.startsWith("benchmark-"))).toBe(true);
  });

  it("copies the seeded case's transcript in as messages 0..n with roles and text", async () => {
    const res = await post("/api/consults", { seededCaseId: seeded.id });

    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const consult = await read(id);
    expect(consult.seededCaseId).toBe(seeded.id);
    expect(consult.transcript.map(({ index, role, text }) => ({ index, role, text }))).toEqual(
      seeded.transcript,
    );
  });

  it("continues numbering new messages after the copied transcript", async () => {
    const { id } = (await (await post("/api/consults", { seededCaseId: seeded.id })).json()) as {
      id: string;
    };

    const res = await post(`/api/consults/${id}/messages`, {
      role: "doctor",
      text: "Ada keluhan lain?",
    });

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ message: { index: seeded.transcript.length } });
  });

  it("gives every seeded consult its own copy", async () => {
    const first = (await (await post("/api/consults", { seededCaseId: seeded.id })).json()) as {
      id: string;
    };
    const second = (await (await post("/api/consults", { seededCaseId: seeded.id })).json()) as {
      id: string;
    };
    await post(`/api/consults/${first.id}/messages`, {
      role: "doctor",
      text: "Hanya di konsul pertama",
    });

    expect((await read(second.id)).transcript).toHaveLength(seeded.transcript.length);
  });

  it.each([
    ["an unknown case id", "no-such-case"],
    ["a benchmark case id", "benchmark-01-minimized-dengue-shock"],
  ])("rejects %s and creates no consult", async (_label, seededCaseId) => {
    const res = await post("/api/consults", { seededCaseId });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "unknown_seeded_case" });
  });

  it("still creates an empty consult when no seeded case is given", async () => {
    const { id } = (await (await post("/api/consults", {})).json()) as { id: string };
    const consult = await read(id);
    expect(consult.seededCaseId).toBeNull();
    expect(consult.transcript).toEqual([]);
  });
});
