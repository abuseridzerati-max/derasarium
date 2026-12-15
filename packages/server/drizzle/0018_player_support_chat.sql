-- Migration 0018: In-App Player Support Chat & Admin Support Inbox tables
CREATE TABLE IF NOT EXISTS "support_threads" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"category" varchar(32) NOT NULL,
	"subject" varchar(140) NOT NULL,
	"status" varchar(24) DEFAULT 'OPEN' NOT NULL,
	"assigned_admin_id" text REFERENCES "users"("id") ON DELETE SET NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_by" varchar(16) DEFAULT 'PLAYER' NOT NULL,
	"player_last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"staff_last_read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "support_threads_category_check" CHECK ("category" IN ('ACCOUNT', 'MATCH_ISSUE', 'TOURNAMENT', 'BUG_REPORT', 'COINS_WALLET', 'FAIR_PLAY', 'OTHER')),
	CONSTRAINT "support_threads_subject_check" CHECK (length(trim("subject")) >= 3),
	CONSTRAINT "support_threads_status_check" CHECK ("status" IN ('OPEN', 'PENDING_PLAYER', 'RESOLVED', 'CLOSED')),
	CONSTRAINT "support_threads_last_message_by_check" CHECK ("last_message_by" IN ('PLAYER', 'STAFF'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_support_threads_user_updated" ON "support_threads" ("user_id", "updated_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_support_threads_status_updated" ON "support_threads" ("status", "updated_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_support_threads_assigned_status" ON "support_threads" ("assigned_admin_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_support_threads_last_message" ON "support_threads" ("last_message_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "support_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL REFERENCES "support_threads"("id") ON DELETE CASCADE,
	"sender_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"sender_role" varchar(16) NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_messages_sender_role_check" CHECK ("sender_role" IN ('PLAYER', 'STAFF')),
	CONSTRAINT "support_messages_body_check" CHECK (length(trim("body")) > 0 AND length("body") <= 2000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_support_messages_thread_created" ON "support_messages" ("thread_id", "created_at" ASC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_support_messages_sender" ON "support_messages" ("sender_user_id");
