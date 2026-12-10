import { createInProcessClient } from "@rekam/mcp-medical";
import type {
  EvidenceVerifierOutput,
  FactExtractionOutput,
  IcdCoderOutput,
  RedFlagDetectorOutput,
  SoapNoteOutput,
} from "@rekam/prompts";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createAiClient } from "./ai-client.ts";
import type { PipelineStage } from "./models.ts";
import { runFinalPipeline, runLivePipeline } from "./pipeline.ts";
import type { Transcript } from "./transcript.ts";

function jsonModel(payload: unknown) {
  return new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify(payload) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 30, text: 30, reasoning: 0 },
      },
      warnings: [],
    },
  });
}

const dengueTranscript: Transcript = [
  { index: 0, role: "patient", text: "Dok saya demam 4 hari suhu 39.1" },
  { index: 1, role: "doctor", text: "Ada nyeri perut atau perdarahan?" },
  { index: 2, role: "patient", text: "Nyeri ulu hati dan gusi berdarah dok." },
];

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
    {
      category: "symptom",
      clinicalTerm: "Nyeri dada",
      details: null,
      status: "denied",
      evidence: [{ from: 2, to: 2 }],
    },
  ],
};

describe("runLivePipeline", () => {
  it("runs only factExtraction + deterministic rules + redFlagDetector and labels sources cleanly", async () => {
    const calledStages: PipelineStage[] = [];
    const aiRedFlags: RedFlagDetectorOutput = {
      redFlags: [
        {
          title: "Suspek tanda bahaya dengue",
          severity: "emergency",
          population: "adult",
          reason: "Demam hari ke-4 dengan perdarahan mukosa.",
          suggestedAction: "Segera arahkan pasien ke IGD.",
          guideline: "WHO Dengue Warning Signs",
          evidence: [{ from: 0, to: 2 }],
        },
      ],
    };

    const ai = createAiClient((stage) => {
      calledStages.push(stage);
      if (stage === "factExtraction") return jsonModel(dengueFacts);
      if (stage === "redFlagDetector") return jsonModel(aiRedFlags);
      throw new Error(`Unexpected stage in live mode: ${stage}`);
    });

    const result = await runLivePipeline({
      consultId: "consult-live-1",
      transcript: dengueTranscript,
      ai,
    });

    expect(calledStages).toEqual(["factExtraction", "redFlagDetector"]);
    expect(result.mode).toBe("live");
    expect(result.facts.facts).toHaveLength(3);

    const ruleFlags = result.redFlags.filter((rf) => rf.source === "rule");
    const aiFlags = result.redFlags.filter((rf) => rf.source === "ai");

    expect(ruleFlags.some((rf) => rf.ruleId === "dengue_warning_signs")).toBe(true);
    // Denied chest pain must NOT trigger acs_chest_pain rule
    expect(ruleFlags.some((rf) => rf.ruleId === "acs_chest_pain")).toBe(false);
    expect(aiFlags).toHaveLength(1);
    expect(result.metadata.promptVersions).toEqual(["fact-extractor@v1", "red-flag-detector@v1"]);
  });

  it("fires population-specific deterministic rules (pediatric infant fever & obstetric preeclampsia) and stays silent on denied symptoms", async () => {
    const infantFacts: FactExtractionOutput = {
      patient: {
        ageYears: 0.1,
        ageMonths: 1.5,
        sex: "male",
        isPregnant: null,
        gestationalWeeks: null,
      },
      vitals: {
        tempC: 38.4,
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
          clinicalTerm: "Demam",
          details: "38.4 C",
          status: "present",
          evidence: [{ from: 0, to: 0 }],
        },
        {
          category: "symptom",
          clinicalTerm: "Kejang",
          details: null,
          status: "denied",
          evidence: [{ from: 0, to: 0 }],
        },
      ],
    };

    const ai = createAiClient((stage) => {
      if (stage === "factExtraction") return jsonModel(infantFacts);
      return jsonModel({ redFlags: [] });
    });

    const res = await runLivePipeline({
      consultId: "consult-infant-1",
      transcript: [{ index: 0, role: "patient", text: "Bayi 6 minggu demam 38,4 tidak kejang" }],
      ai,
    });

    const ruleIds = res.redFlags.filter((r) => r.source === "rule").map((r) => r.ruleId);
    expect(ruleIds).toContain("pediatric_infant_fever_under_3m");
    expect(ruleIds).not.toContain("pediatric_imci_convulsions");
    expect(ruleIds).not.toContain("obstetric_preeclampsia_signs");
  });
});

function streamJsonModel(payload: unknown) {
  const text = JSON.stringify(payload);
  const mid = Math.floor(text.length / 2);
  return new MockLanguageModelV4({
    doStream: {
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: text.slice(0, mid) },
          { type: "text-delta", id: "t1", delta: text.slice(mid) },
          { type: "text-end", id: "t1" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: "stop" },
            usage: {
              inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 30, text: 30, reasoning: 0 },
            },
          },
        ],
      }),
    },
  });
}

describe("runFinalPipeline", () => {
  it("enforces ICD candidate set, strips out-of-bounds and verifier-rejected claims, and streams SOAP partials", async () => {
    const mcpClient = await createInProcessClient();
    try {
      const soapOutput: SoapNoteOutput = {
        subjective: [
          { text: "Pasien demam tinggi 4 hari.", evidence: [{ from: 0, to: 0 }] },
          { text: "Klaim tidak berdasar (out of bounds).", evidence: [{ from: 99, to: 99 }] },
          { text: "Klaim yang ditolak verifier.", evidence: [{ from: 2, to: 2 }] },
        ],
        objective: [],
        objectiveExamPerformed: false,
        objectiveDisclaimer: "Tidak dilakukan pemeriksaan fisik langsung (telekonsultasi teks).",
        assessment: [{ text: "Suspek demam berdarah dengue.", evidence: [{ from: 0, to: 2 }] }],
        plan: [{ text: "Arahkan pasien segera ke IGD.", evidence: [{ from: 2, to: 2 }] }],
      };

      const icdOutput: IcdCoderOutput = {
        suggestions: [
          {
            code: "A91",
            description: "Dengue haemorrhagic fever",
            rank: 1,
            role: "primary",
            reason: "Demam 4 hari dengan perdarahan gusi.",
            evidence: [{ from: 0, to: 2 }],
          },
          {
            // Invented code NOT in search_icd10 candidate set — must be dropped!
            code: "Z99",
            description: "Unsupported code outside candidate set",
            rank: 2,
            role: "secondary",
            reason: "Invented",
            evidence: [{ from: 0, to: 0 }],
          },
        ],
        abstainReason: null,
      };

      const aiRedFlags: RedFlagDetectorOutput = {
        redFlags: [
          {
            title: "Perdarahan mukosa dengue",
            severity: "emergency",
            population: "adult",
            reason: "Gusi berdarah pada hari ke-4 demam.",
            suggestedAction: "Segera ke IGD.",
            guideline: "WHO Dengue Warning Signs",
            evidence: [{ from: 2, to: 2 }],
          },
        ],
      };

      const verifierOutput: EvidenceVerifierOutput = {
        verdicts: [
          { id: "soap:subjective:0", verdict: "supported", reason: null },
          { id: "soap:subjective:2", verdict: "unsupported", reason: "Tidak didukung transkrip." },
          { id: "soap:assessment:0", verdict: "supported", reason: null },
          { id: "soap:plan:0", verdict: "supported", reason: null },
          { id: "icd:0", verdict: "supported", reason: null },
          { id: "redFlag:0", verdict: "supported", reason: null },
          { id: "fact:0", verdict: "supported", reason: null },
          { id: "fact:1", verdict: "supported", reason: null },
          { id: "fact:2", verdict: "supported", reason: null },
        ],
      };

      const ai = createAiClient((stage) => {
        if (stage === "factExtraction") return jsonModel(dengueFacts);
        if (stage === "soapWriter") return streamJsonModel(soapOutput);
        if (stage === "icdCoder") return jsonModel(icdOutput);
        if (stage === "redFlagDetector") return jsonModel(aiRedFlags);
        if (stage === "evidenceVerifier") return jsonModel(verifierOutput);
        throw new Error(`Unexpected stage: ${stage}`);
      });

      const partials: unknown[] = [];
      const result = await runFinalPipeline({
        consultId: "consult-final-1",
        transcript: dengueTranscript,
        ai,
        mcpClient,
        onSoapPartial: (partial) => partials.push(partial),
      });

      expect(result.mode).toBe("final");
      expect(partials.length).toBeGreaterThan(0);

      // Candidate-set enforcement dropped unsupported Z99, kept A91
      expect(result.icd.suggestions.map((s) => s.code)).toEqual(["A91"]);
      expect(result.icd.droppedInvalidCodes).toEqual(["Z99"]);
      expect(result.icd.candidates.some((c) => c.code === "A91")).toBe(true);

      // Out-of-bounds claim (from: 99) AND verifier-rejected claim both stripped from subjective
      expect(result.soap.subjective.map((c) => c.text)).toEqual(["Pasien demam tinggi 4 hari."]);
      expect(result.verification.unsupportedClaimCount).toBe(2);
      expect(result.verification.removedClaims).toHaveLength(2);
      expect(result.verification.removedClaims.some((c) => c.id === "soap:subjective:1")).toBe(
        true,
      );
      expect(result.verification.removedClaims.some((c) => c.id === "soap:subjective:2")).toBe(
        true,
      );

      // All 5 prompt versions recorded
      expect(result.metadata.promptVersions).toEqual([
        "fact-extractor@v1",
        "soap-writer@v1",
        "icd-coder@v2",
        "red-flag-detector@v1",
        "evidence-verifier@v1",
      ]);
    } finally {
      await mcpClient.close();
    }
  });

  // Issue #38: the coder returned only A91, the verifier rejected it as too specific,
  // and the doctor got no ICD codes at all.
  it("flags ICD suggestions the verifier rejects or whose evidence is out of bounds, instead of removing them", async () => {
    const mcpClient = await createInProcessClient();
    try {
      const icdOutput: IcdCoderOutput = {
        suggestions: [
          {
            code: "A91",
            description: "Dengue haemorrhagic fever",
            rank: 1,
            role: "primary",
            reason: "Demam 4 hari dengan perdarahan gusi.",
            evidence: [{ from: 0, to: 2 }],
          },
          {
            code: "A90",
            description: "Dengue fever [classical dengue]",
            rank: 2,
            role: "primary",
            reason: "Demam tinggi 4 hari.",
            evidence: [{ from: 99, to: 99 }],
          },
        ],
        abstainReason: null,
      };
      const verifierOutput: EvidenceVerifierOutput = {
        verdicts: [
          { id: "icd:0", verdict: "unsupported", reason: "Tidak menetapkan dengue hemoragik." },
        ],
      };
      const soapOutput: SoapNoteOutput = {
        subjective: [{ text: "Pasien demam tinggi 4 hari.", evidence: [{ from: 0, to: 0 }] }],
        objective: [],
        objectiveExamPerformed: false,
        objectiveDisclaimer: "Tidak dilakukan pemeriksaan fisik langsung (telekonsultasi teks).",
        assessment: [{ text: "Suspek dengue.", evidence: [{ from: 0, to: 2 }] }],
        plan: [{ text: "Arahkan pasien segera ke IGD.", evidence: [{ from: 2, to: 2 }] }],
      };

      const ai = createAiClient((stage) => {
        if (stage === "factExtraction") return jsonModel(dengueFacts);
        if (stage === "soapWriter") return jsonModel(soapOutput);
        if (stage === "icdCoder") return jsonModel(icdOutput);
        if (stage === "redFlagDetector") return jsonModel({ redFlags: [] });
        if (stage === "evidenceVerifier") return jsonModel(verifierOutput);
        throw new Error(`Unexpected stage: ${stage}`);
      });

      const result = await runFinalPipeline({
        consultId: "consult-final-38",
        transcript: dengueTranscript,
        ai,
        mcpClient,
      });

      expect(
        result.icd.suggestions.map((s) => ({
          code: s.code,
          unsupportedReason: s.unsupportedReason,
        })),
      ).toEqual([
        { code: "A91", unsupportedReason: "Tidak menetapkan dengue hemoragik." },
        {
          code: "A90",
          unsupportedReason: "Evidence reference points outside transcript message indices.",
        },
      ]);
      expect(result.verification.flaggedClaims.map((c) => c.id)).toEqual(["icd:1", "icd:0"]);
      expect(result.verification.removedClaims.some((c) => c.sourceStage === "icd")).toBe(false);
      expect(result.verification.unsupportedClaimCount).toBe(2);
    } finally {
      await mcpClient.close();
    }
  });
});
