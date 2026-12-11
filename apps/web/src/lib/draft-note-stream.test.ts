import type { DraftNoteStreamEvent } from "@rekam/api";
import { describe, expect, it } from "vitest";
import { DraftNoteHttpError, readDraftNoteStream } from "./draft-note-stream.ts";

function sseResponse(chunks: string[], status = 200) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "content-type": "text/event-stream; charset=UTF-8" },
  });
}

async function collect(res: Response): Promise<DraftNoteStreamEvent[]> {
  const events: DraftNoteStreamEvent[] = [];
  for await (const event of readDraftNoteStream(res)) {
    events.push(event);
  }
  return events;
}

describe("readDraftNoteStream", () => {
  it("parses soap_partial and done events split across arbitrary chunks", async () => {
    const res = sseResponse([
      'event: soap_partial\ndata: {"subjective":[{"text":"Pasien ',
      'demam"}]}\n\nevent: done\r\n',
      'data: {"note":{"id":"n1","status":"draft"},"output":{"mode":"final"},"traceId":"abc"}\r\n\r\n',
    ]);

    const events = await collect(res);

    expect(events).toEqual([
      { event: "soap_partial", data: { subjective: [{ text: "Pasien demam" }] } },
      {
        event: "done",
        data: {
          note: { id: "n1", status: "draft" },
          output: { mode: "final" },
          traceId: "abc",
        },
      },
    ]);
  });

  it("yields error events and ignores SSE comments and unknown events", async () => {
    const res = sseResponse([
      ": keep-alive\n\n",
      'event: unknown\ndata: {"ignored":true}\n\n',
      'event: error\ndata: {"error":"consult_signed"}\n\n',
    ]);

    expect(await collect(res)).toEqual([{ event: "error", data: { error: "consult_signed" } }]);
  });

  it("throws DraftNoteHttpError for pre-stream non-2xx JSON errors", async () => {
    const res = new Response(JSON.stringify({ error: "empty_transcript" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });

    await expect(collect(res)).rejects.toThrow(DraftNoteHttpError);
    await expect(
      collect(
        new Response(JSON.stringify({ error: "consult_signed" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
      ),
    ).rejects.toMatchObject({ status: 409, code: "consult_signed" });
  });
});
