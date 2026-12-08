import type { ReadableSpan } from "@opentelemetry/sdk-trace-base";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { afterAll, afterEach, beforeAll, describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { createAiClient } from "./ai-client.ts";
import { liveModels, type ModelId, type ModelRegistry } from "./models.ts";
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

const stageSpan = (spans: ReadableSpan[], stage: string) =>
  spans.find((s) => s.attributes["gen_ai.agent.name"] === `rekam.${stage}`);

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
    expect(stageSpan(spans, "factExtraction")).toBeDefined();
    expect(spans.find((s) => s.name === "pipeline.live")?.attributes).toMatchObject({
      "session.id": "consult-1",
      "langfuse.trace.tags": ["mode:live", "fact-extractor@v1"],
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
    expectTypeOf(ai.generate(options)).resolves.toEqualTypeOf<{ code: string; reason: string }>();
  });

  it("stream records the same stage span", async () => {
    const ai = createAiClient(() => mockModel("Subjective: demam."));

    const result = ai.stream({ stage: "soapWriter", prompt: "…" });
    let text = "";
    for await (const chunk of result.textStream) text += chunk;

    expect(text).toBe("Subjective: demam.");
    expect(stageSpan(await finishedSpans(), "soapWriter")).toBeDefined();
  });

  it("stream with a schema yields the parsed object", async () => {
    const ai = createAiClient(() => mockModel('{"summary":"demam"}'));

    const result = ai.stream({
      stage: "soapWriter",
      prompt: "…",
      schema: z.object({ summary: z.string() }),
    });

    expect(await result.output).toEqual({ summary: "demam" });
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
