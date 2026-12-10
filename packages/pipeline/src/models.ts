import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export type ProviderName = "anthropic" | "openai" | "compat";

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

/** Provider variables as the hosts' env schemas name them, after parsing. */
export interface ProviderEnv {
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENAI_COMPATIBLE_NAME?: string;
  OPENAI_COMPATIBLE_BASE_URL?: string;
  OPENAI_COMPATIBLE_API_KEY?: string;
}

/** `KEY=` in an env file means "not configured". */
const unsetIfEmpty = (value: string | undefined) => value || undefined;

/** Maps a host's parsed env to provider keys. */
export function providerKeysFromEnv(env: ProviderEnv): ProviderKeys {
  return {
    anthropic: { apiKey: unsetIfEmpty(env.ANTHROPIC_API_KEY) },
    openai: { apiKey: unsetIfEmpty(env.OPENAI_API_KEY) },
    compat: {
      name: unsetIfEmpty(env.OPENAI_COMPATIBLE_NAME),
      baseURL: unsetIfEmpty(env.OPENAI_COMPATIBLE_BASE_URL),
      apiKey: unsetIfEmpty(env.OPENAI_COMPATIBLE_API_KEY),
    },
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
  const { baseURL, apiKey, name } = keys.compat ?? {};
  if (baseURL && apiKey) {
    const compat = createOpenAICompatible({
      name: name || "compat",
      baseURL,
      apiKey,
      // Send the JSON schema as `response_format`; without it the model never sees enums.
      supportsStructuredOutputs: true,
    });
    factories.compat = (id) => compat(id);
  } else if (baseURL || apiKey) {
    const missing = baseURL
      ? "API key (OPENAI_COMPATIBLE_API_KEY)"
      : "base URL (OPENAI_COMPATIBLE_BASE_URL)";
    throw new Error(
      `The compat provider needs both a base URL and an API key: missing ${missing}.`,
    );
  }

  return {
    languageModel(id) {
      const separator = id.indexOf(":");
      if (separator <= 0) throw new Error(`Model id "${id}" must look like "provider:model".`);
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

/** The model the config assigns to a stage. */
export function modelFor(registry: ModelRegistry, config: ModelConfig, stage: PipelineStage) {
  return registry.languageModel(config[stage]);
}
