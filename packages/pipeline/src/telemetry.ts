import { propagateAttributes, startActiveObservation } from "@langfuse/tracing";

export interface PipelineTraceInfo {
  consultId: string;
  mode: "live" | "final";
  models: Record<string, string>;
  promptVersions: string[];
}

/**
 * Wraps one pipeline run in a single Langfuse trace. AI SDK calls inside `fn`
 * become child spans once the host has registered `@ai-sdk/otel` and a tracer
 * provider with the Langfuse span processor (see apps/api and packages/evals).
 * Without a registered provider this is a no-op.
 */
export function withPipelineTrace<T>(
  info: PipelineTraceInfo,
  fn: (traceId: string) => Promise<T>,
): Promise<T> {
  return startActiveObservation(`pipeline.${info.mode}`, async (span) =>
    propagateAttributes(
      {
        sessionId: info.consultId,
        tags: [`mode:${info.mode}`, ...info.promptVersions],
        metadata: { consultId: info.consultId, mode: info.mode, ...info.models },
      },
      () => fn(span.traceId),
    ),
  );
}

/** Per-call AI SDK telemetry settings: groups spans by pipeline stage. */
export function stageTelemetry(stage: string) {
  return { functionId: `rekam.${stage}` } as const;
}
