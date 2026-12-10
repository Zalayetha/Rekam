import { createTestDb } from "@rekam/db/testing";
import { createAiClient, type McpToolCaller } from "@rekam/pipeline";
import type { LanguageModel } from "ai";
import { createApp } from "../app.ts";

/** Env the routes read; everything else (database, models, MCP) is injected. */
export const testEnv = { CORS_ORIGIN: "http://localhost:5173" };

const unusedMcp: McpToolCaller = {
  callTool: () => Promise.reject(new Error("No MCP client in this test.")),
};

/**
 * Builds the API against PGlite. `model` answers every stage; pass a mock from
 * `ai/test`. Without one, any model call fails the test.
 */
export async function createTestApp(options: { model?: Exclude<LanguageModel, string> } = {}) {
  const db = await createTestDb();
  const app = createApp({
    db,
    aiClient: () =>
      createAiClient(() => {
        if (!options.model) throw new Error("No mock model given to createTestApp.");
        return options.model;
      }),
    mcpClient: () => Promise.resolve(unusedMcp),
  });
  return { app, db };
}
