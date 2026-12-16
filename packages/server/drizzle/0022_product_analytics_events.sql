-- Migration 0022: First-Party Per-Game Funnel & Retention Analytics Events (strictly additive schema-only DDL)
CREATE TABLE IF NOT EXISTS "product_events" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"event_name" varchar(40) NOT NULL,
	"game_id" text,
	"match_id" text REFERENCES "matches_history"("id") ON DELETE SET NULL,
	"dedupe_key" varchar(160),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_events_event_name_check" CHECK ("event_name" IN ('signup', 'otp_verified', 'first_match_completed', 'match_completed', 'rematch_completed', 'return_activity')),
	CONSTRAINT "product_events_metadata_object_check" CHECK (jsonb_typeof("metadata") = 'object')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_events_event_created" ON "product_events" ("event_name", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_events_game_event_created" ON "product_events" ("game_id", "event_name", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_events_user_event_created" ON "product_events" ("user_id", "event_name", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_product_events_game_user_completed" ON "product_events" ("game_id", "user_id", "created_at" DESC) WHERE ("game_id" IS NOT NULL AND "event_name" = 'match_completed');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_product_events_dedupe_key" ON "product_events" ("dedupe_key") WHERE ("dedupe_key" IS NOT NULL);
--> statement-breakpoint
DO $$
DECLARE browser_role text; target_schema text := current_schema();
BEGIN
	EXECUTE format('REVOKE ALL ON TABLE %I.product_events FROM PUBLIC', target_schema);
	FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
		EXECUTE format('REVOKE ALL ON TABLE %I.product_events FROM %I', target_schema, browser_role);
	END LOOP;
END $$;
