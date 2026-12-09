import { createAiClient } from "@rekam/pipeline";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { caseCardSchema } from "./case-card.ts";
import { loadCaseCards, loadGoldenCases, loadSeededDemoCases } from "./cases.ts";
import { generateTranscript } from "./transcript-generator.ts";

describe("eval case cards dataset", () => {
  const devCases = loadCaseCards("dev");
  const testCases = loadCaseCards("test");
  const allCases = loadCaseCards("all");

  it("loads 52 valid case cards split 22 dev / 30 test with unique ids", () => {
    expect(devCases).toHaveLength(22);
    expect(testCases).toHaveLength(30);
    expect(allCases).toHaveLength(52);

    const uniqueIds = new Set(allCases.map((c) => c.id));
    expect(uniqueIds.size).toBe(52);
  });

  it("maintains the agreed red-flag balance (8 dev / 10 test = 18 total)", () => {
    const devRedFlags = devCases.filter((c) => c.expectedRedFlags.length > 0);
    const testRedFlags = testCases.filter((c) => c.expectedRedFlags.length > 0);

    expect(devRedFlags).toHaveLength(8);
    expect(testRedFlags).toHaveLength(10);
  });

  it("stratifies 12 hard cases across all 7 failure modes (5 dev / 7 test)", () => {
    const devHard = devCases.filter((c) => c.difficulty === "hard");
    const testHard = testCases.filter((c) => c.difficulty === "hard");

    expect(devHard).toHaveLength(5);
    expect(testHard).toHaveLength(7);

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

  it("keeps all 5 seeded demo and 12 golden cases strictly inside the dev split", () => {
    const seeded = loadSeededDemoCases();
    expect(seeded).toHaveLength(5);
    expect(seeded.every((c) => c.split === "dev")).toBe(true);
    expect(testCases.some((c) => c.seededDemo)).toBe(false);

    const golden = loadGoldenCases();
    expect(golden).toHaveLength(12);
    expect(golden.every((c) => c.split === "dev")).toBe(true);
    expect(testCases.some((c) => c.golden)).toBe(false);
  });

  it("rejects malformed case cards via schema refinements", () => {
    const sample = devCases[0];
    expect(sample).toBeDefined();
    if (!sample) return;

    // Seeded demo in test split must fail
    expect(
      caseCardSchema.safeParse({
        ...sample,
        id: "test-99-leak",
        split: "test",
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
    const sample = loadCaseCards("dev")[0];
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
