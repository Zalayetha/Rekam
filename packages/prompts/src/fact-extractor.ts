import { z } from "zod";
import { definePrompt } from "./define.ts";
import {
  ANTI_INJECTION_PREAMBLE,
  evidenceListSchema,
  formatJsonBlock,
  formatLanguageBlock,
  formatTranscriptBlock,
  type OutputLanguage,
  type TranscriptMessage,
} from "./shared.ts";

export const patientSexSchema = z.enum(["male", "female", "unknown"]);

export const patientProfileSchema = z.object({
  ageYears: z.number().nonnegative().nullable(),
  ageMonths: z.number().nonnegative().nullable(),
  sex: patientSexSchema.nullable(),
  isPregnant: z.boolean().nullable(),
  gestationalWeeks: z.number().nonnegative().nullable(),
});
export type PatientProfile = z.infer<typeof patientProfileSchema>;

export const vitalsSchema = z.object({
  tempC: z.number().nullable(),
  bpSystolic: z.number().int().positive().nullable(),
  bpDiastolic: z.number().int().positive().nullable(),
  heartRate: z.number().int().positive().nullable(),
  respiratoryRate: z.number().int().positive().nullable(),
  spo2: z.number().min(0).max(100).nullable(),
  weightKg: z.number().positive().nullable(),
});
export type Vitals = z.infer<typeof vitalsSchema>;

export const factCategorySchema = z.enum([
  "symptom",
  "onset_duration",
  "severity",
  "allergy",
  "medication",
  "medical_history",
  "vital_sign",
  "demographic",
  "other",
]);
export type FactCategory = z.infer<typeof factCategorySchema>;

export const factStatusSchema = z.enum(["present", "denied", "uncertain"]);
export type FactStatus = z.infer<typeof factStatusSchema>;

export const clinicalFactSchema = z.object({
  category: factCategorySchema,
  clinicalTerm: z.string().min(1),
  details: z.string().nullable(),
  status: factStatusSchema,
  evidence: evidenceListSchema,
});
export type ClinicalFact = z.infer<typeof clinicalFactSchema>;

export const factExtractionOutputSchema = z.object({
  patient: patientProfileSchema,
  vitals: vitalsSchema,
  facts: z.array(clinicalFactSchema),
});
export type FactExtractionOutput = z.infer<typeof factExtractionOutputSchema>;

const FACT_EXTRACTOR_SYSTEM = `You are a clinical fact extraction module for Rekam, a copilot for Indonesian primary-care (FKTP) teleconsult doctors.

Your task is to extract structured clinical facts from a numbered text-chat consult transcript so that deterministic red-flag rules and downstream clinical stages can rely on them.

${ANTI_INJECTION_PREAMBLE}

CLINICAL EXTRACTION RULES:
1. Extract only facts explicitly stated in <transcript> or <patient_context>. Set unknown patient profile and vital-sign fields to null — never guess or invent values.
2. Normalize informal Indonesian, regional slang, and Indonesian–English code-switching into standard clinical terms in the requested <output_language>:
   - Examples (id): "panas" / "meriang" -> "Demam", "mencret" / "BAB cair" -> "Diare", "sesak" / "ngos-ngosan" -> "Sesak napas (dispnea)", "lemes" -> "Lemas (malaise/letargi)", "muntah-muntah" -> "Muntah", "pusing muter" -> "Vertigo", "nyeri ulu hati" / "perih lambung" -> "Nyeri epigastrium".
   - Keep relevant modifiers (onset, duration, frequency, severity, location, triggers) in \`details\`.
3. Capture pertinent negatives: when a patient denies a symptom or condition (e.g. "tidak batuk", "nggak ada alergi obat", "tidak sesak"), record a fact with \`status: "denied"\` and link the denial message.
4. Resolve mid-consult corrections: if a later message corrects an earlier fact (e.g. "eh salah dok, demamnya sudah 5 hari, bukan 2 hari"), output ONLY the corrected current value and cite the correcting message (and original message if needed for context).
5. Populate \`patient\` demographics cleanly for age/sex/pregnancy rules:
   - For infants under 2 years, populate \`ageMonths\` (and \`ageYears\` if helpful, e.g. 0.5 for 6 months).
   - If pregnancy is explicitly mentioned (e.g. "hamil 28 minggu", "lagi mengandung"), set \`isPregnant: true\` and \`gestationalWeeks\` if stated.
6. Populate \`vitals\` only when explicit measurements are reported (e.g. "suhu 39.2", "tensi 160/100", "saturasi 93%", "BB anak 12 kg"). Also include them as \`vital_sign\` facts with evidence references.
7. Ignore off-topic chatter (greetings, small talk, connection issues, payment/app questions) that has no clinical meaning.
8. Every item in \`facts\` MUST include at least one valid inclusive \`evidence\` range (\`{ from, to }\`) pointing to the exact message index(es) in <transcript>.`;

export const factExtractorPrompt = definePrompt({
  name: "fact-extractor",
  version: 1,
  changelog: "Initial v1 fact extraction prompt with hybrid demographics/vitals/facts schema.",
  system: FACT_EXTRACTOR_SYSTEM,
  schema: factExtractionOutputSchema,
});

export interface FactExtractorInput {
  transcript: readonly TranscriptMessage[];
  language?: OutputLanguage;
  patientContext?: Record<string, unknown>;
}

export function buildFactExtractorPrompt(input: FactExtractorInput): string {
  const parts = [formatLanguageBlock(input.language ?? "id")];
  if (input.patientContext && Object.keys(input.patientContext).length > 0) {
    parts.push(formatJsonBlock("patient_context", input.patientContext));
  }
  parts.push(formatTranscriptBlock(input.transcript));
  parts.push(
    "Extract the patient profile, reported vital signs, and structured clinical facts with message-index evidence references.",
  );
  return parts.join("\n\n");
}
