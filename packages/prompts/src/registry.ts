import type { PromptDefinition } from "./define.ts";
import { evidenceVerifierPrompt } from "./evidence-verifier.ts";
import { factExtractorPrompt } from "./fact-extractor.ts";
import { icdCoderPrompt } from "./icd-coder.ts";
import { redFlagDetectorPrompt } from "./red-flag-detector.ts";
import { soapWriterPrompt } from "./soap-writer.ts";

/**
 * Every prompt used by the pipeline. Add or bump prompts here as stages evolve.
 */
export const prompts = {
  "fact-extractor": factExtractorPrompt,
  "soap-writer": soapWriterPrompt,
  "icd-coder": icdCoderPrompt,
  "red-flag-detector": redFlagDetectorPrompt,
  "evidence-verifier": evidenceVerifierPrompt,
} satisfies Record<string, PromptDefinition & { id: string }>;

export type PromptName = keyof typeof prompts;
