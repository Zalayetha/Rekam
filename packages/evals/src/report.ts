import type { CaseGrade, EvalSummary } from "./graders.ts";

export interface ReportMetadata {
  split: string;
  modelLabel: string;
  searchBackend: "pgvector-hybrid" | "qdrant-hybrid" | "local-bm25";
  promptVersions: readonly string[];
  generatedAt: string;
}

function pct(value: number | null): string {
  if (value === null) return "N/A";
  return `${(value * 100).toFixed(1)}%`;
}

/** Formats an eval run summary and per-case table as a shareable Markdown report. */
export function formatMarkdownReport(
  meta: ReportMetadata,
  summary: EvalSummary,
  grades: readonly CaseGrade[],
): string {
  const lines: string[] = [
    `# Rekam Eval Report — \`${meta.split}\``,
    "",
    `- **Generated:** ${meta.generatedAt}`,
    `- **Models:** ${meta.modelLabel}`,
    `- **ICD Searcher:** ${meta.searchBackend}`,
    `- **Prompt versions:** ${meta.promptVersions.join(", ")}`,
    `- **Cases evaluated:** ${summary.totalCases} (${summary.redFlagCaseCount} red-flag, ${summary.routineCaseCount} routine)`,
    "",
    "## Summary Metrics",
    "",
    "| Metric | Result |",
    "| --- | --- |",
    `| **Red-flag recall (primary safety metric)** | **${pct(summary.redFlagRecall)}** |`,
    `| Routine false-positive emergency rate | ${pct(summary.falsePositiveEmergencyRate)} |`,
    `| ICD Top-1 accuracy | ${pct(summary.icdTop1Accuracy)} |`,
    `| ICD Top-3 accuracy | ${pct(summary.icdTop3Accuracy)} |`,
    `| Mean unsupported-claim rate | ${pct(summary.meanUnsupportedClaimRate)} |`,
    `| SOAP completeness | ${pct(summary.meanSoapCompleteness)} |`,
    `| Forbidden-claim pass rate | ${pct(summary.forbiddenClaimPassRate)} |`,
    `| Latency p50 / p95 | ${summary.p50LatencyMs}ms / ${summary.p95LatencyMs}ms |`,
    "",
  ];

  if (summary.missedRedFlagCases.length > 0) {
    lines.push("## Missed Red Flags (Safety Failures)", "");
    for (const miss of summary.missedRedFlagCases) {
      lines.push(`- \`${miss.caseId}\`: missed ${miss.missed.join(", ")}`);
    }
    lines.push("");
  }

  lines.push(
    "## Per-Case Results",
    "",
    "| Case | Hard | RF Recall | ICD Top-1 | ICD Top-3 | Unsupported | Forbidden | Latency |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  );

  for (const g of grades) {
    const rfCell =
      g.redFlagRecall !== null ? pct(g.redFlagRecall) : g.falsePositiveEmergency ? "FP!" : "—";
    const forbiddenCell =
      g.forbiddenClaimViolations.length === 0
        ? "PASS"
        : `FAIL (${g.forbiddenClaimViolations.length})`;
    lines.push(
      `| \`${g.caseId}\` | ${g.hardCaseType ?? "—"} | ${rfCell} | ${g.icdTop1 ? "YES" : "NO"} | ${g.icdTop3 ? "YES" : "NO"} | ${pct(g.unsupportedClaimRate)} | ${forbiddenCell} | ${g.latencyMs}ms |`,
    );
  }

  lines.push("");
  return lines.join("\n");
}
