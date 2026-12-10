import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "./index.ts";
import * as schema from "./schema.ts";

const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url).href);

/** An in-memory Postgres (PGlite) with the real Drizzle migrations applied. For tests only. */
export async function createTestDb(): Promise<Db> {
  const db = drizzle({ client: new PGlite(), schema, casing: "snake_case" });
  await migrate(db, { migrationsFolder });
  return db;
}
