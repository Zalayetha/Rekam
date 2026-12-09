import type { ReadableSpan } from "@opentelemetry/sdk-trace-base";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { afterAll, afterEach, beforeAll, describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";
import { createAiClient } from "./ai-client.ts";
import { liveModels, type ModelId, type ModelRegistry, type PipelineStage } from "./models.ts";
import { withPipelineTrace, type PipelineTraceInfo } from "./telemetry.ts";
import { setupTracing, type Tracing } from "./tracing.ts";

const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** A mock model that answers every call with `text`. */
const mockModel = (text: string) =>
  new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: "stop" },
      usage,
      warnings: [],
    },
    doStream: {
      stream: convertArrayToReadableStream([
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: text },
        { type: "text-end", id: "t1" },
        { type: "finish", usage, finishReason: { unified: "stop", raw: "stop" } },
      ]),
    },
  });

const traceInfo: PipelineTraceInfo = {
  consultId: "consult-1",
  mode: "live",
  models: { factExtraction: "mock:model" },
  promptVersions: ["fact-extractor@v1"],
};

// Tracing registers process-wide and can't be set up twice, so the file shares one setup.
const exporter = new InMemorySpanExporter();
let tracing: Tracing;
beforeAll(() => {
  tracing = setupTracing({ spanProcessor: new SimpleSpanProcessor(exporter) });
});
afterEach(() => exporter.reset());
afterAll(() => tracing.shutdown());

async function finishedSpans() {
  await tracing.flush();
  return exporter.getFinishedSpans();
}

const stageSpan = (spans: ReadableSpan[], stage: PipelineStage) =>
  spans.find((s) => s.attributes["gen_ai.agent.name"] === `rekam.${stage}`);

/** The stage span, its generation (`chat`) span beneath it, and the root span above it. */
function expectStageInRun(spans: ReadableSpan[], stage: PipelineStage, root: string) {
  const byId = new Map(spans.map((s) => [s.spanContext().spanId, s]));
  const ancestors = (span: ReadableSpan) => {
    const chain: ReadableSpan[] = [];
    for (let p = byId.get(span.parentSpanContext?.spanId ?? ""); p;) {
      chain.push(p);
      p = byId.get(p.parentSpanContext?.spanId ?? "");
    }
    return chain;
  };
  const stageSpanFound = stageSpan(spans, stage);
  expect(stageSpanFound, `rekam.${stage} span`).toBeDefined();
  const generation = spans.find((s) => s.attributes["gen_ai.operation.name"] === "chat");
  expect(generation, "generation span").toBeDefined();
  expect(ancestors(generation!)).toContain(stageSpanFound);
  expect(ancestors(stageSpanFound!).map((s) => s.name)).toContain(root);
}

describe("AI client", () => {
  it("generate inside a pipeline run records the stage span in that run's trace", async () => {
    const ai = createAiClient(() => mockModel("Demam 3 hari."));

    const { traceId, text } = await withPipelineTrace(traceInfo, async (id) => ({
      traceId: id,
      text: await ai.generate({ stage: "factExtraction", system: "Extract facts.", prompt: "…" }),
    }));

    expect(text).toBe("Demam 3 hari.");
    expectTypeOf(text).toEqualTypeOf<string>();
    const spans = await finishedSpans();
    expect(new Set(spans.map((s) => s.spanContext().traceId))).toEqual(new Set([traceId]));
    expectStageInRun(spans, "factExtraction", "pipeline.live");
    expect(spans.find((s) => s.name === "pipeline.live")?.attributes).toMatchObject({
      "session.id": "consult-1",
      "langfuse.trace.tags": ["mode:live", "fact-extractor@v1"],
      "langfuse.trace.metadata.consultId": '"consult-1"',
      "langfuse.trace.metadata.mode": '"live"',
    });
  });

  it("generate with a schema returns the parsed object", async () => {
    const ai = createAiClient(() => mockModel('{"code":"A09","reason":"diare akut"}'));
    const schema = z.object({ code: z.string(), reason: z.string() });

    const result = await ai.generate({ stage: "icdCoder", prompt: "…", schema });

    expect(result).toEqual({ code: "A09", reason: "diare akut" });
    expectTypeOf(result).toEqualTypeOf<{ code: string; reason: string }>();
    // A pre-built options object with a schema is typed by the schema too.
    const options = { stage: "icdCoder" as const, prompt: "…", schema };
    expectTypeOf(await ai.generate(options)).toEqualTypeOf<{ code: string; reason: string }>();
  });

  it("stream inside a pipeline run records the same stage span and yields the text so far", async () => {
    const ai = createAiClient(() => mockModel("Subjective: demam."));

    const { partials, final } = await withPipelineTrace(traceInfo, async () => {
      const result = ai.stream({ stage: "soapWriter", prompt: "…" });
      const seen: string[] = [];
      for await (const partial of result.partials) seen.push(partial);
      return { partials: seen, final: await result.final };
    });

    expect(partials.at(-1)).toBe("Subjective: demam.");
    expect(final).toBe("Subjective: demam.");
    expectTypeOf(final).toEqualTypeOf<string>();
    expectStageInRun(await finishedSpans(), "soapWriter", "pipeline.live");
  });

  it("stream with a schema yields partial objects and the validated object", async () => {
    const ai = createAiClient(() => mockModel('{"summary":"demam"}'));

    const result = ai.stream({
      stage: "soapWriter",
      prompt: "…",
      schema: z.object({ summary: z.string() }),
    });
    expectTypeOf(result.partials).toEqualTypeOf<AsyncIterable<{ summary?: string }>>();

    expect(await result.final).toEqual({ summary: "demam" });
    expectTypeOf(await result.final).toEqualTypeOf<{ summary: string }>();
  });

  it("records the stage span even when the stream is never read", async () => {
    const ai = createAiClient(() => mockModel("unread"));

    ai.stream({ stage: "soapWriter", prompt: "…" });

    await vi.waitFor(async () =>
      expect(stageSpan(await finishedSpans(), "soapWriter")).toBeDefined(),
    );
  });

  it("surfaces a mid-stream provider error to the caller and marks the span as failed", async () => {
    const failing = new MockLanguageModelV4({
      doStream: {
        stream: convertArrayToReadableStream([
          { type: "stream-start", warnings: [] },
          { type: "error", error: new Error("provider down") },
        ]),
      },
    });
    const ai = createAiClient(() => failing);

    const result = ai.stream({ stage: "icdCoder", prompt: "…" });

    await expect(async () => {
      for await (const _ of result.partials) {
        // read until the error
      }
    }).rejects.toThrow("provider down");
    await expect(result.final).rejects.toThrow("provider down");
    // SpanStatusCode.ERROR
    expect(stageSpan(await finishedSpans(), "icdCoder")?.status.code).toBe(2);
  });

  it("built from a model config and registry, uses the stage's configured model", async () => {
    const requested: ModelId[] = [];
    const registry: ModelRegistry = {
      languageModel(id) {
        requested.push(id);
        return mockModel("ok");
      },
    };
    const ai = createAiClient({ config: liveModels, registry });

    await ai.generate({ stage: "redFlagDetector", prompt: "…" });

    expect(requested).toEqual([liveModels.redFlagDetector]);
  });
});
