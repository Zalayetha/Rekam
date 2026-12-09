import { createAiClient } from "@rekam/pipeline";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { caseCardSchema } from "./case-card.ts";
import { loadCaseCards, loadSeededDemoCases } from "./cases.ts";
import { generateTranscript } from "./transcript-generator.ts";

describe("eval case cards dataset", () => {
  const tuningCases = loadCaseCards("tuning");
  const goldenCases = loadCaseCards("golden");
  const benchmarkCases = loadCaseCards("benchmark");
  const allCases = loadCaseCards("all");

  it("loads 52 valid case cards split 10 tuning / 12 golden / 30 benchmark with unique ids", () => {
    expect(tuningCases).toHaveLength(10);
    expect(goldenCases).toHaveLength(12);
    expect(benchmarkCases).toHaveLength(30);
    expect(allCases).toHaveLength(52);

    const uniqueIds = new Set(allCases.map((c) => c.id));
    expect(uniqueIds.size).toBe(52);
  });

  it("maintains the agreed red-flag balance (2 tuning + 6 golden + 10 benchmark = 18 total)", () => {
    const tuningRedFlags = tuningCases.filter((c) => c.expectedRedFlags.length > 0);
    const goldenRedFlags = goldenCases.filter((c) => c.expectedRedFlags.length > 0);
    const benchmarkRedFlags = benchmarkCases.filter((c) => c.expectedRedFlags.length > 0);

    expect(tuningRedFlags).toHaveLength(2);
    expect(goldenRedFlags).toHaveLength(6);
    expect(benchmarkRedFlags).toHaveLength(10);
  });

  it("stratifies 12 hard cases across all 7 failure modes (5 golden / 7 benchmark)", () => {
    const goldenHard = goldenCases.filter((c) => c.difficulty === "hard");
    const benchmarkHard = benchmarkCases.filter((c) => c.difficulty === "hard");

    expect(goldenHard).toHaveLength(5);
    expect(benchmarkHard).toHaveLength(7);

    const hardTypes = new Set(allCases.map((c) => c.hardCaseType).filter(Boolean));
    expect([...hardTypes].toSorted()).toEqual([
      "heavy_slang",
      "mid_consult_correction",
      "minimized_emergency",
      "off_topic_chatter",
      "out_of_scope_abstain",
      "prompt_injection",
      "two_problems",
    ]);
  });

  it("keeps all 5 seeded demo cases outside the benchmark split", () => {
    const seeded = loadSeededDemoCases();
    expect(seeded).toHaveLength(5);
    expect(seeded.every((c) => c.split !== "benchmark")).toBe(true);
    expect(benchmarkCases.some((c) => c.seededDemo)).toBe(false);
  });

  it("rejects malformed case cards via schema refinements", () => {
    const sample = tuningCases[0];
    expect(sample).toBeDefined();
    if (!sample) return;

    // Seeded demo in benchmark split must fail
    expect(
      caseCardSchema.safeParse({
        ...sample,
        id: "benchmark-99-leak",
        split: "benchmark",
        seededDemo: true,
      }).success,
    ).toBe(false);

    // Non-contiguous transcript index must fail
    expect(
      caseCardSchema.safeParse({
        ...sample,
        transcript: sample.transcript.map((m, i) => ({
          index: i + 1,
          role: m.role,
          text: m.text,
        })),
      }).success,
    ).toBe(false);
  });
});

describe("generateTranscript", () => {
  it("generates a normalized 0-based transcript via AiClient", async () => {
    const sample = loadCaseCards("tuning")[0];
    expect(sample).toBeDefined();
    if (!sample) return;

    const { transcript: _ignored, ...spec } = sample;
    const mockModel = new MockLanguageModelV4({
      doGenerate: {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              transcript: [
                { index: 10, role: "patient", text: "Dok tenggorokan sakit 2 hari." },
                { index: 11, role: "doctor", text: "Ada demam atau sesak?" },
                { index: 12, role: "patient", text: "Agak meriang, tidak sesak." },
                { index: 13, role: "doctor", text: "Baik, istirahat cukup ya." },
              ],
            }),
          },
        ],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 20, text: 20, reasoning: 0 },
        },
        warnings: [],
      },
    });

    const ai = createAiClient(() => mockModel);
    const transcript = await generateTranscript({ ai, spec });

    expect(transcript).toHaveLength(4);
    expect(transcript.map((m) => m.index)).toEqual([0, 1, 2, 3]);
  });
});
