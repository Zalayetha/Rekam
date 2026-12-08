import { z } from "zod";

export const messageRoleSchema = z.enum(["patient", "doctor"]);

/** One numbered chat line. Evidence references point at `index`. */
export const transcriptMessageSchema = z.object({
  index: z.number().int().nonnegative(),
  role: messageRoleSchema,
  text: z.string(),
});

export const transcriptSchema = z.array(transcriptMessageSchema);

/** Inclusive range of message indices that support a claim. */
export const evidenceRefSchema = z.object({
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
});

export type TranscriptMessage = z.infer<typeof transcriptMessageSchema>;
export type Transcript = z.infer<typeof transcriptSchema>;
export type EvidenceRef = z.infer<typeof evidenceRefSchema>;
