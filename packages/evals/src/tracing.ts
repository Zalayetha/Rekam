import { OpenTelemetry } from "@ai-sdk/otel";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { registerTelemetry } from "ai";
import { env } from "./env.ts";

/** Registers Langfuse as the OTel exporter and AI SDK telemetry for Node runs. */
export function startTracing() {
  const processor = new LangfuseSpanProcessor({
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    baseUrl: env.LANGFUSE_BASE_URL,
    environment: "eval",
  });
  const provider = new NodeTracerProvider({ spanProcessors: [processor] });
  provider.register();
  registerTelemetry(new OpenTelemetry());
  return { shutdown: () => provider.shutdown() };
}
