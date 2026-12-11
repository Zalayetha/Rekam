import { ChatPane } from "@/components/chat-pane.tsx";
import { DraftNotePanel, type SignedNoteState } from "@/components/draft-note-panel.tsx";
import { LiveFactsPanel } from "@/components/live-facts-panel.tsx";
import { RedFlagBanner } from "@/components/red-flag-banner.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { Separator } from "@/components/ui/separator.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { api } from "@/lib/api.ts";
import { DraftNoteHttpError, streamDraftNote } from "@/lib/draft-note-stream.ts";
import {
  buildFinalNoteContent,
  createInitialReviewState,
  draftSoapText,
  type AddedIcdCode,
  type ClientReviewState,
} from "@/lib/review.ts";
import type {
  DraftNoteState,
  EvidenceRef,
  LiveAnalysisErrorState,
  LiveAnalysisState,
  MessageRole,
  SeededCase,
  TranscriptMessage,
} from "@/lib/types.ts";
import type { NoteLanguage, ReviewActionBody, SoapSectionKey } from "@rekam/api";
import {
  AlertCircle,
  FastForward,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Stethoscope,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const LIVE_POLL_INITIAL_MS = 500;
const LIVE_POLL_INTERVAL_MS = 750;
const LIVE_POLL_MAX_ATTEMPTS = 40;

const INITIAL_DRAFT: DraftNoteState = {
  language: "id",
  isStreaming: false,
  partialSoap: null,
  done: null,
  error: null,
};

function formatDraftError(code: string): string {
  switch (code) {
    case "empty_transcript":
      return "Belum ada pesan di transkrip untuk dibuatkan catatan.";
    case "consult_signed":
      return "Konsultasi sudah ditandatangani dan tidak dapat diubah.";
    case "not_found":
      return "Konsultasi tidak ditemukan.";
    default:
      return "Gagal membuat draf catatan. Silakan coba lagi.";
  }
}

export function App() {
  const [seededCases, setSeededCases] = useState<SeededCase[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string>("new");
  const [consultId, setConsultId] = useState<string | null>(null);
  const [consultStatus, setConsultStatus] = useState<string>("active");
  const [messages, setMessages] = useState<TranscriptMessage[]>([]);
  const [liveAnalysis, setLiveAnalysis] = useState<LiveAnalysisState | null>(null);
  const [liveAnalysisError, setLiveAnalysisError] = useState<string | null>(null);
  const [pendingLiveIndex, setPendingLiveIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<DraftNoteState>(INITIAL_DRAFT);
  const [reviewState, setReviewState] = useState<ClientReviewState | null>(null);
  const [signedNote, setSignedNote] = useState<SignedNoteState | null>(null);
  const [isSigning, setIsSigning] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"facts" | "draft">("facts");
  const [highlightedRange, setHighlightedRange] = useState<EvidenceRef | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [replayCursor, setReplayCursor] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const streamAbortRef = useRef<AbortController | null>(null);

  const selectedCase = seededCases.find((c) => c.id === selectedCaseId) ?? null;

  const cancelDraftStream = useCallback(() => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
  }, []);

  const startFreshConsult = useCallback(
    async (seededCaseId?: string) => {
      cancelDraftStream();
      setIsPlaying(false);
      setChatError(null);
      setHighlightedRange(null);
      setLiveAnalysis(null);
      setLiveAnalysisError(null);
      setPendingLiveIndex(null);
      setDraft((prev) => ({ ...INITIAL_DRAFT, language: prev.language }));
      setReviewState(null);
      setSignedNote(null);
      setReviewError(null);
      setActiveTab("facts");

      try {
        const res = await api.api.consults.$post({
          json: seededCaseId ? { seededCaseId } : {},
        });
        if (!res.ok) {
          setChatError("Gagal memulai sesi konsultasi baru.");
          return null;
        }
        const created = (await res.json()) as { id: string; status?: string };
        setConsultId(created.id);
        setConsultStatus(created.status ?? "active");

        if (seededCaseId) {
          const detailRes = await api.api.consults[":id"].$get({ param: { id: created.id } });
          if (detailRes.ok) {
            const detail = (await detailRes.json()) as { transcript: TranscriptMessage[] };
            setMessages(detail.transcript);
            setReplayCursor(detail.transcript.length);
          }
        } else {
          setMessages([]);
          setReplayCursor(0);
        }
        return created.id;
      } catch {
        setChatError("Tidak dapat terhubung ke server API.");
        return null;
      }
    },
    [cancelDraftStream],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await api.api["seeded-cases"].$get();
        if (res.ok && active) {
          const body = (await res.json()) as { cases: SeededCase[] };
          setSeededCases(body.cases);
        }
      } catch {
        // Seeded cases are optional; blank consult still works.
      }
      if (active) {
        await startFreshConsult();
      }
    })();
    return () => {
      active = false;
      cancelDraftStream();
    };
  }, [startFreshConsult, cancelDraftStream]);

  const handleSelectCase = async (value: string) => {
    setSelectedCaseId(value);
    await startFreshConsult();
  };

  const handleSendMessage = useCallback(
    async (role: MessageRole, text: string) => {
      let id = consultId;
      if (!id) {
        id = await startFreshConsult();
        if (!id) return;
      }

      setIsSending(true);
      setChatError(null);
      try {
        const res = await api.api.consults[":id"].messages.$post({
          param: { id },
          json: { role, text },
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          setChatError(
            body?.error === "consult_signed"
              ? "Konsultasi sudah ditandatangani."
              : "Gagal mengirim pesan.",
          );
          return;
        }
        const body = (await res.json()) as {
          message: TranscriptMessage;
          analysisPending?: boolean;
        };
        setMessages((prev) => [...prev, body.message]);
        if (body.analysisPending) {
          setLiveAnalysisError(null);
          setPendingLiveIndex(body.message.index);
        }
      } catch {
        setChatError("Tidak dapat terhubung ke server API.");
      } finally {
        setIsSending(false);
      }
    },
    [consultId, startFreshConsult],
  );

  const handleStepReplay = useCallback(async () => {
    if (!selectedCase || isSending) return;
    const nextMsg = selectedCase.transcript[replayCursor];
    if (!nextMsg) {
      setIsPlaying(false);
      return;
    }
    const nextCursor = replayCursor + 1;
    setReplayCursor(nextCursor);
    if (nextCursor >= selectedCase.transcript.length) {
      setIsPlaying(false);
    }
    await handleSendMessage(nextMsg.role, nextMsg.text);
  }, [selectedCase, replayCursor, isSending, handleSendMessage]);

  useEffect(() => {
    if (
      !isPlaying ||
      !selectedCase ||
      isSending ||
      pendingLiveIndex !== null ||
      replayCursor >= selectedCase.transcript.length
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void handleStepReplay();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [isPlaying, selectedCase, replayCursor, isSending, pendingLiveIndex, handleStepReplay]);

  useEffect(() => {
    if (!consultId || pendingLiveIndex === null) return;
    let cancelled = false;
    let attempts = 0;
    let timerId: number | undefined;

    const poll = async () => {
      attempts += 1;
      try {
        const res = await api.api.consults[":id"].$get({ param: { id: consultId } });
        if (cancelled) return;
        if (res.ok) {
          const detail = (await res.json()) as {
            latestLiveAnalysis: LiveAnalysisState | null;
            liveAnalysisError: LiveAnalysisErrorState | null;
          };
          if (cancelled) return;
          if (detail.latestLiveAnalysis) {
            setLiveAnalysis(detail.latestLiveAnalysis);
          }
          if (
            detail.latestLiveAnalysis &&
            (detail.latestLiveAnalysis.throughMessageIndex ?? -1) >= pendingLiveIndex
          ) {
            setLiveAnalysisError(null);
            setPendingLiveIndex(null);
            return;
          }
          if (
            detail.liveAnalysisError &&
            detail.liveAnalysisError.throughMessageIndex >= pendingLiveIndex
          ) {
            setLiveAnalysisError(
              "Pesan tersimpan, tetapi analisis fakta langsung gagal diperbarui.",
            );
            setPendingLiveIndex(null);
            return;
          }
        }
      } catch {
        // Keep polling on transient network hiccups until max attempts.
      }

      if (cancelled) return;
      if (attempts >= LIVE_POLL_MAX_ATTEMPTS) {
        setLiveAnalysisError("Analisis fakta langsung melebihi batas waktu.");
        setPendingLiveIndex(null);
        return;
      }
      timerId = window.setTimeout(() => {
        void poll();
      }, LIVE_POLL_INTERVAL_MS);
    };

    timerId = window.setTimeout(() => {
      void poll();
    }, LIVE_POLL_INITIAL_MS);

    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [consultId, pendingLiveIndex]);

  const handleLoadAllSeeded = async () => {
    if (!selectedCase) return;
    await startFreshConsult(selectedCase.id);
  };

  const handleReset = async () => {
    await startFreshConsult();
  };

  const handleLanguageChange = (language: NoteLanguage) => {
    setDraft((prev) => ({ ...prev, language }));
  };

  const handleGenerateNote = async () => {
    if (!consultId || messages.length === 0) return;

    cancelDraftStream();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    setActiveTab("draft");
    setReviewState(null);
    setSignedNote(null);
    setReviewError(null);
    setDraft((prev) => ({
      ...prev,
      isStreaming: true,
      partialSoap: null,
      done: null,
      error: null,
    }));

    try {
      for await (const event of streamDraftNote(consultId, {
        language: draft.language,
        signal: controller.signal,
      })) {
        if (event.event === "soap_partial") {
          setDraft((prev) => ({ ...prev, partialSoap: event.data }));
        } else if (event.event === "done") {
          setDraft((prev) => ({
            ...prev,
            isStreaming: false,
            partialSoap: null,
            done: event.data,
            error: null,
          }));
          setReviewState(createInitialReviewState(event.data.output));
          setLiveAnalysis({
            facts: event.data.output.facts,
            redFlags: event.data.output.redFlags,
            traceId: event.data.traceId,
          });
        } else if (event.event === "error") {
          setDraft((prev) => ({
            ...prev,
            isStreaming: false,
            error: formatDraftError(event.data.error),
          }));
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        setDraft((prev) => ({ ...prev, isStreaming: false }));
        return;
      }
      const message =
        error instanceof DraftNoteHttpError
          ? formatDraftError(error.code)
          : "Koneksi terputus saat menyusun catatan. Silakan coba lagi.";
      setDraft((prev) => ({ ...prev, isStreaming: false, error: message }));
    } finally {
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null;
      }
      setDraft((prev) => (prev.isStreaming ? { ...prev, isStreaming: false } : prev));
    }
  };

  const postReviewAction = useCallback(
    async (payload: ReviewActionBody): Promise<boolean> => {
      if (!consultId || !draft.done) return false;
      setReviewError(null);
      try {
        const res = await api.api.consults[":id"].notes[":noteId"].review.$post({
          param: { id: consultId, noteId: draft.done.note.id },
          json: payload,
        });
        if (!res.ok) {
          setReviewError("Gagal menyimpan tinjauan dokter.");
          return false;
        }
        return true;
      } catch {
        setReviewError("Tidak dapat terhubung ke server saat menyimpan tinjauan.");
        return false;
      }
    },
    [consultId, draft.done],
  );

  const handleReviewSoap = async (
    section: SoapSectionKey,
    action: "accept" | "edit" | "reject",
    editedText?: string,
  ) => {
    if (!draft.done) return;
    const before = draftSoapText(draft.done.output.soap, section);
    const ok = await postReviewAction({
      target: "soap_section",
      targetKey: section,
      action,
      before,
      ...(action === "edit" ? { after: editedText ?? before } : {}),
    });
    if (!ok) return;
    setReviewState((prev) => {
      if (!prev) return prev;
      const decision =
        action === "edit"
          ? ({ status: "edited", text: editedText ?? before } as const)
          : action === "accept"
            ? ({ status: "accepted" } as const)
            : ({ status: "rejected" } as const);
      return { ...prev, soap: { ...prev.soap, [section]: decision } };
    });
  };

  const handleReviewIcd = async (
    code: string,
    action: "accept" | "reject" | "edit",
    role: "primary" | "secondary",
  ) => {
    const previousRole = reviewState?.icd[code]?.role;
    const ok = await postReviewAction({
      target: "icd_code",
      targetKey: code,
      action,
      ...(action === "edit" ? { before: { code, role: previousRole }, after: { code, role } } : {}),
    });
    if (!ok) return;
    setReviewState((prev) => {
      if (!prev) return prev;
      const status = action === "reject" ? "rejected" : "accepted";
      return {
        ...prev,
        icd: { ...prev.icd, [code]: { status, role } },
      };
    });
  };

  const handleAddIcd = async (entry: AddedIcdCode) => {
    const ok = await postReviewAction({
      target: "icd_code",
      targetKey: entry.code,
      action: "edit",
      after: entry,
    });
    if (!ok) return;
    setReviewState((prev) => {
      if (!prev) return prev;
      const filtered = prev.addedIcd.filter((item) => item.code !== entry.code);
      return { ...prev, addedIcd: [...filtered, entry] };
    });
  };

  const handleRemoveAddedIcd = async (code: string) => {
    const ok = await postReviewAction({
      target: "icd_code",
      targetKey: code,
      action: "reject",
    });
    if (!ok) return;
    setReviewState((prev) => {
      if (!prev) return prev;
      return { ...prev, addedIcd: prev.addedIcd.filter((item) => item.code !== code) };
    });
  };

  const handleDismissRedFlag = async (key: string, reason: string) => {
    const ok = await postReviewAction({
      target: "alert",
      targetKey: key,
      action: "dismiss",
      reason,
    });
    if (ok) {
      setReviewState((prev) =>
        prev ? { ...prev, dismissedAlerts: { ...prev.dismissedAlerts, [key]: reason } } : prev,
      );
    }
  };

  const handleSignNote = async () => {
    if (!consultId || !draft.done || !reviewState || isSigning) return;
    setIsSigning(true);
    setReviewError(null);
    try {
      const finalContent = buildFinalNoteContent(draft.done.output, reviewState);
      const res = await api.api.consults[":id"].notes[":noteId"].sign.$post({
        param: { id: consultId, noteId: draft.done.note.id },
        json: { finalContent },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setReviewError(
          body?.error === "incomplete_review"
            ? "Tinjau seluruh bagian SOAP dan saran ICD-10 terlebih dahulu."
            : "Gagal menandatangani catatan.",
        );
        return;
      }
      const body = (await res.json()) as {
        note?: { signer?: string | null; signedAt?: string | null };
      };
      setSignedNote({
        finalContent,
        signer: body.note?.signer ?? "dr. Demo",
        signedAt: body.note?.signedAt ?? new Date().toISOString(),
      });
      setIsPlaying(false);
      setConsultStatus("signed");
    } catch {
      setReviewError("Tidak dapat terhubung ke server saat menandatangani catatan.");
    } finally {
      setIsSigning(false);
    }
  };

  const handleSelectEvidence = (range: EvidenceRef) => {
    setHighlightedRange((prev) =>
      prev && prev.from === range.from && prev.to === range.to ? null : range,
    );
  };

  const redFlags = draft.done?.output.redFlags ?? liveAnalysis?.redFlags ?? [];
  const facts = draft.done?.output.facts ?? liveAnalysis?.facts ?? null;
  const isConsultSigned = consultStatus === "signed";
  const hasMoreReplay = selectedCase !== null && replayCursor < selectedCase.transcript.length;

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex size-7 items-center justify-center rounded-md border bg-primary text-primary-foreground">
              <Stethoscope className="size-4" aria-hidden="true" />
            </div>
            <h1 className="text-sm font-semibold tracking-tight">Rekam</h1>
          </div>

          <Separator orientation="vertical" className="hidden h-5 sm:block" />

          <div className="flex flex-wrap items-center gap-2">
            <Select value={selectedCaseId} onValueChange={handleSelectCase}>
              <SelectTrigger size="sm" aria-label="Pilih kasus demo" className="w-60 text-xs">
                <SelectValue placeholder="Pilih kasus demo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="new">Konsultasi baru (kosong)</SelectItem>
                {seededCases.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {selectedCase && (
              <fieldset
                className="m-0 flex items-center gap-1 border-0 p-0"
                aria-label="Kontrol putar ulang"
              >
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!hasMoreReplay || isSending || isConsultSigned}
                  onClick={() => void handleStepReplay()}
                  title="Kirim pesan berikutnya"
                >
                  <SkipForward className="size-3.5" />
                  <span className="hidden sm:inline">Langkah</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={(!hasMoreReplay && !isPlaying) || isConsultSigned}
                  onClick={() => setIsPlaying((p) => !p)}
                  title={isPlaying ? "Jeda putar ulang" : "Putar ulang otomatis"}
                >
                  {isPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                  <span className="hidden sm:inline">{isPlaying ? "Jeda" : "Putar"}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!hasMoreReplay || isSending || isConsultSigned}
                  onClick={() => void handleLoadAllSeeded()}
                  title="Muat seluruh transkrip sekaligus"
                >
                  <FastForward className="size-3.5" />
                  <span className="hidden md:inline">Muat semua</span>
                </Button>
              </fieldset>
            )}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isSending || draft.isStreaming}
              onClick={() => void handleReset()}
              title="Mulai ulang sesi demo"
            >
              <RotateCcw className="size-3.5" />
              <span className="hidden sm:inline">Reset</span>
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-xs font-normal">
            {isConsultSigned ? "Ditandatangani" : "Aktif"}
          </Badge>
          <span className="text-xs font-medium text-muted-foreground">dr. Demo</span>
        </div>
      </header>

      <main className="grid min-h-0 flex-1 grid-cols-1 divide-y overflow-hidden lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <ChatPane
          messages={messages}
          highlightedRange={highlightedRange}
          onClearHighlight={() => setHighlightedRange(null)}
          onSendMessage={handleSendMessage}
          isSending={isSending}
          isConsultSigned={isConsultSigned}
          error={chatError}
          replayTotal={selectedCase ? selectedCase.transcript.length : null}
        />

        <section aria-label="Copilot" className="flex min-h-0 flex-col bg-muted/20">
          <h2 className="sr-only">Copilot klinis</h2>
          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as "facts" | "draft")}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <div className="flex items-center justify-between gap-2 border-b bg-background px-4 py-2">
              <TabsList className="h-8">
                <TabsTrigger value="facts" className="gap-1.5 text-xs">
                  <span>Fakta klinis</span>
                  {facts && (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {facts.facts.length}
                    </span>
                  )}
                </TabsTrigger>
                <TabsTrigger value="draft" className="text-xs">
                  Catatan SOAP &amp; ICD-10
                </TabsTrigger>
              </TabsList>
              {pendingLiveIndex !== null && (
                <output
                  className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
                  aria-live="polite"
                >
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  <span>Memperbarui fakta…</span>
                </output>
              )}
            </div>

            <RedFlagBanner
              redFlags={redFlags}
              activeRange={highlightedRange}
              onSelectEvidence={handleSelectEvidence}
              dismissedAlerts={reviewState?.dismissedAlerts}
              canDismiss={Boolean(draft.done && reviewState && !isConsultSigned)}
              onDismissAlert={handleDismissRedFlag}
            />

            <TabsContent value="facts" className="mt-0 min-h-0 flex-1 overflow-y-auto p-4">
              {liveAnalysisError && (
                <Alert variant="destructive" className="mb-3 py-2">
                  <AlertCircle className="size-4" />
                  <AlertDescription className="text-xs">{liveAnalysisError}</AlertDescription>
                </Alert>
              )}
              <LiveFactsPanel
                facts={facts}
                activeRange={highlightedRange}
                onSelectEvidence={handleSelectEvidence}
              />
            </TabsContent>

            <TabsContent value="draft" className="mt-0 min-h-0 flex-1 overflow-y-auto p-4">
              <DraftNotePanel
                draft={draft}
                reviewState={reviewState}
                signedNote={signedNote}
                isSigning={isSigning}
                reviewError={reviewError}
                canGenerate={messages.length > 0 && consultId !== null}
                isConsultSigned={isConsultSigned}
                activeRange={highlightedRange}
                onSelectEvidence={handleSelectEvidence}
                onLanguageChange={handleLanguageChange}
                onGenerate={() => void handleGenerateNote()}
                onCancel={cancelDraftStream}
                onReviewSoap={(section, action, text) =>
                  void handleReviewSoap(section, action, text)
                }
                onReviewIcd={(code, action, role) => void handleReviewIcd(code, action, role)}
                onAddIcd={(entry) => void handleAddIcd(entry)}
                onRemoveAddedIcd={(code) => void handleRemoveAddedIcd(code)}
                onSign={() => void handleSignNote()}
              />
            </TabsContent>
          </Tabs>
        </section>
      </main>

      <footer className="border-t bg-card px-4 py-2 text-xs text-muted-foreground">
        Rekam adalah asisten. Catatan klinis tetap menjadi tanggung jawab dokter.
      </footer>
    </div>
  );
}
