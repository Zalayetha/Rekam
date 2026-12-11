import { createApp } from "./app.ts";
import { createDepsFromEnv } from "./deps.ts";
import { envSchema, type Bindings } from "./env.ts";
import { ensureTracing } from "./tracing.ts";

/** Built on the first request; env is fixed for the life of the isolate. */
let app: ReturnType<typeof createApp> | undefined;

export default {
  async fetch(request, rawEnv, ctx) {
    const env = envSchema.parse(rawEnv);
    const tracing = ensureTracing(env);
    app ??= createApp(createDepsFromEnv(env));
    try {
      return await app.fetch(request, rawEnv, ctx);
    } finally {
      // Flush after the response, without delaying it.
      if (tracing) {
        ctx.waitUntil(
          tracing.flush().catch((error: unknown) => {
            console.error("Tracing flush failed", error instanceof Error ? error.name : "Unknown");
          }),
        );
      }
    }
  },
} satisfies ExportedHandler<Bindings>;
