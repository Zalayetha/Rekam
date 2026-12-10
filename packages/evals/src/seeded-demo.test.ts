import { describe, expect, it } from "vitest";
import { loadCaseCards, loadSeededDemoCases } from "./cases.ts";
import { seededDemoCases } from "./seeded-demo.ts";
import { toSeededDemoCases } from "./seeded-demo-source.ts";

describe("seeded demo cases bundle", () => {
  it("matches the case cards (run `pnpm --filter @rekam/evals gen:seeded-demo` if not)", () => {
    expect(seededDemoCases).toEqual(toSeededDemoCases(loadSeededDemoCases()));
  });

  it("never includes a benchmark case", () => {
    const benchmarkIds = new Set(loadCaseCards("benchmark").map((c) => c.id));
    expect(seededDemoCases.filter((c) => benchmarkIds.has(c.id))).toEqual([]);
    expect(seededDemoCases.length).toBeGreaterThan(0);
  });
});
