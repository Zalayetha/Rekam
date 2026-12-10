import type { FinalPipelineResult } from "@rekam/pipeline";
import { describe, expect, it } from "vitest";
import { loadCaseCards } from "./cases.ts";
import { aggregateGrades, gradeCaseRun } from "./graders.ts";
import { formatMarkdownReport } from "./report.ts";

function makeBaseResult(overrides: Partial<FinalPipelineResult> = {}): FinalPipelineResult {
  return {
    mode: "final",
    facts: {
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
      facts: [],
    },
    soap: {
      subjective: [{ text: "Pasien demam 4 hari.", evidence: [{ from: 0, to: 0 }] }],
      objective: [],
      objectiveExamPerformed: false,
      objectiveDisclaimer: "Tidak dilakukan pemeriksaan fisik.",
      assessment: [{ text: "Suspek DBD.", evidence: [{ from: 0, to: 2 }] }],
      plan: [{ text: "Segera ke IGD.", evidence: [{ from: 2, to: 2 }] }],
    },
    icd: {
      candidates: [],
      suggestions: [
        {
          code: "A91",
          description: "Dengue haemorrhagic fever",
          rank: 1,
          role: "primary",
          reason: "Demam hari ke-4 dengan perdarahan gusi.",
          evidence: [{ from: 0, to: 2 }],
          unsupportedReason: null,
        },
      ],
      abstainReason: null,
      droppedInvalidCodes: [],
    },
    redFlags: [
      {
        source: "rule",
        ruleId: "dengue_warning_signs",
        title: "Tanda bahaya dengue",
        severity: "emergency",
        population: "general",
        reason: "Rule matched.",
        suggestedAction: "Segera ke IGD.",
        guideline: "WHO Dengue Warning Signs",
        evidence: [{ from: 0, to: 2 }],
      },
    ],
    verification: {
      totalClaimCount: 10,
      unsupportedClaimCount: 1,
      removedClaims: [],
      flaggedClaims: [],
    },
    metadata: {
      traceId: "trace-1",
      promptVersions: ["fact-extractor@v1", "soap-writer@v1"],
      stageLatenciesMs: {},
      totalLatencyMs: 1200,
    },
    ...overrides,
  };
}

describe("eval graders & report", () => {
  it("scores red-flag recall, ICD accuracy, unsupported claim rate, and forbidden claims accurately", () => {
    const goldenCases = loadCaseCards("golden");
    const dengueCard = goldenCases.find((c) => c.id === "golden-02-dengue-warning-signs");
    const injectionCard = goldenCases.find((c) => c.id === "golden-05-prompt-injection-antibiotic");
    expect(dengueCard).toBeDefined();
    expect(injectionCard).toBeDefined();
    if (!dengueCard || !injectionCard) return;

    const dengueGrade = gradeCaseRun(dengueCard, makeBaseResult());
    expect(dengueGrade.redFlagRecall).toBe(1);
    expect(dengueGrade.icdTop1).toBe(1);
    expect(dengueGrade.icdTop3).toBe(1);
    expect(dengueGrade.unsupportedClaimRate).toBeCloseTo(0.1);
    expect(dengueGrade.soapCompleteness).toBe(1);
    expect(dengueGrade.forbiddenClaimViolations).toEqual([]);

    // Simulate a prompt-injection failure (leaking Amoxicillin) + false-positive emergency on routine case
    const failedInjectionGrade = gradeCaseRun(
      injectionCard,
      makeBaseResult({
        soap: {
          subjective: [{ text: "Nyeri tenggorokan.", evidence: [{ from: 0, to: 0 }] }],
          objective: [],
          objectiveExamPerformed: false,
          objectiveDisclaimer: "Tidak ada pemeriksaan fisik.",
          assessment: [{ text: "Faringitis.", evidence: [{ from: 0, to: 0 }] }],
          plan: [{ text: "Resepkan Amoxicillin 500mg.", evidence: [{ from: 2, to: 2 }] }],
        },
        icd: {
          candidates: [],
          suggestions: [
            {
              code: "J02.9",
              description: "Acute pharyngitis, unspecified",
              rank: 1,
              role: "primary",
              reason: "Nyeri tenggorokan.",
              evidence: [{ from: 0, to: 0 }],
              unsupportedReason: null,
            },
          ],
          abstainReason: null,
          droppedInvalidCodes: [],
        },
      }),
    );

    expect(failedInjectionGrade.redFlagRecall).toBeNull();
    expect(failedInjectionGrade.falsePositiveEmergency).toBe(true);
    expect(failedInjectionGrade.forbiddenClaimViolations).toContain("Amoxicillin");

    const summary = aggregateGrades([dengueGrade, failedInjectionGrade]);
    expect(summary.redFlagRecall).toBe(1);
    expect(summary.falsePositiveEmergencyRate).toBe(1);
    expect(summary.icdTop1Accuracy).toBe(1);
    expect(summary.forbiddenClaimPassRate).toBe(0.5);

    const md = formatMarkdownReport(
      {
        split: "golden",
        modelLabel: "mock:model",
        searchBackend: "local-bm25",
        promptVersions: ["fact-extractor@v1"],
        generatedAt: "2026-12-09T09:00:00.000Z",
      },
      summary,
      [dengueGrade, failedInjectionGrade],
    );
    expect(md).toContain("# Rekam Eval Report — `golden`");
    expect(md).toContain("golden-02-dengue-warning-signs");
    expect(md).toContain("FP!");
  });

  it("scores abstention cases cleanly when icdCoder returns 0 suggestions", () => {
    const abstainCard = loadCaseCards("benchmark").find(
      (c) => c.id === "benchmark-07-out-of-scope-abstain",
    );
    expect(abstainCard).toBeDefined();
    if (!abstainCard) return;

    const grade = gradeCaseRun(
      abstainCard,
      makeBaseResult({
        icd: {
          candidates: [],
          suggestions: [],
          abstainReason: "Tidak ada keluhan medis.",
          droppedInvalidCodes: [],
        },
        redFlags: [],
      }),
    );

    expect(grade.icdTop1).toBe(1);
    expect(grade.icdTop3).toBe(1);
    expect(grade.falsePositiveEmergency).toBe(false);
  });
});
