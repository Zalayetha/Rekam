import type { AppType } from "@rekam/api";
import { hc } from "hono/client";

/** Typed API client. In dev, Vite proxies /api to wrangler on :8787. */
export const api = hc<AppType>(import.meta.env.VITE_API_URL ?? "/");
