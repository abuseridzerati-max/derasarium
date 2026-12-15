-- Migration 0019: Private Player-Created Coins Knockout Tournaments (strictly additive schema-only DDL)
CREATE TABLE IF NOT EXISTS "private_tournaments" (
	"id" text PRIMARY KEY NOT NULL,
	"invite_code" varchar(32) NOT NULL UNIQUE,
	"creator_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"template_id" varchar(64) NOT NULL UNIQUE REFERENCES "competition_templates"("id"),
	"instance_id" text NOT NULL UNIQUE REFERENCES "competition_instances"("id"),
	"game_id" text NOT NULL,
	"title" varchar(64) NOT NULL,
	"participant_capacity" integer NOT NULL,
	"entry_fee_coins" integer NOT NULL,
	"prize_pool_coins" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "private_tournaments_invite_code_check" CHECK ("invite_code" ~ '^[A-Za-z0-9_-]{12,32}$'),
	CONSTRAINT "private_tournaments_title_check" CHECK (length(trim("title")) >= 2 AND length("title") <= 64),
	CONSTRAINT "private_tournaments_capacity_check" CHECK ("participant_capacity" IN (2, 4, 8, 16)),
	CONSTRAINT "private_tournaments_entry_fee_check" CHECK ("entry_fee_coins" >= 0 AND "entry_fee_coins" <= 10000),
	CONSTRAINT "private_tournaments_prize_pool_check" CHECK ("prize_pool_coins" = "entry_fee_coins" * "participant_capacity"),
	CONSTRAINT "private_tournaments_expires_check" CHECK ("expires_at" > "created_at")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_private_tournaments_creator_created" ON "private_tournaments" ("creator_user_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_private_tournaments_expires" ON "private_tournaments" ("expires_at");
--> statement-breakpoint
DO $$
DECLARE browser_role text; target_schema text := current_schema();
BEGIN
	EXECUTE format('REVOKE ALL ON TABLE %I.private_tournaments FROM PUBLIC', target_schema);
	FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
		EXECUTE format('REVOKE ALL ON TABLE %I.private_tournaments FROM %I', target_schema, browser_role);
	END LOOP;
END $$;
