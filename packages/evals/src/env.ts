// Loads the file named by DOTENV_CONFIG_PATH (the package scripts point it at the
// repo-root .env.local). Variables already set in the shell win.
import "dotenv/config";
import { z } from "zod";

export const env = z
  .object({
    ANTHROPIC_API_KEY: z.string().optional(),
    OPENAI_API_KEY: z.string().optional(),
    /** Any OpenAI-compatible endpoint, used by `compat:<model>` ids. NAME labels it in traces. */
    OPENAI_COMPATIBLE_NAME: z.string().optional(),
    // Blank is allowed: .env.example ships `OPENAI_COMPATIBLE_BASE_URL=`.
    OPENAI_COMPATIBLE_BASE_URL: z.url().or(z.literal("")).optional(),
    OPENAI_COMPATIBLE_API_KEY: z.string().optional(),
    LANGFUSE_PUBLIC_KEY: z.string().startsWith("pk-lf-"),
    LANGFUSE_SECRET_KEY: z.string().startsWith("sk-lf-"),
    LANGFUSE_BASE_URL: z.url().default("https://cloud.langfuse.com"),
    DATABASE_URL: z.string().optional(),
    QDRANT_URL: z.url().or(z.literal("")).optional(),
    QDRANT_API_KEY: z.string().optional(),
    EMBEDDING_BASE_URL: z.url().or(z.literal("")).optional(),
    EMBEDDING_API_KEY: z.string().optional(),
    EMBEDDING_MODEL: z.string().optional(),
    /**
     * One `provider:model` for every stage when `--model` isn't given. Blank keeps the
     * defaults. Checked only when used, so a typo doesn't break --model runs or sync.
     */
    FINAL_MODEL: z.string().optional(),
  })
  .parse(process.env);
