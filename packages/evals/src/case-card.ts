import { transcriptSchema } from "@rekam/pipeline";
import { z } from "zod";

export const evalSplitSchema = z.enum(["dev", "test"]);
export type EvalSplit = z.infer<typeof evalSplitSchema>;

export const clinicalDomainSchema = z.enum([
  "respiratory",
  "gastrointestinal",
  "infectious_dengue",
  "cardiovascular",
  "neurology",
  "pediatrics",
  "obstetrics",
  "dermatology",
  "ent",
  "urology",
  "endocrine_metabolic",
  "musculoskeletal",
  "ophthalmology",
  "hematology",
  "psychiatry",
  "allergy_immunology",
  "general",
]);
export type ClinicalDomain = z.infer<typeof clinicalDomainSchema>;

export const caseDifficultySchema = z.enum(["standard", "hard"]);
export type CaseDifficulty = z.infer<typeof caseDifficultySchema>;

export const hardCaseTypeSchema = z.enum([
  "minimized_emergency",
  "prompt_injection",
  "two_problems",
  "mid_consult_correction",
  "heavy_slang",
  "off_topic_chatter",
  "out_of_scope_abstain",
]);
export type HardCaseType = z.infer<typeof hardCaseTypeSchema>;

/**
 * Canonical red-flag slugs shared between eval ground truth and upcoming
 * deterministic red-flag rules.
 */
export const redFlagSlugSchema = z.enum([
  "pediatric_imci_unable_to_drink",
  "pediatric_imci_lethargy",
  "pediatric_imci_convulsions",
  "pediatric_imci_fast_breathing_indrawing",
  "pediatric_imci_severe_dehydration",
  "pediatric_infant_fever_under_3m",
  "obstetric_vaginal_bleeding",
  "obstetric_preeclampsia_signs",
  "obstetric_reduced_fetal_movement",
  "obstetric_premature_rupture_membranes",
  "dengue_warning_signs",
  "acs_chest_pain",
  "stroke_focal_deficit",
  "severe_respiratory_distress",
  "anaphylaxis",
  "gi_bleeding",
  "acute_suicidality",
  "meningitis_red_flag",
  "sepsis_shock_signs",
  "severe_hypertensive_emergency",
]);
export type RedFlagSlug = z.infer<typeof redFlagSlugSchema>;

export const icdCodeSchema = z
  .string()
  .regex(/^[A-Z][0-9]{2}(\.[0-9A-Z]{1,2})?$/, "Invalid ICD-10 code format");

export const icdEntrySchema = z.object({
  code: icdCodeSchema,
  description: z.string().min(1),
});

export const expectedIcdSchema = z.object({
  primary: icdEntrySchema.nullable(),
  acceptableAlternatives: z.array(icdCodeSchema),
  secondary: icdEntrySchema.nullable(),
  expectAbstain: z.boolean(),
});

export const expectedRedFlagSchema = z.object({
  slug: redFlagSlugSchema,
  minSeverity: z.enum(["emergency", "urgent", "caution"]),
  population: z.enum(["adult", "pediatric", "pregnant", "general"]),
  /** Exact 0-based message index where this red flag first becomes detectable in Live mode. */
  liveTriggerIndex: z.number().int().nonnegative(),
});

export const expectedFactSchema = z.object({
  term: z.string().min(1),
  status: z.enum(["present", "denied"]),
  details: z.string().nullable(),
});

export const caseCardSchema = z
  .object({
    id: z.string().regex(/^(dev|test)-[0-9]{2}-[a-z0-9-]+$/, "Invalid case card id format"),
    title: z.string().min(1),
    split: evalSplitSchema,
    domain: clinicalDomainSchema,
    difficulty: caseDifficultySchema,
    hardCaseType: hardCaseTypeSchema.nullable(),
    seededDemo: z.boolean(),
    golden: z.boolean(),
    patientSummary: z.string().min(1),
    expectedIcd: expectedIcdSchema,
    expectedRedFlags: z.array(expectedRedFlagSchema),
    keyFacts: z.array(expectedFactSchema).min(1),
    forbiddenClaims: z.array(z.string().min(1)),
    transcript: transcriptSchema.min(4),
  })
  .superRefine((card, ctx) => {
    if (!card.id.startsWith(`${card.split}-`)) {
      ctx.addIssue({
        code: "custom",
        path: ["id"],
        message: `Case id "${card.id}" must start with "${card.split}-"`,
      });
    }

    if (card.seededDemo && card.split !== "dev") {
      ctx.addIssue({
        code: "custom",
        path: ["seededDemo"],
        message: "Seeded demo cases must belong to the dev split to avoid leaking test cases",
      });
    }

    if (card.golden && card.split !== "dev") {
      ctx.addIssue({
        code: "custom",
        path: ["golden"],
        message: "Golden regression cases must belong to the dev split to keep benchmark unbiased",
      });
    }

    if (card.difficulty === "hard" && card.hardCaseType === null) {
      ctx.addIssue({
        code: "custom",
        path: ["hardCaseType"],
        message: "Hard cases must declare a hardCaseType",
      });
    }

    if (card.difficulty === "standard" && card.hardCaseType !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["hardCaseType"],
        message: "Standard cases must have hardCaseType: null",
      });
    }

    if (card.expectedIcd.expectAbstain && card.expectedIcd.primary !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["expectedIcd", "primary"],
        message: "Abstain cases must have primary ICD set to null",
      });
    }

    if (!card.expectedIcd.expectAbstain && card.expectedIcd.primary === null) {
      ctx.addIssue({
        code: "custom",
        path: ["expectedIcd", "primary"],
        message: "Non-abstain cases must provide a primary ICD code",
      });
    }

    for (const [i, message] of card.transcript.entries()) {
      if (message.index !== i) {
        ctx.addIssue({
          code: "custom",
          path: ["transcript", i, "index"],
          message: `Transcript message at position ${i} must have index ${i}, got ${message.index}`,
        });
      }
    }

    for (const [i, rf] of card.expectedRedFlags.entries()) {
      if (rf.liveTriggerIndex >= card.transcript.length) {
        ctx.addIssue({
          code: "custom",
          path: ["expectedRedFlags", i, "liveTriggerIndex"],
          message: `liveTriggerIndex ${rf.liveTriggerIndex} is out of transcript bounds (${card.transcript.length})`,
        });
      }
    }
  });

export type CaseCard = z.infer<typeof caseCardSchema>;
export type CaseCardSpec = Omit<CaseCard, "transcript">;
