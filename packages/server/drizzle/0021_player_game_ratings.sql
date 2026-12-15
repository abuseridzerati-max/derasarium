-- Migration 0021: Per-Game Glicko-1 Player Ratings & Rating History Events (strictly additive schema-only DDL)
CREATE TABLE IF NOT EXISTS "player_game_ratings" (
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"game_id" text NOT NULL,
	"rating" integer DEFAULT 1200 NOT NULL,
	"rating_deviation" double precision DEFAULT 350 NOT NULL,
	"peak_rating" integer DEFAULT 1200 NOT NULL,
	"games_played" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"losses" integer DEFAULT 0 NOT NULL,
	"draws" integer DEFAULT 0 NOT NULL,
	"current_streak" integer DEFAULT 0 NOT NULL,
	"best_streak" integer DEFAULT 0 NOT NULL,
	"last_match_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("user_id", "game_id"),
	CONSTRAINT "player_game_ratings_rating_check" CHECK ("rating" >= 100 AND "rating" <= 3500),
	CONSTRAINT "player_game_ratings_rd_check" CHECK ("rating_deviation" >= 45 AND "rating_deviation" <= 350),
	CONSTRAINT "player_game_ratings_peak_check" CHECK ("peak_rating" >= "rating" AND "peak_rating" <= 3500),
	CONSTRAINT "player_game_ratings_counts_check" CHECK ("games_played" >= 0 AND "wins" >= 0 AND "losses" >= 0 AND "draws" >= 0 AND "games_played" = "wins" + "losses" + "draws"),
	CONSTRAINT "player_game_ratings_streak_check" CHECK ("best_streak" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_player_game_ratings_leaderboard" ON "player_game_ratings" ("game_id", "rating" DESC, "wins" DESC) WHERE ("games_played" >= 1);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_player_game_ratings_user" ON "player_game_ratings" ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "player_rating_events" (
	"id" text PRIMARY KEY NOT NULL,
	"match_id" text NOT NULL REFERENCES "matches_history"("id") ON DELETE CASCADE,
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"opponent_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"game_id" text NOT NULL,
	"source" varchar(24) NOT NULL,
	"outcome" varchar(12) NOT NULL,
	"rating_before" integer NOT NULL,
	"rating_after" integer NOT NULL,
	"rating_delta" integer NOT NULL,
	"rd_before" double precision NOT NULL,
	"rd_after" double precision NOT NULL,
	"opponent_rating_before" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_rating_events_source_check" CHECK ("source" IN ('CASUAL_PVP', 'TOURNAMENT')),
	CONSTRAINT "player_rating_events_outcome_check" CHECK ("outcome" IN ('win', 'loss', 'draw')),
	CONSTRAINT "player_rating_events_rating_range_check" CHECK ("rating_before" >= 100 AND "rating_before" <= 3500 AND "rating_after" >= 100 AND "rating_after" <= 3500 AND "opponent_rating_before" >= 100 AND "opponent_rating_before" <= 3500),
	CONSTRAINT "player_rating_events_delta_check" CHECK ("rating_delta" = "rating_after" - "rating_before" AND "rating_delta" >= -200 AND "rating_delta" <= 200),
	CONSTRAINT "player_rating_events_rd_range_check" CHECK ("rd_before" >= 45 AND "rd_before" <= 350 AND "rd_after" >= 45 AND "rd_after" <= 350),
	CONSTRAINT "player_rating_events_distinct_players_check" CHECK ("user_id" <> "opponent_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_player_rating_events_match_user" ON "player_rating_events" ("match_id", "user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_player_rating_events_user_game_created" ON "player_rating_events" ("user_id", "game_id", "created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_player_rating_events_match" ON "player_rating_events" ("match_id");
--> statement-breakpoint
DO $$
DECLARE browser_role text; target_schema text := current_schema();
BEGIN
	EXECUTE format('REVOKE ALL ON TABLE %I.player_game_ratings FROM PUBLIC', target_schema);
	EXECUTE format('REVOKE ALL ON TABLE %I.player_rating_events FROM PUBLIC', target_schema);
	FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
		EXECUTE format('REVOKE ALL ON TABLE %I.player_game_ratings FROM %I', target_schema, browser_role);
		EXECUTE format('REVOKE ALL ON TABLE %I.player_rating_events FROM %I', target_schema, browser_role);
	END LOOP;
END $$;
