-- 0019_location_kinds (story 05fb7b20): location kinds become a list the
-- planner maintains. The four fixed kinds are seeded as ordinary entries and
-- every location keeps its kind. Fixed UUID v7 literals (ADR-004).
-- Old audit entries keep the old keys; the web maps them to the old names.
CREATE TABLE "location_kinds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "location_kinds_name_lower_idx" ON "location_kinds" USING btree (lower("name"));--> statement-breakpoint
INSERT INTO "location_kinds" ("id", "name") VALUES
  ('01a23a8f-3a53-7e1a-be89-39e1de45ccde', 'Kundenbereich'),
  ('01a23a8f-3a56-7db2-bbfe-c4b3c05edcb0', 'Empfang'),
  ('01a23a8f-3a56-7395-ad95-1b645d5925ce', 'Schulungszentrum'),
  ('01a23a8f-3a56-79e1-9a12-b232f9391527', 'Sonstiges');
--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "kind_id" uuid;--> statement-breakpoint
UPDATE "locations" SET "kind_id" = CASE "kind"
  WHEN 'customer_area' THEN '01a23a8f-3a53-7e1a-be89-39e1de45ccde'::uuid
  WHEN 'reception' THEN '01a23a8f-3a56-7db2-bbfe-c4b3c05edcb0'::uuid
  WHEN 'training_center' THEN '01a23a8f-3a56-7395-ad95-1b645d5925ce'::uuid
  ELSE '01a23a8f-3a56-79e1-9a12-b232f9391527'::uuid
END;--> statement-breakpoint
ALTER TABLE "locations" ALTER COLUMN "kind_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_kind_id_location_kinds_id_fk" FOREIGN KEY ("kind_id") REFERENCES "public"."location_kinds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "locations" DROP CONSTRAINT "locations_kind_check";--> statement-breakpoint
ALTER TABLE "locations" DROP COLUMN "kind";
