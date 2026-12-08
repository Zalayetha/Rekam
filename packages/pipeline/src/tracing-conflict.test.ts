import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { describe, expect, it } from "vitest";
import { setupTracing } from "./tracing.ts";

// Own file: setupTracing registers process-wide, and this test must run before any setup.
describe("setupTracing", () => {
  it("refuses to start when another context manager is already registered", () => {
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());

    expect(() =>
      setupTracing({ spanProcessor: new SimpleSpanProcessor(new InMemorySpanExporter()) }),
    ).toThrow("setupTracing: an OpenTelemetry context manager is already registered.");
  });
});
