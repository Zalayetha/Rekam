import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

// `neon deploy` / `neon env pull` write .env.local; .env wins if both define a key.
for (const file of ["../../.env.local", "../../.env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

// Migrations use the direct (non-pooled) connection; the app uses the pooled DATABASE_URL.
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL must be set (run `neon env pull`).");

export default defineConfig({
  schema: "./src/schema.ts",
  out: "./migrations",
  dialect: "postgresql",
  casing: "snake_case",
  dbCredentials: { url },
});
