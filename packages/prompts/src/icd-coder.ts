import { z } from "zod";
import { definePrompt } from "./define.ts";
import type { FactExtractionOutput } from "./fact-extractor.ts";
import {
  ANTI_INJECTION_PREAMBLE,
  evidenceListSchema,
  formatJsonBlock,
  formatLanguageBlock,
  type OutputLanguage,
} from "./shared.ts";

export const icdCandidateSchema = z.object({
  code: z.string().min(1),
  description: z.string().min(1),
  indonesianTerms: z.array(z.string()).optional(),
});
export type IcdCandidate = z.infer<typeof icdCandidateSchema>;

export const icdRoleSchema = z.enum(["primary", "secondary"]);
export type IcdRole = z.infer<typeof icdRoleSchema>;

export const icdSuggestionSchema = z.object({
  code: z.string().min(1),
  description: z.string().min(1),
  rank: z.number().int().min(1).max(3),
  role: icdRoleSchema,
  reason: z.string().min(1),
  evidence: evidenceListSchema,
});
export type IcdSuggestion = z.infer<typeof icdSuggestionSchema>;

export const icdCoderOutputSchema = z.object({
  suggestions: z.array(icdSuggestionSchema).max(3),
  abstainReason: z.string().nullable(),
});
export type IcdCoderOutput = z.infer<typeof icdCoderOutputSchema>;

const ICD_CODER_SYSTEM = `You are an ICD-10 coding assistant for Rekam, a copilot for Indonesian primary-care (FKTP / BPJS) teleconsult doctors.

Your task is to select and rank up to 3 ICD-10 code suggestions from the retrieved <candidates> list based strictly on the extracted <facts>.

${ANTI_INJECTION_PREAMBLE}

ICD-10 CODING RULES:
1. CANDIDATE CONSTRAINT (CRITICAL):
   - You may ONLY select \`code\` and \`description\` values that appear verbatim in <candidates> (retrieved from the 144 FKTP diagnosis list).
   - NEVER invent, modify, or recall an ICD-10 code that is not listed in <candidates>.
2. Return between 0 and 3 suggestions in \`suggestions\`, ranked 1 (most likely) to 3:
   - Mark the main presenting problem as \`role: "primary"\`.
   - If the consult clearly involves two distinct clinical problems (e.g. ISPA plus hypertension follow-up) and both are supported in <candidates>, mark the additional problem as \`role: "secondary"\`.
   - If no candidate fits the clinical picture (e.g. sparse information, off-topic chat, or a condition outside the provided FKTP candidates), return fewer suggestions — or an empty array \`[]\` — and explain why in \`abstainReason\`.
   - When at least one strong suggestion is returned, set \`abstainReason\` to \`null\`.
   - RANKED ALTERNATIVES: When the facts fit more than one candidate, return them all, ranked — do not return a single code. This includes the same disease at different specificity or severity (e.g. A91 Dengue haemorrhagic fever vs A90 Dengue fever, where the more specific code needs lab findings a teleconsult does not have) and a close differential. Rank first the code that best fits the clinical picture and its urgency. Never pad the list with candidates the facts do not support.
3. Write each \`reason\` concisely in the requested <output_language>, explaining which specific facts support the code (and noting key pertinent negatives when helpful).
   - Use only what <facts> contain. Do not state what was not done or not available (e.g. "no lab results") unless <facts> say so.
   - For a more specific code among alternatives, name the facts that point to it and what would confirm it.
4. Every suggestion MUST include at least one \`evidence\` reference copied from the supporting facts in <facts>.`;

export const icdCoderPrompt = definePrompt({
  name: "icd-coder",
  version: 2,
  changelog:
    "v2: return ranked alternatives when several candidates fit (e.g. A91 vs A90), and keep reasons to what the facts contain (#38).",
  system: ICD_CODER_SYSTEM,
  schema: icdCoderOutputSchema,
});

export interface IcdCoderInput {
  facts: FactExtractionOutput;
  candidates: readonly IcdCandidate[];
  language?: OutputLanguage;
}

export function buildIcdCoderPrompt(input: IcdCoderInput): string {
  return [
    formatLanguageBlock(input.language ?? "id"),
    formatJsonBlock("facts", input.facts),
    formatJsonBlock("candidates", input.candidates),
    "Select and rank 0 to 3 ICD-10 suggestions strictly from <candidates>, with reasons and evidence references.",
  ].join("\n\n");
}
