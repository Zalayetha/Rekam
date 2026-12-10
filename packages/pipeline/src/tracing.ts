import { OpenTelemetry } from "@ai-sdk/otel";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { BasicTracerProvider, type SpanProcessor } from "@opentelemetry/sdk-trace-base";
import { registerTelemetry } from "ai";

/** Langfuse environment label, so each source of traffic can be filtered apart. */
export type LangfuseEnvironment = "development" | "eval" | "smoke" | "production";

export interface LangfuseTracingOptions {
  publicKey: string;
  secretKey: string;
  baseUrl?: string;
  environment: LangfuseEnvironment;
  /** "immediate" exports each span as it ends (Workers); "batched" groups them (Node). */
  exportMode?: "immediate" | "batched";
}

/** Tests pass their own processor, e.g. an in-memory exporter, instead of Langfuse. */
export type TracingOptions = LangfuseTracingOptions | { spanProcessor: SpanProcessor };

export interface Tracing {
  /** Export pending spans. On Workers, pass this to `waitUntil`. */
  flush(): Promise<void>;
  /** Flush and stop exporting. For process exit: tracing can't be set up again afterwards. */
  shutdown(): Promise<void>;
}

let current: Tracing | undefined;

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
  // Both return false when something else already registered one. Spans would then
  // go to that other setup or lose their parent, so fail loudly instead.
  if (!context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())) {
    throw new Error("setupTracing: an OpenTelemetry context manager is already registered.");
  }
  if (!trace.setGlobalTracerProvider(provider)) {
    throw new Error("setupTracing: an OpenTelemetry tracer provider is already registered.");
  }
  // registerTelemetry appends to a global list, so add the integration only once.
  // Name each stage span after its functionId (rekam.<stage>) so Langfuse shows which stage ran.
  registerTelemetry(
    new OpenTelemetry({
      agentSpanName: ({ functionId }) => functionId,
    }),
  );

  current = {
    flush: () => provider.forceFlush(),
    // Global registrations stay in place: the AI SDK and Langfuse keep the tracers
    // they were given, so a second setup in the same process would not reach them.
    shutdown: () => provider.shutdown(),
  };
  return current;
}
