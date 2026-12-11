import { EvidenceChips } from "@/components/evidence-chips.tsx";
import { IcdSearchPicker } from "@/components/icd-search-picker.tsx";
import { SignedNoteView } from "@/components/signed-note-view.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Separator } from "@/components/ui/separator.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import {
  buildReviewSummary,
  draftSoapText,
  type AddedIcdCode,
  type ClientReviewState,
  type SoapReviewDecision,
} from "@/lib/review.ts";
import type { DraftNoteState, EvidenceRef } from "@/lib/types.ts";
import { cn } from "@/lib/utils.ts";
import type { FinalNoteContent, NoteLanguage, SoapNotePartial, SoapSectionKey } from "@rekam/api";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  FileSignature,
  FileText,
  Loader2,
  Pencil,
  RefreshCw,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";

export interface SignedNoteState {
  finalContent: FinalNoteContent;
  signer: string;
  signedAt: string;
}

interface DraftNotePanelProps {
  draft: DraftNoteState;
  reviewState: ClientReviewState | null;
  signedNote: SignedNoteState | null;
  isSigning: boolean;
  reviewError: string | null;
  canGenerate: boolean;
  isConsultSigned: boolean;
  activeRange: EvidenceRef | null;
  onSelectEvidence: (range: EvidenceRef) => void;
  onLanguageChange: (language: NoteLanguage) => void;
  onGenerate: () => void;
  onCancel: () => void;
  onReviewSoap: (
    section: SoapSectionKey,
    action: "accept" | "edit" | "reject",
    editedText?: string,
  ) => void;
  onReviewIcd: (
    code: string,
    action: "accept" | "reject" | "edit",
    role: "primary" | "secondary",
  ) => void;
  onAddIcd: (entry: AddedIcdCode) => void;
  onRemoveAddedIcd: (code: string) => void;
  onSign: () => void;
}

interface SoapClaimLike {
  text?: string;
  evidence?: readonly (Partial<EvidenceRef> | undefined)[];
}

function decisionBadge(decision?: SoapReviewDecision) {
  if (!decision || decision.status === "pending") return null;
  if (decision.status === "accepted") {
    return (
      <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
        Diterima
      </Badge>
    );
  }
  if (decision.status === "edited") {
    return (
      <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
        Diubah
      </Badge>
    );
  }
  return (
    <Badge variant="destructive" className="h-5 px-1.5 text-[10px]">
      Ditolak
    </Badge>
  );
}

function SoapSectionCard({
  sectionKey,
  label,
  title,
  claims,
  disclaimer,
  initialText,
  decision,
  canReview,
  activeRange,
  onSelectEvidence,
  onReview,
}: {
  sectionKey: SoapSectionKey;
  label: string;
  title: string;
  claims?: readonly (SoapClaimLike | undefined)[];
  disclaimer?: string | null;
  initialText: string;
  decision?: SoapReviewDecision;
  canReview: boolean;
  activeRange: EvidenceRef | null;
  onSelectEvidence: (range: EvidenceRef) => void;
  onReview: (
    section: SoapSectionKey,
    action: "accept" | "edit" | "reject",
    editedText?: string,
  ) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState("");
  const validClaims = (claims ?? []).filter((c): c is SoapClaimLike => Boolean(c?.text));

  const startEdit = () => {
    setEditValue(decision?.status === "edited" ? decision.text : initialText);
    setEditing(true);
  };

  const saveEdit = () => {
    onReview(sectionKey, "edit", editValue);
    setEditing(false);
  };

  return (
    <Card className={cn("py-3 shadow-none", decision?.status === "rejected" && "opacity-70")}>
      <CardHeader className="px-4 py-0 pb-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <span className="flex items-center gap-2">
            <span className="inline-flex size-5 items-center justify-center rounded border bg-muted font-mono text-[11px] text-foreground">
              {label}
            </span>
            <span>{title}</span>
            {decisionBadge(decision)}
          </span>

          {canReview && !editing && (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant={decision?.status === "accepted" ? "default" : "outline"}
                size="sm"
                onClick={() => onReview(sectionKey, "accept")}
                className="h-6 px-2 text-[11px]"
              >
                <Check className="size-3" />
                Terima
              </Button>
              <Button
                type="button"
                variant={decision?.status === "edited" ? "default" : "outline"}
                size="sm"
                onClick={startEdit}
                className="h-6 px-2 text-[11px]"
              >
                <Pencil className="size-3" />
                Ubah
              </Button>
              <Button
                type="button"
                variant={decision?.status === "rejected" ? "destructive" : "ghost"}
                size="sm"
                onClick={() => onReview(sectionKey, "reject")}
                className="h-6 px-2 text-[11px]"
              >
                <X className="size-3" />
                Tolak
              </Button>
            </div>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 px-4 py-0">
        {editing ? (
          <div className="space-y-2">
            <Textarea
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              rows={3}
              aria-label={`Ubah bagian ${title}`}
              className="text-sm"
            />
            <div className="flex justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditing(false)}
                className="h-7 text-xs"
              >
                Batal
              </Button>
              <Button type="button" size="sm" onClick={saveEdit} className="h-7 text-xs">
                Simpan perubahan
              </Button>
            </div>
          </div>
        ) : decision?.status === "edited" ? (
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
            {decision.text || "—"}
          </p>
        ) : decision?.status === "rejected" ? (
          <p className="text-xs italic text-muted-foreground">
            Bagian ditolak oleh dokter dan akan dikosongkan pada catatan akhir.
          </p>
        ) : (
          <>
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
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function DraftNotePanel({
  draft,
  reviewState,
  signedNote,
  isSigning,
  reviewError,
  canGenerate,
  isConsultSigned,
  activeRange,
  onSelectEvidence,
  onLanguageChange,
  onGenerate,
  onCancel,
  onReviewSoap,
  onReviewIcd,
  onAddIcd,
  onRemoveAddedIcd,
  onSign,
}: DraftNotePanelProps) {
  const [verificationOpen, setVerificationOpen] = useState(false);

  if (signedNote && draft.done) {
    return (
      <SignedNoteView
        aiDraft={draft.done.output}
        finalContent={signedNote.finalContent}
        signer={signedNote.signer}
        signedAt={signedNote.signedAt}
      />
    );
  }

  const soap: SoapNotePartial | null = draft.done?.output.soap ?? draft.partialSoap;
  const icd = draft.done?.output.icd ?? null;
  const verification = draft.done?.output.verification ?? null;
  const canReview = Boolean(draft.done && reviewState && !draft.isStreaming && !isConsultSigned);
  const reviewSummary =
    draft.done && reviewState ? buildReviewSummary(draft.done.output, reviewState) : null;

  const existingIcdCodes = new Set<string>([
    ...(icd?.suggestions.map((s) => s.code) ?? []),
    ...(reviewState?.addedIcd.map((a) => a.code) ?? []),
  ]);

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

      {reviewError && (
        <Alert variant="destructive" className="py-2">
          <AlertCircle className="size-4" />
          <AlertDescription className="text-xs">{reviewError}</AlertDescription>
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
            sectionKey="subjective"
            label="S"
            title="Subjective"
            claims={soap.subjective}
            initialText={draft.done ? draftSoapText(draft.done.output.soap, "subjective") : ""}
            decision={reviewState?.soap.subjective}
            canReview={canReview}
            activeRange={activeRange}
            onSelectEvidence={onSelectEvidence}
            onReview={onReviewSoap}
          />
          <SoapSectionCard
            sectionKey="objective"
            label="O"
            title="Objective"
            claims={soap.objective}
            disclaimer={soap.objectiveExamPerformed === false ? soap.objectiveDisclaimer : null}
            initialText={draft.done ? draftSoapText(draft.done.output.soap, "objective") : ""}
            decision={reviewState?.soap.objective}
            canReview={canReview}
            activeRange={activeRange}
            onSelectEvidence={onSelectEvidence}
            onReview={onReviewSoap}
          />
          <SoapSectionCard
            sectionKey="assessment"
            label="A"
            title="Assessment"
            claims={soap.assessment}
            initialText={draft.done ? draftSoapText(draft.done.output.soap, "assessment") : ""}
            decision={reviewState?.soap.assessment}
            canReview={canReview}
            activeRange={activeRange}
            onSelectEvidence={onSelectEvidence}
            onReview={onReviewSoap}
          />
          <SoapSectionCard
            sectionKey="plan"
            label="P"
            title="Plan"
            claims={soap.plan}
            initialText={draft.done ? draftSoapText(draft.done.output.soap, "plan") : ""}
            decision={reviewState?.soap.plan}
            canReview={canReview}
            activeRange={activeRange}
            onSelectEvidence={onSelectEvidence}
            onReview={onReviewSoap}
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
                {icd.suggestions.length} saran AI
              </span>
            </div>

            {icd.suggestions.length === 0 ? (
              <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                {icd.abstainReason ?? "Tidak ada saran kode ICD-10 dari daftar FKTP."}
              </p>
            ) : (
              <ol className="space-y-2">
                {icd.suggestions.map((item) => {
                  const decision = reviewState?.icd[item.code];
                  const role = decision?.role ?? item.role;
                  return (
                    <li key={`${item.rank}-${item.code}`}>
                      <Card
                        className={cn(
                          "py-3 shadow-none",
                          item.unsupportedReason && "border-amber-300 bg-amber-50/40",
                          decision?.status === "rejected" && "opacity-65",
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
                              <button
                                type="button"
                                disabled={!canReview}
                                onClick={() =>
                                  onReviewIcd(
                                    item.code,
                                    "edit",
                                    role === "primary" ? "secondary" : "primary",
                                  )
                                }
                                title="Klik untuk ubah Primer/Sekunder"
                                className="rounded border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground disabled:pointer-events-none"
                              >
                                {role === "primary" ? "Primer" : "Sekunder"}
                              </button>
                              <span className="text-sm font-medium text-foreground">
                                {item.description}
                              </span>
                            </div>

                            {canReview && (
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant={decision?.status === "accepted" ? "default" : "outline"}
                                  size="sm"
                                  onClick={() => onReviewIcd(item.code, "accept", role)}
                                  className="h-6 px-2 text-[11px]"
                                >
                                  <Check className="size-3" />
                                  Terima
                                </Button>
                                <Button
                                  type="button"
                                  variant={
                                    decision?.status === "rejected" ? "destructive" : "ghost"
                                  }
                                  size="sm"
                                  onClick={() => onReviewIcd(item.code, "reject", role)}
                                  className="h-6 px-2 text-[11px]"
                                >
                                  <X className="size-3" />
                                  Tolak
                                </Button>
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-muted-foreground">{item.reason}</p>
                            <EvidenceChips
                              evidence={item.evidence}
                              activeRange={activeRange}
                              onSelect={onSelectEvidence}
                            />
                          </div>
                          {item.unsupportedReason && (
                            <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-900">
                              Perlu tinjauan bukti: {item.unsupportedReason}
                            </p>
                          )}
                        </CardContent>
                      </Card>
                    </li>
                  );
                })}
              </ol>
            )}

            {reviewState && reviewState.addedIcd.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Kode ditambahkan dokter
                </p>
                <ul className="space-y-1.5">
                  {reviewState.addedIcd.map((added) => (
                    <li
                      key={added.code}
                      className="flex items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <Badge variant="default" className="font-mono text-xs">
                          {added.code}
                        </Badge>
                        <button
                          type="button"
                          disabled={!canReview}
                          onClick={() =>
                            onAddIcd({
                              ...added,
                              role: added.role === "primary" ? "secondary" : "primary",
                            })
                          }
                          title="Klik untuk ubah Primer/Sekunder"
                          className="rounded border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground disabled:pointer-events-none"
                        >
                          {added.role === "primary" ? "Primer" : "Sekunder"}
                        </button>
                        <span className="font-medium text-foreground">{added.description}</span>
                      </div>
                      {canReview && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onRemoveAddedIcd(added.code)}
                          aria-label={`Hapus kode ${added.code}`}
                          className="h-6 px-1.5 text-muted-foreground"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {canReview && (
              <IcdSearchPicker
                existingCodes={existingIcdCodes}
                disabled={!canReview}
                onAdd={onAddIcd}
              />
            )}
          </section>
        </>
      )}

      {reviewSummary && canReview && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-3">
          <div className="text-xs">
            <p className="font-medium text-foreground">
              Tinjauan dokter: {reviewSummary.reviewedCount}/{reviewSummary.totalRequired} item
            </p>
            <p className="text-muted-foreground">
              {reviewSummary.canSign
                ? "Semua bagian SOAP dan saran ICD-10 telah ditinjau. Siap ditandatangani."
                : "Tinjau seluruh bagian SOAP dan saran ICD-10 sebelum menandatangani catatan."}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={!reviewSummary.canSign || isSigning}
            onClick={onSign}
          >
            {isSigning ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <FileSignature className="size-3.5" />
            )}
            Tandatangani catatan
          </Button>
        </div>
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
