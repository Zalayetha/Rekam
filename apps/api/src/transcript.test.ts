import { schema } from "@rekam/db";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestApp, testEnv } from "./testing/test-app.ts";

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

interface SavedMessage {
  index: number;
  role: "patient" | "doctor";
  text: string;
}

describe("consult transcript", () => {
  let app: TestApp["app"];
  let db: TestApp["db"];
  beforeAll(async () => {
    ({ app, db } = await createTestApp());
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

  const newConsult = async () => {
    const res = await post("/api/consults", {});
    return ((await res.json()) as { id: string }).id;
  };

  const append = (consultId: string, role: string, text: string) =>
    post(`/api/consults/${consultId}/messages`, { role, text });

  const readTranscript = async (consultId: string) => {
    const res = await app.request(`/api/consults/${consultId}`, {}, testEnv);
    return ((await res.json()) as { transcript: SavedMessage[] }).transcript;
  };

  it("numbers appended messages 0, 1, 2 and returns each saved message", async () => {
    const id = await newConsult();

    const replies = [
      await append(id, "patient", "Dok, ulu hati saya perih sudah 2 minggu"),
      await append(id, "doctor", "Ada rasa asam di mulut?"),
      await append(id, "patient", "Iya, sering malam hari"),
    ];

    expect(replies.map((r) => r.status)).toEqual([201, 201, 201]);
    const saved = await Promise.all(
      replies.map(async (r) => ((await r.json()) as { message: SavedMessage }).message),
    );
    expect(saved).toMatchObject([
      { index: 0, role: "patient", text: "Dok, ulu hati saya perih sudah 2 minggu" },
      { index: 1, role: "doctor", text: "Ada rasa asam di mulut?" },
      { index: 2, role: "patient", text: "Iya, sering malam hari" },
    ]);
  });

  it("returns the transcript in index order when the consult is read", async () => {
    const id = await newConsult();
    await append(id, "patient", "Anak saya panas 3 hari");
    await append(id, "doctor", "Ada kejang?");

    expect(await readTranscript(id)).toMatchObject([
      { index: 0, role: "patient", text: "Anak saya panas 3 hari" },
      { index: 1, role: "doctor", text: "Ada kejang?" },
    ]);
  });

  it("keeps each consult's transcript separate, each numbered from 0", async () => {
    const consultA = await newConsult();
    const consultB = await newConsult();
    await append(consultA, "patient", "Pasien A: batuk pilek");
    await append(consultB, "patient", "Pasien B: nyeri pinggang");
    await append(consultA, "doctor", "Sudah berapa hari, Pak?");

    expect(await readTranscript(consultA)).toMatchObject([
      { index: 0, text: "Pasien A: batuk pilek" },
      { index: 1, text: "Sudah berapa hari, Pak?" },
    ]);
    expect(await readTranscript(consultB)).toMatchObject([
      { index: 0, text: "Pasien B: nyeri pinggang" },
    ]);
  });

  it.each([
    ["empty text", { role: "patient", text: "" }],
    ["whitespace-only text", { role: "patient", text: "   \n " }],
    ["an unknown role", { role: "nurse", text: "Halo" }],
    ["missing text", { role: "patient" }],
  ])("rejects a message with %s and saves nothing", async (_case, body) => {
    const id = await newConsult();
    const res = await post(`/api/consults/${id}/messages`, body);
    expect(res.status).toBe(400);
    expect(await readTranscript(id)).toEqual([]);
  });

  it("returns 404 when appending to a consult that does not exist", async () => {
    const res = await append("00000000-0000-4000-8000-000000000000", "patient", "Halo dok");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("refuses new messages once the consult is signed", async () => {
    const id = await newConsult();
    await append(id, "patient", "Sudah sembuh dok");
    // No sign-off route yet (later ticket), so sign it directly.
    await db.update(schema.consult).set({ status: "signed" }).where(eq(schema.consult.id, id));

    const res = await append(id, "patient", "Eh, satu lagi dok");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "consult_signed" });
    expect(await readTranscript(id)).toMatchObject([{ index: 0, text: "Sudah sembuh dok" }]);
  });

  it("gives messages sent at the same moment distinct indices and loses none", async () => {
    const id = await newConsult();
    const texts = ["satu", "dua", "tiga", "empat", "lima"];

    const replies = await Promise.all(texts.map((text) => append(id, "patient", text)));

    expect(replies.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const transcript = await readTranscript(id);
    expect(transcript.map((m) => m.index)).toEqual([0, 1, 2, 3, 4]);
    expect(transcript.map((m) => m.text).toSorted()).toEqual(texts.toSorted());
  });
});
