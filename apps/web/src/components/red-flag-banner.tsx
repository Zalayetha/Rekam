import { EvidenceChips } from "@/components/evidence-chips.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import type { EvidenceRef, PipelineRedFlag } from "@/lib/types.ts";
import { cn } from "@/lib/utils.ts";
import { AlertTriangle, ChevronRight, ShieldAlert } from "lucide-react";
import { useState } from "react";

interface RedFlagBannerProps {
  redFlags: PipelineRedFlag[];
  activeRange: EvidenceRef | null;
  onSelectEvidence: (range: EvidenceRef) => void;
}

export function RedFlagBanner({ redFlags, activeRange, onSelectEvidence }: RedFlagBannerProps) {
  const [open, setOpen] = useState(false);

  if (redFlags.length === 0) return null;

  const emergencyCount = redFlags.filter((rf) => rf.severity === "emergency").length;
  const warningCount = redFlags.length - emergencyCount;
  const previewTitle = redFlags[0]?.title ?? "";

  const handleSelectEvidence = (range: EvidenceRef) => {
    onSelectEvidence(range);
    setOpen(false);
  };

  return (
    <>
      <div
        role="alert"
        aria-label="Tanda bahaya klinis"
        className={cn("shrink-0 border-b", emergencyCount > 0 ? "bg-red-50/80" : "bg-amber-50/80")}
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
                emergencyCount > 0 ? "text-red-700" : "text-amber-700",
              )}
              aria-hidden="true"
            />
            <span
              className={cn(
                "shrink-0 font-semibold",
                emergencyCount > 0 ? "text-red-900" : "text-amber-900",
              )}
            >
              Tanda bahaya ({redFlags.length})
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
              const isEmergency = rf.severity === "emergency";
              return (
                <li
                  key={`${rf.source}-${rf.title}-${rf.reason}`}
                  className={cn(
                    "rounded-md border bg-card p-3 text-xs",
                    isEmergency ? "border-red-300" : "border-amber-300",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <AlertTriangle
                      className={cn(
                        "size-3.5 shrink-0",
                        isEmergency ? "text-red-700" : "text-amber-700",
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
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
