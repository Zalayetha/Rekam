import { schema } from "@rekam/db";
import { createInProcessClient } from "@rekam/mcp-medical";
import type { PipelineStage } from "@rekam/pipeline";
import type {
  EvidenceVerifierOutput,
  FactExtractionOutput,
  IcdCoderOutput,
  SoapNoteOutput,
} from "@rekam/prompts";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { failingModel, jsonModel, promptTextSeenBy } from "./testing/mock-models.ts";
import { createTestApp, TEST_MODEL_ID, testEnv } from "./testing/test-app.ts";

const dengueMessages = [
  ["patient", "Dok saya demam 4 hari suhu 39.1"],
  ["doctor", "Ada nyeri perut atau perdarahan?"],
  ["patient", "Nyeri ulu hati dan gusi berdarah dok."],
] as const;

const dengueFacts: FactExtractionOutput = {
  patient: {
    ageYears: 27,
    ageMonths: null,
    sex: "female",
    isPregnant: false,
    gestationalWeeks: null,
  },
  vitals: {
    tempC: 39.1,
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
      clinicalTerm: "Demam tinggi",
      details: "4 hari",
      status: "present",
      evidence: [{ from: 0, to: 0 }],
    },
    {
      category: "symptom",
      clinicalTerm: "Perdarahan gusi",
      details: "saat sikat gigi",
      status: "present",
      evidence: [{ from: 2, to: 2 }],
    },
  ],
};

const soap: SoapNoteOutput = {
  subjective: [{ text: "Pasien demam tinggi 4 hari.", evidence: [{ from: 0, to: 0 }] }],
  objective: [],
  objectiveExamPerformed: false,
  objectiveDisclaimer: "Tidak dilakukan pemeriksaan fisik langsung (telekonsultasi teks).",
  assessment: [{ text: "Suspek demam berdarah dengue.", evidence: [{ from: 0, to: 2 }] }],
  plan: [{ text: "Arahkan pasien segera ke IGD.", evidence: [{ from: 2, to: 2 }] }],
};

const icd: IcdCoderOutput = {
  suggestions: [
    {
      code: "A91",
      description: "Dengue haemorrhagic fever",
      rank: 1,
      role: "primary",
      reason: "Demam 4 hari dengan perdarahan gusi.",
      evidence: [{ from: 0, to: 2 }],
    },
  ],
  abstainReason: null,
};

const verifier: EvidenceVerifierOutput = {
  verdicts: [
    { id: "soap:subjective:0", verdict: "supported", reason: null },
    { id: "soap:assessment:0", verdict: "supported", reason: null },
    { id: "soap:plan:0", verdict: "supported", reason: null },
    { id: "icd:0", verdict: "supported", reason: null },
    { id: "fact:0", verdict: "supported", reason: null },
    { id: "fact:1", verdict: "supported", reason: null },
  ],
};

type Model = Exclude<LanguageModel, string>;

/** One mock per pipeline stage. Live-mode stages share them, in case appends run live mode. */
function finalModels(overrides: Partial<Record<PipelineStage, Model>> = {}) {
  const models: Record<PipelineStage, Model> = {
    factExtraction: jsonModel(dengueFacts),
    soapWriter: jsonModel(soap),
    icdCoder: jsonModel(icd),
    redFlagDetector: jsonModel({ redFlags: [] }),
    evidenceVerifier: jsonModel(verifier),
    ...overrides,
  };
  return (stage: PipelineStage) => models[stage];
}

interface DraftNoteResponse {
  note: { id: string; status: string; analysisRunId: string };
  output: { soap: SoapNoteOutput; icd: { suggestions: { code: string }[] } };
  traceId: string;
}

interface LatestDraftNote {
  id: string;
  status: string;
  analysisRunId: string;
  language: string;
  traceId: string;
  models: Record<string, string>;
  aiDraft: DraftNoteResponse["output"];
}

// Each test builds a fresh PGlite database and runs the whole final pipeline, which
// is slow on a loaded machine, so this file gets more than vitest's 5 s default.
describe("draft note", { timeout: 20_000 }, () => {
  let mcp: Awaited<ReturnType<typeof createInProcessClient>>;
  beforeAll(async () => {
    mcp = await createInProcessClient();
    // Warm the ICD search index once, so the first test doesn't pay for it.
    await mcp.callTool({ name: "search_icd10", arguments: { query: "demam", limit: 1 } });
  });
  afterAll(async () => {
    await mcp.close();
  });

  async function setup(models = finalModels()) {
    const { app, db } = await createTestApp({ models, mcp });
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
    const newConsult = async (
      messages: readonly (readonly [string, string])[] = dengueMessages,
    ) => {
      const id = ((await (await post("/api/consults", {})).json()) as { id: string }).id;
      for (const [role, text] of messages)
        await post(`/api/consults/${id}/messages`, { role, text });
      return id;
    };
    const generate = (id: string, body: unknown = {}) => post(`/api/consults/${id}/notes`, body);
    const latestDraft = async (id: string) =>
      (
        (await (await app.request(`/api/consults/${id}`, {}, testEnv)).json()) as {
          latestDraftNote: LatestDraftNote | null;
        }
      ).latestDraftNote;
    return { db, post, newConsult, generate, latestDraft };
  }

  it("returns a draft note with the SOAP draft, ICD suggestions and trace id", async () => {
    const { newConsult, generate } = await setup();
    const id = await newConsult();

    const res = await generate(id);

    expect(res.status).toBe(201);
    const body = (await res.json()) as DraftNoteResponse;
    expect(body.note.status).toBe("draft");
    expect(body.output.soap.assessment).toMatchObject([{ text: "Suspek demam berdarah dengue." }]);
    expect(body.output.icd.suggestions.map((s) => s.code)).toEqual(["A91"]);
    expect(body.traceId).toMatch(/^[0-9a-f]{32}$/);
  });

  it("saves the draft linked to its analysis run and returns it when the consult is read", async () => {
    const { newConsult, generate, latestDraft } = await setup();
    const id = await newConsult();
    expect(await latestDraft(id)).toBeNull();

    const body = (await (await generate(id)).json()) as DraftNoteResponse;

    expect(await latestDraft(id)).toMatchObject({
      id: body.note.id,
      status: "draft",
      analysisRunId: body.note.analysisRunId,
      traceId: body.traceId,
      language: "id",
      models: { soapWriter: TEST_MODEL_ID },
      aiDraft: { icd: { suggestions: [{ code: "A91" }] } },
    });
  });

  it("records English when the doctor asks for it", async () => {
    const { newConsult, generate, latestDraft } = await setup();
    const id = await newConsult();

    expect((await generate(id, { language: "en" })).status).toBe(201);

    expect(await latestDraft(id)).toMatchObject({ language: "en" });
  });

  it("makes a new draft from the whole transcript after more messages arrive", async () => {
    const facts = jsonModel(dengueFacts);
    const { post, newConsult, generate, latestDraft } = await setup(
      finalModels({ factExtraction: facts }),
    );
    const id = await newConsult();
    const first = (await (await generate(id)).json()) as DraftNoteResponse;

    await post(`/api/consults/${id}/messages`, {
      role: "patient",
      text: "Sekarang mimisan juga dok",
    });
    facts.doGenerateCalls.length = 0;
    const second = (await (await generate(id)).json()) as DraftNoteResponse;

    expect(second.note.id).not.toBe(first.note.id);
    expect((await latestDraft(id))?.id).toBe(second.note.id);
    expect(promptTextSeenBy(facts)).toContain("Sekarang mimisan juga dok");
  });

  it("only shows the models the transcript of the consult the note is for", async () => {
    const facts = jsonModel(dengueFacts);
    const { newConsult, generate } = await setup(finalModels({ factExtraction: facts }));
    await newConsult([["patient", "Pasien B: alergi penisilin"]]);
    const consultA = await newConsult();
    facts.doGenerateCalls.length = 0;

    await generate(consultA);

    const seen = promptTextSeenBy(facts);
    expect(seen).toContain("gusi berdarah");
    expect(seen).not.toContain("Pasien B");
  });

  it("refuses a note for a consult with no messages", async () => {
    const { newConsult, generate, latestDraft } = await setup();
    const id = await newConsult([]);

    const res = await generate(id);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "empty_transcript" });
    expect(await latestDraft(id)).toBeNull();
  });

  it("refuses a note for a signed consult", async () => {
    const { db, newConsult, generate } = await setup();
    const id = await newConsult();
    // No sign-off route yet (later ticket), so sign it directly.
    await db.update(schema.consult).set({ status: "signed" }).where(eq(schema.consult.id, id));

    const res = await generate(id);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "consult_signed" });
  });

  it("returns 404 for a consult that does not exist", async () => {
    const { generate } = await setup();
    const res = await generate("00000000-0000-4000-8000-000000000000");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("rejects an unknown output language", async () => {
    const { newConsult, generate } = await setup();
    const id = await newConsult();
    expect((await generate(id, { language: "fr" })).status).toBe(400);
  });

  it("reports a failed generation and saves no draft", async () => {
    const { newConsult, generate, latestDraft } = await setup(
      finalModels({ soapWriter: failingModel() }),
    );
    const id = await newConsult();

    const res = await generate(id);

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "note_generation_failed" });
    expect(await latestDraft(id)).toBeNull();
  });

  it("saves no draft when the consult is signed while the models run", async () => {
    let signConsult = async () => {};
    const soapSignedMidRun = new MockLanguageModelV4({
      doGenerate: async () => {
        await signConsult();
        return jsonModel(soap).doGenerate({ prompt: [] } as never);
      },
    });
    const { db, newConsult, generate, latestDraft } = await setup(
      finalModels({ soapWriter: soapSignedMidRun }),
    );
    const id = await newConsult();
    signConsult = async () => {
      await db.update(schema.consult).set({ status: "signed" }).where(eq(schema.consult.id, id));
    };

    const res = await generate(id);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "consult_signed" });
    expect(await latestDraft(id)).toBeNull();
  });

  it("keeps the draft built from the most messages as latest, even if it finished first", async () => {
    let releaseFirst = () => {};
    let soapCalls = 0;
    const soapFirstCallWaits = new MockLanguageModelV4({
      doGenerate: async () => {
        soapCalls += 1;
        if (soapCalls === 1) await new Promise<void>((resolve) => (releaseFirst = resolve));
        return jsonModel(soap).doGenerate({ prompt: [] } as never);
      },
    });
    const { post, newConsult, generate, latestDraft } = await setup(
      finalModels({ soapWriter: soapFirstCallWaits }),
    );
    const id = await newConsult();

    const older = generate(id); // reads messages 0..2, then waits in the SOAP writer
    await vi.waitFor(() => expect(soapCalls).toBe(1));
    await post(`/api/consults/${id}/messages`, {
      role: "patient",
      text: "Sekarang mimisan juga dok",
    });
    const newer = (await (await generate(id)).json()) as DraftNoteResponse;
    releaseFirst();
    await older;

    expect((await latestDraft(id))?.id).toBe(newer.note.id);
  });

  it("logs a failed generation without the model's output or patient text", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { newConsult, generate } = await setup(
      // Valid JSON that fails the SOAP schema: the AI SDK error message quotes it.
      finalModels({ soapWriter: jsonModel({ subjective: "Pasien demam tinggi 4 hari" }) }),
    );
    const id = await newConsult();

    expect((await generate(id)).status).toBe(502);

    const logged = JSON.stringify(errors.mock.calls);
    errors.mockRestore();
    expect(logged).toContain("Note generation failed");
    expect(logged).not.toContain("Pasien demam");
    expect(logged).not.toContain("gusi berdarah");
  });
});
