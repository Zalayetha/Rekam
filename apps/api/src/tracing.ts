/**
 * Langfuse tracing on Cloudflare Workers, through the pipeline's shared setup.
 * Spans are exported as they end and flushed in `waitUntil`, so the response is
 * not held up.
 */
import { setupTracing, type Tracing } from "@rekam/pipeline";
import type { Env } from "./env.ts";

let tracing: Tracing | undefined;

/** Registers tracing once per isolate. Returns undefined when Langfuse keys are missing. */
export function ensureTracing(env: Env): Tracing | undefined {
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY) return undefined;
  tracing ??= setupTracing({
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    baseUrl: env.LANGFUSE_BASE_URL,
    environment: env.LANGFUSE_ENVIRONMENT,
    exportMode: "immediate",
  });
  return tracing;
}

/** Flush pending spans after the response, without delaying it. */
export function flushTracing(ctx: Pick<ExecutionContext, "waitUntil">) {
  if (tracing) ctx.waitUntil(tracing.flush());
}
