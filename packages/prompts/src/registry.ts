import type { PromptDefinition } from "./define.ts";

/**
 * Every prompt used by the pipeline. Add prompts here as stages are built
 * (fact-extractor, soap-writer, icd-coder, red-flag-detector, ...).
 */
export const prompts: Record<string, PromptDefinition & { id: string }> = {};
