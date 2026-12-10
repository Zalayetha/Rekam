import { z } from "zod";

export const envSchema = z.object({
  /** Neon pooled connection string (`neon env pull` writes it to .env.local). */
  DATABASE_URL: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  /** Any OpenAI-compatible endpoint, used by `compat:<model>` ids. NAME labels it in traces. */
  OPENAI_COMPATIBLE_NAME: z.string().optional(),
  // Blank is allowed: .env.example ships `OPENAI_COMPATIBLE_BASE_URL=`.
  OPENAI_COMPATIBLE_BASE_URL: z.url().or(z.literal("")).optional(),
  OPENAI_COMPATIBLE_API_KEY: z.string().optional(),
  /**
   * One `provider:model` for every live-mode stage, e.g. `compat:gpt-6-luna`. Unset or
   * blank keeps the pipeline's defaults. Checked on first use, so a typo fails only the
   * AI routes.
   */
  LIVE_MODEL: z.string().optional(),
  /** Like LIVE_MODEL, for final mode (draft notes). */
  FINAL_MODEL: z.string().optional(),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  LANGFUSE_BASE_URL: z.url().default("https://cloud.langfuse.com"),
  QDRANT_URL: z.string().optional(),
  QDRANT_API_KEY: z.string().optional(),
  /** Dedicated embedding endpoint (e.g. OpenRouter `https://openrouter.ai/api/v1`), separate from chat gateway. */
  EMBEDDING_BASE_URL: z.url().or(z.literal("")).optional(),
  EMBEDDING_API_KEY: z.string().optional(),
  /** Embedding model for ICD search queries; must match the one the pgvector index was built with. */
  EMBEDDING_MODEL: z.string().optional(),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  /** Enables dev-only debug routes (e.g. POST /api/debug/trace). Set only in .env.local. */
  ENABLE_DEBUG_ROUTES: z.enum(["true", "false"]).or(z.literal("")).optional(),
});

export type Env = z.infer<typeof envSchema>;
export type Bindings = { [K in keyof Env]: string };
