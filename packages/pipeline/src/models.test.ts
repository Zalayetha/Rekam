import { describe, expect, it } from "vitest";
import { createModelRegistry } from "./models.ts";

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
});
