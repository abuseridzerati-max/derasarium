-- Migration 0023: Partner Referral Attribution, Real-Time Commissions & Monthly Net-10 Statements (strictly additive schema-only DDL)
CREATE TABLE IF NOT EXISTS "partner_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
	"slug" varchar(32) NOT NULL UNIQUE,
	"promo_code" varchar(24) NOT NULL UNIQUE,
	"commission_rate_bps" integer DEFAULT 500 NOT NULL,
	"status" varchar(16) DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_profiles_slug_check" CHECK ("slug" ~ '^[a-z0-9][a-z0-9_-]{2,31}$'),
	CONSTRAINT "partner_profiles_promo_code_check" CHECK ("promo_code" ~ '^[A-Z0-9_-]{3,24}$'),
	CONSTRAINT "partner_profiles_commission_rate_bps_check" CHECK ("commission_rate_bps" >= 0 AND "commission_rate_bps" <= 5000),
	CONSTRAINT "partner_profiles_status_check" CHECK ("status" IN ('ACTIVE', 'SUSPENDED'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_partner_profiles_status" ON "partner_profiles" ("status", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "referred_by_partner_id" text REFERENCES "partner_profiles"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "referred_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_users_referred_by_partner" ON "users" ("referred_by_partner_id", "created_at" DESC) WHERE ("referred_by_partner_id" IS NOT NULL);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prevent_users_referral_overwrite_and_self_ref()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	partner_owner_id text;
BEGIN
	IF TG_OP = 'UPDATE' AND OLD.referred_by_partner_id IS NOT NULL THEN
		IF NEW.referred_by_partner_id IS NOT NULL AND NEW.referred_by_partner_id <> OLD.referred_by_partner_id THEN
			RAISE EXCEPTION 'Referral partner attachment is immutable once set';
		END IF;
	END IF;
	IF NEW.referred_by_partner_id IS NOT NULL THEN
		SELECT user_id INTO partner_owner_id FROM partner_profiles WHERE id = NEW.referred_by_partner_id;
		IF partner_owner_id IS NOT NULL AND partner_owner_id = NEW.id THEN
			RAISE EXCEPTION 'Self-referral is prohibited';
		END IF;
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_trigger
		WHERE tgname = 'trg_users_referral_guard'
		  AND tgrelid = 'users'::regclass
	) THEN
		CREATE TRIGGER trg_users_referral_guard
		BEFORE INSERT OR UPDATE OF referred_by_partner_id ON "users"
		FOR EACH ROW
		EXECUTE FUNCTION prevent_users_referral_overwrite_and_self_ref();
	END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partner_commission_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"partner_id" text NOT NULL REFERENCES "partner_profiles"("id") ON DELETE RESTRICT,
	"player_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"tournament_id" text NOT NULL REFERENCES "competition_instances"("id") ON DELETE RESTRICT,
	"game_id" text NOT NULL,
	"period_month" varchar(7) NOT NULL,
	"entry_fee_minor" integer NOT NULL,
	"gross_rake_minor" integer NOT NULL,
	"commission_minor" integer NOT NULL,
	"funding_source" varchar(24) NOT NULL,
	"status" varchar(24) DEFAULT 'ACCRUING' NOT NULL,
	"void_reason" text,
	"settled_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_commission_ledger_period_month_check" CHECK ("period_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "partner_commission_ledger_amounts_check" CHECK ("entry_fee_minor" > 0 AND "gross_rake_minor" >= 0 AND "commission_minor" >= 0 AND "commission_minor" <= "entry_fee_minor"),
	CONSTRAINT "partner_commission_ledger_funding_source_check" CHECK ("funding_source" IN ('DEPOSIT_CASH', 'WALLET_WINNINGS')),
	CONSTRAINT "partner_commission_ledger_status_check" CHECK ("status" IN ('ACCRUING', 'PENDING_AUDIT', 'VOIDED', 'PAID')),
	CONSTRAINT "partner_commission_ledger_void_reason_check" CHECK (("status" <> 'VOIDED') OR ("void_reason" IS NOT NULL AND length(trim("void_reason")) >= 3))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_partner_commission_tournament_player" ON "partner_commission_ledger" ("tournament_id", "player_user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_partner_commission_partner_period" ON "partner_commission_ledger" ("partner_id", "period_month", "settled_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_partner_commission_partner_settled" ON "partner_commission_ledger" ("partner_id", "settled_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_partner_commission_partner_player" ON "partner_commission_ledger" ("partner_id", "player_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partner_monthly_statements" (
	"id" text PRIMARY KEY NOT NULL,
	"partner_id" text NOT NULL REFERENCES "partner_profiles"("id") ON DELETE RESTRICT,
	"period_month" varchar(7) NOT NULL,
	"settled_entry_fees_minor" integer DEFAULT 0 NOT NULL,
	"gross_rake_minor" integer DEFAULT 0 NOT NULL,
	"accrued_commission_minor" integer DEFAULT 0 NOT NULL,
	"voided_commission_minor" integer DEFAULT 0 NOT NULL,
	"net_payable_minor" integer DEFAULT 0 NOT NULL,
	"audit_ends_at" timestamp with time zone NOT NULL,
	"status" varchar(24) DEFAULT 'ACCRUING' NOT NULL,
	"payout_reference" varchar(128),
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_monthly_statements_period_month_check" CHECK ("period_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "partner_monthly_statements_amounts_check" CHECK ("settled_entry_fees_minor" >= 0 AND "gross_rake_minor" >= 0 AND "accrued_commission_minor" >= 0 AND "voided_commission_minor" >= 0 AND "voided_commission_minor" <= "accrued_commission_minor" AND "net_payable_minor" = "accrued_commission_minor" - "voided_commission_minor"),
	CONSTRAINT "partner_monthly_statements_status_check" CHECK ("status" IN ('ACCRUING', 'PENDING_AUDIT', 'READY_FOR_PAYOUT', 'PAID')),
	CONSTRAINT "partner_monthly_statements_paid_check" CHECK (("status" <> 'PAID') OR ("payout_reference" IS NOT NULL AND length(trim("payout_reference")) >= 3 AND "paid_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_partner_monthly_statements_partner_month" ON "partner_monthly_statements" ("partner_id", "period_month");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_partner_monthly_statements_status_month" ON "partner_monthly_statements" ("status", "period_month" DESC);
--> statement-breakpoint
DO $$
DECLARE browser_role text; target_schema text := current_schema();
BEGIN
	EXECUTE format('REVOKE ALL ON TABLE %I.partner_profiles FROM PUBLIC', target_schema);
	EXECUTE format('REVOKE ALL ON TABLE %I.partner_commission_ledger FROM PUBLIC', target_schema);
	EXECUTE format('REVOKE ALL ON TABLE %I.partner_monthly_statements FROM PUBLIC', target_schema);
	FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
		EXECUTE format('REVOKE ALL ON TABLE %I.partner_profiles FROM %I', target_schema, browser_role);
		EXECUTE format('REVOKE ALL ON TABLE %I.partner_commission_ledger FROM %I', target_schema, browser_role);
		EXECUTE format('REVOKE ALL ON TABLE %I.partner_monthly_statements FROM %I', target_schema, browser_role);
	END LOOP;
END $$;
