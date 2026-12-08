import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it } from "vitest";
import { stageTelemetry, withPipelineTrace, type PipelineTraceInfo } from "./telemetry.ts";
import { setupTracing, type Tracing } from "./tracing.ts";

const mockModel = () =>
  new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: "ok" }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });

const traceInfo: PipelineTraceInfo = {
  consultId: "consult-1",
  mode: "live",
  models: { factExtraction: "mock:model" },
  promptVersions: ["fact-extractor@v1"],
};

describe("setupTracing", () => {
  let tracing: Tracing | undefined;
  afterEach(async () => {
    await tracing?.shutdown();
    tracing = undefined;
  });

  it("puts a model call made inside a pipeline run into that run's trace", async () => {
    const exporter = new InMemorySpanExporter();
    tracing = setupTracing({ spanProcessor: new SimpleSpanProcessor(exporter) });

    const traceId = await withPipelineTrace(traceInfo, async (id) => {
      await generateText({
        model: mockModel(),
        prompt: "hi",
        telemetry: stageTelemetry("factExtraction"),
      });
      return id;
    });
    await tracing.flush();

    const spans = exporter.getFinishedSpans();
    expect(spans.length).toBeGreaterThan(1);
    expect(new Set(spans.map((s) => s.spanContext().traceId))).toEqual(new Set([traceId]));

    const allAttributes = spans.flatMap((s) => Object.values(s.attributes));
    expect(allAttributes).toContain("rekam.factExtraction");

    const root = spans.find((s) => s.name === "pipeline.live");
    expect(JSON.stringify(root?.attributes)).toContain("consult-1");
    expect(JSON.stringify(root?.attributes)).toContain("fact-extractor@v1");
  });

  it("returns the same handle when called twice", () => {
    const processor = new SimpleSpanProcessor(new InMemorySpanExporter());
    tracing = setupTracing({ spanProcessor: processor });
    expect(setupTracing({ spanProcessor: processor })).toBe(tracing);
  });
});
