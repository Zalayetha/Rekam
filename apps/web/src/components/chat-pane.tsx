import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import type { EvidenceRef, MessageRole, TranscriptMessage } from "@/lib/types.ts";
import { cn } from "@/lib/utils.ts";
import { AlertCircle, Loader2, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface ChatPaneProps {
  messages: TranscriptMessage[];
  highlightedRange: EvidenceRef | null;
  onClearHighlight: () => void;
  onSendMessage: (role: MessageRole, text: string) => Promise<void>;
  isSending: boolean;
  isConsultSigned: boolean;
  error: string | null;
  replayTotal: number | null;
}

export function ChatPane({
  messages,
  highlightedRange,
  onClearHighlight,
  onSendMessage,
  isSending,
  isConsultSigned,
  error,
  replayTotal,
}: ChatPaneProps) {
  const [role, setRole] = useState<MessageRole>("patient");
  const [text, setText] = useState("");
  const messageRefs = useRef<Map<number, HTMLLIElement>>(new Map());
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef(0);

  useEffect(() => {
    if (messages.length > prevCountRef.current) {
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      bottomRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
    }
    prevCountRef.current = messages.length;
  }, [messages.length]);

  useEffect(() => {
    if (!highlightedRange) return;
    const el = messageRefs.current.get(highlightedRange.from);
    if (!el) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
  }, [highlightedRange]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || isSending || isConsultSigned) return;
    setText("");
    await onSendMessage(role, trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit(e);
    }
  };

  return (
    <section aria-label="Patient chat" className="flex min-h-0 flex-col bg-background">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <div className="flex items-center gap-2">
          <h2 id="chat-heading" className="text-sm font-medium text-foreground">
            Chat pasien
          </h2>
          <Badge variant="secondary" className="font-mono text-[11px]">
            {replayTotal !== null
              ? `${messages.length}/${replayTotal}`
              : `${messages.length} pesan`}
          </Badge>
        </div>
        {highlightedRange && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClearHighlight}
            className="h-6 px-2 text-xs text-muted-foreground"
          >
            Sorotan{" "}
            {highlightedRange.from === highlightedRange.to
              ? `#${highlightedRange.from}`
              : `#${highlightedRange.from}–${highlightedRange.to}`}{" "}
            ×
          </Button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <div className="flex h-full min-h-48 flex-col items-center justify-center rounded-md border border-dashed p-6 text-center">
            <p className="text-sm font-medium text-foreground">Belum ada percakapan</p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">
              Pilih kasus demo di atas untuk memutar ulang transkrip, atau ketik pesan pasien di
              bawah ini.
            </p>
          </div>
        ) : (
          <ol className="space-y-3" aria-label="Transkrip konsultasi">
            {messages.map((msg) => {
              const isHighlighted =
                highlightedRange !== null &&
                msg.index >= highlightedRange.from &&
                msg.index <= highlightedRange.to;
              const isPatient = msg.role === "patient";

              return (
                <li
                  key={msg.index}
                  ref={(node) => {
                    if (node) messageRefs.current.set(msg.index, node);
                    else messageRefs.current.delete(msg.index);
                  }}
                  className={cn(
                    "flex gap-2.5 rounded-md border p-3 transition-colors",
                    isPatient ? "border-border bg-card" : "border-border bg-muted/50",
                    isHighlighted && "border-primary bg-accent ring-1 ring-primary",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 shrink-0 font-mono text-xs tabular-nums",
                      isHighlighted ? "font-semibold text-foreground" : "text-muted-foreground",
                    )}
                  >
                    #{msg.index}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={isPatient ? "outline" : "secondary"}
                        className="h-5 px-1.5 text-[11px] font-medium"
                      >
                        {isPatient ? "Pasien" : "Dokter"}
                      </Badge>
                    </div>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                      {msg.text}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <div ref={bottomRef} />
      </div>

      {error && (
        <div className="border-t px-4 pt-3">
          <Alert variant="destructive" className="py-2">
            <AlertCircle className="size-4" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        </div>
      )}

      <form onSubmit={handleSubmit} className="border-t bg-card p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <fieldset
            className="m-0 inline-flex rounded-md border bg-muted p-0.5"
            aria-label="Peran pengirim"
          >
            <button
              type="button"
              onClick={() => setRole("patient")}
              aria-pressed={role === "patient"}
              className={cn(
                "rounded-sm px-2.5 py-1 text-xs font-medium transition-colors",
                role === "patient"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Pasien
            </button>
            <button
              type="button"
              onClick={() => setRole("doctor")}
              aria-pressed={role === "doctor"}
              className={cn(
                "rounded-sm px-2.5 py-1 text-xs font-medium transition-colors",
                role === "doctor"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Dokter
            </button>
          </fieldset>
          {isSending && (
            <output className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              {role === "patient" ? "Menganalisis fakta…" : "Mengirim…"}
            </output>
          )}
        </div>
        <div className="flex items-end gap-2">
          <label htmlFor="chat-message-input" className="sr-only">
            Ketik pesan {role === "patient" ? "pasien" : "dokter"}
          </label>
          <Textarea
            id="chat-message-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isSending || isConsultSigned}
            placeholder={
              isConsultSigned
                ? "Konsultasi sudah ditandatangani."
                : role === "patient"
                  ? "Ketik keluhan pasien… (Enter untuk kirim)"
                  : "Ketik balasan dokter… (Enter untuk kirim)"
            }
            rows={2}
            className="min-h-14 resize-none text-sm"
          />
          <Button
            type="submit"
            size="icon"
            disabled={isSending || isConsultSigned || text.trim().length === 0}
            aria-label="Kirim pesan"
            className="h-10 w-10 shrink-0"
          >
            {isSending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          </Button>
        </div>
      </form>
    </section>
  );
}
