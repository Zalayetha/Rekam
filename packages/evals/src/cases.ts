import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { caseCardSchema, type CaseCard, type EvalSplit } from "./case-card.ts";

const CASES_ROOT = fileURLToPath(new URL("../cases", import.meta.url));

function loadSplit(split: EvalSplit): CaseCard[] {
  const dir = join(CASES_ROOT, split);
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .toSorted();

  return files.map((file) => {
    const raw: unknown = JSON.parse(readFileSync(join(dir, file), "utf8"));
    const parsed = caseCardSchema.parse(raw);
    if (parsed.split !== split) {
      throw new Error(`Case "${parsed.id}" in ${split}/${file} has split "${parsed.split}"`);
    }
    return parsed;
  });
}

/** Loads and validates case cards for a split ("tuning", "golden", "benchmark", or "all"). */
export function loadCaseCards(split: EvalSplit | "all" = "all"): CaseCard[] {
  if (split === "all") {
    return [...loadSplit("tuning"), ...loadSplit("golden"), ...loadSplit("benchmark")];
  }
  return loadSplit(split);
}

/** Returns the cases flagged for public web demo replay (never from benchmark). */
export function loadSeededDemoCases(): CaseCard[] {
  return [...loadSplit("tuning"), ...loadSplit("golden")].filter((card) => card.seededDemo);
}
