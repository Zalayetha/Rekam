import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

const usage = {
  inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 30, text: 30, reasoning: 0 },
};

/** Build a two-chunk text stream for `payload` so `streamText` emits partial objects. */
export function jsonStream(payload: unknown) {
  const text = JSON.stringify(payload);
  const mid = Math.floor(text.length / 2);
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: "text-start" as const, id: "t1" },
        { type: "text-delta" as const, id: "t1", delta: text.slice(0, mid) },
        { type: "text-delta" as const, id: "t1", delta: text.slice(mid) },
        { type: "text-end" as const, id: "t1" },
        {
          type: "finish" as const,
          finishReason: { unified: "stop" as const, raw: "stop" },
          usage,
        },
      ],
    }),
  };
}

/** A mock model that answers every call with `payload` as JSON. `doGenerateCalls` records prompts. */
export function jsonModel(payload: unknown) {
  return new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify(payload) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage,
      warnings: [],
    },
    doStream: () => Promise.resolve(jsonStream(payload)),
  });
}

/** A mock model whose every call fails, like a provider or gateway outage. */
export function failingModel(message = "Gateway unavailable") {
  return new MockLanguageModelV4({
    doGenerate: () => Promise.reject(new Error(message)),
    doStream: () => Promise.reject(new Error(message)),
  });
}

/** Every prompt text a mock model received, joined, for checking what context it saw. */
export function promptTextSeenBy(model: MockLanguageModelV4): string {
  return JSON.stringify(model.doGenerateCalls.map((call) => call.prompt));
}
