import { describe, expect, it } from "vitest";
import {
  createModelRegistry,
  finalModels,
  liveModels,
  modelFor,
  modelIdSchema,
  providerKeysFromEnv,
  withModelOverride,
} from "./models.ts";

describe("createModelRegistry", () => {
  it("resolves models only for providers whose keys were given", () => {
    const registry = createModelRegistry({ anthropic: { apiKey: "sk-ant-test" } });

    const model = registry.languageModel("anthropic:claude-haiku-5-5");
    expect(model.modelId).toBe("claude-haiku-5-5");
    expect(model.provider).toContain("anthropic");

    expect(() => registry.languageModel("openai:gpt-5")).toThrow(/openai/);
  });

  it("skips a provider whose key is empty", () => {
    const registry = createModelRegistry({
      anthropic: { apiKey: "" },
      openai: { apiKey: undefined },
    });

    expect(() => registry.languageModel("anthropic:claude-haiku-5-5")).toThrow(/anthropic/);
    expect(() => registry.languageModel("openai:gpt-5")).toThrow(/openai/);
  });

  it("resolves compat:<model> through an OpenAI-compatible endpoint, labelled with its name", () => {
    const registry = createModelRegistry({
      compat: { name: "openrouter", baseURL: "https://openrouter.ai/api/v1", apiKey: "sk-or-test" },
    });

    const model = registry.languageModel("compat:qwen/qwen3-32b");
    expect(model.modelId).toBe("qwen/qwen3-32b");
    expect(model.provider).toContain("openrouter");
  });

  it("names the missing provider when a model id uses one that was not registered", () => {
    const registry = createModelRegistry({});

    expect(() => registry.languageModel("compat:some-model")).toThrow(
      'Model "compat:some-model" needs provider "compat", which is not configured. Set its keys.',
    );
  });

  it("rejects a half-configured compat provider, naming what is missing", () => {
    expect(() => createModelRegistry({ compat: { baseURL: "https://example.com/v1" } })).toThrow(
      "The compat provider needs both a base URL and an API key: missing API key (OPENAI_COMPATIBLE_API_KEY).",
    );
    expect(() => createModelRegistry({ compat: { apiKey: "sk-test" } })).toThrow(
      "The compat provider needs both a base URL and an API key: missing base URL (OPENAI_COMPATIBLE_BASE_URL).",
    );
  });

  it("rejects a model id without a provider prefix", () => {
    const registry = createModelRegistry({ anthropic: { apiKey: "sk-ant-test" } });

    expect(() => registry.languageModel("claude" as never)).toThrow(
      'Model id "claude" must look like "provider:model".',
    );
  });
});

describe("modelFor", () => {
  it("returns the model configured for a stage", () => {
    const registry = createModelRegistry({ anthropic: { apiKey: "sk-ant-test" } });

    expect(modelFor(registry, liveModels, "factExtraction").modelId).toBe("claude-haiku-5-5");
  });
});

describe("providerKeysFromEnv", () => {
  it("maps env variables to provider keys, treating empty strings as unset", () => {
    const registry = createModelRegistry(
      providerKeysFromEnv({
        ANTHROPIC_API_KEY: "",
        OPENAI_API_KEY: "sk-openai-test",
        OPENAI_COMPATIBLE_NAME: "groq",
        OPENAI_COMPATIBLE_BASE_URL: "https://api.groq.com/openai/v1",
        OPENAI_COMPATIBLE_API_KEY: "gsk-test",
      }),
    );

    expect(() => registry.languageModel("anthropic:claude-haiku-5-5")).toThrow(/anthropic/);
    expect(registry.languageModel("openai:gpt-5").provider).toContain("openai");
    expect(registry.languageModel("compat:llama-4").provider).toContain("groq");
  });
});

describe("withModelOverride", () => {
  it("uses one model for every stage when an override is given", () => {
    expect(withModelOverride(liveModels, "compat:gpt-6-luna")).toEqual({
      factExtraction: "compat:gpt-6-luna",
      soapWriter: "compat:gpt-6-luna",
      icdCoder: "compat:gpt-6-luna",
      redFlagDetector: "compat:gpt-6-luna",
      evidenceVerifier: "compat:gpt-6-luna",
    });
  });

  it.each([undefined, ""])("keeps the default config when the override is %j", (override) => {
    expect(withModelOverride(finalModels, override)).toBe(finalModels);
  });
});

describe("modelIdSchema", () => {
  it.each(["anthropic:claude-haiku-5-5", "openai:gpt-6-astra", "compat:qwen/qwen3-32b"])(
    "accepts %s",
    (id) => {
      expect(modelIdSchema.parse(id)).toBe(id);
    },
  );

  it.each(["gpt-6-luna", "compat:", "mistral:large", " compat:gpt-6-luna"])(
    "rejects %j with the expected shape in the message",
    (id) => {
      expect(() => modelIdSchema.parse(id)).toThrow(/provider:model/);
    },
  );
});
