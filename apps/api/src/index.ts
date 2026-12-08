import { app } from "./app.ts";
import { envSchema, type Bindings } from "./env.ts";
import { ensureTracing } from "./tracing.ts";

export default {
  async fetch(request, rawEnv, ctx) {
    const env = envSchema.parse(rawEnv);
    const tracing = ensureTracing(env);
    try {
      return await app.fetch(request, rawEnv, ctx);
    } finally {
      // Flush after the response, without delaying it.
      if (tracing) ctx.waitUntil(tracing.flush());
    }
  },
} satisfies ExportedHandler<Bindings>;
