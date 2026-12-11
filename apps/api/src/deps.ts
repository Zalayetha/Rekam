import { createDb, type Db } from "@rekam/db";
import { createInProcessClient, createPgvectorSearcherFromEnv } from "@rekam/mcp-medical";
import {
  createAiClient,
  createModelRegistry,
  finalModels,
  liveModels,
  providerKeysFromEnv,
  withModelOverride,
  type McpToolCaller,
  type ModelRegistry,
} from "@rekam/pipeline";
import type { AppDeps } from "./app.ts";
import type { Env } from "./env.ts";
import { createScoreRecorderFromEnv } from "./langfuse-scores.ts";

/**
 * The real dependencies for the Workers runtime. Each one is built on first use, so a
 * bad database URL or provider config fails only the routes that need it, not
 * `/api/health`.
 */
export function createDepsFromEnv(env: Env): AppDeps {
  let db: Db | undefined;
  let registry: ModelRegistry | undefined;
  let mcp: Promise<McpToolCaller> | undefined;

  return {
    get db() {
      db ??= createDb(env.DATABASE_URL);
      return db;
    },
    ai: (mode) => {
      registry ??= createModelRegistry(providerKeysFromEnv(env));
      // LIVE_MODEL / FINAL_MODEL override every stage; the ids are recorded on each run.
      const models =
        mode === "live"
          ? withModelOverride(liveModels, env.LIVE_MODEL)
          : withModelOverride(finalModels, env.FINAL_MODEL);
      return { client: createAiClient({ config: models, registry }), models };
    },
    mcpClient: () => {
      // A static import on purpose: a dynamic import() of the MCP SDK breaks its module
      // init order in the Workers bundle ("ZodMiniLiteral is not a constructor").
      mcp ??= createInProcessClient({ icdSearcher: createPgvectorSearcherFromEnv(env) }).catch(
        (error: unknown) => {
          mcp = undefined; // let the next call try again
          throw error;
        },
      );
      return mcp;
    },
    recordScore: createScoreRecorderFromEnv(env),
  };
}
