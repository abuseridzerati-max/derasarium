-- Migration 0017: Pre-signup email verification OTP table
CREATE TABLE IF NOT EXISTS "email_verification_otps" (
	"id" text PRIMARY KEY NOT NULL,
	"email" varchar(255) NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resend_available_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_verification_otps_attempts_check" CHECK ("attempts" >= 0),
	CONSTRAINT "email_verification_otps_max_attempts_check" CHECK ("max_attempts" > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_email_verification_otps_email_created" ON "email_verification_otps" ("email", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_email_verification_otps_expires" ON "email_verification_otps" ("expires_at");
