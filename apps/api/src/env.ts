import { z } from "zod";

export const envSchema = z.object({
  /** Neon pooled connection string (`neon env pull` writes it to .env.local). */
  DATABASE_URL: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  LANGFUSE_BASE_URL: z.url().default("https://cloud.langfuse.com"),
  /** Langfuse environment label. Set to `production` in the deployed Worker. */
  LANGFUSE_ENVIRONMENT: z.enum(["development", "production"]).default("development"),
  QDRANT_URL: z.string().optional(),
  QDRANT_API_KEY: z.string().optional(),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
});

export type Env = z.infer<typeof envSchema>;
export type Bindings = { [K in keyof Env]: string };
