import type { DraftNoteStreamEvent, NoteLanguage } from "@rekam/api";
import { api } from "./api.ts";

/** Pre-stream HTTP error returned before SSE opens (e.g., 400 empty_transcript, 404, 409). */
export class DraftNoteHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`Draft note request failed (${status}): ${code}`);
    this.name = "DraftNoteHttpError";
    this.status = status;
    this.code = code;
  }
}

function parseSseBlock(block: string): DraftNoteStreamEvent | null {
  let eventName = "";
  const dataLines: string[] = [];

  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    const colon = rawLine.indexOf(":");
    const field = colon === -1 ? rawLine : rawLine.slice(0, colon);
    let value = colon === -1 ? "" : rawLine.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") eventName = value;
    else if (field === "data") dataLines.push(value);
  }

  if (dataLines.length === 0) return null;
  if (eventName !== "soap_partial" && eventName !== "done" && eventName !== "error") return null;

  const data = JSON.parse(dataLines.join("\n"));
  return { event: eventName, data } as DraftNoteStreamEvent;
}

/** Reads an SSE response from `POST /api/consults/:id/notes` into typed stream events. */
export async function* readDraftNoteStream(
  response: Response,
): AsyncGenerator<DraftNoteStreamEvent> {
  if (!response.ok) {
    let code = "request_failed";
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body?.error === "string") code = body.error;
    } catch {
      // Non-JSON error body; keep fallback code.
    }
    throw new DraftNoteHttpError(response.status, code);
  }
  if (!response.body) return;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- ReadableStream chunks must be read sequentially
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";

      for (const block of blocks) {
        const parsed = parseSseBlock(block);
        if (parsed) yield parsed;
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const parsed = parseSseBlock(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

/** Requests draft note generation for a consult and streams its SSE events. */
export async function* streamDraftNote(
  consultId: string,
  options: { language?: NoteLanguage; signal?: AbortSignal } = {},
): AsyncGenerator<DraftNoteStreamEvent> {
  const response = await api.api.consults[":id"].notes.$post(
    {
      param: { id: consultId },
      json: { language: options.language ?? "id" },
    },
    options.signal ? { init: { signal: options.signal } } : undefined,
  );
  yield* readDraftNoteStream(response);
}
