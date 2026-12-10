import type { CaseCard } from "./case-card.ts";
import type { SeededDemoCase } from "./seeded-demo.ts";

/** The part of a case card a seeded consult needs. */
export function toSeededDemoCases(cards: CaseCard[]): SeededDemoCase[] {
  return cards.map(({ id, title, transcript }) => ({ id, title, transcript }));
}
