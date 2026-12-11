import type {
  DraftNoteDonePayload,
  DraftNoteOutput,
  NoteLanguage,
  SoapNotePartial,
} from "@rekam/api";

export type MessageRole = "patient" | "doctor";

export interface TranscriptMessage {
  index: number;
  role: MessageRole;
  text: string;
}

export interface SeededCase {
  id: string;
  title: string;
  transcript: TranscriptMessage[];
}

export interface EvidenceRef {
  from: number;
  to: number;
}

export type FactExtractionOutput = DraftNoteOutput["facts"];
export type PipelineRedFlag = DraftNoteOutput["redFlags"][number];
export type FinalIcdResult = DraftNoteOutput["icd"];
export type VerificationReport = DraftNoteOutput["verification"];
export type SoapNoteOutput = DraftNoteOutput["soap"];

export interface LiveAnalysisState {
  facts: FactExtractionOutput;
  redFlags: PipelineRedFlag[];
  traceId: string | null;
  throughMessageIndex?: number;
}

export interface LiveAnalysisErrorState {
  error: string;
  throughMessageIndex: number;
}

export interface DraftNoteState {
  language: NoteLanguage;
  isStreaming: boolean;
  partialSoap: SoapNotePartial | null;
  done: DraftNoteDonePayload | null;
  error: string | null;
}
