import { createInProcessClient } from "@rekam/mcp-medical";
import type { PipelineStage } from "@rekam/pipeline";
import type {
  EvidenceVerifierOutput,
  FactExtractionOutput,
  IcdCoderOutput,
  SoapNoteOutput,
} from "@rekam/prompts";
import type { LanguageModel } from "ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ReviewScore } from "./langfuse-scores.ts";
import { jsonModel } from "./testing/mock-models.ts";
import { createTestApp, testEnv } from "./testing/test-app.ts";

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
  ],
};

const soap: SoapNoteOutput = {
  subjective: [{ text: "Pasien demam tinggi 4 hari.", evidence: [{ from: 0, to: 0 }] }],
  objective: [],
  objectiveExamPerformed: false,
  objectiveDisclaimer: "Tidak dilakukan pemeriksaan fisik langsung (telekonsultasi teks).",
  assessment: [{ text: "Suspek demam berdarah dengue.", evidence: [{ from: 0, to: 0 }] }],
  plan: [{ text: "Arahkan pasien segera ke IGD.", evidence: [{ from: 0, to: 0 }] }],
};

const icd: IcdCoderOutput = {
  suggestions: [
    {
      code: "A91",
      description: "Dengue haemorrhagic fever",
      rank: 1,
      role: "primary",
      reason: "Demam tinggi 4 hari.",
      evidence: [{ from: 0, to: 0 }],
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
  ],
};

type Model = Exclude<LanguageModel, string>;

function mockModels() {
  const models: Record<PipelineStage, Model> = {
    factExtraction: jsonModel(dengueFacts),
    soapWriter: jsonModel(soap),
    icdCoder: jsonModel(icd),
    redFlagDetector: jsonModel({ redFlags: [] }),
    evidenceVerifier: jsonModel(verifier),
  };
  return (stage: PipelineStage) => models[stage];
}

async function readDone(res: Response) {
  const text = await res.text();
  for (const block of text.split(/\r?\n\r?\n/)) {
    const lines = block.trim().split(/\r?\n/);
    const event = lines
      .find((l) => l.startsWith("event:"))
      ?.slice(6)
      .trim();
    const data = lines
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("\n");
    if (event === "done") {
      return JSON.parse(data) as {
        note: { id: string; status: string };
        traceId: string;
      };
    }
  }
  throw new Error("Expected done SSE frame");
}

describe("review actions, sign-off, and ICD search", { timeout: 20_000 }, () => {
  let mcp: Awaited<ReturnType<typeof createInProcessClient>>;
  beforeAll(async () => {
    mcp = await createInProcessClient();
    await mcp.callTool({ name: "search_icd10", arguments: { query: "demam", limit: 1 } });
  });
  afterAll(async () => {
    await mcp.close();
  });

  async function setup() {
    const scores: ReviewScore[] = [];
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
    const { app } = await createTestApp({
      models: mockModels(),
      mcp,
      recordScore: async (score) => {
        scores.push(score);
      },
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
        executionCtx,
      );
    const get = (path: string) => app.request(path, {}, testEnv, executionCtx);

    const createDraftConsult = async () => {
      const consultId = ((await (await post("/api/consults", {})).json()) as { id: string }).id;
      await post(`/api/consults/${consultId}/messages`, {
        role: "patient",
        text: "Dok saya demam 4 hari suhu 39.1",
      });
      await flush();
      const done = await readDone(await post(`/api/consults/${consultId}/notes`, {}));
      return { consultId, noteId: done.note.id, traceId: done.traceId };
    };

    return { post, get, flush, scores, createDraftConsult };
  }

  it("records a review action, returns it on consult read, and sends a Langfuse score", async () => {
    const { post, get, flush, scores, createDraftConsult } = await setup();
    const { consultId, noteId, traceId } = await createDraftConsult();

    const res = await post(`/api/consults/${consultId}/notes/${noteId}/review`, {
      target: "soap_section",
      targetKey: "subjective",
      action: "edit",
      before: "Pasien demam tinggi 4 hari.",
      after: "Pasien mengeluh demam tinggi sejak 4 hari lalu (39,1°C).",
    });

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      action: { id: string; target: string; targetKey: string; action: string; after: unknown };
    };
    expect(body.action).toMatchObject({
      target: "soap_section",
      targetKey: "subjective",
      action: "edit",
      after: "Pasien mengeluh demam tinggi sejak 4 hari lalu (39,1°C).",
    });

    await flush();
    expect(scores).toContainEqual(
      expect.objectContaining({
        traceId,
        name: "review.soap_section",
        value: "edit",
      }),
    );

    const consult = (await (await get(`/api/consults/${consultId}`)).json()) as {
      latestDraftNote: { reviewActions: { targetKey: string; action: string }[] } | null;
    };
    expect(consult.latestDraftNote?.reviewActions).toMatchObject([
      { targetKey: "subjective", action: "edit" },
    ]);
  });

  it("rejects dismissing a red flag without a reason and accepts one with a reason", async () => {
    const { post, createDraftConsult } = await setup();
    const { consultId, noteId } = await createDraftConsult();

    const missingReason = await post(`/api/consults/${consultId}/notes/${noteId}/review`, {
      target: "alert",
      targetKey: "rule:dengue_warning_signs",
      action: "dismiss",
    });
    expect(missingReason.status).toBe(400);

    const withReason = await post(`/api/consults/${consultId}/notes/${noteId}/review`, {
      target: "alert",
      targetKey: "rule:dengue_warning_signs",
      action: "dismiss",
      reason: "Pasien sudah di IGD bersama keluarga.",
    });
    expect(withReason.status).toBe(201);
  });

  it("blocks sign-off until every SOAP section and AI ICD suggestion is reviewed", async () => {
    const { post, createDraftConsult } = await setup();
    const { consultId, noteId } = await createDraftConsult();

    await post(`/api/consults/${consultId}/notes/${noteId}/review`, {
      target: "soap_section",
      targetKey: "subjective",
      action: "accept",
    });

    const res = await post(`/api/consults/${consultId}/notes/${noteId}/sign`, {
      finalContent: {
        soap: {
          subjective: "Pasien demam tinggi 4 hari.",
          objective: "",
          assessment: "Suspek DBD.",
          plan: "Arahkan ke IGD.",
        },
        icdCodes: [{ code: "A91", description: "Dengue haemorrhagic fever", role: "primary" }],
      },
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "incomplete_review",
      unreviewed: [
        "soap_section:objective",
        "soap_section:assessment",
        "soap_section:plan",
        "icd_code:A91",
      ],
    });
  });

  it("signs a fully reviewed draft atomically, locks consult & note, and scores sign-off", async () => {
    const { post, get, flush, scores, createDraftConsult } = await setup();
    const { consultId, noteId, traceId } = await createDraftConsult();

    await Promise.all(
      ["subjective", "objective", "assessment", "plan"].map((section) =>
        post(`/api/consults/${consultId}/notes/${noteId}/review`, {
          target: "soap_section",
          targetKey: section,
          action: "accept",
        }),
      ),
    );
    await post(`/api/consults/${consultId}/notes/${noteId}/review`, {
      target: "icd_code",
      targetKey: "A91",
      action: "accept",
    });

    const finalContent = {
      soap: {
        subjective: "Pasien demam tinggi 4 hari.",
        objective: "Tidak dilakukan pemeriksaan fisik langsung.",
        assessment: "Suspek demam berdarah dengue.",
        plan: "Arahkan pasien segera ke IGD.",
      },
      icdCodes: [
        { code: "A91", description: "Dengue haemorrhagic fever", role: "primary" as const },
      ],
      dismissedAlerts: [],
    };

    const signRes = await post(`/api/consults/${consultId}/notes/${noteId}/sign`, { finalContent });
    expect(signRes.status).toBe(200);
    const signedBody = (await signRes.json()) as {
      note: { status: string; signer: string; signedAt: string; finalContent: unknown };
    };
    expect(signedBody.note).toMatchObject({
      status: "signed",
      signer: "dr. Demo",
      finalContent,
    });
    expect(signedBody.note.signedAt).toBeTruthy();

    await flush();
    expect(scores).toContainEqual(
      expect.objectContaining({
        traceId,
        name: "review.sign_off",
        value: 1,
      }),
    );

    // Consult and note are now read-only.
    const consult = (await (await get(`/api/consults/${consultId}`)).json()) as {
      status: string;
      latestDraftNote: { status: string; signer: string; finalContent: unknown } | null;
    };
    expect(consult.status).toBe("signed");
    expect(consult.latestDraftNote).toMatchObject({
      status: "signed",
      signer: "dr. Demo",
      finalContent,
    });

    const reviewAfterSign = await post(`/api/consults/${consultId}/notes/${noteId}/review`, {
      target: "soap_section",
      targetKey: "plan",
      action: "edit",
      after: "Coba ubah setelah tanda tangan.",
    });
    expect(reviewAfterSign.status).toBe(409);

    const signAgain = await post(`/api/consults/${consultId}/notes/${noteId}/sign`, {
      finalContent,
    });
    expect(signAgain.status).toBe(409);
  });

  it("searches FKTP ICD-10 diagnoses via GET /api/icd10/search", async () => {
    const { get } = await setup();

    const emptyRes = await get("/api/icd10/search?q=");
    expect(emptyRes.status).toBe(400);

    const res = await get("/api/icd10/search?q=demam%20berdarah&limit=5");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      candidates: { code: string; description: string; indonesianName: string }[];
    };
    expect(body.candidates.length).toBeGreaterThan(0);
    expect(body.candidates.some((c) => c.code === "A91" || c.code === "A90")).toBe(true);
  });
});
