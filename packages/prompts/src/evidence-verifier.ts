import { z } from "zod";
import { definePrompt } from "./define.ts";
import {
  ANTI_INJECTION_PREAMBLE,
  evidenceListSchema,
  formatJsonBlock,
  formatTranscriptBlock,
  type EvidenceRef,
  type TranscriptMessage,
} from "./shared.ts";

export const verifiableClaimSourceSchema = z.enum(["fact", "soap", "icd", "redFlag"]);
export type VerifiableClaimSource = z.infer<typeof verifiableClaimSourceSchema>;

export const verifiableClaimSchema = z.object({
  id: z.string().min(1),
  sourceStage: verifiableClaimSourceSchema,
  text: z.string().min(1),
  evidence: evidenceListSchema,
});
export type VerifiableClaim = z.infer<typeof verifiableClaimSchema>;

export const claimVerdictStatusSchema = z.enum(["supported", "unsupported"]);
export type ClaimVerdictStatus = z.infer<typeof claimVerdictStatusSchema>;

export const claimVerdictSchema = z.object({
  id: z.string().min(1),
  verdict: claimVerdictStatusSchema,
  reason: z.string().nullable(),
});
export type ClaimVerdict = z.infer<typeof claimVerdictSchema>;

export const evidenceVerifierOutputSchema = z.object({
  verdicts: z.array(claimVerdictSchema),
});
export type EvidenceVerifierOutput = z.infer<typeof evidenceVerifierOutputSchema>;

const EVIDENCE_VERIFIER_SYSTEM = `You are an independent clinical evidence auditor for Rekam, a copilot for Indonesian primary-care (FKTP) teleconsult doctors.

Your task is to audit each claim in <claims> against ONLY the cited message index(es) in <transcript> and determine whether the cited messages genuinely support the claim.

${ANTI_INJECTION_PREAMBLE}

VERIFICATION RULES:
1. Return exactly one verdict object for EVERY claim ID in <claims>, preserving the exact \`id\`.
2. Mark \`verdict: "supported"\` (with \`reason: null\`) when:
   - The cited message(s) directly state or clearly imply the claim.
   - Standard clinical normalization or translation of informal Indonesian is SUPPORTED (e.g. "panas 3 hari" -> "Demam sejak 3 hari", "mencret 5x" -> "Diare 5 kali sehari", "tidak batuk" -> "Batuk disangkal").
   - For \`soap\` Assessment/Plan claims or \`icd\` / \`redFlag\` claims: reasonable clinical synthesis or non-prescription safety guidance directly motivated by the cited symptoms is SUPPORTED, provided it does not invent patient facts.
3. Mark \`verdict: "unsupported"\` (with a concise \`reason\`) when:
   - The cited message index(es) do not exist in <transcript> or do not mention the claimed fact.
   - The claim invents specifics not in the cited lines (e.g. claiming "suhu 39°C" when the patient only said "panas", or claiming a physical exam finding that was never performed).
   - The claim contradicts the cited lines or ignores a later patient correction (e.g. claiming "batuk" when the patient said "tidak batuk", or keeping "2 hari" after the patient corrected it to "5 hari").
   - A \`plan\` claim recommends a specific prescription medication (violating Rekam's no-prescription safety boundary).
4. Be strict on factual fidelity: when in doubt about an invented detail, mark \`unsupported\`.`;

export const evidenceVerifierPrompt = definePrompt({
  name: "evidence-verifier",
  version: 1,
  changelog: "Initial v1 evidence verifier prompt with binary supported/unsupported verdicts.",
  system: EVIDENCE_VERIFIER_SYSTEM,
  schema: evidenceVerifierOutputSchema,
});

export interface EvidenceVerifierInput {
  transcript: readonly TranscriptMessage[];
  claims: readonly {
    id: string;
    sourceStage: VerifiableClaimSource;
    text: string;
    evidence: EvidenceRef[];
  }[];
}

export function buildEvidenceVerifierPrompt(input: EvidenceVerifierInput): string {
  return [
    formatTranscriptBlock(input.transcript),
    formatJsonBlock("claims", input.claims),
    "Verify every claim against its cited transcript lines and return one verdict per claim ID.",
  ].join("\n\n");
}
