import { existsSync } from "node:fs";
import { z } from "zod";

for (const name of [".env.local", ".env"]) {
  const file = new URL(`../../../${name}`, import.meta.url);
  if (existsSync(file)) process.loadEnvFile(file);
}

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
  })
  .parse(process.env);
