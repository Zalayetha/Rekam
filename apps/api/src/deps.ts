import { createDb, type Db } from "@rekam/db";
import { createInProcessClient, createQdrantSearcherFromEnv } from "@rekam/mcp-medical";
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
    aiClient: (mode) => {
      registry ??= createModelRegistry(providerKeysFromEnv(env));
      const config =
        mode === "live"
          ? withModelOverride(liveModels, env.LIVE_MODEL)
          : withModelOverride(finalModels, env.FINAL_MODEL);
      return createAiClient({ config, registry });
    },
    mcpClient: () => {
      // A static import on purpose: a dynamic import() of the MCP SDK breaks its module
      // init order in the Workers bundle ("ZodMiniLiteral is not a constructor").
      mcp ??= createInProcessClient({ icdSearcher: createQdrantSearcherFromEnv(env) }).catch(
        (error: unknown) => {
          mcp = undefined; // let the next call try again
          throw error;
        },
      );
      return mcp;
    },
  };
}
