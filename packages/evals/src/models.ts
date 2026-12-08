import { createModelRegistry } from "@rekam/pipeline";
import { env } from "./env.ts";

/** Model registry for eval runs, built from `.env.local`. */
export const registry = createModelRegistry({
  anthropic: { apiKey: env.ANTHROPIC_API_KEY },
  openai: { apiKey: env.OPENAI_API_KEY },
  compat: {
    name: env.OPENAI_COMPATIBLE_NAME,
    baseURL: env.OPENAI_COMPATIBLE_BASE_URL,
    apiKey: env.OPENAI_COMPATIBLE_API_KEY,
  },
});
