import { EvidenceChips } from "@/components/evidence-chips.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Separator } from "@/components/ui/separator.tsx";
import type { DraftNoteState, EvidenceRef } from "@/lib/types.ts";
import { cn } from "@/lib/utils.ts";
import type { NoteLanguage, SoapNotePartial } from "@rekam/api";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  FileText,
  Loader2,
  RefreshCw,
  Square,
} from "lucide-react";
import { useState } from "react";

interface DraftNotePanelProps {
  draft: DraftNoteState;
  canGenerate: boolean;
  isConsultSigned: boolean;
  activeRange: EvidenceRef | null;
  onSelectEvidence: (range: EvidenceRef) => void;
  onLanguageChange: (language: NoteLanguage) => void;
  onGenerate: () => void;
  onCancel: () => void;
}

interface SoapClaimLike {
  text?: string;
  evidence?: readonly (Partial<EvidenceRef> | undefined)[];
}

function SoapSectionCard({
  label,
  title,
  claims,
  disclaimer,
  activeRange,
  onSelectEvidence,
}: {
  label: string;
  title: string;
  claims?: readonly (SoapClaimLike | undefined)[];
  disclaimer?: string | null;
  activeRange: EvidenceRef | null;
  onSelectEvidence: (range: EvidenceRef) => void;
}) {
  const validClaims = (claims ?? []).filter((c): c is SoapClaimLike => Boolean(c?.text));

  return (
    <Card className="py-3 shadow-none">
      <CardHeader className="px-4 py-0 pb-2">
        <CardTitle className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <span className="inline-flex size-5 items-center justify-center rounded border bg-muted font-mono text-[11px] text-foreground">
            {label}
          </span>
          <span>{title}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 px-4 py-0">
        {disclaimer && (
          <p className="rounded border bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
            {disclaimer}
          </p>
        )}
        {validClaims.length > 0 ? (
          <ul className="space-y-2">
            {validClaims.map((claim) => (
              <li
                key={`${label}-${claim.text ?? ""}`}
                className="flex items-start justify-between gap-3 text-sm leading-relaxed"
              >
                <span className="text-foreground">{claim.text}</span>
                <EvidenceChips
                  evidence={claim.evidence}
                  activeRange={activeRange}
                  onSelect={onSelectEvidence}
                  className="shrink-0 pt-0.5"
                />
              </li>
            ))}
          </ul>
        ) : !disclaimer ? (
          <p className="text-xs text-muted-foreground">—</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function DraftNotePanel({
  draft,
  canGenerate,
  isConsultSigned,
  activeRange,
  onSelectEvidence,
  onLanguageChange,
  onGenerate,
  onCancel,
}: DraftNotePanelProps) {
  const [verificationOpen, setVerificationOpen] = useState(false);
  const soap: SoapNotePartial | null = draft.done?.output.soap ?? draft.partialSoap;
  const icd = draft.done?.output.icd ?? null;
  const verification = draft.done?.output.verification ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card p-2.5">
        <fieldset
          className="m-0 inline-flex rounded-md border bg-muted p-0.5"
          aria-label="Bahasa catatan"
        >
          {(["id", "en"] as const).map((lang) => (
            <button
              key={lang}
              type="button"
              disabled={draft.isStreaming}
              onClick={() => onLanguageChange(lang)}
              aria-pressed={draft.language === lang}
              className={cn(
                "rounded-sm px-2.5 py-1 text-xs font-medium uppercase transition-colors",
                draft.language === lang
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {lang}
            </button>
          ))}
        </fieldset>

        <div className="flex items-center gap-2">
          {draft.isStreaming ? (
            <>
              <output
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
                aria-live="polite"
              >
                <Loader2 className="size-3.5 animate-spin" />
                Menulis draf SOAP…
              </output>
              <Button type="button" variant="outline" size="sm" onClick={onCancel}>
                <Square className="size-3" />
                Batal
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={!canGenerate || isConsultSigned}
              onClick={onGenerate}
            >
              {draft.done ? (
                <>
                  <RefreshCw className="size-3.5" />
                  Buat ulang
                </>
              ) : (
                <>
                  <FileText className="size-3.5" />
                  Buat catatan
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {draft.error && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription className="flex items-center justify-between gap-2 text-xs">
            <span>{draft.error}</span>
            {canGenerate && !isConsultSigned && (
              <Button type="button" variant="outline" size="sm" onClick={onGenerate}>
                Coba lagi
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {!soap && !draft.isStreaming && (
        <div className="flex min-h-48 flex-col items-center justify-center rounded-md border border-dashed p-6 text-center">
          <p className="text-sm font-medium text-foreground">Belum ada draf catatan SOAP</p>
          <p className="mt-1 max-w-xs text-xs text-muted-foreground">
            Klik <span className="font-medium text-foreground">Buat catatan</span> untuk menyusun
            draf SOAP, saran kode ICD-10 FKTP, dan verifikasi bukti secara langsung.
          </p>
        </div>
      )}

      {soap && (
        <div className="space-y-3" aria-busy={draft.isStreaming}>
          <SoapSectionCard
            label="S"
            title="Subjective"
            claims={soap.subjective}
            activeRange={activeRange}
            onSelectEvidence={onSelectEvidence}
          />
          <SoapSectionCard
            label="O"
            title="Objective"
            claims={soap.objective}
            disclaimer={soap.objectiveExamPerformed === false ? soap.objectiveDisclaimer : null}
            activeRange={activeRange}
            onSelectEvidence={onSelectEvidence}
          />
          <SoapSectionCard
            label="A"
            title="Assessment"
            claims={soap.assessment}
            activeRange={activeRange}
            onSelectEvidence={onSelectEvidence}
          />
          <SoapSectionCard
            label="P"
            title="Plan"
            claims={soap.plan}
            activeRange={activeRange}
            onSelectEvidence={onSelectEvidence}
          />
        </div>
      )}

      {icd && (
        <>
          <Separator />
          <section aria-labelledby="icd-heading" className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3
                id="icd-heading"
                className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                Saran ICD-10 (FKTP)
              </h3>
              <span className="font-mono text-xs text-muted-foreground">
                {icd.suggestions.length} saran
              </span>
            </div>

            {icd.suggestions.length === 0 ? (
              <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                {icd.abstainReason ?? "Tidak ada saran kode ICD-10 dari daftar FKTP."}
              </p>
            ) : (
              <ol className="space-y-2">
                {icd.suggestions.map((item) => (
                  <li key={`${item.rank}-${item.code}`}>
                    <Card
                      className={cn(
                        "py-3 shadow-none",
                        item.unsupportedReason && "border-amber-300 bg-amber-50/40",
                      )}
                    >
                      <CardContent className="space-y-1.5 px-4 py-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs text-muted-foreground">
                              #{item.rank}
                            </span>
                            <Badge variant="default" className="font-mono text-xs">
                              {item.code}
                            </Badge>
                            <Badge variant="outline" className="text-[10px]">
                              {item.role === "primary" ? "Primer" : "Sekunder"}
                            </Badge>
                            <span className="text-sm font-medium text-foreground">
                              {item.description}
                            </span>
                          </div>
                          <EvidenceChips
                            evidence={item.evidence}
                            activeRange={activeRange}
                            onSelect={onSelectEvidence}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">{item.reason}</p>
                        {item.unsupportedReason && (
                          <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-900">
                            Perlu tinjauan bukti: {item.unsupportedReason}
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}

      {verification && (
        <div className="rounded-md border bg-card text-xs">
          <button
            type="button"
            aria-expanded={verificationOpen}
            onClick={() => setVerificationOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
          >
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="size-3.5 shrink-0 text-foreground" aria-hidden="true" />
              <span>
                Verifikasi bukti:{" "}
                <strong className="font-medium text-foreground">
                  {verification.totalClaimCount - verification.unsupportedClaimCount}/
                  {verification.totalClaimCount}
                </strong>{" "}
                klaim terverifikasi
                {verification.removedClaims.length > 0 &&
                  ` · ${verification.removedClaims.length} dihapus`}
                {verification.flaggedClaims.length > 0 &&
                  ` · ${verification.flaggedClaims.length} ditandai`}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {draft.done?.traceId && (
                <span className="font-mono text-[11px]">
                  trace {draft.done.traceId.slice(0, 8)}
                </span>
              )}
              <ChevronDown
                className={cn("size-3.5 transition-transform", verificationOpen && "rotate-180")}
                aria-hidden="true"
              />
            </span>
          </button>

          {verificationOpen && (
            <div className="space-y-3 border-t bg-muted/20 px-3 py-2.5 text-muted-foreground">
              <p>
                Setiap klaim (fakta klinis, kalimat SOAP, saran ICD-10, dan tanda bahaya AI)
                diperiksa terhadap baris transkrip yang dirujuk.
              </p>

              {verification.removedClaims.length === 0 &&
              verification.flaggedClaims.length === 0 ? (
                <p className="text-foreground">
                  Semua klaim didukung oleh transkrip. Tidak ada klaim yang dihapus atau ditandai.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {verification.flaggedClaims.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="font-medium text-foreground">
                        Ditandai untuk ditinjau ({verification.flaggedClaims.length})
                      </p>
                      <ul className="space-y-1.5">
                        {verification.flaggedClaims.map((claim) => (
                          <li
                            key={claim.id}
                            className="rounded border border-amber-300 bg-amber-50/50 p-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-medium text-foreground">{claim.text}</span>
                              <EvidenceChips
                                evidence={claim.evidence}
                                activeRange={activeRange}
                                onSelect={onSelectEvidence}
                              />
                            </div>
                            <p className="mt-1 text-[11px] text-amber-900">{claim.reason}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {verification.removedClaims.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="font-medium text-foreground">
                        Dihapus karena tanpa bukti ({verification.removedClaims.length})
                      </p>
                      <ul className="space-y-1.5">
                        {verification.removedClaims.map((claim) => (
                          <li key={claim.id} className="rounded border bg-background p-2">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-foreground line-through">{claim.text}</span>
                              <EvidenceChips
                                evidence={claim.evidence}
                                activeRange={activeRange}
                                onSelect={onSelectEvidence}
                              />
                            </div>
                            <p className="mt-1 text-[11px]">{claim.reason}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {draft.done?.traceId && (
                <p className="font-mono text-[11px] text-muted-foreground">
                  Trace ID: {draft.done.traceId}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
