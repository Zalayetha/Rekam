import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Separator } from "@/components/ui/separator.tsx";
import { computeDraftDiff } from "@/lib/review.ts";
import type { DraftNoteOutput, FinalNoteContent, SoapSectionKey } from "@rekam/api";
import { CheckCircle2, FileDiff, Lock } from "lucide-react";
import { useState } from "react";

interface SignedNoteViewProps {
  aiDraft: DraftNoteOutput;
  finalContent: FinalNoteContent;
  signer: string;
  signedAt: string;
}

const SECTION_META: Record<SoapSectionKey, { badge: string; title: string }> = {
  subjective: { badge: "S", title: "Subjective" },
  objective: { badge: "O", title: "Objective" },
  assessment: { badge: "A", title: "Assessment" },
  plan: { badge: "P", title: "Plan" },
};

export function SignedNoteView({ aiDraft, finalContent, signer, signedAt }: SignedNoteViewProps) {
  const [showDiff, setShowDiff] = useState(false);
  const diff = computeDraftDiff(aiDraft, finalContent);
  const changedCount =
    diff.sections.filter((s) => s.changed).length +
    diff.icd.added.length +
    diff.icd.removed.length +
    diff.icd.kept.filter((c) => c.roleChanged).length +
    finalContent.dismissedAlerts.length;

  const formattedTime = new Date(signedAt).toLocaleString("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card p-3">
        <div className="flex items-center gap-2 text-xs">
          <Lock className="size-4 shrink-0 text-foreground" aria-hidden="true" />
          <div>
            <p className="font-semibold text-foreground">Catatan ditandatangani (hanya baca)</p>
            <p className="text-muted-foreground">
              Oleh {signer} · {formattedTime}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant={showDiff ? "default" : "outline"}
          size="sm"
          onClick={() => setShowDiff((v) => !v)}
          className="text-xs"
        >
          <FileDiff className="size-3.5" />
          {showDiff ? "Lihat catatan akhir" : `Bandingkan draf AI (${changedCount} diubah)`}
        </Button>
      </div>

      {showDiff ? (
        <div className="space-y-3">
          {diff.sections.map((item) => {
            const meta = SECTION_META[item.section];
            return (
              <Card key={item.section} className="py-3 shadow-none">
                <CardHeader className="px-4 py-0 pb-2">
                  <CardTitle className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <span className="flex items-center gap-2">
                      <span className="inline-flex size-5 items-center justify-center rounded border bg-muted font-mono text-[11px] text-foreground">
                        {meta.badge}
                      </span>
                      <span>{meta.title}</span>
                    </span>
                    <Badge variant={item.changed ? "outline" : "secondary"} className="text-[10px]">
                      {item.changed ? "Diubah" : "Sama"}
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 px-4 py-0 text-xs">
                  {item.changed ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="rounded border bg-muted/40 p-2.5">
                        <p className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">
                          Draf AI
                        </p>
                        <p className="whitespace-pre-wrap text-muted-foreground">
                          {item.draftText || "—"}
                        </p>
                      </div>
                      <div className="rounded border bg-background p-2.5">
                        <p className="mb-1 text-[10px] font-semibold uppercase text-foreground">
                          Catatan akhir
                        </p>
                        <p className="whitespace-pre-wrap text-foreground">
                          {item.finalText || "(Ditolak / kosong)"}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap text-sm text-foreground">
                      {item.finalText || "—"}
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}

          <Card className="py-3 shadow-none">
            <CardHeader className="px-4 py-0 pb-2">
              <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Perubahan kode ICD-10
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 px-4 py-0 text-xs">
              {diff.icd.kept.map((c) => (
                <div key={`kept-${c.code}`} className="flex items-center gap-2">
                  <Badge variant="secondary" className="font-mono text-[11px]">
                    {c.code}
                  </Badge>
                  <span className="text-foreground">{c.description}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {c.roleChanged
                      ? `Peran diubah: ${c.draftRole === "primary" ? "Primer" : "Sekunder"} → ${c.role === "primary" ? "Primer" : "Sekunder"}`
                      : `Diterima · ${c.role === "primary" ? "Primer" : "Sekunder"}`}
                  </Badge>
                </div>
              ))}
              {diff.icd.added.map((c) => (
                <div key={`added-${c.code}`} className="flex items-center gap-2">
                  <Badge variant="default" className="font-mono text-[11px]">
                    + {c.code}
                  </Badge>
                  <span className="text-foreground">{c.description}</span>
                  <Badge variant="outline" className="text-[10px]">
                    Ditambahkan dokter · {c.role === "primary" ? "Primer" : "Sekunder"}
                  </Badge>
                </div>
              ))}
              {diff.icd.removed.map((c) => (
                <div
                  key={`removed-${c.code}`}
                  className="flex items-center gap-2 text-muted-foreground line-through"
                >
                  <Badge variant="outline" className="font-mono text-[11px]">
                    − {c.code}
                  </Badge>
                  <span>{c.description}</span>
                </div>
              ))}
              {diff.icd.kept.length === 0 &&
                diff.icd.added.length === 0 &&
                diff.icd.removed.length === 0 && (
                  <p className="text-muted-foreground">Tidak ada kode ICD-10.</p>
                )}
            </CardContent>
          </Card>

          {finalContent.dismissedAlerts.length > 0 && (
            <Card className="py-3 shadow-none">
              <CardHeader className="px-4 py-0 pb-2">
                <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Tanda bahaya yang diabaikan ({finalContent.dismissedAlerts.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5 px-4 py-0 text-xs">
                {finalContent.dismissedAlerts.map((alert) => (
                  <div key={alert.key} className="rounded border bg-muted/30 px-2.5 py-1.5">
                    <span className="font-mono text-[11px] text-muted-foreground">{alert.key}</span>
                    <p className="text-foreground">{alert.reason}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {(Object.keys(SECTION_META) as SoapSectionKey[]).map((section) => {
            const meta = SECTION_META[section];
            const text = finalContent.soap[section];
            return (
              <Card key={section} className="py-3 shadow-none">
                <CardHeader className="px-4 py-0 pb-2">
                  <CardTitle className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <span className="inline-flex size-5 items-center justify-center rounded border bg-muted font-mono text-[11px] text-foreground">
                      {meta.badge}
                    </span>
                    <span>{meta.title}</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="px-4 py-0">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                    {text || "—"}
                  </p>
                </CardContent>
              </Card>
            );
          })}

          <Separator />

          <section aria-labelledby="signed-icd-heading" className="space-y-2">
            <h3
              id="signed-icd-heading"
              className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Diagnosis ICD-10 akhir
            </h3>
            {finalContent.icdCodes.length === 0 ? (
              <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                Tidak ada kode ICD-10 yang dipilih.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {finalContent.icdCodes.map((item) => (
                  <li
                    key={item.code}
                    className="flex items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <Badge variant="default" className="font-mono text-xs">
                        {item.code}
                      </Badge>
                      <span className="font-medium text-foreground">{item.description}</span>
                    </div>
                    <Badge variant="outline" className="text-[10px]">
                      {item.role === "primary" ? "Primer" : "Sekunder"}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="flex items-center gap-1.5 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <CheckCircle2 className="size-3.5 text-foreground" aria-hidden="true" />
            <span>Catatan klinis telah ditinjau dan ditandatangani oleh {signer}.</span>
          </div>
        </div>
      )}
    </div>
  );
}
