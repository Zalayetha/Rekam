import type { DraftNoteOutput } from "@rekam/api";
import { describe, expect, it } from "vitest";
import {
  buildFinalNoteContent,
  buildReviewSummary,
  computeDraftDiff,
  createInitialReviewState,
  draftSoapText,
} from "./review.ts";

const sampleDraft: DraftNoteOutput = {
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
    subjective: [{ text: "Pasien demam tinggi 4 hari.", evidence: [{ from: 0, to: 0 }] }],
    objective: [],
    objectiveExamPerformed: false,
    objectiveDisclaimer: "Tidak dilakukan pemeriksaan fisik langsung (telekonsultasi teks).",
    assessment: [{ text: "Suspek demam berdarah dengue.", evidence: [{ from: 0, to: 0 }] }],
    plan: [{ text: "Arahkan pasien segera ke IGD.", evidence: [{ from: 0, to: 0 }] }],
  },
  icd: {
    candidates: [],
    suggestions: [
      {
        code: "A91",
        description: "Dengue haemorrhagic fever",
        rank: 1,
        role: "primary",
        reason: "Demam tinggi 4 hari.",
        evidence: [{ from: 0, to: 0 }],
        unsupportedReason: null,
      },
      {
        code: "R50.9",
        description: "Fever, unspecified",
        rank: 2,
        role: "secondary",
        reason: "Demam.",
        evidence: [{ from: 0, to: 0 }],
        unsupportedReason: null,
      },
    ],
    abstainReason: null,
    droppedInvalidCodes: [],
  },
  redFlags: [],
  verification: {
    totalClaimCount: 4,
    unsupportedClaimCount: 0,
    removedClaims: [],
    flaggedClaims: [],
  },
};

describe("review helpers", () => {
  it("tracks unreviewed SOAP sections and AI ICD suggestions until every item is reviewed", () => {
    const state = createInitialReviewState(sampleDraft);
    const initial = buildReviewSummary(sampleDraft, state);
    expect(initial.canSign).toBe(false);
    expect(initial.totalRequired).toBe(6);
    expect(initial.reviewedCount).toBe(0);

    state.soap.subjective = { status: "accepted" };
    state.soap.objective = { status: "accepted" };
    state.soap.assessment = { status: "edited", text: "Suspek DBD dengan tanda bahaya." };
    state.soap.plan = { status: "rejected" };
    state.icd.A91 = { status: "accepted", role: "primary" };
    state.icd["R50.9"] = { status: "rejected", role: "secondary" };

    const complete = buildReviewSummary(sampleDraft, state);
    expect(complete.canSign).toBe(true);
    expect(complete.reviewedCount).toBe(6);
    expect(complete.unreviewed).toEqual([]);
  });

  it("builds finalContent with edits, rejections, manual ICD overrides, and computes diff", () => {
    const state = createInitialReviewState(sampleDraft);
    state.soap.subjective = { status: "accepted" };
    state.soap.objective = { status: "accepted" };
    state.soap.assessment = { status: "edited", text: "Suspek DBD fase kritis." };
    state.soap.plan = { status: "rejected" };
    state.icd.A91 = { status: "accepted", role: "primary" };
    state.icd["R50.9"] = { status: "rejected", role: "secondary" };
    state.addedIcd = [{ code: "K30", description: "Functional dyspepsia", role: "secondary" }];
    state.dismissedAlerts = { "rule:dengue": "Pasien sudah menuju IGD." };

    const finalContent = buildFinalNoteContent(sampleDraft, state);
    expect(finalContent.soap.subjective).toBe(draftSoapText(sampleDraft.soap, "subjective"));
    expect(finalContent.soap.objective).toBe(sampleDraft.soap.objectiveDisclaimer);
    expect(finalContent.soap.assessment).toBe("Suspek DBD fase kritis.");
    expect(finalContent.soap.plan).toBe("");
    expect(finalContent.icdCodes).toEqual([
      { code: "A91", description: "Dengue haemorrhagic fever", role: "primary" },
      { code: "K30", description: "Functional dyspepsia", role: "secondary" },
    ]);
    expect(finalContent.dismissedAlerts).toEqual([
      { key: "rule:dengue", reason: "Pasien sudah menuju IGD." },
    ]);

    const diff = computeDraftDiff(sampleDraft, finalContent);
    expect(diff.sections.find((s) => s.section === "subjective")?.changed).toBe(false);
    expect(diff.sections.find((s) => s.section === "assessment")?.changed).toBe(true);
    expect(diff.sections.find((s) => s.section === "plan")?.changed).toBe(true);
    expect(diff.icd.kept.map((c) => c.code)).toEqual(["A91"]);
    expect(diff.icd.removed.map((c) => c.code)).toEqual(["R50.9"]);
    expect(diff.icd.added.map((c) => c.code)).toEqual(["K30"]);
  });
});
