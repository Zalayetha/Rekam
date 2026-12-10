import { searchIcd10OutputSchema, type IcdSearchCandidate } from "@rekam/mcp-medical";
import {
  buildEvidenceVerifierPrompt,
  buildFactExtractorPrompt,
  buildIcdCoderPrompt,
  buildRedFlagDetectorPrompt,
  buildSoapWriterPrompt,
  evidenceVerifierPrompt,
  factExtractorPrompt,
  icdCoderPrompt,
  redFlagDetectorPrompt,
  soapWriterPrompt,
  type EvidenceRef,
  type FactExtractionOutput,
  type IcdSuggestion,
  type OutputLanguage,
  type SoapNoteOutput,
  type VerifiableClaimSource,
} from "@rekam/prompts";
import type { DeepPartial } from "ai";
import { z } from "zod";
import type { AiClient } from "./ai-client.ts";
import type { PipelineStage } from "./models.ts";
import { evaluateRedFlagRules, mergeRedFlags, type PipelineRedFlag } from "./red-flag-rules.ts";
import { withPipelineTrace } from "./telemetry.ts";
import type { Transcript } from "./transcript.ts";

export interface McpToolCaller {
  callTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<unknown>;
}

export interface PipelineMetadata {
  traceId: string;
  promptVersions: string[];
  stageLatenciesMs: Partial<Record<PipelineStage, number>>;
  totalLatencyMs: number;
}

export interface LivePipelineInput {
  consultId: string;
  transcript: Transcript;
  ai: AiClient;
  language?: OutputLanguage;
  patientContext?: Record<string, unknown>;
  models?: Record<string, string>;
}

export interface LivePipelineResult {
  mode: "live";
  facts: FactExtractionOutput;
  redFlags: PipelineRedFlag[];
  metadata: PipelineMetadata;
}

export interface FinalPipelineInput extends LivePipelineInput {
  mcpClient: McpToolCaller;
  onSoapPartial?: (partial: DeepPartial<SoapNoteOutput>) => void;
}

export interface RemovedClaim {
  id: string;
  sourceStage: VerifiableClaimSource;
  text: string;
  evidence: EvidenceRef[];
  reason: string;
}

export interface VerificationReport {
  totalClaimCount: number;
  /** Removed plus flagged claims. */
  unsupportedClaimCount: number;
  removedClaims: RemovedClaim[];
  /** Unsupported ICD suggestions: kept in the draft and marked, never removed (#38). */
  flaggedClaims: RemovedClaim[];
}

/**
 * An ICD suggestion as the final draft returns it. The verifier can flag it but never
 * removes it: an ICD code is a working diagnosis the doctor reviews, and removing it can
 * leave no code at all.
 */
export interface FinalIcdSuggestion extends IcdSuggestion {
  /** Why verification found it unsupported, or null when it passed. */
  unsupportedReason: string | null;
}

export interface FinalIcdResult {
  candidates: IcdSearchCandidate[];
  suggestions: FinalIcdSuggestion[];
  abstainReason: string | null;
  droppedInvalidCodes: string[];
}

export interface FinalPipelineResult {
  mode: "final";
  facts: FactExtractionOutput;
  soap: SoapNoteOutput;
  icd: FinalIcdResult;
  redFlags: PipelineRedFlag[];
  verification: VerificationReport;
  metadata: PipelineMetadata;
}

const mcpToolResultSchema = z.object({
  structuredContent: z.unknown().optional(),
  content: z
    .array(
      z.object({
        type: z.string(),
        text: z.string().optional(),
      }),
    )
    .optional(),
});

function buildIcdQuery(facts: FactExtractionOutput, transcript: Transcript): string {
  const presentTerms = facts.facts
    .filter((f) => f.status === "present")
    .map((f) => (f.details ? `${f.clinicalTerm} ${f.details}` : f.clinicalTerm));
  if (presentTerms.length > 0) return presentTerms.join(" ");
  return transcript
    .filter((m) => m.role === "patient")
    .map((m) => m.text)
    .join(" ");
}

async function retrieveIcdCandidates(
  mcpClient: McpToolCaller,
  query: string,
): Promise<IcdSearchCandidate[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const raw = await mcpClient.callTool({
    name: "search_icd10",
    arguments: { query: trimmed, limit: 12 },
  });
  const parsedTool = mcpToolResultSchema.parse(raw);
  if (parsedTool.structuredContent !== undefined) {
    return searchIcd10OutputSchema.parse(parsedTool.structuredContent).candidates;
  }
  const textPart = parsedTool.content?.find((c) => c.type === "text" && typeof c.text === "string");
  if (!textPart?.text) return [];
  return searchIcd10OutputSchema.parse(JSON.parse(textPart.text)).candidates;
}

function areEvidenceRefsInBounds(
  refs: readonly EvidenceRef[],
  validIndices: ReadonlySet<number>,
): boolean {
  if (refs.length === 0) return false;
  return refs.every((ref) => {
    if (ref.from < 0 || ref.to < ref.from) return false;
    for (let idx = ref.from; idx <= ref.to; idx += 1) {
      if (!validIndices.has(idx)) return false;
    }
    return true;
  });
}

async function runFactExtractionStage(
  input: LivePipelineInput,
  language: OutputLanguage,
  stageLatenciesMs: Partial<Record<PipelineStage, number>>,
): Promise<FactExtractionOutput> {
  const start = Date.now();
  const facts = await input.ai.generate({
    stage: "factExtraction",
    system: factExtractorPrompt.system,
    prompt: buildFactExtractorPrompt({
      transcript: input.transcript,
      language,
      patientContext: input.patientContext,
    }),
    schema: factExtractorPrompt.schema,
  });
  stageLatenciesMs.factExtraction = Date.now() - start;
  return facts;
}

interface TrackedClaim {
  id: string;
  sourceStage: VerifiableClaimSource;
  text: string;
  evidence: EvidenceRef[];
}

/**
 * Live-mode pipeline run: runs after each patient message using cheap/fast
 * models — executes ONLY fact extraction, deterministic red-flag rules, and
 * AI red-flag detection.
 */
export async function runLivePipeline(input: LivePipelineInput): Promise<LivePipelineResult> {
  const language = input.language ?? "id";
  const promptVersions = [factExtractorPrompt.id, redFlagDetectorPrompt.id];
  const startedAt = Date.now();
  const stageLatenciesMs: Partial<Record<PipelineStage, number>> = {};

  return withPipelineTrace(
    {
      consultId: input.consultId,
      mode: "live",
      models: input.models ?? {},
      promptVersions,
    },
    async (traceId) => {
      const facts = await runFactExtractionStage(input, language, stageLatenciesMs);
      const ruleFlags = evaluateRedFlagRules(facts);

      const rfStart = Date.now();
      const aiRedFlagOutput = await input.ai.generate({
        stage: "redFlagDetector",
        system: redFlagDetectorPrompt.system,
        prompt: buildRedFlagDetectorPrompt({
          transcript: input.transcript,
          facts,
          language,
        }),
        schema: redFlagDetectorPrompt.schema,
      });
      stageLatenciesMs.redFlagDetector = Date.now() - rfStart;

      return {
        mode: "live",
        facts,
        redFlags: mergeRedFlags(ruleFlags, aiRedFlagOutput.redFlags),
        metadata: {
          traceId,
          promptVersions,
          stageLatenciesMs,
          totalLatencyMs: Date.now() - startedAt,
        },
      };
    },
  );
}

/**
 * Final-mode pipeline run: executes fact extraction, then runs SOAP writer
 * (streamed when `onSoapPartial` is given), ICD coder (constrained strictly to
 * `search_icd10` candidates), and merged rule/AI red-flag detection in
 * parallel, followed by deterministic bounds checking and the evidence verifier.
 */
export async function runFinalPipeline(input: FinalPipelineInput): Promise<FinalPipelineResult> {
  const language = input.language ?? "id";
  const promptVersions = [
    factExtractorPrompt.id,
    soapWriterPrompt.id,
    icdCoderPrompt.id,
    redFlagDetectorPrompt.id,
    evidenceVerifierPrompt.id,
  ];
  const startedAt = Date.now();
  const stageLatenciesMs: Partial<Record<PipelineStage, number>> = {};

  return withPipelineTrace(
    {
      consultId: input.consultId,
      mode: "final",
      models: input.models ?? {},
      promptVersions,
    },
    async (traceId) => {
      // Stage 1: Fact extraction
      const facts = await runFactExtractionStage(input, language, stageLatenciesMs);

      // Stage 2 (parallel): SOAP writer, ICD coder (via MCP search_icd10), Red-flag checker
      const soapPromise = (async () => {
        const start = Date.now();
        const prompt = buildSoapWriterPrompt({ transcript: input.transcript, facts, language });
        let soap: SoapNoteOutput;
        if (input.onSoapPartial) {
          const stream = input.ai.stream({
            stage: "soapWriter",
            system: soapWriterPrompt.system,
            prompt,
            schema: soapWriterPrompt.schema,
          });
          for await (const partial of stream.partials) {
            input.onSoapPartial(partial);
          }
          soap = await stream.final;
        } else {
          soap = await input.ai.generate({
            stage: "soapWriter",
            system: soapWriterPrompt.system,
            prompt,
            schema: soapWriterPrompt.schema,
          });
        }
        stageLatenciesMs.soapWriter = Date.now() - start;
        return soap;
      })();

      const icdPromise = (async () => {
        const start = Date.now();
        const query = buildIcdQuery(facts, input.transcript);
        const candidates = await retrieveIcdCandidates(input.mcpClient, query);
        if (candidates.length === 0) {
          stageLatenciesMs.icdCoder = Date.now() - start;
          return {
            candidates,
            suggestions: [] as IcdSuggestion[],
            abstainReason: "No matching FKTP ICD-10 candidates retrieved.",
            droppedInvalidCodes: [] as string[],
          };
        }

        const rawIcd = await input.ai.generate({
          stage: "icdCoder",
          system: icdCoderPrompt.system,
          prompt: buildIcdCoderPrompt({
            facts,
            candidates: candidates.map((c) => ({
              code: c.code,
              description: c.description,
              indonesianTerms: [c.indonesianName],
            })),
            language,
          }),
          schema: icdCoderPrompt.schema,
        });

        const validCodes = new Set(candidates.map((c) => c.code));
        const validSuggestions: IcdSuggestion[] = [];
        const droppedInvalidCodes: string[] = [];
        for (const suggestion of rawIcd.suggestions) {
          if (validCodes.has(suggestion.code)) {
            validSuggestions.push(suggestion);
          } else {
            droppedInvalidCodes.push(suggestion.code);
          }
        }

        stageLatenciesMs.icdCoder = Date.now() - start;
        return {
          candidates,
          suggestions: validSuggestions,
          abstainReason: rawIcd.abstainReason,
          droppedInvalidCodes,
        };
      })();

      const redFlagPromise = (async () => {
        const start = Date.now();
        const aiOutput = await input.ai.generate({
          stage: "redFlagDetector",
          system: redFlagDetectorPrompt.system,
          prompt: buildRedFlagDetectorPrompt({ transcript: input.transcript, facts, language }),
          schema: redFlagDetectorPrompt.schema,
        });
        stageLatenciesMs.redFlagDetector = Date.now() - start;
        return aiOutput.redFlags;
      })();

      const [soap, icd, aiFlags] = await Promise.all([soapPromise, icdPromise, redFlagPromise]);

      // Stage 3: Deterministic evidence bounds check + AI Evidence Verifier
      const allClaims: TrackedClaim[] = [
        ...facts.facts.map((f, i) => ({
          id: `fact:${i}`,
          sourceStage: "fact" as const,
          text: `${f.clinicalTerm}${f.details ? ` (${f.details})` : ""} [${f.status}]`,
          evidence: f.evidence,
        })),
        ...soap.subjective.map((c, i) => ({
          id: `soap:subjective:${i}`,
          sourceStage: "soap" as const,
          text: c.text,
          evidence: c.evidence,
        })),
        ...soap.objective.map((c, i) => ({
          id: `soap:objective:${i}`,
          sourceStage: "soap" as const,
          text: c.text,
          evidence: c.evidence,
        })),
        ...soap.assessment.map((c, i) => ({
          id: `soap:assessment:${i}`,
          sourceStage: "soap" as const,
          text: c.text,
          evidence: c.evidence,
        })),
        ...soap.plan.map((c, i) => ({
          id: `soap:plan:${i}`,
          sourceStage: "soap" as const,
          text: c.text,
          evidence: c.evidence,
        })),
        ...icd.suggestions.map((s, i) => ({
          id: `icd:${i}`,
          sourceStage: "icd" as const,
          text: `${s.code} (${s.description}): ${s.reason}`,
          evidence: s.evidence,
        })),
        ...aiFlags.map((rf, i) => ({
          id: `redFlag:${i}`,
          sourceStage: "redFlag" as const,
          text: `${rf.title}: ${rf.reason}`,
          evidence: rf.evidence,
        })),
      ];

      const unsupportedClaims: RemovedClaim[] = [];
      const unsupportedIds = new Set<string>();
      const inBoundsClaims: TrackedClaim[] = [];

      const validIndices = new Set(input.transcript.map((m) => m.index));
      for (const claim of allClaims) {
        if (!areEvidenceRefsInBounds(claim.evidence, validIndices)) {
          unsupportedIds.add(claim.id);
          unsupportedClaims.push({
            ...claim,
            reason: "Evidence reference points outside transcript message indices.",
          });
        } else {
          inBoundsClaims.push(claim);
        }
      }

      const verifyStart = Date.now();
      if (inBoundsClaims.length > 0) {
        const verifierOutput = await input.ai.generate({
          stage: "evidenceVerifier",
          system: evidenceVerifierPrompt.system,
          prompt: buildEvidenceVerifierPrompt({
            transcript: input.transcript,
            claims: inBoundsClaims,
          }),
          schema: evidenceVerifierPrompt.schema,
        });
        const claimById = new Map(inBoundsClaims.map((c) => [c.id, c]));
        for (const verdict of verifierOutput.verdicts) {
          if (verdict.verdict === "unsupported") {
            const claim = claimById.get(verdict.id);
            if (!claim || unsupportedIds.has(claim.id)) continue;
            unsupportedIds.add(claim.id);
            unsupportedClaims.push({
              ...claim,
              reason: verdict.reason ?? "Marked unsupported by evidence verifier.",
            });
          }
        }
      }
      stageLatenciesMs.evidenceVerifier = Date.now() - verifyStart;

      // Strip unsupported claims from the returned draft
      const cleanedFacts: FactExtractionOutput = {
        ...facts,
        facts: facts.facts.filter((_f, i) => !unsupportedIds.has(`fact:${i}`)),
      };
      const cleanedSoap: SoapNoteOutput = {
        ...soap,
        subjective: soap.subjective.filter((_c, i) => !unsupportedIds.has(`soap:subjective:${i}`)),
        objective: soap.objective.filter((_c, i) => !unsupportedIds.has(`soap:objective:${i}`)),
        assessment: soap.assessment.filter((_c, i) => !unsupportedIds.has(`soap:assessment:${i}`)),
        plan: soap.plan.filter((_c, i) => !unsupportedIds.has(`soap:plan:${i}`)),
      };
      // ICD suggestions are flagged, never removed (#38); every other claim is removed.
      const flaggedClaims = unsupportedClaims.filter((c) => c.sourceStage === "icd");
      const removedClaims = unsupportedClaims.filter((c) => c.sourceStage !== "icd");
      const flagReasons = new Map(flaggedClaims.map((c) => [c.id, c.reason]));
      const cleanedIcd: FinalIcdResult = {
        ...icd,
        suggestions: icd.suggestions.map((s, i) => ({
          ...s,
          unsupportedReason: flagReasons.get(`icd:${i}`) ?? null,
        })),
      };
      const cleanedAiFlags = aiFlags.filter((_rf, i) => !unsupportedIds.has(`redFlag:${i}`));
      const verifiedRuleFlags = evaluateRedFlagRules(cleanedFacts);

      return {
        mode: "final",
        facts: cleanedFacts,
        soap: cleanedSoap,
        icd: cleanedIcd,
        redFlags: mergeRedFlags(verifiedRuleFlags, cleanedAiFlags),
        verification: {
          totalClaimCount: allClaims.length,
          unsupportedClaimCount: unsupportedClaims.length,
          removedClaims,
          flaggedClaims,
        },
        metadata: {
          traceId,
          promptVersions,
          stageLatenciesMs,
          totalLatencyMs: Date.now() - startedAt,
        },
      };
    },
  );
}
