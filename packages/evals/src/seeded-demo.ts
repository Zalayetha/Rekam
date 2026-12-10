/**
 * The seeded demo cases, bundled as data so the API can use them on Workers (no
 * file reads). Generated from the case cards by `pnpm --filter @rekam/evals
 * gen:seeded-demo`; a test fails if it drifts from them.
 */
import data from "./seeded-demo-cases.json" with { type: "json" };

export interface SeededDemoCase {
  id: string;
  title: string;
  transcript: { index: number; role: "patient" | "doctor"; text: string }[];
}

export const seededDemoCases = data as SeededDemoCase[];

/** The seeded demo case with this id, or undefined. Benchmark cases are never included. */
export function findSeededDemoCase(id: string): SeededDemoCase | undefined {
  return seededDemoCases.find((c) => c.id === id);
}
