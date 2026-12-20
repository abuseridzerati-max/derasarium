export const DEFAULT_PARTNER_COMMISSION_RATE_BPS = 500;
export const MIN_PARTNER_COMMISSION_RATE_BPS = 0;
export const MAX_PARTNER_COMMISSION_RATE_BPS = 5000;
export const REFERRAL_POST_SIGNUP_WINDOW_MS = 24 * 60 * 60 * 1000;
export const PARTNER_H2H_ALERT_THRESHOLD = 5;
export const PARTNER_H2H_WINDOW_DAYS = 30;

export const PARTNER_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{2,31}$/;
export const PARTNER_PROMO_CODE_PATTERN = /^[A-Z0-9_-]{3,24}$/;

export const PARTNER_STATUSES = ["ACTIVE", "SUSPENDED"] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

export const PARTNER_FUNDING_SOURCES = ["DEPOSIT_CASH", "WALLET_WINNINGS", "PROMO_BONUS"] as const;
export type PartnerFundingSource = (typeof PARTNER_FUNDING_SOURCES)[number];

export const PARTNER_LEDGER_STATUSES = ["ACCRUING", "PENDING_AUDIT", "VOIDED", "PAID"] as const;
export type PartnerLedgerStatus = (typeof PARTNER_LEDGER_STATUSES)[number];

export const PARTNER_STATEMENT_STATUSES = [
  "ACCRUING",
  "PENDING_AUDIT",
  "READY_FOR_PAYOUT",
  "PAID",
] as const;
export type PartnerStatementStatus = (typeof PARTNER_STATEMENT_STATUSES)[number];

export type PartnerProfileSummary = {
  id: string;
  slug: string;
  promoCode: string;
  shareUrl: string;
  commissionRateBps: number;
  status: PartnerStatus;
};

export type PartnerDashboardKpis = {
  currentMonthAccruingMinor: number;
  pendingAuditNet10Minor: number;
  readyForPayoutMinor: number;
  totalPaidOutMinor: number;
};

export type PartnerConversionFunnel = {
  referredSignups: number;
  depositingPlayers: number;
  activeTournamentPlayers: number;
  totalSettledEntryFeesMinor: number;
  totalGrossRakeMinor: number;
};

export type PartnerMonthlyStatementItem = {
  id: string;
  partnerId: string;
  periodMonth: string;
  settledEntryFeesMinor: number;
  grossRakeMinor: number;
  accruedCommissionMinor: number;
  voidedCommissionMinor: number;
  netPayableMinor: number;
  auditEndsAt: string;
  status: PartnerStatementStatus;
  payoutReference: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PartnerDashboardResponse = {
  partner: PartnerProfileSummary;
  kpis: PartnerDashboardKpis;
  funnel: PartnerConversionFunnel;
  statements: PartnerMonthlyStatementItem[];
};

export type PartnerAnonymizedPlayerItem = {
  playerRef: string;
  maskedHandle: string;
  joinedAt: string;
  tournamentsEntered: number;
  totalEntryFeesMinor: number;
  totalCommissionMinor: number;
};

export type PartnerPlayersPageResponse = {
  players: PartnerAnonymizedPlayerItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
  };
};

export type PartnerLedgerItem = {
  id: string;
  settledAt: string;
  tournamentTitle: string;
  gameId: string;
  playerMaskedHandle: string;
  entryFeeMinor: number;
  grossRakeMinor: number;
  commissionMinor: number;
  fundingSource: PartnerFundingSource;
  periodMonth: string;
  status: PartnerLedgerStatus;
  voidReason: string | null;
};

export type PartnerLedgerPageResponse = {
  entries: PartnerLedgerItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
  };
};

export type AdminPartnerSummaryItem = {
  id: string;
  userId: string;
  username: string;
  email: string | null;
  slug: string;
  promoCode: string;
  commissionRateBps: number;
  status: PartnerStatus;
  referredSignups: number;
  depositingPlayers: number;
  activeTournamentPlayers: number;
  settledEntryFeesMinor: number;
  grossRakeMinor: number;
  accruedCommissionMinor: number;
  voidedCommissionMinor: number;
  netPayableMinor: number;
  paidOutMinor: number;
  createdAt: string;
  updatedAt: string;
};

export type AdminPartnerHeadToHeadAlert = {
  partnerId: string;
  partnerSlug: string;
  partnerUsername: string;
  playerUserId: string;
  playerUsername: string;
  bracketMatchCount: number;
  windowDays: number;
  lastMatchAt: string;
};

export type AdminPartnerLedgerItem = {
  id: string;
  partnerId: string;
  partnerSlug: string;
  playerUserId: string;
  playerUsername: string;
  tournamentId: string;
  tournamentTitle: string;
  gameId: string;
  periodMonth: string;
  entryFeeMinor: number;
  grossRakeMinor: number;
  commissionMinor: number;
  fundingSource: PartnerFundingSource;
  status: PartnerLedgerStatus;
  voidReason: string | null;
  settledAt: string;
  createdAt: string;
};

export type AdminPartnerStatementItem = PartnerMonthlyStatementItem & {
  partnerSlug: string;
  partnerPromoCode: string;
  partnerUsername: string;
};

export type AdminPartnersOverviewResponse = {
  partners: AdminPartnerSummaryItem[];
  statements: AdminPartnerStatementItem[];
  ledger: AdminPartnerLedgerItem[];
  headToHeadAlerts: AdminPartnerHeadToHeadAlert[];
};

const PERIOD_MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function normalizePartnerSlug(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  return PARTNER_SLUG_PATTERN.test(normalized) ? normalized : null;
}

export function normalizePromoCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toUpperCase();
  return PARTNER_PROMO_CODE_PATTERN.test(normalized) ? normalized : null;
}

export function maskPlayerHandle(username: string): string {
  const clean = typeof username === "string" ? username.trim() : "";
  if (clean.length === 0) return "***";
  if (clean.length <= 2) return `${clean[0]}***`;
  if (clean.length <= 4) return `${clean[0]}***${clean[clean.length - 1]}`;
  if (clean.length <= 6) return `${clean.slice(0, 2)}***${clean[clean.length - 1]}`;
  return `${clean.slice(0, 2)}***${clean.slice(-2)}`;
}

export function computeCommissionMinor(params: {
  entryFeeMinor: number;
  commissionRateBps?: number;
  currency: string;
  fundingSource: PartnerFundingSource;
}): number {
  if (params.currency !== "GEL") return 0;
  if (params.fundingSource === "PROMO_BONUS") return 0;
  if (!Number.isInteger(params.entryFeeMinor) || params.entryFeeMinor <= 0) return 0;
  const bps = params.commissionRateBps ?? DEFAULT_PARTNER_COMMISSION_RATE_BPS;
  if (!Number.isInteger(bps) || bps <= 0) return 0;
  return Math.floor((params.entryFeeMinor * bps) / 10000);
}

export function formatUtcPeriodMonth(date: Date | number | string): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    throw new Error("Invalid date for UTC period month");
  }
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function parsePeriodMonth(periodMonth: string): { year: number; month: number } {
  const match = PERIOD_MONTH_PATTERN.exec(periodMonth.trim());
  if (!match) {
    throw new Error(`Invalid period_month format: ${periodMonth}`);
  }
  return { year: Number(match[1]), month: Number(match[2]) };
}

export function computeNet10AuditEndsAt(periodMonth: string): Date {
  const { year, month } = parsePeriodMonth(periodMonth);
  // JS Date.UTC month argument is 0-indexed, so passing `month` (1..12) directly
  // selects M+1 (with automatic Dec -> Jan+1 rollover). Day 11 at 00:00:00.000Z
  // gives a full 10-day audit window covering Days 1-10 of M+1.
  return new Date(Date.UTC(year, month, 11, 0, 0, 0, 0));
}

export function resolveStatementLifecycleStatus(
  periodMonth: string,
  currentStatus: PartnerStatementStatus,
  now: Date | number = Date.now(),
): PartnerStatementStatus {
  if (currentStatus === "PAID") return "PAID";
  const { year, month } = parsePeriodMonth(periodMonth);
  const nowMs = now instanceof Date ? now.getTime() : now;
  const monthEndMs = Date.UTC(year, month, 1, 0, 0, 0, 0);
  const auditEndsMs = Date.UTC(year, month, 11, 0, 0, 0, 0);
  if (nowMs < monthEndMs) return "ACCRUING";
  if (nowMs < auditEndsMs) return "PENDING_AUDIT";
  return "READY_FOR_PAYOUT";
}
