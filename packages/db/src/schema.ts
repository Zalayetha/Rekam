import {
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const consultStatus = pgEnum("consult_status", ["active", "ended", "signed"]);
export const messageRole = pgEnum("message_role", ["patient", "doctor"]);
export const analysisMode = pgEnum("analysis_mode", ["live", "final"]);
export const noteLanguage = pgEnum("note_language", ["id", "en"]);
export const noteStatus = pgEnum("note_status", ["draft", "signed"]);
export const reviewTarget = pgEnum("review_target", ["soap_section", "icd_code", "alert"]);
export const reviewActionKind = pgEnum("review_action_kind", [
  "accept",
  "edit",
  "reject",
  "dismiss",
]);

export const consult = pgTable("consult", {
  id: uuid().primaryKey().defaultRandom(),
  seededCaseId: text(),
  status: consultStatus().notNull().default("active"),
  /** The index the next message gets. Bumped in the same statement that saves it. */
  nextMessageIndex: integer().notNull().default(0),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const message = pgTable(
  "message",
  {
    consultId: uuid()
      .notNull()
      .references(() => consult.id, { onDelete: "cascade" }),
    index: integer().notNull(),
    role: messageRole().notNull(),
    text: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.consultId, t.index] })],
);

export const analysisRun = pgTable("analysis_run", {
  id: uuid().primaryKey().defaultRandom(),
  consultId: uuid()
    .notNull()
    .references(() => consult.id, { onDelete: "cascade" }),
  mode: analysisMode().notNull(),
  language: noteLanguage().notNull().default("id"),
  models: jsonb().$type<Record<string, string>>().notNull(),
  promptVersions: jsonb().$type<string[]>().notNull(),
  langfuseTraceId: text(),
  output: jsonb().notNull(),
  metrics: jsonb(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const note = pgTable("note", {
  id: uuid().primaryKey().defaultRandom(),
  consultId: uuid()
    .notNull()
    .references(() => consult.id, { onDelete: "cascade" }),
  analysisRunId: uuid()
    .notNull()
    .references(() => analysisRun.id),
  aiDraft: jsonb().notNull(),
  finalContent: jsonb(),
  status: noteStatus().notNull().default("draft"),
  signedAt: timestamp({ withTimezone: true }),
  signer: text(),
});

export const reviewAction = pgTable("review_action", {
  id: uuid().primaryKey().defaultRandom(),
  noteId: uuid()
    .notNull()
    .references(() => note.id, { onDelete: "cascade" }),
  target: reviewTarget().notNull(),
  targetKey: text().notNull(),
  action: reviewActionKind().notNull(),
  before: jsonb(),
  after: jsonb(),
  reason: text(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const fhirExport = pgTable("fhir_export", {
  id: uuid().primaryKey().defaultRandom(),
  noteId: uuid()
    .notNull()
    .references(() => note.id, { onDelete: "cascade" }),
  bundle: jsonb().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
