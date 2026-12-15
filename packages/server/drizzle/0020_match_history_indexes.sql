CREATE INDEX IF NOT EXISTS "idx_matches_p1_created_id" ON "matches_history" ("player1_id", "created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_matches_p2_created_id" ON "matches_history" ("player2_id", "created_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_matches_input_logs_prune" ON "matches_history" ("created_at", "id") WHERE ("input_log_p1" IS NOT NULL OR "input_log_p2" IS NOT NULL);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_comp_part_user_registered" ON "competition_participants" ("user_id", "registered_at" DESC, "instance_id" DESC);
