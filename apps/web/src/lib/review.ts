import type {
  DraftNoteOutput,
  FinalNoteContent,
  SerializedReviewAction,
  SoapSectionKey,
} from "@rekam/api";
import type { PipelineRedFlag, SoapNoteOutput } from "./types.ts";

export const SOAP_SECTIONS: readonly SoapSectionKey[] = [
  "subjective",
  "objective",
  "assessment",
  "plan",
];

export type SoapReviewDecision =
  | { status: "pending" }
  | { status: "accepted" }
  | { status: "edited"; text: string }
  | { status: "rejected" };

export interface IcdReviewDecision {
  status: "pending" | "accepted" | "rejected";
  role: "primary" | "secondary";
}

export interface AddedIcdCode {
  code: string;
  description: string;
  role: "primary" | "secondary";
}

export interface ClientReviewState {
  soap: Record<SoapSectionKey, SoapReviewDecision>;
  icd: Record<string, IcdReviewDecision>;
  addedIcd: AddedIcdCode[];
  dismissedAlerts: Record<string, string>;
}

/** Stable key for a red flag alert, shared between UI and `review_action.target_key`. */
export function redFlagKey(rf: PipelineRedFlag): string {
  return rf.source === "rule" ? `rule:${rf.ruleId}` : `ai:${rf.title}`;
}

/** Converts a SOAP section from the AI draft into editable plain text. */
export function draftSoapText(soap: SoapNoteOutput, section: SoapSectionKey): string {
  const claims = soap[section];
  if (claims.length > 0) {
    return claims.map((c) => c.text).join("\n");
  }
  if (section === "objective" && !soap.objectiveExamPerformed) {
    return soap.objectiveDisclaimer;
  }
  return "";
}

/** Builds initial client review state for a draft, optionally replaying saved review actions. */
export function createInitialReviewState(
  draft: DraftNoteOutput,
  savedActions: readonly SerializedReviewAction[] = [],
): ClientReviewState {
  const soap: Record<SoapSectionKey, SoapReviewDecision> = {
    subjective: { status: "pending" },
    objective: { status: "pending" },
    assessment: { status: "pending" },
    plan: { status: "pending" },
  };
  const icd: Record<string, IcdReviewDecision> = {};
  for (const s of draft.icd.suggestions) {
    icd[s.code] = { status: "pending", role: s.role };
  }
  const addedIcd: AddedIcdCode[] = [];
  const dismissedAlerts: Record<string, string> = {};

  for (const act of savedActions) {
    if (act.target === "soap_section" && act.targetKey in soap) {
      const key = act.targetKey as SoapSectionKey;
      if (act.action === "accept") soap[key] = { status: "accepted" };
      else if (act.action === "reject") soap[key] = { status: "rejected" };
      else if (act.action === "edit" && typeof act.after === "string") {
        soap[key] = { status: "edited", text: act.after };
      }
    } else if (act.target === "icd_code") {
      if (act.targetKey in icd) {
        const existing = icd[act.targetKey]!;
        if (act.action === "accept") icd[act.targetKey] = { ...existing, status: "accepted" };
        else if (act.action === "reject") icd[act.targetKey] = { ...existing, status: "rejected" };
        else if (act.action === "edit" && act.after && typeof act.after === "object") {
          const role = (act.after as { role?: unknown }).role;
          if (role === "primary" || role === "secondary") {
            icd[act.targetKey] = { status: "accepted", role };
          }
        }
      } else if (act.action === "edit" && act.after && typeof act.after === "object") {
        const parsed = act.after as { code?: unknown; description?: unknown; role?: unknown };
        if (
          typeof parsed.code === "string" &&
          typeof parsed.description === "string" &&
          (parsed.role === "primary" || parsed.role === "secondary")
        ) {
          const existingIdx = addedIcd.findIndex((item) => item.code === parsed.code);
          const entry: AddedIcdCode = {
            code: parsed.code,
            description: parsed.description,
            role: parsed.role,
          };
          if (existingIdx >= 0) addedIcd[existingIdx] = entry;
          else addedIcd.push(entry);
        }
      } else if (act.action === "reject") {
        const existingIdx = addedIcd.findIndex((item) => item.code === act.targetKey);
        if (existingIdx >= 0) addedIcd.splice(existingIdx, 1);
      }
    } else if (act.target === "alert" && act.action === "dismiss" && act.reason) {
      dismissedAlerts[act.targetKey] = act.reason;
    }
  }

  return { soap, icd, addedIcd, dismissedAlerts };
}

export interface ReviewSummary {
  totalRequired: number;
  reviewedCount: number;
  unreviewed: string[];
  canSign: boolean;
}

export function buildReviewSummary(
  draft: DraftNoteOutput,
  state: ClientReviewState,
): ReviewSummary {
  const unreviewed: string[] = [];
  for (const section of SOAP_SECTIONS) {
    if (state.soap[section].status === "pending") {
      unreviewed.push(`soap_section:${section}`);
    }
  }
  for (const s of draft.icd.suggestions) {
    const decision = state.icd[s.code];
    if (!decision || decision.status === "pending") {
      unreviewed.push(`icd_code:${s.code}`);
    }
  }
  const totalRequired = SOAP_SECTIONS.length + draft.icd.suggestions.length;
  return {
    totalRequired,
    reviewedCount: totalRequired - unreviewed.length,
    unreviewed,
    canSign: unreviewed.length === 0,
  };
}

export function buildFinalNoteContent(
  draft: DraftNoteOutput,
  state: ClientReviewState,
): FinalNoteContent {
  const resolveSection = (section: SoapSectionKey) => {
    const decision = state.soap[section];
    if (decision.status === "edited") return decision.text;
    if (decision.status === "rejected") return "";
    return draftSoapText(draft.soap, section);
  };

  const acceptedSuggestions = draft.icd.suggestions
    .filter((s) => state.icd[s.code]?.status === "accepted")
    .map((s) => ({
      code: s.code,
      description: s.description,
      role: state.icd[s.code]!.role,
    }));

  return {
    soap: {
      subjective: resolveSection("subjective"),
      objective: resolveSection("objective"),
      assessment: resolveSection("assessment"),
      plan: resolveSection("plan"),
    },
    icdCodes: [...acceptedSuggestions, ...state.addedIcd],
    dismissedAlerts: Object.entries(state.dismissedAlerts).map(([key, reason]) => ({
      key,
      reason,
    })),
  };
}

export interface SectionDiff {
  section: SoapSectionKey;
  draftText: string;
  finalText: string;
  changed: boolean;
}

export interface DraftDiff {
  sections: SectionDiff[];
  icd: {
    kept: {
      code: string;
      description: string;
      role: "primary" | "secondary";
      draftRole: "primary" | "secondary";
      roleChanged: boolean;
    }[];
    removed: { code: string; description: string }[];
    added: { code: string; description: string; role: "primary" | "secondary" }[];
  };
}

export function computeDraftDiff(
  draft: DraftNoteOutput,
  finalContent: FinalNoteContent,
): DraftDiff {
  const sections: SectionDiff[] = SOAP_SECTIONS.map((section) => {
    const draftText = draftSoapText(draft.soap, section);
    const finalText = finalContent.soap[section];
    return {
      section,
      draftText,
      finalText,
      changed: draftText.trim() !== finalText.trim(),
    };
  });

  const draftByCode = new Map(draft.icd.suggestions.map((s) => [s.code, s]));
  const finalCodes = new Set(finalContent.icdCodes.map((c) => c.code));

  return {
    sections,
    icd: {
      kept: finalContent.icdCodes
        .filter((c) => draftByCode.has(c.code))
        .map((c) => {
          const draftRole = draftByCode.get(c.code)!.role;
          return {
            code: c.code,
            description: c.description,
            role: c.role,
            draftRole,
            roleChanged: draftRole !== c.role,
          };
        }),
      removed: draft.icd.suggestions
        .filter((s) => !finalCodes.has(s.code))
        .map((s) => ({ code: s.code, description: s.description })),
      added: finalContent.icdCodes.filter((c) => !draftByCode.has(c.code)),
    },
  };
}
