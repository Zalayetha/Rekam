import { createTestDb } from "@rekam/db/testing";
import {
  createAiClient,
  type McpToolCaller,
  type ModelConfig,
  type PipelineStage,
} from "@rekam/pipeline";
import type { LanguageModel } from "ai";
import { createApp } from "../app.ts";
import type { ScoreRecorder } from "../langfuse-scores.ts";

/** Env the routes read; everything else (database, models, MCP) is injected. */
export const testEnv = { CORS_ORIGIN: "http://localhost:5173" };

/** The model id recorded for every stage in tests. */
export const TEST_MODEL_ID = "compat:mock-test";

const testModels: ModelConfig = {
  factExtraction: TEST_MODEL_ID,
  soapWriter: TEST_MODEL_ID,
  icdCoder: TEST_MODEL_ID,
  redFlagDetector: TEST_MODEL_ID,
  evidenceVerifier: TEST_MODEL_ID,
};

const noMcp: McpToolCaller = {
  callTool: () => Promise.reject(new Error("No MCP client given to createTestApp.")),
};

export interface TestAppOptions {
  /** The mock model (from `ai/test`) that answers a stage. Without it, model calls fail. */
  models?: (stage: PipelineStage) => Exclude<LanguageModel, string>;
  /** The MCP tools final mode calls. Without it, MCP calls fail. */
  mcp?: McpToolCaller;
  /** Captures Langfuse scores emitted by review actions and sign-off. */
  recordScore?: ScoreRecorder;
}

/** Builds the API against PGlite, with mock models and MCP tools. */
export async function createTestApp(options: TestAppOptions = {}) {
  const db = await createTestDb();
  const app = createApp({
    db,
    ai: () => ({
      client: createAiClient((stage) => {
        if (!options.models) throw new Error("No mock models given to createTestApp.");
        return options.models(stage);
      }),
      models: testModels,
    }),
    mcpClient: () => Promise.resolve(options.mcp ?? noMcp),
    recordScore: options.recordScore,
  });
  return { app, db };
}
