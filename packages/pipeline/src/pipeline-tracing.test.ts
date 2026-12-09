import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { createInProcessClient } from "@rekam/mcp-medical";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createAiClient } from "./ai-client.ts";
import { runFinalPipeline } from "./pipeline.ts";
import { setupTracing } from "./tracing.ts";

function jsonModel(payload: unknown) {
  return new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify(payload) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 15, text: 15, reasoning: 0 },
      },
      warnings: [],
    },
  });
}

describe("pipeline tracing", () => {
  it("records one pipeline.final trace with all 5 stage spans nested under it", async () => {
    const exporter = new InMemorySpanExporter();
    const tracing = setupTracing({ spanProcessor: new SimpleSpanProcessor(exporter) });
    const mcpClient = await createInProcessClient();

    try {
      const ai = createAiClient((stage) => {
        if (stage === "factExtraction") {
          return jsonModel({
            patient: {
              ageYears: 30,
              ageMonths: null,
              sex: "male",
              isPregnant: false,
              gestationalWeeks: null,
            },
            vitals: {
              tempC: 37.8,
              bpSystolic: null,
              bpDiastolic: null,
              heartRate: null,
              respiratoryRate: null,
              spo2: null,
              weightKg: null,
            },
            facts: [
              {
                category: "symptom",
                clinicalTerm: "Nyeri tenggorokan",
                details: "2 hari",
                status: "present",
                evidence: [{ from: 0, to: 0 }],
              },
            ],
          });
        }
        if (stage === "soapWriter") {
          return jsonModel({
            subjective: [{ text: "Nyeri tenggorokan 2 hari.", evidence: [{ from: 0, to: 0 }] }],
            objective: [],
            objectiveExamPerformed: false,
            objectiveDisclaimer: "Tidak dilakukan pemeriksaan fisik.",
            assessment: [{ text: "Suspek ISPA.", evidence: [{ from: 0, to: 0 }] }],
            plan: [{ text: "Istirahat dan hidrasi.", evidence: [{ from: 0, to: 0 }] }],
          });
        }
        if (stage === "icdCoder") {
          return jsonModel({
            suggestions: [
              {
                code: "J06.9",
                description: "Acute upper respiratory infection, unspecified",
                rank: 1,
                role: "primary",
                reason: "Nyeri tenggorokan 2 hari.",
                evidence: [{ from: 0, to: 0 }],
              },
            ],
            abstainReason: null,
          });
        }
        if (stage === "redFlagDetector") {
          return jsonModel({ redFlags: [] });
        }
        return jsonModel({
          verdicts: [
            { id: "fact:0", verdict: "supported", reason: null },
            { id: "soap:subjective:0", verdict: "supported", reason: null },
            { id: "soap:assessment:0", verdict: "supported", reason: null },
            { id: "soap:plan:0", verdict: "supported", reason: null },
            { id: "icd:0", verdict: "supported", reason: null },
          ],
        });
      });

      const result = await runFinalPipeline({
        consultId: "consult-trace-1",
        transcript: [{ index: 0, role: "patient", text: "Dok tenggorokan sakit 2 hari." }],
        ai,
        mcpClient,
        models: { factExtraction: "mock:model" },
      });

      await tracing.flush();

      const spans = exporter.getFinishedSpans();
      const root = spans.find((s) => s.name === "pipeline.final");
      expect(root).toBeDefined();
      expect(result.metadata.traceId).toBe(root?.spanContext().traceId);
      expect(root?.attributes).toMatchObject({
        "session.id": "consult-trace-1",
        "langfuse.trace.metadata.consultId": '"consult-trace-1"',
        "langfuse.trace.metadata.mode": '"final"',
        "langfuse.trace.metadata.factExtraction": '"mock:model"',
      });

      const stageNames = new Set(
        spans
          .map((s) => s.attributes["gen_ai.agent.name"])
          .filter((v): v is string => typeof v === "string"),
      );
      expect(stageNames).toEqual(
        new Set([
          "rekam.factExtraction",
          "rekam.soapWriter",
          "rekam.icdCoder",
          "rekam.redFlagDetector",
          "rekam.evidenceVerifier",
        ]),
      );
    } finally {
      await mcpClient.close();
      await tracing.shutdown();
    }
  });
});
