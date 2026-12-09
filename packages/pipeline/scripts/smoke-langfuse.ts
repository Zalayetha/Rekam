/**
 * `pnpm --filter @rekam/pipeline smoke:langfuse [--real] [--model <id>]`
 *
 * Proves traces reach Langfuse: runs one AI-client call as a live-mode pipeline
 * run under environment `smoke`, flushes, then reads the trace back from the
 * Langfuse public API until every check passes or about 60 seconds have gone.
 * Uses a mock model unless `--real` is given (default model: the live-mode
 * fact-extraction model). Not part of `pnpm check`.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import {
  createAiClient,
  createModelRegistry,
  liveModels,
  type ModelId,
  providerKeysFromEnv,
  setupTracing,
  withPipelineTrace,
} from "../src/index.ts";

const STAGE = "factExtraction";
const TIMEOUT_MS = 60_000;
const POLL_MS = 3_000;

const USAGE = "Usage: smoke:langfuse [--real] [--model <provider:model>]";
let args: { real: boolean; model?: string };
try {
  ({ values: args } = parseArgs({
    options: { real: { type: "boolean", default: false }, model: { type: "string" } },
  }));
} catch (error) {
  fail(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
}

const env = z
  .object({
    LANGFUSE_PUBLIC_KEY: z
      .string()
      .startsWith("pk-lf-", "LANGFUSE_PUBLIC_KEY must start with pk-lf-"),
    LANGFUSE_SECRET_KEY: z
      .string()
      .startsWith("sk-lf-", "LANGFUSE_SECRET_KEY must start with sk-lf-"),
    LANGFUSE_BASE_URL: z.url().default("https://cloud.langfuse.com"),
  })
  .safeParse(process.env);
if (!env.success)
  fail(`Langfuse keys missing or invalid in .env.local:\n${z.prettifyError(env.error)}`);
const { LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL } = env.data;

const modelId = (args.model ?? liveModels[STAGE]) as ModelId;
let model: LanguageModel;
try {
  model = args.real
    ? createModelRegistry(providerKeysFromEnv(process.env)).languageModel(modelId)
    : mockModel();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const tracing = setupTracing({
  publicKey: LANGFUSE_PUBLIC_KEY,
  secretKey: LANGFUSE_SECRET_KEY,
  baseUrl: LANGFUSE_BASE_URL,
  environment: "smoke",
  exportMode: "immediate",
});
const ai = createAiClient(() => model);
const consultId = `smoke-${randomUUID()}`;

console.log(
  `Sending a live-mode pipeline run (${args.real ? modelId : "mock model"}) to ${LANGFUSE_BASE_URL}…`,
);
let traceId: string;
try {
  traceId = await withPipelineTrace(
    {
      consultId,
      mode: "live",
      models: { [STAGE]: args.real ? modelId : "mock" },
      promptVersions: [],
    },
    async (id) => {
      await ai.generate({ stage: STAGE, prompt: "Reply with the single word: ok." });
      return id;
    },
  );
} catch (error) {
  await tracing.shutdown();
  fail(`The model call failed: ${error instanceof Error ? error.message : String(error)}`);
}
await tracing.shutdown();
console.log(`Trace ${traceId}. Waiting for Langfuse to ingest it…`);

const problems = await pollUntilChecksPass(traceId);
if (problems.length > 0) {
  fail(`Trace ${traceId} did not pass within ${TIMEOUT_MS / 1000}s:\n- ${problems.join("\n- ")}`);
}
console.log(`OK: trace ${traceId} reached Langfuse with every check passing.`);

// ---

interface Observation {
  id: string;
  name: string;
  type: string;
  environment: string;
  parentObservationId: string | null;
  sessionId: string | null;
  tags: string[] | null;
  metadata: Record<string, unknown> | null;
  usageDetails: Record<string, number> | null;
}

/** Reads the trace back every few seconds until every check passes or the deadline passes. */
async function pollUntilChecksPass(
  id: string,
  deadline = Date.now() + TIMEOUT_MS,
): Promise<string[]> {
  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  const unmet = check(await fetchObservations(id));
  if (unmet.length === 0 || Date.now() >= deadline) return unmet;
  return pollUntilChecksPass(id, deadline);
}

async function fetchObservations(id: string): Promise<Observation[]> {
  const url = new URL("/api/public/v2/observations", LANGFUSE_BASE_URL);
  url.searchParams.set("traceId", id);
  url.searchParams.set("fields", "core,basic,metadata,usage,trace_context");
  url.searchParams.set("limit", "100");
  const auth = Buffer.from(`${LANGFUSE_PUBLIC_KEY}:${LANGFUSE_SECRET_KEY}`).toString("base64");
  const res = await fetch(url, { headers: { Authorization: `Basic ${auth}` } });
  if (res.status === 401 || res.status === 403) {
    fail(
      `Langfuse rejected the keys (HTTP ${res.status}). Check LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY.`,
    );
  }
  if (!res.ok) return [];
  return ((await res.json()) as { data?: Observation[] }).data ?? [];
}

/** Every check that does not hold yet, in words. Empty means the trace is complete. */
function check(observations: Observation[]): string[] {
  const failures: string[] = [];
  const root = observations.find((o) => o.name === "pipeline.live" && !o.parentObservationId);
  if (!root) return ["the pipeline run's root observation (pipeline.live) has not arrived"];

  const wrongEnv = observations.filter((o) => o.environment !== "smoke");
  if (wrongEnv.length > 0) {
    failures.push(
      `environment is not "smoke" on: ${wrongEnv.map((o) => `${o.name} (${o.environment})`).join(", ")}`,
    );
  }
  if (!root.tags?.includes("mode:live"))
    failures.push(`tag "mode:live" missing (tags: ${JSON.stringify(root.tags)})`);
  if (root.sessionId !== consultId)
    failures.push(`session is ${root.sessionId}, expected the consult id ${consultId}`);

  const stage = observations.find(
    (o) => o.type === "AGENT" && o.metadata?.["attributes.gen_ai.agent.name"] === `rekam.${STAGE}`,
  );
  if (!stage) {
    failures.push(`no AGENT observation tagged rekam.${STAGE}`);
    return failures;
  }
  const byId = new Map(observations.map((o) => [o.id, o]));
  const isUnderStage = (o: Observation) => {
    for (
      let p = byId.get(o.parentObservationId ?? "");
      p;
      p = byId.get(p.parentObservationId ?? "")
    ) {
      if (p === stage) return true;
    }
    return false;
  };
  const generation = observations.find((o) => o.type === "GENERATION" && isUnderStage(o));
  if (!generation) failures.push(`no GENERATION observation under rekam.${STAGE}`);
  else if (!(generation.usageDetails?.total && generation.usageDetails.total > 0)) {
    failures.push(
      `the generation has no token usage (usageDetails: ${JSON.stringify(generation.usageDetails)})`,
    );
  }
  return failures;
}

function mockModel() {
  return new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: "ok" }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });
}

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}
