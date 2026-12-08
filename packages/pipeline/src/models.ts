import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export const providerNames = ["anthropic", "openai", "compat"] as const;
export type ProviderName = (typeof providerNames)[number];

/** A model id such as `anthropic:claude-sonnet-5-5` or `compat:qwen/qwen3-32b`. */
export type ModelId = `${ProviderName}:${string}`;

/**
 * Provider keys, passed in by the host. The pipeline never reads `process.env`.
 * A provider is registered only when its keys are non-empty.
 */
export interface ProviderKeys {
  anthropic?: { apiKey?: string };
  openai?: { apiKey?: string };
  /** Any OpenAI-compatible endpoint (OpenRouter, Together, Groq, local vLLM, ...). */
  compat?: {
    /** Label shown in traces, e.g. `openrouter`. */
    name?: string;
    baseURL?: string;
    apiKey?: string;
  };
}

export interface ModelRegistry {
  languageModel(id: ModelId): Exclude<LanguageModel, string>;
}

type Factory = (modelId: string) => Exclude<LanguageModel, string>;

export function createModelRegistry(keys: ProviderKeys): ModelRegistry {
  const factories: Partial<Record<ProviderName, Factory>> = {};

  if (keys.anthropic?.apiKey) {
    const anthropic = createAnthropic({ apiKey: keys.anthropic.apiKey });
    factories.anthropic = (id) => anthropic(id);
  }
  if (keys.openai?.apiKey) {
    const openai = createOpenAI({ apiKey: keys.openai.apiKey });
    factories.openai = (id) => openai(id);
  }
  if (keys.compat?.baseURL && keys.compat.apiKey) {
    const compat = createOpenAICompatible({
      name: keys.compat.name || "compat",
      baseURL: keys.compat.baseURL,
      apiKey: keys.compat.apiKey,
    });
    factories.compat = (id) => compat(id);
  }

  return {
    languageModel(id) {
      const separator = id.indexOf(":");
      const provider = id.slice(0, separator) as ProviderName;
      const factory = factories[provider];
      if (!factory) {
        throw new Error(
          `Model "${id}" needs provider "${provider}", which is not configured. Set its keys.`,
        );
      }
      return factory(id.slice(separator + 1));
    },
  };
}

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
