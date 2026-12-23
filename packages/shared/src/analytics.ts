import { GAME_MANIFEST_MAP, GAME_MANIFESTS } from "./games";

export const PRODUCT_EVENT_NAMES = [
  "signup",
  "otp_verified",
  "first_match_completed",
  "match_completed",
  "rematch_completed",
  "return_activity",
] as const;

export type ProductEventName = (typeof PRODUCT_EVENT_NAMES)[number];

export const ANALYTICS_TIME_RANGES = ["7d", "30d", "since_launch"] as const;
export type AnalyticsTimeRange = (typeof ANALYTICS_TIME_RANGES)[number];

export const ANALYTICS_COHORT_MODES = ["first_game", "per_game_active"] as const;
export type AnalyticsCohortMode = (typeof ANALYTICS_COHORT_MODES)[number];

export const DECISION_RULE_THRESHOLDS = {
  d1RetentionPct: 25,
  d7RetentionPct: 10,
  rematchRatePct: 35,
  experimentStartIso: "2027-01-10T00:00:00.000Z",
  decisionDateIso: "2027-03-01T23:59:59.000Z",
} as const;

export const D1_WINDOW_START_MS = 24 * 3600_000;
export const D1_WINDOW_END_MS = 48 * 3600_000;
export const D7_WINDOW_START_MS = 7 * 86400_000;
export const D7_WINDOW_END_MS = 14 * 86400_000;

export const ANALYTICS_COHORT_LEGEND =
  "D1 = 24–48h after anchor (mature >= 48h) · D7 = Days 7–13 [168–336h] after anchor (mature >= 14d)";

export type AnalyticsPlatformOverview = {
  totalSignups: number;
  otpVerifiedUsers: number;
  otpVerificationPct: number | null;
  firstMatchUsers: number;
  firstMatchConversionPct: number | null;
  activeMatchUsers: number;
  completedMatches: number;
  rematchUsers: number;
  rematchCompletedCount: number;
  rematchRatePct: number | null;
  d1RetainedUsers: number;
  d1MatureUsers: number;
  d1RetentionPct: number | null;
  d7RetainedUsers: number;
  d7MatureUsers: number;
  d7RetentionPct: number | null;
  matchesPerUserPerWeek: number | null;
};

export type AnalyticsGameRow = {
  gameId: string;
  title: string;
  genre: string;
  attributedSignups: number;
  firstGameUsers: number;
  firstMatchUsers: number;
  otpVerifiedUsers: number;
  otpVerificationPct: number | null;
  firstMatchConversionPct: number | null;
  activeMatchUsers: number;
  completedMatches: number;
  rematchUsers: number;
  rematchCompletedCount: number;
  rematchRatePct: number | null;
  d1RetainedUsers: number;
  d1MatureUsers: number;
  d1RetentionPct: number | null;
  d7RetainedUsers: number;
  d7MatureUsers: number;
  d7RetentionPct: number | null;
  matchesPerUserPerWeek: number | null;
};

export type DecisionRuleStatus = "PASS" | "MISS" | "IN_PROGRESS" | "INSUFFICIENT_DATA";

export type DecisionRuleEvaluation = {
  status: DecisionRuleStatus;
  thresholds: typeof DECISION_RULE_THRESHOLDS;
  topGame: AnalyticsGameRow | null;
  criteria: {
    d1Passed: boolean;
    d7Passed: boolean;
    rematchPassed: boolean;
  };
  passedCriteriaCount: number;
  summary: string;
};

export type AdminAnalyticsResponse = {
  activity?: import('./activity').ActivityReport;
  range: AnalyticsTimeRange;
  generatedAt: string;
  windowStart: string | null;
  windowEnd: string;
  spanDays: number;
  cohortDefinitions: {
    d1WindowHours: [number, number];
    d7WindowDays: [number, number];
    legend: string;
  };
  overview: AnalyticsPlatformOverview;
  firstGameCohort: AnalyticsGameRow[];
  perGameActiveCohort: AnalyticsGameRow[];
  decisionRule: {
    firstGame: DecisionRuleEvaluation;
    perGameActive: DecisionRuleEvaluation;
  };
};

export type AnalyticsEventInput = {
  userId: string;
  eventName: ProductEventName;
  gameId: string | null;
  matchId?: string | null;
  createdAt: Date | string | number;
};

export type ComputeFunnelOptions = {
  range: AnalyticsTimeRange;
  now?: Date;
};

const DAY_MS = 86400_000;

export function isValidAnalyticsTimeRange(value: unknown): value is AnalyticsTimeRange {
  return typeof value === "string" && (ANALYTICS_TIME_RANGES as readonly string[]).includes(value);
}

export function computeRatePct(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  const bounded = Math.max(0, Math.min(denominator, numerator));
  return Math.round((bounded / denominator) * 1000) / 10;
}

export function computeMatchesPerUserPerWeek(
  completedMatches: number,
  activeUsers: number,
  spanDays: number,
): number | null {
  if (
    !Number.isFinite(completedMatches) ||
    !Number.isFinite(activeUsers) ||
    !Number.isFinite(spanDays) ||
    activeUsers <= 0 ||
    spanDays <= 0
  ) {
    return null;
  }
  const weeks = spanDays / 7;
  if (weeks <= 0) return null;
  return Math.round((completedMatches / activeUsers / weeks) * 100) / 100;
}

function criteriaFlags(row: AnalyticsGameRow) {
  const d1Passed =
    row.d1RetentionPct !== null && row.d1RetentionPct > DECISION_RULE_THRESHOLDS.d1RetentionPct;
  const d7Passed =
    row.d7RetentionPct !== null && row.d7RetentionPct > DECISION_RULE_THRESHOLDS.d7RetentionPct;
  const rematchPassed =
    row.rematchRatePct !== null && row.rematchRatePct > DECISION_RULE_THRESHOLDS.rematchRatePct;
  const passedCount = Number(d1Passed) + Number(d7Passed) + Number(rematchPassed);
  const fullyMature =
    row.d1RetentionPct !== null && row.d7RetentionPct !== null && row.rematchRatePct !== null;
  const normalizedScore =
    (row.d1RetentionPct !== null ? row.d1RetentionPct / DECISION_RULE_THRESHOLDS.d1RetentionPct : 0) +
    (row.d7RetentionPct !== null ? row.d7RetentionPct / DECISION_RULE_THRESHOLDS.d7RetentionPct : 0) +
    (row.rematchRatePct !== null ? row.rematchRatePct / DECISION_RULE_THRESHOLDS.rematchRatePct : 0);
  return { d1Passed, d7Passed, rematchPassed, passedCount, fullyMature, normalizedScore };
}

export function evaluateDecisionRule(games: AnalyticsGameRow[]): DecisionRuleEvaluation {
  const activeGames = games.filter(
    (g) =>
      g.firstGameUsers > 0 ||
      g.activeMatchUsers > 0 ||
      g.completedMatches > 0 ||
      g.attributedSignups > 0,
  );

  if (activeGames.length === 0) {
    return {
      status: "INSUFFICIENT_DATA",
      thresholds: DECISION_RULE_THRESHOLDS,
      topGame: null,
      criteria: { d1Passed: false, d7Passed: false, rematchPassed: false },
      passedCriteriaCount: 0,
      summary: "No recorded game activity yet in the selected window.",
    };
  }

  const ranked = [...activeGames].sort((a, b) => {
    const fa = criteriaFlags(a);
    const fb = criteriaFlags(b);
    if (fb.passedCount !== fa.passedCount) return fb.passedCount - fa.passedCount;
    if (fb.fullyMature !== fa.fullyMature) return Number(fb.fullyMature) - Number(fa.fullyMature);
    if (Math.abs(fb.normalizedScore - fa.normalizedScore) > 1e-6) {
      return fb.normalizedScore - fa.normalizedScore;
    }
    if (b.activeMatchUsers !== a.activeMatchUsers) return b.activeMatchUsers - a.activeMatchUsers;
    if (b.completedMatches !== a.completedMatches) return b.completedMatches - a.completedMatches;
    return b.firstGameUsers - a.firstGameUsers;
  });

  const topGame = ranked[0];
  const flags = criteriaFlags(topGame);

  let status: DecisionRuleStatus;
  let summary: string;

  if (flags.d1Passed && flags.d7Passed && flags.rematchPassed) {
    status = "PASS";
    summary = `${topGame.title} clears all three March 1 thresholds (D1 ${topGame.d1RetentionPct}%, D7 ${topGame.d7RetentionPct}%, Rematch ${topGame.rematchRatePct}%).`;
  } else if (!flags.fullyMature) {
    status = "IN_PROGRESS";
    summary = `${topGame.title} leads so far (${flags.passedCount}/3 criteria met), awaiting full D1/D7 cohort maturity.`;
  } else {
    status = "MISS";
    summary = `${topGame.title} leads with ${flags.passedCount}/3 criteria met — below the March 1 bar (D1 > 25%, D7 > 10%, Rematch > 35%).`;
  }

  return {
    status,
    thresholds: DECISION_RULE_THRESHOLDS,
    topGame,
    criteria: {
      d1Passed: flags.d1Passed,
      d7Passed: flags.d7Passed,
      rematchPassed: flags.rematchPassed,
    },
    passedCriteriaCount: flags.passedCount,
    summary,
  };
}

function toTimestampMs(value: Date | string | number): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return new Date(value).getTime();
}

export function computeFunnelAnalyticsFromEvents(
  events: AnalyticsEventInput[],
  options: ComputeFunnelOptions,
): AdminAnalyticsResponse {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();

  const normalized = events
    .map((e) => ({
      userId: e.userId,
      eventName: e.eventName,
      gameId: e.gameId && Object.prototype.hasOwnProperty.call(GAME_MANIFEST_MAP, e.gameId) ? e.gameId : null,
      matchId: e.matchId ?? null,
      ts: toTimestampMs(e.createdAt),
    }))
    .filter((e) => Number.isFinite(e.ts) && e.ts <= nowMs);

  let windowStartMs: number | null = null;
  let spanDays = 30;
  if (options.range === "7d") {
    windowStartMs = nowMs - 7 * DAY_MS;
    spanDays = 7;
  } else if (options.range === "30d") {
    windowStartMs = nowMs - 30 * DAY_MS;
    spanDays = 30;
  } else {
    windowStartMs = null;
    if (normalized.length > 0) {
      const earliest = normalized.reduce((min, e) => (e.ts < min ? e.ts : min), normalized[0].ts);
      spanDays = Math.max(1, Math.round(((nowMs - earliest) / DAY_MS) * 100) / 100);
    } else {
      spanDays = 7;
    }
  }

  const inWindow = (ts: number) => windowStartMs === null || ts >= windowStartMs;

  // Per-user earliest signup, otp, first_match, return timestamps, and per-game match timestamps
  const userSignup = new Map<string, { ts: number; gameId: string | null }>();
  const userOtpVerified = new Set<string>();
  const userFirstMatch = new Map<string, { ts: number; gameId: string | null }>();
  const userReturnTimestamps = new Map<string, number[]>();
  const userGameMatchTimestamps = new Map<string, Map<string, number[]>>();

  // Windowed activity maps
  const windowActiveUsers = new Set<string>();
  const windowRematchUsers = new Set<string>();
  let windowCompletedMatches = 0;
  let windowRematchCompletedCount = 0;

  const gameAttributedSignups = new Map<string, Set<string>>();
  const gameActiveUsers = new Map<string, Set<string>>();
  const gameCompletedMatches = new Map<string, number>();
  const gameRematchUsers = new Map<string, Set<string>>();
  const gameRematchCount = new Map<string, number>();

  for (const manifest of GAME_MANIFESTS) {
    gameAttributedSignups.set(manifest.id, new Set());
    gameActiveUsers.set(manifest.id, new Set());
    gameCompletedMatches.set(manifest.id, 0);
    gameRematchUsers.set(manifest.id, new Set());
    gameRematchCount.set(manifest.id, 0);
  }

  for (const e of normalized) {
    if (e.eventName === "signup") {
      const existing = userSignup.get(e.userId);
      if (!existing || e.ts < existing.ts) {
        userSignup.set(e.userId, { ts: e.ts, gameId: e.gameId });
      }
      if (inWindow(e.ts) && e.gameId) {
        gameAttributedSignups.get(e.gameId)?.add(e.userId);
      }
    } else if (e.eventName === "otp_verified") {
      userOtpVerified.add(e.userId);
    } else if (e.eventName === "first_match_completed") {
      const existing = userFirstMatch.get(e.userId);
      if (!existing || e.ts < existing.ts) {
        userFirstMatch.set(e.userId, { ts: e.ts, gameId: e.gameId });
      }
    } else if (e.eventName === "match_completed") {
      const arr = userReturnTimestamps.get(e.userId) ?? [];
      arr.push(e.ts);
      userReturnTimestamps.set(e.userId, arr);

      if (e.gameId) {
        let byGame = userGameMatchTimestamps.get(e.userId);
        if (!byGame) {
          byGame = new Map();
          userGameMatchTimestamps.set(e.userId, byGame);
        }
        const gameArr = byGame.get(e.gameId) ?? [];
        gameArr.push(e.ts);
        byGame.set(e.gameId, gameArr);
      }

      if (inWindow(e.ts)) {
        windowActiveUsers.add(e.userId);
        windowCompletedMatches++;
        if (e.gameId) {
          gameActiveUsers.get(e.gameId)?.add(e.userId);
          gameCompletedMatches.set(e.gameId, (gameCompletedMatches.get(e.gameId) ?? 0) + 1);
        }
      }
    } else if (e.eventName === "rematch_completed") {
      if (inWindow(e.ts)) {
        windowRematchUsers.add(e.userId);
        windowRematchCompletedCount++;
        if (e.gameId) {
          gameRematchUsers.get(e.gameId)?.add(e.userId);
          gameRematchCount.set(e.gameId, (gameRematchCount.get(e.gameId) ?? 0) + 1);
        }
      }
    } else if (e.eventName === "return_activity") {
      const arr = userReturnTimestamps.get(e.userId) ?? [];
      arr.push(e.ts);
      userReturnTimestamps.set(e.userId, arr);
    }
  }

  // Platform overview & First-Game Cohort
  const allCohortUsers = new Set<string>([...userSignup.keys(), ...userFirstMatch.keys()]);
  let totalSignups = 0;
  let overviewOtpVerified = 0;
  let overviewFirstMatchUsers = 0;
  let overviewD1Mature = 0;
  let overviewD1Retained = 0;
  let overviewD7Mature = 0;
  let overviewD7Retained = 0;

  type GameCohortAcc = {
    firstGameUsers: number;
    firstMatchUsers: number;
    otpVerifiedUsers: number;
    d1MatureUsers: number;
    d1RetainedUsers: number;
    d7MatureUsers: number;
    d7RetainedUsers: number;
  };
  const firstGameAcc = new Map<string, GameCohortAcc>();
  const perGameActiveAcc = new Map<
    string,
    { d1MatureUsers: number; d1RetainedUsers: number; d7MatureUsers: number; d7RetainedUsers: number }
  >();
  for (const m of GAME_MANIFESTS) {
    firstGameAcc.set(m.id, {
      firstGameUsers: 0,
      firstMatchUsers: 0,
      otpVerifiedUsers: 0,
      d1MatureUsers: 0,
      d1RetainedUsers: 0,
      d7MatureUsers: 0,
      d7RetainedUsers: 0,
    });
    perGameActiveAcc.set(m.id, {
      d1MatureUsers: 0,
      d1RetainedUsers: 0,
      d7MatureUsers: 0,
      d7RetainedUsers: 0,
    });
  }

  for (const userId of allCohortUsers) {
    const signup = userSignup.get(userId);
    const firstMatch = userFirstMatch.get(userId);

    if (signup && inWindow(signup.ts)) {
      totalSignups++;
      if (userOtpVerified.has(userId)) overviewOtpVerified++;
      if (firstMatch) overviewFirstMatchUsers++;
    } else if (!signup && firstMatch && inWindow(firstMatch.ts)) {
      // Legacy user who had first_match_completed recorded without a signup row
      overviewFirstMatchUsers++;
    }

    const anchorTs = firstMatch ? firstMatch.ts : signup!.ts;
    if (!inWindow(anchorTs)) continue;

    const returnTimes = userReturnTimestamps.get(userId) ?? [];
    const d1Mature = nowMs - anchorTs >= D1_WINDOW_END_MS;
    const d1Retained =
      d1Mature &&
      returnTimes.some((t) => t >= anchorTs + D1_WINDOW_START_MS && t < anchorTs + D1_WINDOW_END_MS);
    const d7Mature = nowMs - anchorTs >= D7_WINDOW_END_MS;
    const d7Retained =
      d7Mature &&
      returnTimes.some((t) => t >= anchorTs + D7_WINDOW_START_MS && t < anchorTs + D7_WINDOW_END_MS);

    if (d1Mature) overviewD1Mature++;
    if (d1Retained) overviewD1Retained++;
    if (d7Mature) overviewD7Mature++;
    if (d7Retained) overviewD7Retained++;

    const attributedGame = firstMatch?.gameId ?? signup?.gameId ?? null;
    if (attributedGame) {
      const acc = firstGameAcc.get(attributedGame);
      if (acc) {
        acc.firstGameUsers++;
        if (firstMatch && firstMatch.gameId === attributedGame) acc.firstMatchUsers++;
        if (userOtpVerified.has(userId)) acc.otpVerifiedUsers++;
        if (d1Mature) acc.d1MatureUsers++;
        if (d1Retained) acc.d1RetainedUsers++;
        if (d7Mature) acc.d7MatureUsers++;
        if (d7Retained) acc.d7RetainedUsers++;
      }
    }
  }

  // Per-Game Active Cohort: anchor at earliest match_completed in game G
  for (const [, byGame] of userGameMatchTimestamps) {
    for (const [gameId, timestamps] of byGame) {
      if (timestamps.length === 0) continue;
      const anchorTs = timestamps.reduce((min, t) => (t < min ? t : min), timestamps[0]);
      if (!inWindow(anchorTs)) continue;
      const acc = perGameActiveAcc.get(gameId);
      if (!acc) continue;

      const d1Mature = nowMs - anchorTs >= D1_WINDOW_END_MS;
      const d1Retained =
        d1Mature &&
        timestamps.some((t) => t >= anchorTs + D1_WINDOW_START_MS && t < anchorTs + D1_WINDOW_END_MS);
      const d7Mature = nowMs - anchorTs >= D7_WINDOW_END_MS;
      const d7Retained =
        d7Mature &&
        timestamps.some((t) => t >= anchorTs + D7_WINDOW_START_MS && t < anchorTs + D7_WINDOW_END_MS);

      if (d1Mature) acc.d1MatureUsers++;
      if (d1Retained) acc.d1RetainedUsers++;
      if (d7Mature) acc.d7MatureUsers++;
      if (d7Retained) acc.d7RetainedUsers++;
    }
  }

  const firstGameCohort: AnalyticsGameRow[] = [];
  const perGameActiveCohort: AnalyticsGameRow[] = [];

  for (const m of GAME_MANIFESTS) {
    const fg = firstGameAcc.get(m.id)!;
    const pga = perGameActiveAcc.get(m.id)!;
    const attributedSignups = gameAttributedSignups.get(m.id)?.size ?? 0;
    const activeMatchUsers = gameActiveUsers.get(m.id)?.size ?? 0;
    const completedMatches = gameCompletedMatches.get(m.id) ?? 0;
    const rematchUsers = gameRematchUsers.get(m.id)?.size ?? 0;
    const rematchCompletedCount = gameRematchCount.get(m.id) ?? 0;
    const rematchRatePct = computeRatePct(rematchUsers, activeMatchUsers);
    const matchesPerUserPerWeek = computeMatchesPerUserPerWeek(
      completedMatches,
      activeMatchUsers,
      spanDays,
    );

    const sharedBase = {
      gameId: m.id,
      title: m.title,
      genre: m.genre,
      attributedSignups,
      firstGameUsers: fg.firstGameUsers,
      firstMatchUsers: fg.firstMatchUsers,
      otpVerifiedUsers: fg.otpVerifiedUsers,
      otpVerificationPct: computeRatePct(fg.otpVerifiedUsers, fg.firstGameUsers),
      firstMatchConversionPct: computeRatePct(fg.firstMatchUsers, fg.firstGameUsers),
      activeMatchUsers,
      completedMatches,
      rematchUsers,
      rematchCompletedCount,
      rematchRatePct,
      matchesPerUserPerWeek,
    };

    firstGameCohort.push({
      ...sharedBase,
      d1RetainedUsers: fg.d1RetainedUsers,
      d1MatureUsers: fg.d1MatureUsers,
      d1RetentionPct: computeRatePct(fg.d1RetainedUsers, fg.d1MatureUsers),
      d7RetainedUsers: fg.d7RetainedUsers,
      d7MatureUsers: fg.d7MatureUsers,
      d7RetentionPct: computeRatePct(fg.d7RetainedUsers, fg.d7MatureUsers),
    });

    perGameActiveCohort.push({
      ...sharedBase,
      d1RetainedUsers: pga.d1RetainedUsers,
      d1MatureUsers: pga.d1MatureUsers,
      d1RetentionPct: computeRatePct(pga.d1RetainedUsers, pga.d1MatureUsers),
      d7RetainedUsers: pga.d7RetainedUsers,
      d7MatureUsers: pga.d7MatureUsers,
      d7RetentionPct: computeRatePct(pga.d7RetainedUsers, pga.d7MatureUsers),
    });
  }

  const overviewDenominator = totalSignups > 0 ? totalSignups : overviewFirstMatchUsers;
  const overview: AnalyticsPlatformOverview = {
    totalSignups,
    otpVerifiedUsers: overviewOtpVerified,
    otpVerificationPct: computeRatePct(overviewOtpVerified, totalSignups),
    firstMatchUsers: overviewFirstMatchUsers,
    firstMatchConversionPct: computeRatePct(overviewFirstMatchUsers, overviewDenominator),
    activeMatchUsers: windowActiveUsers.size,
    completedMatches: windowCompletedMatches,
    rematchUsers: windowRematchUsers.size,
    rematchCompletedCount: windowRematchCompletedCount,
    rematchRatePct: computeRatePct(windowRematchUsers.size, windowActiveUsers.size),
    d1RetainedUsers: overviewD1Retained,
    d1MatureUsers: overviewD1Mature,
    d1RetentionPct: computeRatePct(overviewD1Retained, overviewD1Mature),
    d7RetainedUsers: overviewD7Retained,
    d7MatureUsers: overviewD7Mature,
    d7RetentionPct: computeRatePct(overviewD7Retained, overviewD7Mature),
    matchesPerUserPerWeek: computeMatchesPerUserPerWeek(
      windowCompletedMatches,
      windowActiveUsers.size,
      spanDays,
    ),
  };

  return {
    range: options.range,
    generatedAt: now.toISOString(),
    windowStart: windowStartMs !== null ? new Date(windowStartMs).toISOString() : null,
    windowEnd: now.toISOString(),
    spanDays,
    cohortDefinitions: {
      d1WindowHours: [24, 48],
      d7WindowDays: [7, 13],
      legend: ANALYTICS_COHORT_LEGEND,
    },
    overview,
    firstGameCohort,
    perGameActiveCohort,
    decisionRule: {
      firstGame: evaluateDecisionRule(firstGameCohort),
      perGameActive: evaluateDecisionRule(perGameActiveCohort),
    },
  };
}

function fmtPct(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)}%`;
}

function fmtRatio(value: number | null): string {
  return value === null ? "—" : value.toFixed(2);
}

export function formatMondayReviewMarkdown(
  report: AdminAnalyticsResponse,
  cohortMode: AnalyticsCohortMode = "first_game",
): string {
  const rows = cohortMode === "first_game" ? report.firstGameCohort : report.perGameActiveCohort;
  const rule =
    cohortMode === "first_game" ? report.decisionRule.firstGame : report.decisionRule.perGameActive;
  const cohortLabel =
    cohortMode === "first_game" ? "First-Game Cohort" : "Per-Game Active Cohort";
  const rangeLabel =
    report.range === "7d"
      ? "Last 7 Days"
      : report.range === "30d"
        ? "Last 30 Days"
        : "Since Launch";
  const dateStr = report.generatedAt.slice(0, 10);

  const lines: string[] = [
    `# Derasarium Monday Weekly Review — ${dateStr}`,
    "",
    `- **Range:** ${rangeLabel} (${report.spanDays}d) · **Cohort:** ${cohortLabel}`,
    `- **March 1, 2027 Pass Bar:** D1 >${DECISION_RULE_THRESHOLDS.d1RetentionPct}% · D7 >${DECISION_RULE_THRESHOLDS.d7RetentionPct}% · Rematch Rate >${DECISION_RULE_THRESHOLDS.rematchRatePct}%`,
    `- **Decision Rule Status:** **${rule.status}**${rule.topGame ? ` — Top Game: **${rule.topGame.title}** (D1 ${fmtPct(rule.topGame.d1RetentionPct)}, D7 ${fmtPct(rule.topGame.d7RetentionPct)}, Rematch ${fmtPct(rule.topGame.rematchRatePct)})` : ""}`,
    `- **Cohort Windows:** ${report.cohortDefinitions.legend}`,
    `- **Guardrails:** Zero new games (Jan 10 → Mar 1, 2027 catalog freeze) · \`REAL_MONEY_*\` = \`false\``,
    "",
    "## Platform Overview",
    `- Signups: **${report.overview.totalSignups}** · OTP Verified: **${fmtPct(report.overview.otpVerificationPct)}** (${report.overview.otpVerifiedUsers}) · 1st-Match Conv: **${fmtPct(report.overview.firstMatchConversionPct)}** (${report.overview.firstMatchUsers})`,
    `- Active Players: **${report.overview.activeMatchUsers}** · Completed Matches: **${report.overview.completedMatches}** · Rematch Rate: **${fmtPct(report.overview.rematchRatePct)}** (${report.overview.rematchUsers}/${report.overview.activeMatchUsers})`,
    `- D1 Retention: **${fmtPct(report.overview.d1RetentionPct)}** (${report.overview.d1RetainedUsers}/${report.overview.d1MatureUsers}) · D7 Retention: **${fmtPct(report.overview.d7RetentionPct)}** (${report.overview.d7RetainedUsers}/${report.overview.d7MatureUsers}) · Matches/User/Wk: **${fmtRatio(report.overview.matchesPerUserPerWeek)}**`,
    "",
    `## Per-Game Comparison (${cohortLabel})`,
    "| Game | First-Game / Signups | OTP % | 1st-Match % | Rematch % | D1 % (n) | D7 % (n) | Matches/User/Wk |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const r of rows) {
    const isTop = rule.topGame?.gameId === r.gameId ? " ★" : "";
    lines.push(
      `| ${r.title}${isTop} | ${r.firstGameUsers} (${r.attributedSignups}) | ${fmtPct(r.otpVerificationPct)} | ${fmtPct(r.firstMatchConversionPct)} | ${fmtPct(r.rematchRatePct)} | ${fmtPct(r.d1RetentionPct)} (${r.d1MatureUsers}) | ${fmtPct(r.d7RetentionPct)} (${r.d7MatureUsers}) | ${fmtRatio(r.matchesPerUserPerWeek)} |`,
    );
  }

  return lines.join("\n");
}
