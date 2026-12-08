// Loads the file named by DOTENV_CONFIG_PATH (the package scripts point it at the
// repo-root .env.local). Variables already set in the shell win.
import "dotenv/config";
import { z } from "zod";

export const env = z
  .object({
    ANTHROPIC_API_KEY: z.string().min(1),
    OPENAI_API_KEY: z.string().optional(),
    LANGFUSE_PUBLIC_KEY: z.string().startsWith("pk-lf-"),
    LANGFUSE_SECRET_KEY: z.string().startsWith("sk-lf-"),
    LANGFUSE_BASE_URL: z.url().default("https://cloud.langfuse.com"),
  })
  .parse(process.env);
