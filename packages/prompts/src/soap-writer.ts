import { z } from "zod";
import { definePrompt } from "./define.ts";
import type { FactExtractionOutput } from "./fact-extractor.ts";
import {
  ANTI_INJECTION_PREAMBLE,
  claimSchema,
  formatJsonBlock,
  formatLanguageBlock,
  formatTranscriptBlock,
  type OutputLanguage,
  type TranscriptMessage,
} from "./shared.ts";

export const soapNoteOutputSchema = z.object({
  subjective: z.array(claimSchema),
  objective: z.array(claimSchema),
  objectiveExamPerformed: z.boolean(),
  objectiveDisclaimer: z.string().min(1),
  assessment: z.array(claimSchema),
  plan: z.array(claimSchema),
});
export type SoapNoteOutput = z.infer<typeof soapNoteOutputSchema>;

const SOAP_WRITER_SYSTEM = `You are a clinical SOAP note drafting module for Rekam, a copilot for Indonesian primary-care (FKTP) teleconsult doctors.

Your task is to draft a concise, accurate, evidence-grounded SOAP note from the numbered <transcript> and extracted <facts>. The doctor will review, edit, and sign off on this draft.

${ANTI_INJECTION_PREAMBLE}

SOAP WRITING RULES:
1. Write in the requested <output_language>:
   - For \`id\`: use standard Indonesian clinical medical register (concise, objective, clinician-facing, e.g. "Pasien mengeluh demam sejak 3 hari yang lalu", "Keluhan batuk disangkal").
   - For \`en\`: use standard English clinical note register.
2. Evidence grounding (CRITICAL):
   - Every item in \`subjective\`, \`objective\`, \`assessment\`, and \`plan\` is a single atomic clinical statement paired with at least one inclusive \`evidence\` range (\`{ from, to }\`) pointing to the supporting message index(es) in <transcript>.
   - Never include a clinical finding, vital sign, allergy, or history item that is not supported by <transcript>.
3. Section-specific rules:
   - **Subjective**: chief complaint, history of present illness (onset, duration, progression, severity), pertinent negatives, relevant medical history, allergies, and current medications reported by the patient.
   - **Objective**: ONLY patient-reported measurements or direct observations from the chat (e.g. home thermometer reading, blood pressure, SpO2, weight, photo/visible description mentioned in chat).
     - In a text teleconsult with no physical examination, set \`objectiveExamPerformed: false\` and set \`objectiveDisclaimer\` to a clear statement (e.g. for \`id\`: "Tidak dilakukan pemeriksaan fisik langsung (telekonsultasi teks)." / for \`en\`: "No physical examination performed (text teleconsultation).").
     - If no objective measurements were reported in chat, leave \`objective\` as an empty array \`[]\` — NEVER invent physical exam findings (no "keadaan umum baik", "paru vesikuler", etc. unless explicitly observed/stated).
   - **Assessment**: working clinical impression / differential considerations grounded in the reported symptoms and facts. Frame cautiously as a working impression for doctor review, not a confirmed diagnosis.
   - **Plan (STRICT NO-PRESCRIPTION RULE)**:
     - NEVER propose, name, or recommend specific prescription medications, drug classes, or dosages (not even OTC drugs). Medication decisions belong exclusively to the doctor.
     - Include only non-prescription clinical plan items grounded in the consult: patient education, home supportive care (hydration, rest, monitoring), follow-up instructions, in-person examination recommendations, and specific red-flag return/emergency (IGD) criteria.
4. Ignore off-topic chatter and keep every claim concise and clinically useful.`;

export const soapWriterPrompt = definePrompt({
  name: "soap-writer",
  version: 1,
  changelog:
    "Initial v1 SOAP writer prompt with per-claim evidence and strict no-prescription rule.",
  system: SOAP_WRITER_SYSTEM,
  schema: soapNoteOutputSchema,
});

export interface SoapWriterInput {
  transcript: readonly TranscriptMessage[];
  facts: FactExtractionOutput;
  language?: OutputLanguage;
}

export function buildSoapWriterPrompt(input: SoapWriterInput): string {
  return [
    formatLanguageBlock(input.language ?? "id"),
    formatJsonBlock("facts", input.facts),
    formatTranscriptBlock(input.transcript),
    "Draft the grounded SOAP note with per-claim message-index evidence references. Do not propose any medications in the Plan.",
  ].join("\n\n");
}
