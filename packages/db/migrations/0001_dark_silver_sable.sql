ALTER TABLE "consult" ADD COLUMN "next_message_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Backfill: consults that already have messages continue after their highest index.
UPDATE "consult" SET "next_message_index" = COALESCE((SELECT MAX("index") + 1 FROM "message" WHERE "message"."consult_id" = "consult"."id"), 0);
