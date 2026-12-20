import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  DEFAULT_PARTNER_COMMISSION_RATE_BPS,
  MAX_PARTNER_COMMISSION_RATE_BPS,
  MIN_PARTNER_COMMISSION_RATE_BPS,
  PARTNER_H2H_ALERT_THRESHOLD,
  PARTNER_H2H_WINDOW_DAYS,
  REFERRAL_POST_SIGNUP_WINDOW_MS,
  computeCommissionMinor,
  computeNet10AuditEndsAt,
  formatUtcPeriodMonth,
  maskPlayerHandle,
  normalizePartnerSlug,
  normalizePromoCode,
  resolveStatementLifecycleStatus,
  type AdminPartnerHeadToHeadAlert,
  type AdminPartnerLedgerItem,
  type AdminPartnerStatementItem,
  type AdminPartnerSummaryItem,
  type AdminPartnersOverviewResponse,
  type PartnerAnonymizedPlayerItem,
  type PartnerDashboardResponse,
  type PartnerFundingSource,
  type PartnerLedgerItem,
  type PartnerLedgerPageResponse,
  type PartnerLedgerStatus,
  type PartnerMonthlyStatementItem,
  type PartnerPlayersPageResponse,
  type PartnerStatementStatus,
  type PartnerStatus,
} from "@derasarium/shared";
import { pool } from "../db/client";

export const ADVISORY_LOCK_PARTNER_NAMESPACE = 2094927187;

const DEPOSIT_EVENT_TYPES = ["DEPOSIT_CONFIRMED", "DEPOSIT_SETTLED", "FUNDING_GRANT"];
const WINNINGS_EVENT_TYPES = ["PRIZE_SETTLEMENT", "PRIZE_PAYOUT", "COMPETITION_SETTLEMENT"];
const PROMO_EVENT_TYPES = [
  "PROMO_BONUS",
  "PROMO_CREDIT",
  "BONUS_CREDIT",
  "PROMOTIONAL_CREDIT",
  "PROMOTIONAL_SUBSIDY",
];

async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export function buildPartnerShareUrl(slug: string): string {
  const base = (
    process.env.APP_URL ||
    process.env.PUBLIC_APP_URL ||
    process.env.CLIENT_ORIGIN ||
    "https://staging.derasarium.com"
  ).replace(/\/+$/, "");
  return `${base}/?ref=${encodeURIComponent(slug)}`;
}

export function buildOpaquePlayerRef(playerUserId: string): string {
  return `plr_${createHash("sha256").update(`derasarium-partner-ref:${playerUserId}`).digest("hex").slice(0, 12)}`;
}

function mapStatementRow(row: any): PartnerMonthlyStatementItem {
  return {
    id: String(row.id),
    partnerId: String(row.partner_id),
    periodMonth: String(row.period_month),
    settledEntryFeesMinor: Number(row.settled_entry_fees_minor ?? 0),
    grossRakeMinor: Number(row.gross_rake_minor ?? 0),
    accruedCommissionMinor: Number(row.accrued_commission_minor ?? 0),
    voidedCommissionMinor: Number(row.voided_commission_minor ?? 0),
    netPayableMinor: Number(row.net_payable_minor ?? 0),
    auditEndsAt: new Date(row.audit_ends_at).toISOString(),
    status: row.status as PartnerStatementStatus,
    payoutReference: row.payout_reference ? String(row.payout_reference) : null,
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export type ActivePartnerRecord = {
  id: string;
  userId: string;
  slug: string;
  promoCode: string;
  commissionRateBps: number;
  status: PartnerStatus;
};

export async function getActivePartnerByUserId(
  userId: string,
  client?: PoolClient,
): Promise<ActivePartnerRecord | null> {
  const q = client ?? pool;
  const res = await q.query(
    `SELECT id, user_id, slug, promo_code, commission_rate_bps, status
     FROM partner_profiles
     WHERE user_id = $1 AND status = 'ACTIVE'
     LIMIT 1`,
    [userId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    slug: String(row.slug),
    promoCode: String(row.promo_code),
    commissionRateBps: Number(row.commission_rate_bps),
    status: row.status as PartnerStatus,
  };
}

export async function resolveActivePartnerByCode(
  rawCode: unknown,
  client?: PoolClient,
): Promise<ActivePartnerRecord | null> {
  if (typeof rawCode !== "string") return null;
  const trimmed = rawCode.trim();
  if (trimmed.length < 3 || trimmed.length > 32) return null;
  const asSlug = trimmed.toLowerCase();
  const asPromo = trimmed.toUpperCase();
  const q = client ?? pool;
  const res = await q.query(
    `SELECT id, user_id, slug, promo_code, commission_rate_bps, status
     FROM partner_profiles
     WHERE status = 'ACTIVE' AND (slug = $1 OR promo_code = $2)
     LIMIT 1`,
    [asSlug, asPromo],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    slug: String(row.slug),
    promoCode: String(row.promo_code),
    commissionRateBps: Number(row.commission_rate_bps),
    status: row.status as PartnerStatus,
  };
}

export async function attachReferralToUserWithinWindow(params: {
  userId: string;
  referralCode: string;
  now?: Date;
}): Promise<
  | { ok: true; partnerId: string; referredAt: string }
  | { ok: false; status: number; error: string }
> {
  const rawCode = typeof params.referralCode === "string" ? params.referralCode.trim() : "";
  if (rawCode.length < 3 || rawCode.length > 32) {
    return { ok: false, status: 400, error: "Please enter a valid referral or promo code." };
  }
  const now = params.now ?? new Date();

  return withTransaction(async (client) => {
    const userRes = await client.query<{
      id: string;
      created_at: Date;
      referred_by_partner_id: string | null;
    }>(
      `SELECT id, created_at, referred_by_partner_id
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [params.userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      return { ok: false, status: 404, error: "Account not found." };
    }
    if (user.referred_by_partner_id) {
      return {
        ok: false,
        status: 409,
        error: "A referral partner is already permanently attached to this account.",
      };
    }

    const accountAgeMs = now.getTime() - new Date(user.created_at).getTime();
    if (accountAgeMs > REFERRAL_POST_SIGNUP_WINDOW_MS) {
      return {
        ok: false,
        status: 400,
        error: "Referral codes can only be attached within 24 hours of account registration.",
      };
    }

    const partner = await resolveActivePartnerByCode(rawCode, client);
    if (!partner) {
      return {
        ok: false,
        status: 404,
        error: "Referral or promo code was not found or is no longer active.",
      };
    }

    if (partner.userId === user.id) {
      return {
        ok: false,
        status: 400,
        error: "You cannot apply your own referral or promo code.",
      };
    }

    const updated = await client.query<{ referred_at: Date }>(
      `UPDATE users
       SET referred_by_partner_id = $1, referred_at = $2
       WHERE id = $3 AND referred_by_partner_id IS NULL
       RETURNING referred_at`,
      [partner.id, now, user.id],
    );
    if (!updated.rowCount) {
      return {
        ok: false,
        status: 409,
        error: "A referral partner is already permanently attached to this account.",
      };
    }

    return {
      ok: true,
      partnerId: partner.id,
      referredAt: new Date(updated.rows[0].referred_at).toISOString(),
    };
  });
}

async function classifyParticipantFundingSource(
  client: PoolClient,
  userId: string,
  entryFeeMinor: number,
): Promise<PartnerFundingSource> {
  const res = await client.query<{
    deposit_minor: string;
    winnings_minor: string;
    promo_minor: string;
  }>(
    `WITH credits AS (
       SELECT event_type, amount_minor::bigint AS amount_minor
       FROM sandbox_ledger_entries
       WHERE user_id = $1
         AND currency = 'GEL'
         AND balance_type = 'AVAILABLE'
         AND amount_minor > 0
       UNION ALL
       SELECT ct.event_type, cp.amount_minor::bigint AS amount_minor
       FROM commercial_postings cp
       JOIN commercial_accounts ca ON ca.id = cp.account_id AND ca.currency = cp.currency
       JOIN commercial_transactions ct ON ct.id = cp.transaction_id AND ct.currency = cp.currency
       WHERE ca.user_id = $1
         AND ca.kind = 'USER_AVAILABLE'
         AND cp.currency = 'GEL'
         AND cp.amount_minor > 0
     )
     SELECT
       COALESCE(SUM(CASE WHEN event_type = ANY($2::text[]) THEN amount_minor ELSE 0 END), 0)::text AS deposit_minor,
       COALESCE(SUM(CASE WHEN event_type = ANY($3::text[]) THEN amount_minor ELSE 0 END), 0)::text AS winnings_minor,
       COALESCE(SUM(CASE WHEN event_type = ANY($4::text[]) THEN amount_minor ELSE 0 END), 0)::text AS promo_minor
     FROM credits`,
    [userId, DEPOSIT_EVENT_TYPES, WINNINGS_EVENT_TYPES, PROMO_EVENT_TYPES],
  );

  const depositMinor = Number(res.rows[0]?.deposit_minor ?? 0);
  const winningsMinor = Number(res.rows[0]?.winnings_minor ?? 0);
  const promoMinor = Number(res.rows[0]?.promo_minor ?? 0);
  const eligibleFundedMinor = depositMinor + winningsMinor;

  // Exclude players whose entry is funded solely by promotional/bonus credits without sufficient
  // deposited cash or reinvested wallet winnings.
  if (eligibleFundedMinor < entryFeeMinor || eligibleFundedMinor <= 0) {
    if (promoMinor > 0 || eligibleFundedMinor <= 0) {
      return "PROMO_BONUS";
    }
  }

  if (depositMinor > 0 && depositMinor >= winningsMinor) {
    return "DEPOSIT_CASH";
  }
  if (winningsMinor > 0) {
    return "WALLET_WINNINGS";
  }
  return "DEPOSIT_CASH";
}

export async function syncPartnerStatementLifecycle(
  client: PoolClient,
  now: Date = new Date(),
  partnerId?: string,
): Promise<void> {
  const rows = partnerId
    ? (
        await client.query<{ id: string; partner_id: string; period_month: string; status: PartnerStatementStatus }>(
          `SELECT id, partner_id, period_month, status
           FROM partner_monthly_statements
           WHERE partner_id = $1 AND status <> 'PAID'`,
          [partnerId],
        )
      ).rows
    : (
        await client.query<{ id: string; partner_id: string; period_month: string; status: PartnerStatementStatus }>(
          `SELECT id, partner_id, period_month, status
           FROM partner_monthly_statements
           WHERE status <> 'PAID'`,
        )
      ).rows;

  for (const row of rows) {
    const nextStatus = resolveStatementLifecycleStatus(row.period_month, row.status, now);
    if (nextStatus !== row.status) {
      await client.query(
        `UPDATE partner_monthly_statements
         SET status = $2, updated_at = now()
         WHERE id = $1 AND status <> 'PAID'`,
        [row.id, nextStatus],
      );
    }
    if (nextStatus === "PENDING_AUDIT" || nextStatus === "READY_FOR_PAYOUT") {
      await client.query(
        `UPDATE partner_commission_ledger
         SET status = 'PENDING_AUDIT'
         WHERE partner_id = $1 AND period_month = $2 AND status = 'ACCRUING'`,
        [row.partner_id, row.period_month],
      );
    }
  }
}

export async function recalculatePartnerMonthlyStatement(
  client: PoolClient,
  partnerId: string,
  periodMonth: string,
  now: Date = new Date(),
): Promise<PartnerMonthlyStatementItem> {
  await client.query(`SELECT pg_advisory_xact_lock($1, hashtext($2))`, [
    ADVISORY_LOCK_PARTNER_NAMESPACE,
    `partner_statement:${partnerId}:${periodMonth}`,
  ]);

  const auditEndsAt = computeNet10AuditEndsAt(periodMonth);
  const initialStatus = resolveStatementLifecycleStatus(periodMonth, "ACCRUING", now);

  await client.query(
    `INSERT INTO partner_monthly_statements (
       id, partner_id, period_month, audit_ends_at, status
     ) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (partner_id, period_month) DO NOTHING`,
    [`pms_${randomUUID()}`, partnerId, periodMonth, auditEndsAt, initialStatus],
  );

  const existingRes = await client.query(
    `SELECT * FROM partner_monthly_statements
     WHERE partner_id = $1 AND period_month = $2
     FOR UPDATE`,
    [partnerId, periodMonth],
  );
  const existing = existingRes.rows[0];

  const aggRes = await client.query<{
    settled_entry_fees_minor: number;
    gross_rake_minor: number;
    accrued_commission_minor: number;
    voided_commission_minor: number;
  }>(
    `SELECT
       COALESCE(SUM(entry_fee_minor) FILTER (WHERE status <> 'VOIDED'), 0)::int AS settled_entry_fees_minor,
       COALESCE(SUM(gross_rake_minor) FILTER (WHERE status <> 'VOIDED'), 0)::int AS gross_rake_minor,
       COALESCE(SUM(commission_minor), 0)::int AS accrued_commission_minor,
       COALESCE(SUM(commission_minor) FILTER (WHERE status = 'VOIDED'), 0)::int AS voided_commission_minor
     FROM partner_commission_ledger
     WHERE partner_id = $1 AND period_month = $2`,
    [partnerId, periodMonth],
  );

  const agg = aggRes.rows[0];
  const settledEntryFeesMinor = Number(agg?.settled_entry_fees_minor ?? 0);
  const grossRakeMinor = Number(agg?.gross_rake_minor ?? 0);
  const accruedCommissionMinor = Number(agg?.accrued_commission_minor ?? 0);
  const voidedCommissionMinor = Number(agg?.voided_commission_minor ?? 0);
  const netPayableMinor = Math.max(0, accruedCommissionMinor - voidedCommissionMinor);
  const nextStatus = resolveStatementLifecycleStatus(
    periodMonth,
    existing.status as PartnerStatementStatus,
    now,
  );

  const updated = await client.query(
    `UPDATE partner_monthly_statements
     SET settled_entry_fees_minor = $2,
         gross_rake_minor = $3,
         accrued_commission_minor = $4,
         voided_commission_minor = $5,
         net_payable_minor = $6,
         status = $7,
         updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [
      existing.id,
      settledEntryFeesMinor,
      grossRakeMinor,
      accruedCommissionMinor,
      voidedCommissionMinor,
      netPayableMinor,
      nextStatus,
    ],
  );

  if (nextStatus === "PENDING_AUDIT" || nextStatus === "READY_FOR_PAYOUT") {
    await client.query(
      `UPDATE partner_commission_ledger
       SET status = 'PENDING_AUDIT'
       WHERE partner_id = $1 AND period_month = $2 AND status = 'ACCRUING'`,
      [partnerId, periodMonth],
    );
  }

  return mapStatementRow(updated.rows[0]);
}

export async function accruePartnerCommissionsForSettledTournament(
  client: PoolClient,
  params: {
    tournamentId: string;
    gameId: string;
    provenance: string;
    currency: string;
    entryFeeMinor: number;
    grossMarginMinor: number;
    participantCapacity: number;
    settledAt?: Date;
  },
): Promise<{ insertedCount: number; totalCommissionMinor: number }> {
  // Strictly exclude COINS, free/GIFT entries, or non-paid provenances.
  if (
    params.currency !== "GEL" ||
    !["LIVE", "STAGING_MOCK", "SANDBOX"].includes(params.provenance) ||
    !Number.isInteger(params.entryFeeMinor) ||
    params.entryFeeMinor <= 0
  ) {
    return { insertedCount: 0, totalCommissionMinor: 0 };
  }

  // Verify the competition instance actually reached SETTLED (never CANCELLED/VOIDED).
  const instRes = await client.query<{ status: string; settled_at: Date | null }>(
    `SELECT status, settled_at FROM competition_instances WHERE id = $1`,
    [params.tournamentId],
  );
  const inst = instRes.rows[0];
  if (!inst || inst.status !== "SETTLED") {
    return { insertedCount: 0, totalCommissionMinor: 0 };
  }

  // Deterministic advisory lock serializes duplicate settlement callbacks or recovery retries.
  await client.query(`SELECT pg_advisory_xact_lock($1, hashtext($2))`, [
    ADVISORY_LOCK_PARTNER_NAMESPACE,
    `partner_commission:${params.tournamentId}`,
  ]);

  const participantsRes = await client.query<{
    player_user_id: string;
    entry_fee_minor: number;
    partner_id: string;
    partner_user_id: string;
    commission_rate_bps: number;
  }>(
    `SELECT cp.user_id AS player_user_id,
            cp.entry_fee_minor,
            p.id AS partner_id,
            p.user_id AS partner_user_id,
            p.commission_rate_bps
     FROM competition_participants cp
     JOIN users u ON u.id = cp.user_id
     JOIN partner_profiles p ON p.id = u.referred_by_partner_id
     WHERE cp.instance_id = $1
       AND cp.status NOT IN ('CANCELLED', 'VOIDED')
       AND p.status = 'ACTIVE'
       AND p.user_id <> cp.user_id
     ORDER BY cp.seat_index ASC`,
    [params.tournamentId],
  );

  if (participantsRes.rows.length === 0) {
    return { insertedCount: 0, totalCommissionMinor: 0 };
  }

  const settledAt = params.settledAt ?? (inst.settled_at ? new Date(inst.settled_at) : new Date());
  const periodMonth = formatUtcPeriodMonth(settledAt);
  const now = new Date();
  const initialLedgerStatus: PartnerLedgerStatus =
    resolveStatementLifecycleStatus(periodMonth, "ACCRUING", now) === "ACCRUING"
      ? "ACCRUING"
      : "PENDING_AUDIT";

  const grossRakePerSeat =
    params.grossMarginMinor > 0 && params.participantCapacity > 0
      ? Math.floor(params.grossMarginMinor / params.participantCapacity)
      : 0;

  let insertedCount = 0;
  let totalCommissionMinor = 0;
  const affectedPartnerIds = new Set<string>();

  for (const row of participantsRes.rows) {
    const entryFeeMinor = Number(row.entry_fee_minor) || params.entryFeeMinor;
    if (entryFeeMinor <= 0) continue;

    const fundingSource = await classifyParticipantFundingSource(
      client,
      row.player_user_id,
      entryFeeMinor,
    );
    if (fundingSource === "PROMO_BONUS") {
      continue;
    }

    const commissionMinor = computeCommissionMinor({
      entryFeeMinor,
      commissionRateBps: Number(row.commission_rate_bps),
      currency: params.currency,
      fundingSource,
    });
    if (commissionMinor <= 0) {
      continue;
    }

    const insertRes = await client.query<{ id: string }>(
      `INSERT INTO partner_commission_ledger (
         id, partner_id, player_user_id, tournament_id, game_id, period_month,
         entry_fee_minor, gross_rake_minor, commission_minor, funding_source,
         status, settled_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (tournament_id, player_user_id) DO NOTHING
       RETURNING id`,
      [
        `pcl_${randomUUID()}`,
        row.partner_id,
        row.player_user_id,
        params.tournamentId,
        params.gameId,
        periodMonth,
        entryFeeMinor,
        grossRakePerSeat,
        commissionMinor,
        fundingSource,
        initialLedgerStatus,
        settledAt,
      ],
    );

    if (insertRes.rowCount && insertRes.rowCount > 0) {
      insertedCount++;
      totalCommissionMinor += commissionMinor;
      affectedPartnerIds.add(row.partner_id);
    }
  }

  for (const partnerId of Array.from(affectedPartnerIds).sort()) {
    await recalculatePartnerMonthlyStatement(client, partnerId, periodMonth, now);
  }

  return { insertedCount, totalCommissionMinor };
}

export async function getPartnerDashboardData(
  userId: string,
  now: Date = new Date(),
): Promise<PartnerDashboardResponse | null> {
  return withTransaction(async (client) => {
    const partner = await getActivePartnerByUserId(userId, client);
    if (!partner) return null;

    await syncPartnerStatementLifecycle(client, now, partner.id);

    const statementsRes = await client.query(
      `SELECT *
       FROM partner_monthly_statements
       WHERE partner_id = $1
       ORDER BY period_month DESC`,
      [partner.id],
    );
    const statements = statementsRes.rows.map(mapStatementRow);

    let currentMonthAccruingMinor = 0;
    let pendingAuditNet10Minor = 0;
    let readyForPayoutMinor = 0;
    let totalPaidOutMinor = 0;
    let totalSettledEntryFeesMinor = 0;
    let totalGrossRakeMinor = 0;

    for (const s of statements) {
      totalSettledEntryFeesMinor += s.settledEntryFeesMinor;
      totalGrossRakeMinor += s.grossRakeMinor;
      if (s.status === "ACCRUING") currentMonthAccruingMinor += s.netPayableMinor;
      else if (s.status === "PENDING_AUDIT") pendingAuditNet10Minor += s.netPayableMinor;
      else if (s.status === "READY_FOR_PAYOUT") readyForPayoutMinor += s.netPayableMinor;
      else if (s.status === "PAID") totalPaidOutMinor += s.netPayableMinor;
    }

    const funnelRes = await client.query<{
      referred_signups: number;
      depositing_players: number;
      active_tournament_players: number;
    }>(
      `WITH cohort AS (
         SELECT id FROM users WHERE referred_by_partner_id = $1
       ),
       depositors AS (
         SELECT DISTINCT c.id
         FROM cohort c
         WHERE EXISTS (
           SELECT 1 FROM sandbox_ledger_entries s
           WHERE s.user_id = c.id
             AND s.currency = 'GEL'
             AND s.balance_type = 'AVAILABLE'
             AND s.amount_minor > 0
             AND s.event_type = ANY($2::text[])
         ) OR EXISTS (
           SELECT 1 FROM commercial_postings cp
           JOIN commercial_accounts ca ON ca.id = cp.account_id AND ca.currency = cp.currency
           JOIN commercial_transactions ct ON ct.id = cp.transaction_id AND ct.currency = cp.currency
           WHERE ca.user_id = c.id
             AND ca.kind = 'USER_AVAILABLE'
             AND cp.currency = 'GEL'
             AND cp.amount_minor > 0
             AND ct.event_type = ANY($2::text[])
         )
       ),
       active_players AS (
         SELECT DISTINCT player_user_id AS id
         FROM partner_commission_ledger
         WHERE partner_id = $1 AND status <> 'VOIDED'
       )
       SELECT
         (SELECT COUNT(*)::int FROM cohort) AS referred_signups,
         (SELECT COUNT(*)::int FROM depositors) AS depositing_players,
         (SELECT COUNT(*)::int FROM active_players) AS active_tournament_players`,
      [partner.id, DEPOSIT_EVENT_TYPES],
    );

    const f = funnelRes.rows[0];
    return {
      partner: {
        id: partner.id,
        slug: partner.slug,
        promoCode: partner.promoCode,
        shareUrl: buildPartnerShareUrl(partner.slug),
        commissionRateBps: partner.commissionRateBps,
        status: partner.status,
      },
      kpis: {
        currentMonthAccruingMinor,
        pendingAuditNet10Minor,
        readyForPayoutMinor,
        totalPaidOutMinor,
      },
      funnel: {
        referredSignups: Number(f?.referred_signups ?? 0),
        depositingPlayers: Number(f?.depositing_players ?? 0),
        activeTournamentPlayers: Number(f?.active_tournament_players ?? 0),
        totalSettledEntryFeesMinor,
        totalGrossRakeMinor,
      },
      statements,
    };
  });
}

export async function getPartnerPlayersPage(
  userId: string,
  page: number,
  limit: number,
): Promise<PartnerPlayersPageResponse | null> {
  const partner = await getActivePartnerByUserId(userId);
  if (!partner) return null;

  const safePage = Math.max(1, Math.floor(page) || 1);
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit) || 20));
  const offset = (safePage - 1) * safeLimit;

  const [countRes, rowsRes] = await Promise.all([
    pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM users WHERE referred_by_partner_id = $1`,
      [partner.id],
    ),
    pool.query<{
      user_id: string;
      username: string;
      joined_at: Date;
      tournaments_entered: number;
      total_entry_fees_minor: number;
      total_commission_minor: number;
    }>(
      `SELECT
         u.id AS user_id,
         u.username,
         COALESCE(u.referred_at, u.created_at) AS joined_at,
         COUNT(l.id) FILTER (WHERE l.status <> 'VOIDED')::int AS tournaments_entered,
         COALESCE(SUM(l.entry_fee_minor) FILTER (WHERE l.status <> 'VOIDED'), 0)::int AS total_entry_fees_minor,
         COALESCE(SUM(l.commission_minor) FILTER (WHERE l.status <> 'VOIDED'), 0)::int AS total_commission_minor
       FROM users u
       LEFT JOIN partner_commission_ledger l
         ON l.player_user_id = u.id AND l.partner_id = $1
       WHERE u.referred_by_partner_id = $1
       GROUP BY u.id, u.username, u.referred_at, u.created_at
       ORDER BY COALESCE(u.referred_at, u.created_at) DESC, u.id DESC
       LIMIT $2 OFFSET $3`,
      [partner.id, safeLimit, offset],
    ),
  ]);

  const players: PartnerAnonymizedPlayerItem[] = rowsRes.rows.map((r) => ({
    playerRef: buildOpaquePlayerRef(r.user_id),
    maskedHandle: maskPlayerHandle(r.username),
    joinedAt: new Date(r.joined_at).toISOString(),
    tournamentsEntered: Number(r.tournaments_entered ?? 0),
    totalEntryFeesMinor: Number(r.total_entry_fees_minor ?? 0),
    totalCommissionMinor: Number(r.total_commission_minor ?? 0),
  }));

  return {
    players,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total: Number(countRes.rows[0]?.total ?? 0),
    },
  };
}

export async function getPartnerLedgerPage(
  userId: string,
  opts: { page: number; limit: number; periodMonth?: string; status?: string },
  now: Date = new Date(),
): Promise<PartnerLedgerPageResponse | null> {
  return withTransaction(async (client) => {
    const partner = await getActivePartnerByUserId(userId, client);
    if (!partner) return null;

    await syncPartnerStatementLifecycle(client, now, partner.id);

    const safePage = Math.max(1, Math.floor(opts.page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Math.floor(opts.limit) || 25));
    const offset = (safePage - 1) * safeLimit;

    const params: unknown[] = [partner.id];
    const where: string[] = ["l.partner_id = $1"];

    if (opts.periodMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(opts.periodMonth.trim())) {
      params.push(opts.periodMonth.trim());
      where.push(`l.period_month = $${params.length}`);
    }
    if (opts.status && ["ACCRUING", "PENDING_AUDIT", "VOIDED", "PAID"].includes(opts.status.trim())) {
      params.push(opts.status.trim());
      where.push(`l.status = $${params.length}`);
    }

    const whereSql = where.join(" AND ");
    const countRes = await client.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM partner_commission_ledger l WHERE ${whereSql}`,
      params,
    );

    const listParams = [...params, safeLimit, offset];
    const rowsRes = await client.query(
      `SELECT
         l.id,
         l.settled_at,
         COALESCE(ct.title, l.game_id) AS tournament_title,
         l.game_id,
         u.username,
         l.entry_fee_minor,
         l.gross_rake_minor,
         l.commission_minor,
         l.funding_source,
         l.period_month,
         l.status,
         l.void_reason
       FROM partner_commission_ledger l
       JOIN users u ON u.id = l.player_user_id
       LEFT JOIN competition_instances ci ON ci.id = l.tournament_id
       LEFT JOIN competition_templates ct ON ct.id = ci.template_id
       WHERE ${whereSql}
       ORDER BY l.settled_at DESC, l.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      listParams,
    );

    const entries: PartnerLedgerItem[] = rowsRes.rows.map((r) => ({
      id: String(r.id),
      settledAt: new Date(r.settled_at).toISOString(),
      tournamentTitle: String(r.tournament_title),
      gameId: String(r.game_id),
      playerMaskedHandle: maskPlayerHandle(String(r.username)),
      entryFeeMinor: Number(r.entry_fee_minor),
      grossRakeMinor: Number(r.gross_rake_minor),
      commissionMinor: Number(r.commission_minor),
      fundingSource: r.funding_source as PartnerFundingSource,
      periodMonth: String(r.period_month),
      status: r.status as PartnerLedgerStatus,
      voidReason: r.void_reason ? String(r.void_reason) : null,
    }));

    return {
      entries,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total: Number(countRes.rows[0]?.total ?? 0),
      },
    };
  });
}

export async function getAdminPartnersOverview(opts?: {
  partnerId?: string;
  periodMonth?: string;
  status?: string;
  now?: Date;
}): Promise<AdminPartnersOverviewResponse> {
  const now = opts?.now ?? new Date();

  return withTransaction(async (client) => {
    await syncPartnerStatementLifecycle(client, now);

    const partnersRes = await client.query(
      `SELECT
         p.id,
         p.user_id,
         u.username,
         u.email,
         p.slug,
         p.promo_code,
         p.commission_rate_bps,
         p.status,
         p.created_at,
         p.updated_at,
         (SELECT COUNT(*)::int FROM users ru WHERE ru.referred_by_partner_id = p.id) AS referred_signups,
         (SELECT COUNT(DISTINCT ru.id)::int
          FROM users ru
          WHERE ru.referred_by_partner_id = p.id
            AND (
              EXISTS (
                SELECT 1 FROM sandbox_ledger_entries s
                WHERE s.user_id = ru.id AND s.currency = 'GEL' AND s.balance_type = 'AVAILABLE'
                  AND s.amount_minor > 0 AND s.event_type = ANY($1::text[])
              ) OR EXISTS (
                SELECT 1 FROM commercial_postings cp
                JOIN commercial_accounts ca ON ca.id = cp.account_id AND ca.currency = cp.currency
                JOIN commercial_transactions ct ON ct.id = cp.transaction_id AND ct.currency = cp.currency
                WHERE ca.user_id = ru.id AND ca.kind = 'USER_AVAILABLE' AND cp.currency = 'GEL'
                  AND cp.amount_minor > 0 AND ct.event_type = ANY($1::text[])
              )
            )
         ) AS depositing_players,
         (SELECT COUNT(DISTINCT l.player_user_id)::int
          FROM partner_commission_ledger l
          WHERE l.partner_id = p.id AND l.status <> 'VOIDED') AS active_tournament_players,
         COALESCE((SELECT SUM(s.settled_entry_fees_minor)::int FROM partner_monthly_statements s WHERE s.partner_id = p.id), 0) AS settled_entry_fees_minor,
         COALESCE((SELECT SUM(s.gross_rake_minor)::int FROM partner_monthly_statements s WHERE s.partner_id = p.id), 0) AS gross_rake_minor,
         COALESCE((SELECT SUM(s.accrued_commission_minor)::int FROM partner_monthly_statements s WHERE s.partner_id = p.id), 0) AS accrued_commission_minor,
         COALESCE((SELECT SUM(s.voided_commission_minor)::int FROM partner_monthly_statements s WHERE s.partner_id = p.id), 0) AS voided_commission_minor,
         COALESCE((SELECT SUM(s.net_payable_minor)::int FROM partner_monthly_statements s WHERE s.partner_id = p.id AND s.status <> 'PAID'), 0) AS net_payable_minor,
         COALESCE((SELECT SUM(s.net_payable_minor)::int FROM partner_monthly_statements s WHERE s.partner_id = p.id AND s.status = 'PAID'), 0) AS paid_out_minor
       FROM partner_profiles p
       JOIN users u ON u.id = p.user_id
       ORDER BY p.created_at DESC`,
      [DEPOSIT_EVENT_TYPES],
    );

    const partners: AdminPartnerSummaryItem[] = partnersRes.rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      username: String(r.username),
      email: r.email ? String(r.email) : null,
      slug: String(r.slug),
      promoCode: String(r.promo_code),
      commissionRateBps: Number(r.commission_rate_bps),
      status: r.status as PartnerStatus,
      referredSignups: Number(r.referred_signups ?? 0),
      depositingPlayers: Number(r.depositing_players ?? 0),
      activeTournamentPlayers: Number(r.active_tournament_players ?? 0),
      settledEntryFeesMinor: Number(r.settled_entry_fees_minor ?? 0),
      grossRakeMinor: Number(r.gross_rake_minor ?? 0),
      accruedCommissionMinor: Number(r.accrued_commission_minor ?? 0),
      voidedCommissionMinor: Number(r.voided_commission_minor ?? 0),
      netPayableMinor: Number(r.net_payable_minor ?? 0),
      paidOutMinor: Number(r.paid_out_minor ?? 0),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));

    const stmtWhere: string[] = [];
    const stmtParams: unknown[] = [];
    if (opts?.partnerId) {
      stmtParams.push(opts.partnerId);
      stmtWhere.push(`s.partner_id = $${stmtParams.length}`);
    }
    if (opts?.periodMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(opts.periodMonth)) {
      stmtParams.push(opts.periodMonth);
      stmtWhere.push(`s.period_month = $${stmtParams.length}`);
    }
    const stmtWhereSql = stmtWhere.length > 0 ? `WHERE ${stmtWhere.join(" AND ")}` : "";

    const statementsRes = await client.query(
      `SELECT s.*, p.slug AS partner_slug, p.promo_code AS partner_promo_code, u.username AS partner_username
       FROM partner_monthly_statements s
       JOIN partner_profiles p ON p.id = s.partner_id
       JOIN users u ON u.id = p.user_id
       ${stmtWhereSql}
       ORDER BY s.period_month DESC, s.updated_at DESC
       LIMIT 100`,
      stmtParams,
    );

    const statements: AdminPartnerStatementItem[] = statementsRes.rows.map((r) => ({
      ...mapStatementRow(r),
      partnerSlug: String(r.partner_slug),
      partnerPromoCode: String(r.partner_promo_code),
      partnerUsername: String(r.partner_username),
    }));

    const ledgerWhere: string[] = [];
    const ledgerParams: unknown[] = [];
    if (opts?.partnerId) {
      ledgerParams.push(opts.partnerId);
      ledgerWhere.push(`l.partner_id = $${ledgerParams.length}`);
    }
    if (opts?.periodMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(opts.periodMonth)) {
      ledgerParams.push(opts.periodMonth);
      ledgerWhere.push(`l.period_month = $${ledgerParams.length}`);
    }
    if (opts?.status && ["ACCRUING", "PENDING_AUDIT", "VOIDED", "PAID"].includes(opts.status)) {
      ledgerParams.push(opts.status);
      ledgerWhere.push(`l.status = $${ledgerParams.length}`);
    }
    const ledgerWhereSql = ledgerWhere.length > 0 ? `WHERE ${ledgerWhere.join(" AND ")}` : "";

    const ledgerRes = await client.query(
      `SELECT
         l.*,
         p.slug AS partner_slug,
         u.username AS player_username,
         COALESCE(ct.title, l.game_id) AS tournament_title
       FROM partner_commission_ledger l
       JOIN partner_profiles p ON p.id = l.partner_id
       JOIN users u ON u.id = l.player_user_id
       LEFT JOIN competition_instances ci ON ci.id = l.tournament_id
       LEFT JOIN competition_templates ct ON ct.id = ci.template_id
       ${ledgerWhereSql}
       ORDER BY l.settled_at DESC, l.id DESC
       LIMIT 100`,
      ledgerParams,
    );

    const ledger: AdminPartnerLedgerItem[] = ledgerRes.rows.map((r) => ({
      id: String(r.id),
      partnerId: String(r.partner_id),
      partnerSlug: String(r.partner_slug),
      playerUserId: String(r.player_user_id),
      playerUsername: String(r.player_username),
      tournamentId: String(r.tournament_id),
      tournamentTitle: String(r.tournament_title),
      gameId: String(r.game_id),
      periodMonth: String(r.period_month),
      entryFeeMinor: Number(r.entry_fee_minor),
      grossRakeMinor: Number(r.gross_rake_minor),
      commissionMinor: Number(r.commission_minor),
      fundingSource: r.funding_source as PartnerFundingSource,
      status: r.status as PartnerLedgerStatus,
      voidReason: r.void_reason ? String(r.void_reason) : null,
      settledAt: new Date(r.settled_at).toISOString(),
      createdAt: new Date(r.created_at).toISOString(),
    }));

    // Non-blocking collusion visibility alert: >5 head-to-head brackets in 30 days.
    const h2hRes = await client.query(
      `SELECT
         p.id AS partner_id,
         p.slug AS partner_slug,
         pu.username AS partner_username,
         ref_u.id AS player_user_id,
         ref_u.username AS player_username,
         COUNT(bm.id)::int AS bracket_match_count,
         MAX(bm.completed_at) AS last_match_at
       FROM competition_bracket_matches bm
       JOIN partner_profiles p ON (bm.player1_id = p.user_id OR bm.player2_id = p.user_id)
       JOIN users pu ON pu.id = p.user_id
       JOIN users ref_u ON ref_u.referred_by_partner_id = p.id
         AND (
           (bm.player1_id = p.user_id AND bm.player2_id = ref_u.id)
           OR (bm.player2_id = p.user_id AND bm.player1_id = ref_u.id)
         )
       WHERE bm.state = 'COMPLETE'
         AND bm.completed_at >= ($1::timestamptz - ($2::int * interval '1 day'))
       GROUP BY p.id, p.slug, pu.username, ref_u.id, ref_u.username
       HAVING COUNT(bm.id) > $3
       ORDER BY bracket_match_count DESC, last_match_at DESC`,
      [now, PARTNER_H2H_WINDOW_DAYS, PARTNER_H2H_ALERT_THRESHOLD],
    );

    const headToHeadAlerts: AdminPartnerHeadToHeadAlert[] = h2hRes.rows.map((r) => ({
      partnerId: String(r.partner_id),
      partnerSlug: String(r.partner_slug),
      partnerUsername: String(r.partner_username),
      playerUserId: String(r.player_user_id),
      playerUsername: String(r.player_username),
      bracketMatchCount: Number(r.bracket_match_count),
      windowDays: PARTNER_H2H_WINDOW_DAYS,
      lastMatchAt: new Date(r.last_match_at).toISOString(),
    }));

    return { partners, statements, ledger, headToHeadAlerts };
  });
}

export async function upsertAdminPartnerProfile(params: {
  adminUserId: string;
  userId?: string;
  identifier?: string;
  slug: string;
  promoCode: string;
  commissionRateBps?: number;
  status?: PartnerStatus;
  reason: string;
}): Promise<
  | {
      ok: true;
      created: boolean;
      partner: {
        id: string;
        userId: string;
        username: string;
        slug: string;
        promoCode: string;
        commissionRateBps: number;
        status: PartnerStatus;
        shareUrl: string;
      };
    }
  | { ok: false; status: number; error: string }
> {
  const slug = normalizePartnerSlug(params.slug);
  if (!slug) {
    return {
      ok: false,
      status: 400,
      error: "Slug must be 3-32 lowercase letters, numbers, underscores, or hyphens starting with an alphanumeric character.",
    };
  }
  const promoCode = normalizePromoCode(params.promoCode);
  if (!promoCode) {
    return {
      ok: false,
      status: 400,
      error: "Promo code must be 3-24 uppercase letters, numbers, underscores, or hyphens.",
    };
  }

  const rateBps =
    params.commissionRateBps === undefined
      ? DEFAULT_PARTNER_COMMISSION_RATE_BPS
      : Number(params.commissionRateBps);
  if (
    !Number.isInteger(rateBps) ||
    rateBps < MIN_PARTNER_COMMISSION_RATE_BPS ||
    rateBps > MAX_PARTNER_COMMISSION_RATE_BPS
  ) {
    return {
      ok: false,
      status: 400,
      error: `Commission rate must be an integer between ${MIN_PARTNER_COMMISSION_RATE_BPS} and ${MAX_PARTNER_COMMISSION_RATE_BPS} bps.`,
    };
  }

  const status: PartnerStatus = params.status ?? "ACTIVE";
  if (status !== "ACTIVE" && status !== "SUSPENDED") {
    return { ok: false, status: 400, error: "Status must be ACTIVE or SUSPENDED." };
  }

  const reason = typeof params.reason === "string" ? params.reason.trim() : "";
  if (reason.length < 3) {
    return { ok: false, status: 400, error: "An audit reason (at least 3 characters) is required." };
  }

  const lookupId = typeof params.userId === "string" ? params.userId.trim() : "";
  const lookupIdent = typeof params.identifier === "string" ? params.identifier.trim() : "";
  if (!lookupId && !lookupIdent) {
    return { ok: false, status: 400, error: "A target userId, username, or email is required." };
  }

  try {
    return await withTransaction(async (client) => {
      const userRes = lookupId
        ? await client.query<{ id: string; username: string; role: string }>(
            `SELECT id, username, role FROM users WHERE id = $1 FOR UPDATE`,
            [lookupId],
          )
        : await client.query<{ id: string; username: string; role: string }>(
            `SELECT id, username, role
             FROM users
             WHERE id = $1 OR lower(username) = lower($1) OR lower(email) = lower($1)
             LIMIT 1
             FOR UPDATE`,
            [lookupIdent],
          );

      const targetUser = userRes.rows[0];
      if (!targetUser) {
        return { ok: false, status: 404, error: "Target user account not found." };
      }

      const existingRes = await client.query<{ id: string }>(
        `SELECT id FROM partner_profiles WHERE user_id = $1 FOR UPDATE`,
        [targetUser.id],
      );
      const existing = existingRes.rows[0];

      // Check slug / promo_code uniqueness against other partner profiles
      const conflictRes = await client.query<{ id: string; slug: string; promo_code: string }>(
        `SELECT id, slug, promo_code
         FROM partner_profiles
         WHERE (slug = $1 OR promo_code = $2)
           AND ($3::text IS NULL OR id <> $3)`,
        [slug, promoCode, existing?.id ?? null],
      );
      if (conflictRes.rows.length > 0) {
        const hit = conflictRes.rows[0];
        if (hit.slug === slug) {
          return { ok: false, status: 409, error: `Referral slug "${slug}" is already in use.` };
        }
        return { ok: false, status: 409, error: `Promo code "${promoCode}" is already in use.` };
      }

      let row: any;
      let created = false;
      if (existing) {
        const upd = await client.query(
          `UPDATE partner_profiles
           SET slug = $2,
               promo_code = $3,
               commission_rate_bps = $4,
               status = $5,
               updated_at = now()
           WHERE id = $1
           RETURNING *`,
          [existing.id, slug, promoCode, rateBps, status],
        );
        row = upd.rows[0];
      } else {
        created = true;
        const ins = await client.query(
          `INSERT INTO partner_profiles (id, user_id, slug, promo_code, commission_rate_bps, status)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [`ptn_${randomUUID()}`, targetUser.id, slug, promoCode, rateBps, status],
        );
        row = ins.rows[0];
      }

      // Only promote plain player accounts to 'partner'; never mutate staff roles.
      if (targetUser.role === "user") {
        await client.query(`UPDATE users SET role = 'partner' WHERE id = $1 AND role = 'user'`, [
          targetUser.id,
        ]);
      }

      await client.query(
        `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_type, target_id, reason, details)
         VALUES ($1, $2, $3, 'partner_profile', $4, $5, $6)`,
        [
          `aud_${randomUUID()}`,
          params.adminUserId,
          created ? "ADMIN_PARTNER_CREATE" : "ADMIN_PARTNER_UPDATE",
          row.id,
          reason,
          JSON.stringify({
            userId: targetUser.id,
            username: targetUser.username,
            slug,
            promoCode,
            commissionRateBps: rateBps,
            status,
          }),
        ],
      );

      return {
        ok: true,
        created,
        partner: {
          id: String(row.id),
          userId: String(row.user_id),
          username: targetUser.username,
          slug: String(row.slug),
          promoCode: String(row.promo_code),
          commissionRateBps: Number(row.commission_rate_bps),
          status: row.status as PartnerStatus,
          shareUrl: buildPartnerShareUrl(String(row.slug)),
        },
      };
    });
  } catch (err: any) {
    if (err?.code === "23505") {
      return { ok: false, status: 409, error: "Partner profile slug, promo code, or user already exists." };
    }
    throw err;
  }
}

export async function voidPartnerCommissionEntry(params: {
  adminUserId: string;
  entryId: string;
  reason: string;
  now?: Date;
}): Promise<
  | {
      ok: true;
      entry: { id: string; status: PartnerLedgerStatus; voidReason: string };
      statement: PartnerMonthlyStatementItem;
    }
  | { ok: false; status: number; error: string }
> {
  const reason = typeof params.reason === "string" ? params.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    return { ok: false, status: 400, error: "A void reason (3-500 characters) is required." };
  }
  const now = params.now ?? new Date();

  return withTransaction(async (client) => {
    const entryRes = await client.query<{
      id: string;
      partner_id: string;
      player_user_id: string;
      tournament_id: string;
      period_month: string;
      commission_minor: number;
      status: PartnerLedgerStatus;
    }>(
      `SELECT id, partner_id, player_user_id, tournament_id, period_month, commission_minor, status
       FROM partner_commission_ledger
       WHERE id = $1
       FOR UPDATE`,
      [params.entryId],
    );

    const entry = entryRes.rows[0];
    if (!entry) {
      return { ok: false, status: 404, error: "Commission ledger entry not found." };
    }
    if (entry.status === "VOIDED") {
      return { ok: false, status: 409, error: "Commission ledger entry is already voided." };
    }
    if (entry.status === "PAID") {
      return { ok: false, status: 409, error: "Cannot void a commission entry that has already been paid out." };
    }

    await client.query(`SELECT pg_advisory_xact_lock($1, hashtext($2))`, [
      ADVISORY_LOCK_PARTNER_NAMESPACE,
      `partner_statement:${entry.partner_id}:${entry.period_month}`,
    ]);

    const stmtRes = await client.query<{ status: PartnerStatementStatus }>(
      `SELECT status FROM partner_monthly_statements
       WHERE partner_id = $1 AND period_month = $2
       FOR UPDATE`,
      [entry.partner_id, entry.period_month],
    );
    if (stmtRes.rows[0]?.status === "PAID") {
      return {
        ok: false,
        status: 409,
        error: "Cannot void a commission entry whose monthly statement is already marked PAID.",
      };
    }

    await client.query(
      `UPDATE partner_commission_ledger
       SET status = 'VOIDED', void_reason = $2
       WHERE id = $1`,
      [entry.id, reason],
    );

    const statement = await recalculatePartnerMonthlyStatement(
      client,
      entry.partner_id,
      entry.period_month,
      now,
    );

    await client.query(
      `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_type, target_id, amount, currency, reason, details)
       VALUES ($1, $2, 'ADMIN_PARTNER_VOID_COMMISSION', 'partner_commission_ledger', $3, $4, 'GEL', $5, $6)`,
      [
        `aud_${randomUUID()}`,
        params.adminUserId,
        entry.id,
        -Number(entry.commission_minor),
        reason,
        JSON.stringify({
          partnerId: entry.partner_id,
          playerUserId: entry.player_user_id,
          tournamentId: entry.tournament_id,
          periodMonth: entry.period_month,
          newNetPayableMinor: statement.netPayableMinor,
        }),
      ],
    );

    return {
      ok: true,
      entry: { id: entry.id, status: "VOIDED", voidReason: reason },
      statement,
    };
  });
}

export async function markPartnerStatementPaid(params: {
  adminUserId: string;
  statementId: string;
  payoutReference: string;
  reason?: string;
  now?: Date;
}): Promise<
  | { ok: true; statement: PartnerMonthlyStatementItem }
  | { ok: false; status: number; error: string }
> {
  const payoutReference = typeof params.payoutReference === "string" ? params.payoutReference.trim() : "";
  if (payoutReference.length < 3 || payoutReference.length > 128) {
    return {
      ok: false,
      status: 400,
      error: "A valid payout reference (3-128 characters) is required.",
    };
  }
  const now = params.now ?? new Date();
  const auditReason =
    typeof params.reason === "string" && params.reason.trim().length >= 3
      ? params.reason.trim()
      : `Monthly partner payout settled (${payoutReference})`;

  return withTransaction(async (client) => {
    const stmtRes = await client.query<{
      id: string;
      partner_id: string;
      period_month: string;
      status: PartnerStatementStatus;
      net_payable_minor: number;
    }>(
      `SELECT id, partner_id, period_month, status, net_payable_minor
       FROM partner_monthly_statements
       WHERE id = $1
       FOR UPDATE`,
      [params.statementId],
    );

    const existing = stmtRes.rows[0];
    if (!existing) {
      return { ok: false, status: 404, error: "Monthly partner statement not found." };
    }

    await client.query(`SELECT pg_advisory_xact_lock($1, hashtext($2))`, [
      ADVISORY_LOCK_PARTNER_NAMESPACE,
      `partner_statement:${existing.partner_id}:${existing.period_month}`,
    ]);

    await syncPartnerStatementLifecycle(client, now, existing.partner_id);

    const refreshed = (
      await client.query(
        `SELECT * FROM partner_monthly_statements WHERE id = $1 FOR UPDATE`,
        [existing.id],
      )
    ).rows[0];

    if (refreshed.status === "PAID") {
      return { ok: false, status: 409, error: "Monthly partner statement is already marked PAID." };
    }
    if (refreshed.status !== "READY_FOR_PAYOUT") {
      return {
        ok: false,
        status: 409,
        error: `Statement is currently ${refreshed.status} and cannot be paid until the Net-10 audit hold completes (${new Date(refreshed.audit_ends_at).toISOString()}).`,
      };
    }

    const updatedRes = await client.query(
      `UPDATE partner_monthly_statements
       SET status = 'PAID',
           payout_reference = $2,
           paid_at = $3,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [existing.id, payoutReference, now],
    );

    await client.query(
      `UPDATE partner_commission_ledger
       SET status = 'PAID'
       WHERE partner_id = $1 AND period_month = $2 AND status <> 'VOIDED'`,
      [existing.partner_id, existing.period_month],
    );

    const statement = mapStatementRow(updatedRes.rows[0]);

    await client.query(
      `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_type, target_id, amount, currency, reason, details)
       VALUES ($1, $2, 'ADMIN_PARTNER_MARK_STATEMENT_PAID', 'partner_monthly_statement', $3, $4, 'GEL', $5, $6)`,
      [
        `aud_${randomUUID()}`,
        params.adminUserId,
        statement.id,
        statement.netPayableMinor,
        auditReason,
        JSON.stringify({
          partnerId: statement.partnerId,
          periodMonth: statement.periodMonth,
          payoutReference,
          paidAt: statement.paidAt,
          netPayableMinor: statement.netPayableMinor,
        }),
      ],
    );

    return { ok: true, statement };
  });
}
