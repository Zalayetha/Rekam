import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import { createProviderRegistry } from "ai";

/**
 * Model registry. Ids look like `anthropic:claude-sonnet-5-5`.
 * Providers read their keys from ANTHROPIC_API_KEY / OPENAI_API_KEY.
 */
export const registry = createProviderRegistry({ anthropic, openai });

export type ModelId = Parameters<typeof registry.languageModel>[0];

export const pipelineStages = [
  "factExtraction",
  "soapWriter",
  "icdCoder",
  "redFlagDetector",
  "evidenceVerifier",
] as const;

export type PipelineStage = (typeof pipelineStages)[number];
export type ModelConfig = Record<PipelineStage, ModelId>;

/** Live mode runs after every patient message: cheap and fast. */
export const liveModels: ModelConfig = {
  factExtraction: "anthropic:claude-haiku-5-5",
  soapWriter: "anthropic:claude-haiku-5-5",
  icdCoder: "anthropic:claude-haiku-5-5",
  redFlagDetector: "anthropic:claude-haiku-5-5",
  evidenceVerifier: "anthropic:claude-haiku-5-5",
};

/** Final mode runs on demand: stronger model. */
export const finalModels: ModelConfig = {
  factExtraction: "anthropic:claude-sonnet-5-5",
  soapWriter: "anthropic:claude-sonnet-5-5",
  icdCoder: "anthropic:claude-sonnet-5-5",
  redFlagDetector: "anthropic:claude-sonnet-5-5",
  evidenceVerifier: "anthropic:claude-haiku-5-5",
};

export function modelFor(config: ModelConfig, stage: PipelineStage) {
  return registry.languageModel(config[stage]);
}
