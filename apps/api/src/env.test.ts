import { describe, expect, it } from "vitest";
import { envSchema } from "./env.ts";

describe("envSchema", () => {
  it("accepts the blank provider values that .env.example ships with", () => {
    const result = envSchema.safeParse({
      DATABASE_URL: "postgres://localhost/rekam",
      ANTHROPIC_API_KEY: "",
      OPENAI_COMPATIBLE_NAME: "",
      OPENAI_COMPATIBLE_BASE_URL: "",
      OPENAI_COMPATIBLE_API_KEY: "",
    });

    expect(result.success).toBe(true);
  });

  it("rejects an OpenAI-compatible base URL that is not a URL", () => {
    const result = envSchema.safeParse({
      DATABASE_URL: "postgres://localhost/rekam",
      OPENAI_COMPATIBLE_BASE_URL: "openrouter",
    });

    expect(result.success).toBe(false);
  });

  it("accepts ENABLE_DEBUG_ROUTES as true, false, blank, or omitted, and rejects other values", () => {
    for (const value of ["true", "false", "", undefined]) {
      const result = envSchema.safeParse({
        DATABASE_URL: "postgres://localhost/rekam",
        ENABLE_DEBUG_ROUTES: value,
      });
      expect(result.success, `value=${String(value)}`).toBe(true);
    }

    const invalid = envSchema.safeParse({
      DATABASE_URL: "postgres://localhost/rekam",
      ENABLE_DEBUG_ROUTES: "yes",
    });
    expect(invalid.success).toBe(false);
  });
});
