import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const icdScopeSchema = z.enum(["fktp_144", "fktp_emergency_referral"]);
export type IcdScope = z.infer<typeof icdScopeSchema>;

/** WHO ICD-10 code (3–4 characters, excluding US ICD-10-CM 5–7 char extensions). */
export const whoIcdCodeSchema = z
  .string()
  .regex(/^[A-Z][0-9]{2}(\.[0-9A-Z])?$/, "Must be a valid WHO ICD-10 code");

export const icdCatalogEntrySchema = z.object({
  code: whoIcdCodeSchema,
  description: z.string().min(1),
  indonesianName: z.string().min(1),
  synonyms: z.array(z.string().min(1)),
  scope: icdScopeSchema,
});
export type IcdCatalogEntry = z.infer<typeof icdCatalogEntrySchema>;

export const icdCatalogSchema = z.array(icdCatalogEntrySchema).min(1);

const CATALOG_PATH = fileURLToPath(new URL("../data/fktp-icd10.json", import.meta.url));

let cachedCatalog: readonly IcdCatalogEntry[] | undefined;

/** Loads and validates the versioned Kemenkes PPK-1 FKTP WHO ICD-10 catalog. */
export function loadFktpCatalog(): readonly IcdCatalogEntry[] {
  if (cachedCatalog) return cachedCatalog;
  const raw: unknown = JSON.parse(readFileSync(CATALOG_PATH, "utf8"));
  cachedCatalog = icdCatalogSchema.parse(raw);
  return cachedCatalog;
}

/** Formats one catalog entry into the canonical searchable text document. */
export function entryToSearchText(entry: IcdCatalogEntry): string {
  return [entry.code, entry.indonesianName, entry.description, ...entry.synonyms].join(" ");
}
