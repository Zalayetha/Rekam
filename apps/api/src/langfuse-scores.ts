import type { Env } from "./env.ts";
import { describeError } from "./errors.ts";

export interface ReviewScore {
  traceId: string;
  name: string;
  value: string | number;
  dataType: "CATEGORICAL" | "NUMERIC";
  comment?: string;
}

export type ScoreRecorder = (score: ReviewScore) => Promise<void>;

/**
 * Posts doctor review scores to Langfuse's public REST API (`/api/public/scores`).
 * Returns a no-op recorder when Langfuse credentials are not configured.
 */
export function createScoreRecorderFromEnv(env: Env): ScoreRecorder {
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY) {
    return async () => {};
  }

  const baseUrl = env.LANGFUSE_BASE_URL.replace(/\/+$/, "");
  const authHeader = `Basic ${btoa(`${env.LANGFUSE_PUBLIC_KEY}:${env.LANGFUSE_SECRET_KEY}`)}`;

  return async (score) => {
    try {
      const response = await fetch(`${baseUrl}/api/public/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: authHeader,
        },
        body: JSON.stringify({
          traceId: score.traceId,
          name: score.name,
          value: score.value,
          dataType: score.dataType,
          ...(score.comment ? { comment: score.comment } : {}),
        }),
      });
      if (!response.ok) {
        console.error("Langfuse score rejected", {
          name: score.name,
          statusCode: response.status,
        });
      }
    } catch (error) {
      console.error("Langfuse score failed", { scoreName: score.name, ...describeError(error) });
    }
  };
}
