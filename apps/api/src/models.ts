import { createModelRegistry } from "@rekam/pipeline";
import type { Env } from "./env.ts";

/** Model registry for the Worker, built from its env bindings. */
export function createRegistry(env: Env) {
  return createModelRegistry({
    anthropic: { apiKey: env.ANTHROPIC_API_KEY },
    openai: { apiKey: env.OPENAI_API_KEY },
    compat: {
      name: env.OPENAI_COMPATIBLE_NAME,
      baseURL: env.OPENAI_COMPATIBLE_BASE_URL,
      apiKey: env.OPENAI_COMPATIBLE_API_KEY,
    },
  });
}
