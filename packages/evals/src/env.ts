import { existsSync } from "node:fs";
import { providerEnvSchema } from "@rekam/pipeline";
import { z } from "zod";

for (const name of [".env.local", ".env"]) {
  const file = new URL(`../../../${name}`, import.meta.url);
  if (existsSync(file)) process.loadEnvFile(file);
}

export const env = z
  .object({
    ...providerEnvSchema.shape,
    LANGFUSE_PUBLIC_KEY: z.string().startsWith("pk-lf-"),
    LANGFUSE_SECRET_KEY: z.string().startsWith("sk-lf-"),
    LANGFUSE_BASE_URL: z.url().default("https://cloud.langfuse.com"),
  })
  .parse(process.env);
