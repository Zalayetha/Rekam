import { schema, type Db } from "@rekam/db";
import { and, asc, eq, ne, sql } from "drizzle-orm";

const { consult, message } = schema;

export type MessageRole = (typeof schema.messageRole.enumValues)[number];

/**
 * Saves a message with the consult's next index, in one statement: it bumps
 * `consult.next_message_index` and inserts the message with the claimed value.
 *
 * The update locks the consult row, so appends to one consult queue in arrival order
 * and never clash, and a sign-off can't slip in between the check and the insert.
 * The Neon HTTP driver has no interactive transactions, which is why it is one statement.
 *
 * Returns `undefined` when the consult doesn't exist or is signed.
 */
export async function appendMessage(
  db: Db,
  consultId: string,
  input: { role: MessageRole; text: string },
) {
  const claimed = db.$with("claimed").as(
    db
      .update(consult)
      .set({ nextMessageIndex: sql`${consult.nextMessageIndex} + 1` })
      .where(and(eq(consult.id, consultId), ne(consult.status, "signed")))
      .returning({
        consultId: consult.id,
        index: sql<number>`${consult.nextMessageIndex} - 1`.as("index"),
      }),
  );

  const [row] = await db
    .with(claimed)
    .insert(message)
    .select(
      db
        .select({
          consultId: claimed.consultId,
          index: claimed.index,
          role: sql`${input.role}::message_role`.as("role"),
          text: sql`${input.text}`.as("text"),
          createdAt: sql`now()`.as("created_at"),
        })
        .from(claimed),
    )
    .returning();
  return row;
}

/** The consult's messages in index order: the transcript every pipeline run reads. */
export function loadTranscript(db: Db, consultId: string) {
  return db
    .select({
      index: message.index,
      role: message.role,
      text: message.text,
      createdAt: message.createdAt,
    })
    .from(message)
    .where(eq(message.consultId, consultId))
    .orderBy(asc(message.index));
}
