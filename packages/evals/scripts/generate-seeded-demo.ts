/**
 * Writes src/seeded-demo-cases.json: the seeded demo cases (tuning and golden cards
 * marked `seededDemo`, never benchmark) with just what a consult needs. The API
 * bundles this file, because Workers can't read the case cards from disk.
 *
 * Run after changing a case card: pnpm --filter @rekam/evals gen:seeded-demo
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { toSeededDemoCases } from "../src/seeded-demo-source.ts";
import { loadSeededDemoCases } from "../src/cases.ts";

const out = fileURLToPath(new URL("../src/seeded-demo-cases.json", import.meta.url));
const cases = toSeededDemoCases(loadSeededDemoCases());
writeFileSync(out, `${JSON.stringify(cases, null, 2)}\n`);
console.log(`Wrote ${cases.length} seeded demo cases to ${out}`);
