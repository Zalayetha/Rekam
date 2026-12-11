import type { EvidenceRef } from "@/lib/types.ts";
import { cn } from "@/lib/utils.ts";

interface EvidenceChipsProps {
  evidence?: readonly (Partial<EvidenceRef> | undefined)[];
  activeRange: EvidenceRef | null;
  onSelect: (range: EvidenceRef) => void;
  className?: string;
}

function formatRange(ref: EvidenceRef): string {
  return ref.from === ref.to ? `#${ref.from}` : `#${ref.from}–${ref.to}`;
}

export function EvidenceChips({ evidence, activeRange, onSelect, className }: EvidenceChipsProps) {
  if (!evidence || evidence.length === 0) return null;

  const validRefs = evidence.filter(
    (ref): ref is EvidenceRef =>
      ref !== undefined && typeof ref.from === "number" && typeof ref.to === "number",
  );
  if (validRefs.length === 0) return null;

  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {validRefs.map((ref) => {
        const isActive =
          activeRange !== null && activeRange.from === ref.from && activeRange.to === ref.to;
        return (
          <button
            key={`${ref.from}-${ref.to}`}
            type="button"
            onClick={() => onSelect(ref)}
            aria-label={`Lihat bukti baris ${formatRange(ref)} di chat`}
            className={cn(
              "inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] leading-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
              isActive
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-muted text-muted-foreground hover:border-foreground/30 hover:text-foreground",
            )}
          >
            {formatRange(ref)}
          </button>
        );
      })}
    </span>
  );
}
