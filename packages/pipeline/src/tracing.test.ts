import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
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

// Tracing registers process-wide and can't be set up twice, so the file shares one setup.
const exporter = new InMemorySpanExporter();
let tracing: Tracing;
beforeAll(() => {
  tracing = setupTracing({ spanProcessor: new SimpleSpanProcessor(exporter) });
});
afterEach(() => exporter.reset());
afterAll(() => tracing.shutdown());

describe("setupTracing", () => {
  it("puts a model call made inside a pipeline run into that run's trace", async () => {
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
    expect(new Set(spans.map((s) => s.spanContext().traceId))).toEqual(new Set([traceId]));

    const root = spans.find((s) => s.name === "pipeline.live");
    expect(root?.attributes).toMatchObject({
      "session.id": "consult-1",
      "langfuse.trace.tags": ["mode:live", "fact-extractor@v1"],
      "langfuse.trace.metadata.consultId": '"consult-1"',
      "langfuse.trace.metadata.mode": '"live"',
    });

    const stage = spans.find((s) => s.name === "rekam.factExtraction");
    expect(stage).toBeDefined();
    expect(stage?.attributes["gen_ai.agent.name"]).toBe("rekam.factExtraction");
    // The stage span sits under the pipeline run's root span.
    const byId = new Map(spans.map((s) => [s.spanContext().spanId, s]));
    let ancestor = stage;
    while (ancestor && ancestor !== root) {
      ancestor = byId.get(ancestor.parentSpanContext?.spanId ?? "");
    }
    expect(ancestor).toBe(root);
  });

  it("returns the same handle when called twice, and exports each span once", async () => {
    expect(setupTracing({ spanProcessor: new SimpleSpanProcessor(exporter) })).toBe(tracing);

    await withPipelineTrace(traceInfo, () =>
      generateText({
        model: mockModel(),
        prompt: "hi",
        telemetry: stageTelemetry("factExtraction"),
      }),
    );
    await tracing.flush();

    const names = exporter.getFinishedSpans().map((s) => s.name);
    expect(names.filter((n) => n === "pipeline.live")).toHaveLength(1);
    expect(names.filter((n) => n === "rekam.factExtraction")).toHaveLength(1);
  });

  it("falls back to the default span name when no functionId is given", async () => {
    await withPipelineTrace(traceInfo, () =>
      generateText({
        model: mockModel(),
        prompt: "hi",
      }),
    );
    await tracing.flush();

    const names = exporter.getFinishedSpans().map((s) => s.name);
    expect(names).toContain("invoke_agent mock-model-id");
  });
});
