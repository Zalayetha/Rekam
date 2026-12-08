import { app } from "./app.ts";
import { envSchema, type Bindings } from "./env.ts";
import { ensureTracing, flushTracing } from "./tracing.ts";

export default {
  async fetch(request, rawEnv, ctx) {
    const env = envSchema.parse(rawEnv);
    ensureTracing(env);
    try {
      return await app.fetch(request, rawEnv, ctx);
    } finally {
      flushTracing(ctx);
    }
  },
} satisfies ExportedHandler<Bindings>;
