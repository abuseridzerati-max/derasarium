export const RATING_DEFAULT = 1200;
export const RATING_MIN = 100;
export const RATING_MAX = 3500;
export const RATING_RD_DEFAULT = 350;
export const RATING_RD_MIN = 45;
export const RATING_RD_MAX = 350;
export const RATING_INACTIVITY_C = 15;
export const RATING_PROVISIONAL_GAMES = 10;
export const RATING_PROVISIONAL_RD_THRESHOLD = 110;
export const RATING_TOURNAMENT_MULTIPLIER = 1.25;
export const RATING_MAX_SINGLE_DELTA = 200;

const GLICKO_Q = Math.LN10 / 400;
const MS_PER_DAY = 86_400_000;
const MAX_INACTIVITY_DAYS = 365;

export type RatingTierId =
  | "bronze"
  | "silver"
  | "gold"
  | "platinum"
  | "emerald"
  | "diamond"
  | "grandmaster";

export interface RatingTierInfo {
  id: RatingTierId;
  label: string;
  minRating: number;
  maxRating: number | null;
  color: string;
  bg: string;
  border: string;
}

export type RatingSource = "CASUAL_PVP" | "TOURNAMENT";
export type RatingMatchOutcome = "p1_win" | "p2_win" | "draw";

export interface PlayerGameRatingSummary {
  gameId: string;
  rating: number;
  ratingDeviation: number;
  peakRating: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  currentStreak: number;
  bestStreak: number;
  provisional: boolean;
  tier: RatingTierId;
  lastMatchAt: string | null;
}

export interface PlayerOverallRatingSummary {
  highestRating: number | null;
  highestRatingGameId: string | null;
  highestTier: RatingTierId | null;
  averageRating: number | null;
  ratedGamesCount: number;
  totalRatedMatches: number;
  totalWins: number;
  totalLosses: number;
  totalDraws: number;
}

export interface PlayerRatingsResponse {
  ratings: Record<string, PlayerGameRatingSummary>;
  summary: PlayerOverallRatingSummary;
}

export interface RatingHistoryEvent {
  id: string;
  matchId: string;
  gameId: string;
  source: RatingSource;
  outcome: "win" | "loss" | "draw";
  opponentUsername: string;
  opponentRatingBefore: number;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
  rdBefore: number;
  rdAfter: number;
  createdAt: string;
}

export interface PlayerGameRatingHistoryResponse {
  gameId: string;
  current: PlayerGameRatingSummary | null;
  events: RatingHistoryEvent[];
}

export interface MatchRatingChange {
  gameId: string;
  before: number;
  after: number;
  delta: number;
  rdBefore: number;
  rdAfter: number;
  provisional: boolean;
  tier: RatingTierId;
  previousTier: RatingTierId;
  tierChanged: boolean;
  source: RatingSource;
}

export interface GlickoPlayerSnapshot {
  rating: number;
  ratingDeviation: number;
  peakRating: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  currentStreak: number;
  bestStreak: number;
  lastMatchAt?: Date | string | null;
}

export interface GlickoPlayerUpdate {
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
  rdBefore: number;
  rdAfter: number;
  peakRating: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  currentStreak: number;
  bestStreak: number;
  provisional: boolean;
  tier: RatingTierId;
  previousTier: RatingTierId;
  tierChanged: boolean;
}

export interface GlickoPairUpdateInput {
  p1: GlickoPlayerSnapshot;
  p2: GlickoPlayerSnapshot;
  outcome: RatingMatchOutcome;
  source: RatingSource;
  now?: Date | number;
}

export interface GlickoPairUpdateResult {
  p1: GlickoPlayerUpdate;
  p2: GlickoPlayerUpdate;
}

// Derasarium Dark Arena Rank Tiers — strictly obsidian/slate/emerald/gold/cyan, zero purple/pink.
export const RATING_TIERS: readonly RatingTierInfo[] = [
  {
    id: "bronze",
    label: "Bronze",
    minRating: RATING_MIN,
    maxRating: 999,
    color: "#d97706",
    bg: "rgba(217, 119, 6, 0.14)",
    border: "rgba(217, 119, 6, 0.42)",
  },
  {
    id: "silver",
    label: "Silver",
    minRating: 1000,
    maxRating: 1199,
    color: "#cbd5e1",
    bg: "rgba(203, 213, 225, 0.12)",
    border: "rgba(203, 213, 225, 0.36)",
  },
  {
    id: "gold",
    label: "Gold",
    minRating: 1200,
    maxRating: 1399,
    color: "#f59e0b",
    bg: "rgba(245, 158, 11, 0.14)",
    border: "rgba(245, 158, 11, 0.42)",
  },
  {
    id: "platinum",
    label: "Platinum",
    minRating: 1400,
    maxRating: 1599,
    color: "#38bdf8",
    bg: "rgba(56, 189, 248, 0.14)",
    border: "rgba(56, 189, 248, 0.42)",
  },
  {
    id: "emerald",
    label: "Emerald",
    minRating: 1600,
    maxRating: 1799,
    color: "#10b981",
    bg: "rgba(16, 185, 129, 0.14)",
    border: "rgba(16, 185, 129, 0.42)",
  },
  {
    id: "diamond",
    label: "Diamond",
    minRating: 1800,
    maxRating: 1999,
    color: "#22d3ee",
    bg: "rgba(34, 211, 238, 0.14)",
    border: "rgba(34, 211, 238, 0.44)",
  },
  {
    id: "grandmaster",
    label: "Grandmaster",
    minRating: 2000,
    maxRating: null,
    color: "#fbbf24",
    bg: "rgba(251, 191, 36, 0.18)",
    border: "rgba(251, 191, 36, 0.52)",
  },
] as const;

const TIER_BY_ID: Record<RatingTierId, RatingTierInfo> = {
  bronze: RATING_TIERS[0],
  silver: RATING_TIERS[1],
  gold: RATING_TIERS[2],
  platinum: RATING_TIERS[3],
  emerald: RATING_TIERS[4],
  diamond: RATING_TIERS[5],
  grandmaster: RATING_TIERS[6],
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function roundRd(rd: number): number {
  return Math.round(clamp(rd, RATING_RD_MIN, RATING_RD_MAX) * 100) / 100;
}

function glickoG(rd: number): number {
  const safeRd = clamp(rd, RATING_RD_MIN, RATING_RD_MAX);
  return 1 / Math.sqrt(1 + (3 * GLICKO_Q * GLICKO_Q * safeRd * safeRd) / (Math.PI * Math.PI));
}

export function getRatingTierById(id: RatingTierId): RatingTierInfo {
  return TIER_BY_ID[id] ?? RATING_TIERS[2];
}

export function getRatingTier(rating: number): RatingTierInfo {
  const r = Number.isFinite(rating) ? rating : RATING_DEFAULT;
  if (r >= 2000) return TIER_BY_ID.grandmaster;
  if (r >= 1800) return TIER_BY_ID.diamond;
  if (r >= 1600) return TIER_BY_ID.emerald;
  if (r >= 1400) return TIER_BY_ID.platinum;
  if (r >= 1200) return TIER_BY_ID.gold;
  if (r >= 1000) return TIER_BY_ID.silver;
  return TIER_BY_ID.bronze;
}

export function computeEffectiveRd(rd: number, elapsedDays: number): number {
  const baseRd = clamp(rd, RATING_RD_MIN, RATING_RD_MAX);
  const days = clamp(elapsedDays, 0, MAX_INACTIVITY_DAYS);
  if (days <= 0) return roundRd(baseRd);
  const decayed = Math.sqrt(baseRd * baseRd + RATING_INACTIVITY_C * RATING_INACTIVITY_C * days);
  return roundRd(Math.min(RATING_RD_MAX, decayed));
}

export function expectedScore(rating: number, opponentRating: number, opponentRd: number): number {
  const g = glickoG(opponentRd);
  const exponent = (-g * (rating - opponentRating)) / 400;
  return 1 / (1 + Math.pow(10, exponent));
}

export function isProvisionalRating(gamesPlayed: number, rd: number): boolean {
  return gamesPlayed < RATING_PROVISIONAL_GAMES || rd >= RATING_PROVISIONAL_RD_THRESHOLD;
}

export function formatRatingDisplay(rating: number, provisional: boolean): string {
  const rounded = Math.round(Number.isFinite(rating) ? rating : RATING_DEFAULT);
  return provisional ? `${rounded}?` : String(rounded);
}

function resolveElapsedDays(lastMatchAt: Date | string | null | undefined, nowMs: number): number {
  if (!lastMatchAt) return 0;
  const lastMs = lastMatchAt instanceof Date ? lastMatchAt.getTime() : Date.parse(lastMatchAt);
  if (!Number.isFinite(lastMs)) return 0;
  return Math.max(0, (nowMs - lastMs) / MS_PER_DAY);
}

function updateSingleSide(
  self: GlickoPlayerSnapshot,
  selfEffectiveRd: number,
  oppRating: number,
  oppEffectiveRd: number,
  score: 1 | 0.5 | 0,
  multiplier: number,
): GlickoPlayerUpdate {
  const ratingBefore = Math.round(clamp(self.rating, RATING_MIN, RATING_MAX));
  const rdBefore = selfEffectiveRd;
  const gOpp = glickoG(oppEffectiveRd);
  const expected = expectedScore(ratingBefore, oppRating, oppEffectiveRd);
  const varianceFactor = Math.max(1e-9, expected * (1 - expected));
  const invD2 = GLICKO_Q * GLICKO_Q * gOpp * gOpp * varianceFactor;
  const invRd2 = 1 / (rdBefore * rdBefore);
  const denom = invRd2 + invD2;

  const rawDelta = (GLICKO_Q / denom) * gOpp * (score - expected) * multiplier;
  const clampedDelta = Math.round(clamp(rawDelta, -RATING_MAX_SINGLE_DELTA, RATING_MAX_SINGLE_DELTA));
  const ratingAfter = Math.round(clamp(ratingBefore + clampedDelta, RATING_MIN, RATING_MAX));
  const ratingDelta = ratingAfter - ratingBefore;
  const rdAfter = roundRd(Math.sqrt(1 / denom));

  const gamesPlayed = Math.max(0, self.gamesPlayed) + 1;
  const wins = Math.max(0, self.wins) + (score === 1 ? 1 : 0);
  const losses = Math.max(0, self.losses) + (score === 0 ? 1 : 0);
  const draws = Math.max(0, self.draws) + (score === 0.5 ? 1 : 0);

  let currentStreak = 0;
  if (score === 1) {
    currentStreak = self.currentStreak >= 0 ? self.currentStreak + 1 : 1;
  } else if (score === 0) {
    currentStreak = self.currentStreak <= 0 ? self.currentStreak - 1 : -1;
  }
  const bestStreak = Math.max(Math.max(0, self.bestStreak), currentStreak > 0 ? currentStreak : 0);
  const peakRating = Math.min(RATING_MAX, Math.max(Math.round(clamp(self.peakRating, RATING_MIN, RATING_MAX)), ratingAfter));

  const previousTier = getRatingTier(ratingBefore).id;
  const tier = getRatingTier(ratingAfter).id;
  const provisional = isProvisionalRating(gamesPlayed, rdAfter);

  return {
    ratingBefore,
    ratingAfter,
    ratingDelta,
    rdBefore,
    rdAfter,
    peakRating,
    gamesPlayed,
    wins,
    losses,
    draws,
    currentStreak,
    bestStreak,
    provisional,
    tier,
    previousTier,
    tierChanged: tier !== previousTier,
  };
}

export function computeGlickoPairUpdate(input: GlickoPairUpdateInput): GlickoPairUpdateResult {
  const nowMs = input.now instanceof Date ? input.now.getTime() : typeof input.now === "number" ? input.now : Date.now();
  const multiplier = input.source === "TOURNAMENT" ? RATING_TOURNAMENT_MULTIPLIER : 1;

  const p1EffRd = computeEffectiveRd(input.p1.ratingDeviation, resolveElapsedDays(input.p1.lastMatchAt, nowMs));
  const p2EffRd = computeEffectiveRd(input.p2.ratingDeviation, resolveElapsedDays(input.p2.lastMatchAt, nowMs));

  const p1Score: 1 | 0.5 | 0 = input.outcome === "p1_win" ? 1 : input.outcome === "p2_win" ? 0 : 0.5;
  const p2Score: 1 | 0.5 | 0 = input.outcome === "p2_win" ? 1 : input.outcome === "p1_win" ? 0 : 0.5;

  const p1 = updateSingleSide(input.p1, p1EffRd, input.p2.rating, p2EffRd, p1Score, multiplier);
  const p2 = updateSingleSide(input.p2, p2EffRd, input.p1.rating, p1EffRd, p2Score, multiplier);

  return { p1, p2 };
}
