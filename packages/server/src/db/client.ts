import { logger } from '../utils/safeLogger';
import "dotenv/config";
import dotenv from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { enforceStartupConfig } from '../config/startup';
import { isHostedEnvironment, connectionStringWithManagedTls } from '../config/deploymentIdentity';

if (!process.env.DATABASE_URL) {
  dotenv.config({ path: "packages/server/.env" });
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set — copy packages/server/.env.example to .env and fill it in.");
}

// Imported route modules must not obtain a hosted connection before the
// environment/target/financial configuration has been validated.
if (isHostedEnvironment()) enforceStartupConfig();

import { sql } from "drizzle-orm";

// Hosted connections verify certificates. Supply a provider CA through
// DATABASE_CA_CERT if its chain is not trusted by Node. Existing development/test
// compatibility is separate and is not evidence of production TLS acceptance.
const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(connectionString).hostname);
const isSslRequired =
  !isLocalhost &&
  (connectionString.includes("sslmode=require") ||
    connectionString.includes("supabase.com") ||
    connectionString.includes("neon.tech") ||
    process.env.NODE_ENV === "production");

const cleanConnectionString = isSslRequired
  ? connectionStringWithManagedTls(connectionString)
  : connectionString;

export const pool = new Pool({
  connectionString: cleanConnectionString,
  ssl: isSslRequired ? {
    rejectUnauthorized: isHostedEnvironment(),
    ...(isHostedEnvironment() && process.env.DATABASE_CA_CERT ? { ca: process.env.DATABASE_CA_CERT.replace(/\\n/g, '\n') } : {}),
  } : undefined,
  ...(isHostedEnvironment() ? { connectionTimeoutMillis: 5000, query_timeout: 5000 } : {}),
});
export const db = drizzle(pool, { schema });

let schemaEnsured = false;
export async function ensureUserSchema() {
  if (schemaEnsured) return;
  try {
    const tableCheck = await db.execute(sql`SELECT to_regclass('public.users') as exists;`);
    const tableExists = tableCheck.rows?.[0]?.exists;
    if (!tableExists) {
      // Base migrations haven't run yet; skip runtime alteration
      return;
    }
    await db.execute(sql`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_email_verified boolean NOT NULL DEFAULT false;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamp with time zone;
      ALTER TABLE ledger_entries ALTER COLUMN reason TYPE varchar(128);
      CREATE UNIQUE INDEX IF NOT EXISTS ledger_user_reason_unique ON ledger_entries (user_id, reason);
      CREATE TABLE IF NOT EXISTS email_verification_tokens (
        id text PRIMARY KEY,
        user_id text NOT NULL REFERENCES users(id),
        token_hash text NOT NULL UNIQUE,
        expires_at timestamp with time zone NOT NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS email_verification_otps (
        id text PRIMARY KEY,
        email varchar(255) NOT NULL,
        code_hash text NOT NULL,
        attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
        expires_at timestamp with time zone NOT NULL,
        resend_available_at timestamp with time zone NOT NULL,
        consumed_at timestamp with time zone,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_email_verification_otps_email_created ON email_verification_otps (email, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_email_verification_otps_expires ON email_verification_otps (expires_at);
      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id text PRIMARY KEY,
        user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash text NOT NULL UNIQUE,
        expires_at timestamp with time zone NOT NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS policy_acceptances (
        id text PRIMARY KEY,
        user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        policy_type varchar(32) NOT NULL,
        policy_version varchar(32) NOT NULL,
        source varchar(32) NOT NULL DEFAULT 'registration',
        ip_address varchar(64),
        user_agent text,
        accepted_at timestamp with time zone NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_policy_acceptances_user_type ON policy_acceptances (user_id, policy_type);
      CREATE INDEX IF NOT EXISTS idx_policy_acceptances_type_version ON policy_acceptances (policy_type, policy_version);
      CREATE TABLE IF NOT EXISTS support_threads (
        id text PRIMARY KEY NOT NULL,
        user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        category varchar(32) NOT NULL CHECK (category IN ('ACCOUNT', 'MATCH_ISSUE', 'TOURNAMENT', 'BUG_REPORT', 'COINS_WALLET', 'FAIR_PLAY', 'OTHER')),
        subject varchar(140) NOT NULL CHECK (length(trim(subject)) >= 3),
        status varchar(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PENDING_PLAYER', 'RESOLVED', 'CLOSED')),
        assigned_admin_id text REFERENCES users(id) ON DELETE SET NULL,
        last_message_at timestamp with time zone NOT NULL DEFAULT now(),
        last_message_by varchar(16) NOT NULL DEFAULT 'PLAYER' CHECK (last_message_by IN ('PLAYER', 'STAFF')),
        player_last_read_at timestamp with time zone NOT NULL DEFAULT now(),
        staff_last_read_at timestamp with time zone,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        updated_at timestamp with time zone NOT NULL DEFAULT now(),
        closed_at timestamp with time zone
      );
      CREATE INDEX IF NOT EXISTS idx_support_threads_user_updated ON support_threads (user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_support_threads_status_updated ON support_threads (status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_support_threads_assigned_status ON support_threads (assigned_admin_id, status);
      CREATE INDEX IF NOT EXISTS idx_support_threads_last_message ON support_threads (last_message_at DESC);
      CREATE TABLE IF NOT EXISTS support_messages (
        id text PRIMARY KEY NOT NULL,
        thread_id text NOT NULL REFERENCES support_threads(id) ON DELETE CASCADE,
        sender_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        sender_role varchar(16) NOT NULL CHECK (sender_role IN ('PLAYER', 'STAFF')),
        body text NOT NULL CHECK (length(trim(body)) > 0 AND length(body) <= 2000),
        created_at timestamp with time zone NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_support_messages_thread_created ON support_messages (thread_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_support_messages_sender ON support_messages (sender_user_id);
      CREATE TABLE IF NOT EXISTS private_tournaments (
        id text PRIMARY KEY NOT NULL,
        invite_code varchar(32) NOT NULL UNIQUE CHECK (invite_code ~ '^[A-Za-z0-9_-]{12,32}$'),
        creator_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        template_id varchar(64) NOT NULL UNIQUE REFERENCES competition_templates(id),
        instance_id text NOT NULL UNIQUE REFERENCES competition_instances(id),
        game_id text NOT NULL,
        title varchar(64) NOT NULL CHECK (length(trim(title)) >= 2 AND length(title) <= 64),
        participant_capacity integer NOT NULL CHECK (participant_capacity IN (2, 4, 8, 16)),
        entry_fee_coins integer NOT NULL CHECK (entry_fee_coins >= 0 AND entry_fee_coins <= 10000),
        prize_pool_coins integer NOT NULL CHECK (prize_pool_coins = entry_fee_coins * participant_capacity),
        expires_at timestamp with time zone NOT NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        CHECK (expires_at > created_at)
      );
      CREATE INDEX IF NOT EXISTS idx_private_tournaments_creator_created ON private_tournaments (creator_user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_private_tournaments_expires ON private_tournaments (expires_at);
      DO $$
      BEGIN
        IF to_regclass('public.matches_history') IS NOT NULL THEN
          CREATE INDEX IF NOT EXISTS idx_matches_p1_created_id ON matches_history (player1_id, created_at DESC, id DESC);
          CREATE INDEX IF NOT EXISTS idx_matches_p2_created_id ON matches_history (player2_id, created_at DESC, id DESC);
          CREATE INDEX IF NOT EXISTS idx_matches_input_logs_prune ON matches_history (created_at, id) WHERE (input_log_p1 IS NOT NULL OR input_log_p2 IS NOT NULL);
        END IF;
        IF to_regclass('public.competition_participants') IS NOT NULL THEN
          CREATE INDEX IF NOT EXISTS idx_comp_part_user_registered ON competition_participants (user_id, registered_at DESC, instance_id DESC);
        END IF;
      END $$;
      CREATE TABLE IF NOT EXISTS player_game_ratings (
        user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        game_id text NOT NULL,
        rating integer NOT NULL DEFAULT 1200 CHECK (rating >= 100 AND rating <= 3500),
        rating_deviation double precision NOT NULL DEFAULT 350 CHECK (rating_deviation >= 45 AND rating_deviation <= 350),
        peak_rating integer NOT NULL DEFAULT 1200 CHECK (peak_rating >= rating AND peak_rating <= 3500),
        games_played integer NOT NULL DEFAULT 0,
        wins integer NOT NULL DEFAULT 0,
        losses integer NOT NULL DEFAULT 0,
        draws integer NOT NULL DEFAULT 0,
        current_streak integer NOT NULL DEFAULT 0,
        best_streak integer NOT NULL DEFAULT 0 CHECK (best_streak >= 0),
        last_match_at timestamp with time zone,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        updated_at timestamp with time zone NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, game_id),
        CHECK (games_played >= 0 AND wins >= 0 AND losses >= 0 AND draws >= 0 AND games_played = wins + losses + draws)
      );
      CREATE INDEX IF NOT EXISTS idx_player_game_ratings_leaderboard ON player_game_ratings (game_id, rating DESC, wins DESC) WHERE (games_played >= 1);
      CREATE INDEX IF NOT EXISTS idx_player_game_ratings_user ON player_game_ratings (user_id);
      DO $$
      BEGIN
        IF to_regclass('public.matches_history') IS NOT NULL THEN
          CREATE TABLE IF NOT EXISTS player_rating_events (
            id text PRIMARY KEY NOT NULL,
            match_id text NOT NULL REFERENCES matches_history(id) ON DELETE CASCADE,
            user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            opponent_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            game_id text NOT NULL,
            source varchar(24) NOT NULL CHECK (source IN ('CASUAL_PVP', 'TOURNAMENT')),
            outcome varchar(12) NOT NULL CHECK (outcome IN ('win', 'loss', 'draw')),
            rating_before integer NOT NULL,
            rating_after integer NOT NULL,
            rating_delta integer NOT NULL,
            rd_before double precision NOT NULL,
            rd_after double precision NOT NULL,
            opponent_rating_before integer NOT NULL,
            created_at timestamp with time zone NOT NULL DEFAULT now(),
            CHECK (rating_before >= 100 AND rating_before <= 3500 AND rating_after >= 100 AND rating_after <= 3500 AND opponent_rating_before >= 100 AND opponent_rating_before <= 3500),
            CHECK (rating_delta = rating_after - rating_before AND rating_delta >= -200 AND rating_delta <= 200),
            CHECK (rd_before >= 45 AND rd_before <= 350 AND rd_after >= 45 AND rd_after <= 350),
            CHECK (user_id <> opponent_id)
          );
          CREATE UNIQUE INDEX IF NOT EXISTS uq_player_rating_events_match_user ON player_rating_events (match_id, user_id);
          CREATE INDEX IF NOT EXISTS idx_player_rating_events_user_game_created ON player_rating_events (user_id, game_id, created_at DESC, id DESC);
          CREATE INDEX IF NOT EXISTS idx_player_rating_events_match ON player_rating_events (match_id);
          CREATE TABLE IF NOT EXISTS product_events (
            id text PRIMARY KEY NOT NULL,
            user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            event_name varchar(40) NOT NULL CONSTRAINT product_events_event_name_check CHECK (event_name IN ('signup', 'otp_verified', 'first_match_completed', 'match_completed', 'rematch_completed', 'return_activity')),
            game_id text,
            match_id text REFERENCES matches_history(id) ON DELETE SET NULL,
            dedupe_key varchar(160),
            metadata jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT product_events_metadata_object_check CHECK (jsonb_typeof(metadata) = 'object'),
            created_at timestamp with time zone NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_product_events_event_created ON product_events (event_name, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_product_events_game_event_created ON product_events (game_id, event_name, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_product_events_user_event_created ON product_events (user_id, event_name, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_product_events_game_user_completed ON product_events (game_id, user_id, created_at DESC) WHERE (game_id IS NOT NULL AND event_name = 'match_completed');
          CREATE UNIQUE INDEX IF NOT EXISTS uq_product_events_dedupe_key ON product_events (dedupe_key) WHERE (dedupe_key IS NOT NULL);
        END IF;
        CREATE TABLE IF NOT EXISTS partner_profiles (
          id text PRIMARY KEY NOT NULL,
          user_id text NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
          slug varchar(32) NOT NULL UNIQUE CONSTRAINT partner_profiles_slug_check CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{2,31}$'),
          promo_code varchar(24) NOT NULL UNIQUE CONSTRAINT partner_profiles_promo_code_check CHECK (promo_code ~ '^[A-Z0-9_-]{3,24}$'),
          commission_rate_bps integer NOT NULL DEFAULT 500 CONSTRAINT partner_profiles_commission_rate_bps_check CHECK (commission_rate_bps >= 0 AND commission_rate_bps <= 5000),
          status varchar(16) NOT NULL DEFAULT 'ACTIVE' CONSTRAINT partner_profiles_status_check CHECK (status IN ('ACTIVE', 'SUSPENDED')),
          created_at timestamp with time zone NOT NULL DEFAULT now(),
          updated_at timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_partner_profiles_status ON partner_profiles (status, created_at DESC);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by_partner_id text REFERENCES partner_profiles(id) ON DELETE SET NULL;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_at timestamp with time zone;
        CREATE INDEX IF NOT EXISTS idx_users_referred_by_partner ON users (referred_by_partner_id, created_at DESC) WHERE (referred_by_partner_id IS NOT NULL);
        IF to_regclass('public.competition_instances') IS NOT NULL THEN
          CREATE TABLE IF NOT EXISTS partner_commission_ledger (
            id text PRIMARY KEY NOT NULL,
            partner_id text NOT NULL REFERENCES partner_profiles(id) ON DELETE RESTRICT,
            player_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            tournament_id text NOT NULL REFERENCES competition_instances(id) ON DELETE RESTRICT,
            game_id text NOT NULL,
            period_month varchar(7) NOT NULL CONSTRAINT partner_commission_ledger_period_month_check CHECK (period_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
            entry_fee_minor integer NOT NULL,
            gross_rake_minor integer NOT NULL,
            commission_minor integer NOT NULL,
            funding_source varchar(24) NOT NULL CONSTRAINT partner_commission_ledger_funding_source_check CHECK (funding_source IN ('DEPOSIT_CASH', 'WALLET_WINNINGS')),
            status varchar(24) NOT NULL DEFAULT 'ACCRUING' CONSTRAINT partner_commission_ledger_status_check CHECK (status IN ('ACCRUING', 'PENDING_AUDIT', 'VOIDED', 'PAID')),
            void_reason text,
            settled_at timestamp with time zone NOT NULL,
            created_at timestamp with time zone NOT NULL DEFAULT now(),
            CONSTRAINT partner_commission_ledger_amounts_check CHECK (entry_fee_minor > 0 AND gross_rake_minor >= 0 AND commission_minor >= 0 AND commission_minor <= entry_fee_minor),
            CONSTRAINT partner_commission_ledger_void_reason_check CHECK ((status <> 'VOIDED') OR (void_reason IS NOT NULL AND length(trim(void_reason)) >= 3))
          );
          CREATE UNIQUE INDEX IF NOT EXISTS uq_partner_commission_tournament_player ON partner_commission_ledger (tournament_id, player_user_id);
          CREATE INDEX IF NOT EXISTS idx_partner_commission_partner_period ON partner_commission_ledger (partner_id, period_month, settled_at DESC);
          CREATE INDEX IF NOT EXISTS idx_partner_commission_partner_settled ON partner_commission_ledger (partner_id, settled_at DESC, id DESC);
          CREATE INDEX IF NOT EXISTS idx_partner_commission_partner_player ON partner_commission_ledger (partner_id, player_user_id);
        END IF;
        CREATE TABLE IF NOT EXISTS partner_monthly_statements (
          id text PRIMARY KEY NOT NULL,
          partner_id text NOT NULL REFERENCES partner_profiles(id) ON DELETE RESTRICT,
          period_month varchar(7) NOT NULL CONSTRAINT partner_monthly_statements_period_month_check CHECK (period_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
          settled_entry_fees_minor integer NOT NULL DEFAULT 0,
          gross_rake_minor integer NOT NULL DEFAULT 0,
          accrued_commission_minor integer NOT NULL DEFAULT 0,
          voided_commission_minor integer NOT NULL DEFAULT 0,
          net_payable_minor integer NOT NULL DEFAULT 0,
          audit_ends_at timestamp with time zone NOT NULL,
          status varchar(24) NOT NULL DEFAULT 'ACCRUING' CONSTRAINT partner_monthly_statements_status_check CHECK (status IN ('ACCRUING', 'PENDING_AUDIT', 'READY_FOR_PAYOUT', 'PAID')),
          payout_reference varchar(128),
          paid_at timestamp with time zone,
          created_at timestamp with time zone NOT NULL DEFAULT now(),
          updated_at timestamp with time zone NOT NULL DEFAULT now(),
          CONSTRAINT partner_monthly_statements_amounts_check CHECK (settled_entry_fees_minor >= 0 AND gross_rake_minor >= 0 AND accrued_commission_minor >= 0 AND voided_commission_minor >= 0 AND voided_commission_minor <= accrued_commission_minor AND net_payable_minor = accrued_commission_minor - voided_commission_minor),
          CONSTRAINT partner_monthly_statements_paid_check CHECK ((status <> 'PAID') OR (payout_reference IS NOT NULL AND length(trim(payout_reference)) >= 3 AND paid_at IS NOT NULL))
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_partner_monthly_statements_partner_month ON partner_monthly_statements (partner_id, period_month);
        CREATE INDEX IF NOT EXISTS idx_partner_monthly_statements_status_month ON partner_monthly_statements (status, period_month DESC);
      END $$;
    `);
    schemaEnsured = true;
  } catch (err) {
    logger.warn("[db] ensureUserSchema notice:", err);
  }
}
