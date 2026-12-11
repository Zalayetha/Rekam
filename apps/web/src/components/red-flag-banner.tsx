import { EvidenceChips } from "@/components/evidence-chips.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { redFlagKey } from "@/lib/review.ts";
import type { EvidenceRef, PipelineRedFlag } from "@/lib/types.ts";
import { cn } from "@/lib/utils.ts";
import { AlertTriangle, ChevronRight, ShieldAlert, X } from "lucide-react";
import { useState } from "react";

interface RedFlagBannerProps {
  redFlags: PipelineRedFlag[];
  activeRange: EvidenceRef | null;
  onSelectEvidence: (range: EvidenceRef) => void;
  dismissedAlerts?: Record<string, string>;
  canDismiss?: boolean;
  onDismissAlert?: (key: string, reason: string) => Promise<void>;
}

const EMPTY_DISMISSED: Record<string, string> = {};

export function RedFlagBanner({
  redFlags,
  activeRange,
  onSelectEvidence,
  dismissedAlerts = EMPTY_DISMISSED,
  canDismiss = false,
  onDismissAlert,
}: RedFlagBannerProps) {
  const [open, setOpen] = useState(false);
  const [dismissingKey, setDismissingKey] = useState<string | null>(null);
  const [dismissReason, setDismissReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (redFlags.length === 0) return null;

  const activeFlags = redFlags.filter((rf) => !(redFlagKey(rf) in dismissedAlerts));
  const emergencyCount = activeFlags.filter((rf) => rf.severity === "emergency").length;
  const warningCount = activeFlags.length - emergencyCount;
  const previewTitle = (activeFlags[0] ?? redFlags[0])?.title ?? "";

  const handleSelectEvidence = (range: EvidenceRef) => {
    onSelectEvidence(range);
    setOpen(false);
  };

  const handleConfirmDismiss = async (key: string) => {
    const trimmed = dismissReason.trim();
    if (!trimmed || !onDismissAlert) return;
    setSubmitting(true);
    try {
      await onDismissAlert(key, trimmed);
      setDismissingKey(null);
      setDismissReason("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        role="alert"
        aria-label="Tanda bahaya klinis"
        className={cn(
          "shrink-0 border-b",
          activeFlags.length === 0
            ? "bg-muted/50"
            : emergencyCount > 0
              ? "bg-red-50/80"
              : "bg-amber-50/80",
        )}
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left transition-colors hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
        >
          <span className="flex min-w-0 items-center gap-2 text-xs">
            <ShieldAlert
              className={cn(
                "size-4 shrink-0",
                activeFlags.length === 0
                  ? "text-muted-foreground"
                  : emergencyCount > 0
                    ? "text-red-700"
                    : "text-amber-700",
              )}
              aria-hidden="true"
            />
            <span
              className={cn(
                "shrink-0 font-semibold",
                activeFlags.length === 0
                  ? "text-muted-foreground"
                  : emergencyCount > 0
                    ? "text-red-900"
                    : "text-amber-900",
              )}
            >
              Tanda bahaya ({activeFlags.length}
              {activeFlags.length !== redFlags.length ? `/${redFlags.length}` : ""})
            </span>
            {emergencyCount > 0 && (
              <Badge variant="destructive" className="h-5 shrink-0 px-1.5 text-[10px]">
                {emergencyCount} Darurat
              </Badge>
            )}
            {warningCount > 0 && (
              <Badge
                variant="outline"
                className="h-5 shrink-0 border-amber-400 bg-amber-50 px-1.5 text-[10px] text-amber-900"
              >
                {warningCount} Peringatan
              </Badge>
            )}
            {activeFlags.length === 0 && (
              <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[10px]">
                Semua diabaikan
              </Badge>
            )}
            {previewTitle && (
              <span className="truncate text-muted-foreground">— {previewTitle}</span>
            )}
          </span>

          <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
            <span>Detail</span>
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 p-0 sm:max-w-xl">
          <DialogHeader className="border-b px-5 py-4">
            <DialogTitle className="flex items-center gap-2 text-base">
              <ShieldAlert
                className={cn(
                  "size-4 shrink-0",
                  emergencyCount > 0 ? "text-red-700" : "text-amber-700",
                )}
                aria-hidden="true"
              />
              <span>Tanda bahaya klinis ({redFlags.length})</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Peringatan dari aturan deterministik dan deteksi AI. Klik nomor bukti untuk menyorot
              baris percakapan.
            </DialogDescription>
          </DialogHeader>

          <ul className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
            {redFlags.map((rf) => {
              const key = redFlagKey(rf);
              const isEmergency = rf.severity === "emergency";
              const dismissedReason = dismissedAlerts[key];
              const isDismissing = dismissingKey === key;

              return (
                <li
                  key={`${rf.source}-${rf.title}-${rf.reason}`}
                  className={cn(
                    "rounded-md border bg-card p-3 text-xs",
                    dismissedReason
                      ? "border-border opacity-75"
                      : isEmergency
                        ? "border-red-300"
                        : "border-amber-300",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <AlertTriangle
                        className={cn(
                          "size-3.5 shrink-0",
                          dismissedReason
                            ? "text-muted-foreground"
                            : isEmergency
                              ? "text-red-700"
                              : "text-amber-700",
                        )}
                        aria-hidden="true"
                      />
                      <span className="text-sm font-semibold text-foreground">{rf.title}</span>
                      <Badge
                        variant={isEmergency ? "destructive" : "outline"}
                        className={cn(
                          "h-5 px-1.5 text-[10px]",
                          !isEmergency && "border-amber-400 bg-amber-50 text-amber-900",
                        )}
                      >
                        {isEmergency ? "Darurat" : "Peringatan"}
                      </Badge>
                      <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                        {rf.source === "rule" ? "Aturan" : "AI"}
                      </Badge>
                    </div>

                    {canDismiss && !dismissedReason && !isDismissing && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setDismissingKey(key);
                          setDismissReason("");
                        }}
                        className="h-6 px-2 text-[11px] text-muted-foreground"
                      >
                        <X className="size-3" />
                        Abaikan
                      </Button>
                    )}
                  </div>

                  {rf.guideline && (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Pedoman: {rf.guideline}
                    </p>
                  )}
                  <p className="mt-1.5 leading-relaxed text-muted-foreground">{rf.reason}</p>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                    <p className="font-medium text-foreground">Tindakan: {rf.suggestedAction}</p>
                    <EvidenceChips
                      evidence={rf.evidence}
                      activeRange={activeRange}
                      onSelect={handleSelectEvidence}
                    />
                  </div>

                  {dismissedReason && (
                    <p className="mt-2 rounded border bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                      <strong className="font-medium text-foreground">Diabaikan:</strong>{" "}
                      {dismissedReason}
                    </p>
                  )}

                  {isDismissing && (
                    <div className="mt-2 space-y-2 rounded border bg-muted/30 p-2.5">
                      <label
                        htmlFor={`dismiss-${key}`}
                        className="block text-[11px] font-medium text-foreground"
                      >
                        Alasan mengabaikan tanda bahaya (wajib)
                      </label>
                      <input
                        id={`dismiss-${key}`}
                        type="text"
                        value={dismissReason}
                        onChange={(e) => setDismissReason(e.target.value)}
                        placeholder="Mis. pasien sudah berada di IGD atau gejala sudah terkonfirmasi…"
                        className="h-8 w-full rounded border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={submitting}
                          onClick={() => setDismissingKey(null)}
                          className="h-7 text-xs"
                        >
                          Batal
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={submitting || dismissReason.trim().length === 0}
                          onClick={() => void handleConfirmDismiss(key)}
                          className="h-7 text-xs"
                        >
                          Simpan alasan
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
