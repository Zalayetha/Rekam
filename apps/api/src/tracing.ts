/**
 * Langfuse tracing on Cloudflare Workers, through the pipeline's shared setup.
 * Spans are exported as they end and flushed in `waitUntil`, so the response is
 * not held up.
 */
import { setupTracing, type Tracing } from "@rekam/pipeline";
import type { Env } from "./env.ts";

/**
 * Sets tracing up on first use in the isolate; later calls return the same handle.
 * Returns undefined when Langfuse keys are missing, which leaves tracing off.
 */
export function ensureTracing(env: Env): Tracing | undefined {
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY) return undefined;
  return setupTracing({
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    baseUrl: env.LANGFUSE_BASE_URL,
    environment: "development",
    exportMode: "immediate",
  });
}
