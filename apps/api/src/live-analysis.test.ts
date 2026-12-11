import type { FactExtractionOutput, RedFlagDetectorOutput } from "@rekam/prompts";
import type { PipelineStage } from "@rekam/pipeline";
import { schema } from "@rekam/db";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { failingModel, jsonModel, promptTextSeenBy } from "./testing/mock-models.ts";
import { createTestApp, TEST_MODEL_ID, testEnv } from "./testing/test-app.ts";

const headacheFacts: FactExtractionOutput = {
  patient: { ageYears: 30, ageMonths: null, sex: "male", isPregnant: null, gestationalWeeks: null },
  vitals: {
    tempC: null,
    bpSystolic: null,
    bpDiastolic: null,
    heartRate: null,
    respiratoryRate: null,
    spo2: null,
    weightKg: null,
  },
  facts: [
    {
      category: "symptom",
      clinicalTerm: "Nyeri kepala",
      details: "2 hari, seperti diikat",
      status: "present",
      evidence: [{ from: 0, to: 0 }],
    },
  ],
};

const aiRedFlags: RedFlagDetectorOutput = {
  redFlags: [
    {
      title: "Nyeri kepala hebat mendadak",
      severity: "urgent",
      population: "adult",
      reason: "Pasien menyebut nyeri kepala terberat seumur hidup.",
      suggestedAction: "Sarankan pemeriksaan langsung hari ini.",
      guideline: "Headache red flags",
      evidence: [{ from: 0, to: 0 }],
    },
  ],
};

type Model = Exclude<LanguageModel, string>;

/** Live mode calls fact extraction then the red-flag detector; each gets its own mock. */
function liveModels(facts: Model, redFlags: Model) {
  return (stage: PipelineStage) => {
    if (stage === "factExtraction") return facts;
    if (stage === "redFlagDetector") return redFlags;
    throw new Error(`Live mode should not call ${stage}`);
  };
}

interface LiveAnalysis {
  facts: FactExtractionOutput;
  redFlags: { title: string; source: string }[];
  traceId: string;
}

interface LiveAnalysisError {
  error: string;
  throughMessageIndex: number;
}

async function setup(models: (stage: PipelineStage) => Model) {
  const { app, db } = await createTestApp({ models });
  const pending: Promise<unknown>[] = [];
  const executionCtx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {},
    props: {},
  };
  const flush = async (): Promise<void> => {
    const batch = pending.splice(0, pending.length);
    if (batch.length === 0) return;
    await Promise.all(batch);
    if (pending.length > 0) await flush();
  };
  const post = (path: string, body: unknown) =>
    app.request(
      path,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      testEnv,
      executionCtx,
    );
  const newConsult = async () =>
    ((await (await post("/api/consults", {})).json()) as { id: string }).id;
  const append = (id: string, role: string, text: string) =>
    post(`/api/consults/${id}/messages`, { role, text });
  const read = async (id: string) =>
    (await (await app.request(`/api/consults/${id}`, {}, testEnv)).json()) as {
      transcript: { index: number; text: string }[];
      latestLiveAnalysis:
        | (LiveAnalysis & {
            throughMessageIndex: number;
            models: Record<string, string>;
            promptVersions: string[];
          })
        | null;
      liveAnalysisError: LiveAnalysisError | null;
    };
  return { newConsult, append, read, flush, db };
}

// Each test builds a fresh PGlite database and runs the live pipeline; alongside the
// draft-note tests that is slower than vitest's 5 s default on a loaded machine.
describe("live analysis", { timeout: 20_000 }, () => {
  it("returns the saved patient message immediately without waiting for live analysis", async () => {
    let releaseFacts: (() => void) | undefined;
    const gatedFacts = new MockLanguageModelV4({
      doGenerate: async () => {
        await new Promise<void>((resolve) => {
          releaseFacts = resolve;
        });
        return jsonModel(headacheFacts).doGenerate({ prompt: [] } as never);
      },
    });
    const { newConsult, append, read, flush } = await setup(
      liveModels(gatedFacts, jsonModel(aiRedFlags)),
    );
    const id = await newConsult();

    const res = await append(
      id,
      "patient",
      "Dok, kepala saya pusing 2 hari, terberat seumur hidup",
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      message: { index: number };
      analysisPending: boolean;
    };
    expect(body.message.index).toBe(0);
    expect(body.analysisPending).toBe(true);
    // Analysis hasn't finished yet because the model is still gated.
    expect((await read(id)).latestLiveAnalysis).toBeNull();

    releaseFacts?.();
    await flush();

    const consult = await read(id);
    expect(consult.liveAnalysisError).toBeNull();
    expect(consult.latestLiveAnalysis).toMatchObject({
      throughMessageIndex: 0,
      facts: { facts: [{ clinicalTerm: "Nyeri kepala" }] },
      redFlags: [{ title: "Nyeri kepala hebat mendadak", source: "ai" }],
    });
    expect(consult.latestLiveAnalysis?.traceId).toMatch(/^[0-9a-f]{32}$/);
  });

  it("returns the latest live analysis when the consult is read, with how it was produced", async () => {
    const { newConsult, append, read, flush } = await setup(
      liveModels(jsonModel(headacheFacts), jsonModel({ redFlags: [] })),
    );
    const id = await newConsult();
    expect((await read(id)).latestLiveAnalysis).toBeNull();

    await append(id, "patient", "Kepala saya pusing 2 hari");
    await flush();

    const consult = await read(id);
    expect(consult.liveAnalysisError).toBeNull();
    expect(consult.latestLiveAnalysis).toMatchObject({
      traceId: expect.stringMatching(/^[0-9a-f]{32}$/),
      throughMessageIndex: 0,
      facts: { facts: [{ clinicalTerm: "Nyeri kepala" }] },
      redFlags: [],
      models: { factExtraction: TEST_MODEL_ID, redFlagDetector: TEST_MODEL_ID },
      promptVersions: expect.arrayContaining([expect.stringMatching(/^fact-extractor@/)]),
    });
  });

  it("saves doctor messages without running analysis", async () => {
    const facts = jsonModel(headacheFacts);
    const redFlags = jsonModel({ redFlags: [] });
    const { newConsult, append, read, flush } = await setup(liveModels(facts, redFlags));
    const id = await newConsult();

    const res = await append(id, "doctor", "Selamat pagi, ada keluhan apa?");
    await flush();

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      message: { index: 0, role: "doctor" },
      analysisPending: false,
    });
    expect(facts.doGenerateCalls).toHaveLength(0);
    expect(redFlags.doGenerateCalls).toHaveLength(0);
    expect((await read(id)).latestLiveAnalysis).toBeNull();
  });

  it("analyses the whole transcript, so earlier messages and corrections are seen", async () => {
    const facts = jsonModel(headacheFacts);
    const { newConsult, append, flush } = await setup(
      liveModels(facts, jsonModel({ redFlags: [] })),
    );
    const id = await newConsult();

    await append(id, "patient", "Demam 3 hari dok");
    await flush();
    await append(id, "doctor", "Sudah diukur suhunya?");
    await append(id, "patient", "Eh salah dok, demamnya 5 hari");
    await flush();

    const lastCall = JSON.stringify(facts.doGenerateCalls.at(-1)?.prompt);
    expect(lastCall).toContain("Demam 3 hari dok");
    expect(lastCall).toContain("Sudah diukur suhunya?");
    expect(lastCall).toContain("Eh salah dok, demamnya 5 hari");
  });

  it("only ever shows the model the transcript of the consult being analysed", async () => {
    const facts = jsonModel(headacheFacts);
    const { newConsult, append, flush } = await setup(
      liveModels(facts, jsonModel({ redFlags: [] })),
    );
    const consultA = await newConsult();
    const consultB = await newConsult();
    await append(consultB, "patient", "Pasien B: alergi penisilin");
    await flush();
    facts.doGenerateCalls.length = 0;

    await append(consultA, "patient", "Pasien A: batuk pilek");
    await flush();

    const seen = promptTextSeenBy(facts);
    expect(seen).toContain("Pasien A: batuk pilek");
    expect(seen).not.toContain("Pasien B");
  });

  it("keeps the message and surfaces liveAnalysisError when background analysis fails", async () => {
    const { newConsult, append, read, flush } = await setup(
      liveModels(failingModel(), jsonModel({ redFlags: [] })),
    );
    const id = await newConsult();

    const res = await append(id, "patient", "Dok, anak saya kejang");
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      message: { index: 0, text: "Dok, anak saya kejang" },
      analysisPending: true,
    });
    await flush();

    const consult = await read(id);
    expect(consult.transcript).toMatchObject([{ index: 0, text: "Dok, anak saya kejang" }]);
    expect(consult.latestLiveAnalysis).toBeNull();
    expect(consult.liveAnalysisError).toEqual({
      error: "live_analysis_failed",
      throughMessageIndex: 0,
    });
  });

  it("keeps prior facts when a later live run fails, then clears the error on the next success", async () => {
    let callCount = 0;
    const flakyFacts = new MockLanguageModelV4({
      doGenerate: async () => {
        callCount += 1;
        if (callCount === 2) throw new Error("Transient gateway error");
        return jsonModel(headacheFacts).doGenerate({ prompt: [] } as never);
      },
    });
    const { newConsult, append, read, flush } = await setup(
      liveModels(flakyFacts, jsonModel({ redFlags: [] })),
    );
    const id = await newConsult();

    await append(id, "patient", "Kepala saya pusing 2 hari");
    await flush();
    expect((await read(id)).latestLiveAnalysis?.throughMessageIndex).toBe(0);
    expect((await read(id)).liveAnalysisError).toBeNull();

    await append(id, "patient", "Mual juga dok");
    await flush();
    const afterFailure = await read(id);
    expect(afterFailure.latestLiveAnalysis?.throughMessageIndex).toBe(0);
    expect(afterFailure.liveAnalysisError).toEqual({
      error: "live_analysis_failed",
      throughMessageIndex: 1,
    });

    await append(id, "patient", "Tidak demam dok");
    await flush();
    const afterRecovery = await read(id);
    expect(afterRecovery.latestLiveAnalysis?.throughMessageIndex).toBe(2);
    expect(afterRecovery.liveAnalysisError).toBeNull();
  });

  it("does not save a live analysis for a consult signed while the models ran", async () => {
    let signConsult: (() => Promise<void>) | undefined;
    const factsSignedMidRun = new MockLanguageModelV4({
      doGenerate: async () => {
        await signConsult?.();
        return jsonModel(headacheFacts).doGenerate({ prompt: [] } as never);
      },
    });
    const { newConsult, append, read, flush, db } = await setup(
      liveModels(factsSignedMidRun, jsonModel({ redFlags: [] })),
    );
    const id = await newConsult();
    // No sign-off route yet (later ticket), so sign it directly.
    signConsult = async () => {
      await db.update(schema.consult).set({ status: "signed" }).where(eq(schema.consult.id, id));
    };

    const res = await append(id, "patient", "Kepala saya pusing");
    await flush();

    expect(res.status).toBe(201);
    expect((await read(id)).latestLiveAnalysis).toBeNull();
  });

  it("never treats a run without a recorded message index as the latest", async () => {
    const { newConsult, append, read, flush, db } = await setup(
      liveModels(jsonModel(headacheFacts), jsonModel({ redFlags: [] })),
    );
    const id = await newConsult();
    // A run written by something else, without metrics.
    await db.insert(schema.analysisRun).values({
      consultId: id,
      mode: "live",
      models: {},
      promptVersions: [],
      langfuseTraceId: "stale",
      output: { facts: null, redFlags: [] },
      metrics: null,
    });

    await append(id, "patient", "Kepala saya pusing 2 hari");
    await flush();

    const latest = (await read(id)).latestLiveAnalysis;
    expect(latest?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(latest?.throughMessageIndex).toBe(0);
  });
});
