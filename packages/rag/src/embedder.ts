import { z } from "zod";

export const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";

export type EmbedTextsFn = (texts: string[]) => Promise<number[][]>;

export interface OpenAiEmbedderOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
}

export interface EmbedderEnv {
  EMBEDDING_BASE_URL?: string;
  EMBEDDING_API_KEY?: string;
  EMBEDDING_MODEL?: string;
  OPENAI_API_KEY?: string;
  OPENAI_COMPATIBLE_BASE_URL?: string;
  OPENAI_COMPATIBLE_API_KEY?: string;
}

const embeddingResponseSchema = z.object({
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.array(z.number()),
    }),
  ),
});

/**
 * Calls an OpenAI or OpenAI-compatible `/embeddings` endpoint using standard
 * `fetch` (works in both Node and Cloudflare Workers).
 */
export function createOpenAiEmbedder(options: OpenAiEmbedderOptions): EmbedTextsFn {
  const baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = options.model ?? DEFAULT_EMBEDDING_MODEL;
  const fetchFn = options.fetchFn ?? fetch;

  return async (texts: string[]) => {
    const res = await fetchFn(`${baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({ model, input: texts }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Embedding request failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
    }
    const parsed = embeddingResponseSchema.parse(await res.json());
    return parsed.data.toSorted((a, b) => a.index - b.index).map((item) => item.embedding);
  };
}

/**
 * Builds an embedder from standard env vars, or `undefined` if no key is configured.
 * Priority: dedicated `EMBEDDING_API_KEY` (+ optional `EMBEDDING_BASE_URL`, e.g. OpenRouter)
 * → `OPENAI_API_KEY` → `OPENAI_COMPATIBLE_*`.
 */
export function createEmbedderFromEnv(env: EmbedderEnv): EmbedTextsFn | undefined {
  const model = env.EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL;

  if (env.EMBEDDING_API_KEY) {
    return createOpenAiEmbedder({
      apiKey: env.EMBEDDING_API_KEY,
      baseUrl: env.EMBEDDING_BASE_URL || undefined,
      model,
    });
  }

  if (env.OPENAI_API_KEY) {
    return createOpenAiEmbedder({
      apiKey: env.OPENAI_API_KEY,
      model,
    });
  }

  if (env.OPENAI_COMPATIBLE_BASE_URL && env.OPENAI_COMPATIBLE_API_KEY) {
    return createOpenAiEmbedder({
      apiKey: env.OPENAI_COMPATIBLE_API_KEY,
      baseUrl: env.OPENAI_COMPATIBLE_BASE_URL,
      model,
    });
  }

  return undefined;
}
