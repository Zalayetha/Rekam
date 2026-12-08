import { setupTracing } from "@rekam/pipeline";
import { env } from "./env.ts";

/** Sends eval runs to Langfuse under the `eval` environment. */
export function startTracing() {
  return setupTracing({
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    baseUrl: env.LANGFUSE_BASE_URL,
    environment: "eval",
    exportMode: "batched",
  });
}
