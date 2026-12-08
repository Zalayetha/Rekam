/**
 * Langfuse tracing on Cloudflare Workers (PRD day-1 spike).
 *
 * AI SDK telemetry -> @ai-sdk/otel -> OTel tracer provider -> LangfuseSpanProcessor.
 * Spans are exported immediately and flushed in `waitUntil`, so the response is
 * not held up. If this proves unreliable on Workers, fall back to the Langfuse JS
 * client with explicit flushing in `waitUntil`.
 */
import { OpenTelemetry } from "@ai-sdk/otel";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { BasicTracerProvider } from "@opentelemetry/sdk-trace-base";
import { registerTelemetry } from "ai";
import type { Env } from "./env.ts";

let processor: LangfuseSpanProcessor | undefined;

/** Registers tracing once per isolate. Returns undefined when Langfuse keys are missing. */
export function ensureTracing(env: Env): LangfuseSpanProcessor | undefined {
  if (processor) return processor;
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY) return undefined;

  processor = new LangfuseSpanProcessor({
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    baseUrl: env.LANGFUSE_BASE_URL,
    exportMode: "immediate",
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [processor] }));
  registerTelemetry(new OpenTelemetry());
  return processor;
}

/** Flush pending spans after the response, without delaying it. */
export function flushTracing(ctx: Pick<ExecutionContext, "waitUntil">) {
  if (processor) ctx.waitUntil(processor.forceFlush());
}
