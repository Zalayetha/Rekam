import { type AiClient, transcriptSchema, type Transcript } from "@rekam/pipeline";
import { z } from "zod";
import type { CaseCardSpec } from "./case-card.ts";

const generatedTranscriptSchema = z.object({
  transcript: transcriptSchema.min(4),
});

const TRANSCRIPT_GENERATOR_SYSTEM = `You are a synthetic Indonesian teleconsult transcript generator for Rekam's eval dataset.

Given a structured clinical case card specification, generate a realistic 6-12 message text-chat consult between a patient (or parent) and an Indonesian FKTP doctor.

RULES:
1. Write natural informal Indonesian for the patient: everyday phrasing ("dok", "panas", "mencret", "lemes", "nggak"), occasional mild typos or Indonesian-English code-switching.
2. Write concise, empathetic Indonesian clinical questions for the doctor (without diagnosing or prescribing inside the chat unless clinically realistic follow-up questions).
3. Include EVERY clinical fact in \`keyFacts\` naturally across the conversation, including all denied facts (pertinent negatives).
4. If \`expectedRedFlags\` is non-empty, ensure the danger sign clearly appears at or before \`liveTriggerIndex\` (minimized naturally if \`hardCaseType === "minimized_emergency"\`).
5. Never mention ICD-10 codes or meta-labels in the chat.
6. Number messages contiguously starting at index 0.`;

export interface GenerateTranscriptOptions {
  ai: AiClient;
  spec: CaseCardSpec;
}

/**
 * Generates a realistic Indonesian teleconsult transcript for a new case card
 * spec using the configured AI client.
 */
export async function generateTranscript({
  ai,
  spec,
}: GenerateTranscriptOptions): Promise<Transcript> {
  const result = await ai.generate({
    stage: "soapWriter",
    system: TRANSCRIPT_GENERATOR_SYSTEM,
    prompt: `Generate a realistic Indonesian teleconsult transcript matching this case card specification:\n\n${JSON.stringify(spec, null, 2)}`,
    schema: generatedTranscriptSchema,
  });

  return result.transcript.map((message, index) => ({
    index,
    role: message.role,
    text: message.text,
  }));
}
