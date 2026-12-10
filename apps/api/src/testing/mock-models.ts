import { MockLanguageModelV4 } from "ai/test";

const usage = {
  inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 30, text: 30, reasoning: 0 },
};

/** A mock model that answers every call with `payload` as JSON. `doGenerateCalls` records prompts. */
export function jsonModel(payload: unknown) {
  return new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify(payload) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage,
      warnings: [],
    },
  });
}

/** A mock model whose every call fails, like a provider or gateway outage. */
export function failingModel(message = "Gateway unavailable") {
  return new MockLanguageModelV4({
    doGenerate: () => Promise.reject(new Error(message)),
  });
}

/** Every prompt text a mock model received, joined, for checking what context it saw. */
export function promptTextSeenBy(model: MockLanguageModelV4): string {
  return JSON.stringify(model.doGenerateCalls.map((call) => call.prompt));
}
