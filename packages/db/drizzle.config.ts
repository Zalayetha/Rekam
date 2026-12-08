// Loads the file named by DOTENV_CONFIG_PATH: the package scripts point it at the
// repo-root .env.local, which `neon env pull` writes.
import "dotenv/config";
import { defineConfig } from "drizzle-kit";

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
