import { OpenTelemetry } from "@ai-sdk/otel";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { BasicTracerProvider, type SpanProcessor } from "@opentelemetry/sdk-trace-base";
import { registerTelemetry } from "ai";

export interface LangfuseTracingOptions {
  publicKey: string;
  secretKey: string;
  baseUrl?: string;
  /** Langfuse environment label: development, eval, smoke or production. */
  environment: string;
  /** "immediate" exports each span as it ends (Workers); "batched" groups them (Node). */
  exportMode?: "immediate" | "batched";
}

/** Tests pass their own processor, e.g. an in-memory exporter, instead of Langfuse. */
export type TracingOptions = LangfuseTracingOptions | { spanProcessor: SpanProcessor };

export interface Tracing {
  /** Export pending spans. On Workers, pass this to `waitUntil`. */
  flush(): Promise<void>;
  /** Flush, then unregister, so `setupTracing` can be called again. */
  shutdown(): Promise<void>;
}

let current: Tracing | undefined;
let telemetryRegistered = false;

/**
 * Sends AI SDK telemetry and pipeline traces to Langfuse. Works on Node and
 * Cloudflare Workers. Registers once: later calls return the same handle.
 * Hosts skip calling it when Langfuse keys are missing, which leaves tracing off.
 */
export function setupTracing(options: TracingOptions): Tracing {
  if (current) return current;

  const processor =
    "spanProcessor" in options
      ? options.spanProcessor
      : new LangfuseSpanProcessor({
          publicKey: options.publicKey,
          secretKey: options.secretKey,
          baseUrl: options.baseUrl,
          environment: options.environment,
          exportMode: options.exportMode,
        });
  const provider = new BasicTracerProvider({ spanProcessors: [processor] });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
  // registerTelemetry appends to a global list, so add the integration only once.
  if (!telemetryRegistered) {
    registerTelemetry(new OpenTelemetry());
    telemetryRegistered = true;
  }

  const handle: Tracing = {
    flush: () => provider.forceFlush(),
    async shutdown() {
      await provider.shutdown();
      trace.disable();
      context.disable();
      current = undefined;
    },
  };
  current = handle;
  return handle;
}
