import { schema, type Db } from "@rekam/db";
import type { SeededDemoCase } from "@rekam/evals/seeded-demo";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";

const createdSchema = z.object({ rows: z.array(z.object({ id: z.string() })).length(1) });

/**
 * Creates a consult from a seeded case: the consult, with `next_message_index` set to
 * the transcript length, and its messages 0..n, in one statement, so a consult is
 * never left half-seeded.
 */
export async function createSeededConsult(db: Db, seeded: SeededDemoCase) {
  const messages = JSON.stringify(seeded.transcript);
  const result = await db.execute(sql`
    with new_consult as (
      insert into consult (seeded_case_id, next_message_index)
      values (${seeded.id}, ${seeded.transcript.length})
      returning id
    ), copied as (
      insert into message (consult_id, index, role, text)
      select new_consult.id, m.index, m.role, m.text
      from new_consult, jsonb_to_recordset(${messages}::jsonb)
        as m(index integer, role message_role, text text)
    )
    select id from new_consult
  `);
  const [{ id }] = createdSchema.parse(result).rows as [{ id: string }];
  return db.query.consult.findFirst({ where: eq(schema.consult.id, id) });
}
