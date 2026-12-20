import {
  ANALYTICS_COHORT_LEGEND,
  GAME_MANIFESTS,
  computeMatchesPerUserPerWeek,
  computeRatePct,
  evaluateDecisionRule,
  type AdminAnalyticsResponse,
  type AnalyticsGameRow,
  type AnalyticsPlatformOverview,
  type AnalyticsTimeRange,
} from "@derasarium/shared";
import { pool } from "../db/client";

const DAY_MS = 86400_000;

function toInt(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

export async function getAdminFunnelAnalytics(
  range: AnalyticsTimeRange,
  now: Date = new Date(),
): Promise<AdminAnalyticsResponse> {
  const nowIso = now.toISOString();
  const nowMs = now.getTime();

  let windowStart: Date | null = null;
  let spanDays = 30;
  if (range === "7d") {
    windowStart = new Date(nowMs - 7 * DAY_MS);
    spanDays = 7;
  } else if (range === "30d") {
    windowStart = new Date(nowMs - 30 * DAY_MS);
    spanDays = 30;
  } else {
    windowStart = null;
    const earliestRes = await pool.query<{ earliest_at: Date | string | null }>(
      `SELECT MIN(created_at) AS earliest_at FROM product_events WHERE created_at <= $1::timestamptz`,
      [nowIso],
    );
    const earliestRaw = earliestRes.rows[0]?.earliest_at;
    if (earliestRaw) {
      const earliestMs = new Date(earliestRaw).getTime();
      if (Number.isFinite(earliestMs) && earliestMs <= nowMs) {
        spanDays = Math.max(1, Math.round(((nowMs - earliestMs) / DAY_MS) * 100) / 100);
      } else {
        spanDays = 7;
      }
    } else {
      spanDays = 7;
    }
  }

  const windowStartIso = windowStart ? windowStart.toISOString() : null;

  // Query 1: Platform overview + First-Game Cohort per-game rollup using indexed CTEs
  const overviewAndFirstGameQuery = `
    WITH user_signups AS (
      SELECT
        user_id,
        MIN(created_at) AS signup_at,
        (ARRAY_AGG(game_id ORDER BY created_at ASC) FILTER (WHERE game_id IS NOT NULL))[1] AS signup_game_id
      FROM product_events
      WHERE event_name = 'signup' AND created_at <= $1::timestamptz
      GROUP BY user_id
    ),
    user_otps AS (
      SELECT DISTINCT user_id
      FROM product_events
      WHERE event_name = 'otp_verified' AND created_at <= $1::timestamptz
    ),
    user_first_matches AS (
      SELECT
        user_id,
        MIN(created_at) AS first_match_at,
        (ARRAY_AGG(game_id ORDER BY created_at ASC) FILTER (WHERE game_id IS NOT NULL))[1] AS first_match_game_id
      FROM product_events
      WHERE event_name = 'first_match_completed' AND created_at <= $1::timestamptz
      GROUP BY user_id
    ),
    user_cohorts AS (
      SELECT
        COALESCE(s.user_id, fm.user_id) AS user_id,
        s.signup_at,
        fm.first_match_at,
        COALESCE(fm.first_match_at, s.signup_at) AS anchor_at,
        COALESCE(fm.first_match_game_id, s.signup_game_id) AS attributed_game_id,
        (fm.first_match_game_id IS NOT NULL) AS has_first_match,
        (o.user_id IS NOT NULL) AS has_otp
      FROM user_signups s
      FULL OUTER JOIN user_first_matches fm ON fm.user_id = s.user_id
      LEFT JOIN user_otps o ON o.user_id = COALESCE(s.user_id, fm.user_id)
    ),
    anchored_in_window AS (
      SELECT
        uc.*,
        ($1::timestamptz - uc.anchor_at >= INTERVAL '48 hours') AS d1_mature,
        (
          $1::timestamptz - uc.anchor_at >= INTERVAL '48 hours'
          AND EXISTS (
            SELECT 1
            FROM product_events r
            WHERE r.user_id = uc.user_id
              AND r.event_name IN ('match_completed', 'return_activity')
              AND r.created_at >= uc.anchor_at + INTERVAL '24 hours'
              AND r.created_at < uc.anchor_at + INTERVAL '48 hours'
              AND r.created_at <= $1::timestamptz
          )
        ) AS d1_retained,
        ($1::timestamptz - uc.anchor_at >= INTERVAL '14 days') AS d7_mature,
        (
          $1::timestamptz - uc.anchor_at >= INTERVAL '14 days'
          AND EXISTS (
            SELECT 1
            FROM product_events r
            WHERE r.user_id = uc.user_id
              AND r.event_name IN ('match_completed', 'return_activity')
              AND r.created_at >= uc.anchor_at + INTERVAL '7 days'
              AND r.created_at < uc.anchor_at + INTERVAL '14 days'
              AND r.created_at <= $1::timestamptz
          )
        ) AS d7_retained
      FROM user_cohorts uc
      WHERE $2::timestamptz IS NULL OR uc.anchor_at >= $2::timestamptz
    ),
    platform_signup_funnel AS (
      SELECT
        COUNT(*) FILTER (WHERE signup_at IS NOT NULL AND ($2::timestamptz IS NULL OR signup_at >= $2::timestamptz))::int AS total_signups,
        COUNT(*) FILTER (WHERE signup_at IS NOT NULL AND ($2::timestamptz IS NULL OR signup_at >= $2::timestamptz) AND has_otp)::int AS otp_verified_users,
        COUNT(*) FILTER (
          WHERE (signup_at IS NOT NULL AND ($2::timestamptz IS NULL OR signup_at >= $2::timestamptz) AND has_first_match)
             OR (signup_at IS NULL AND first_match_at IS NOT NULL AND ($2::timestamptz IS NULL OR first_match_at >= $2::timestamptz))
        )::int AS first_match_users
      FROM user_cohorts
    ),
    platform_retention AS (
      SELECT
        COUNT(*) FILTER (WHERE d1_mature)::int AS d1_mature_users,
        COUNT(*) FILTER (WHERE d1_retained)::int AS d1_retained_users,
        COUNT(*) FILTER (WHERE d7_mature)::int AS d7_mature_users,
        COUNT(*) FILTER (WHERE d7_retained)::int AS d7_retained_users
      FROM anchored_in_window
    ),
    platform_activity AS (
      SELECT
        COUNT(DISTINCT user_id) FILTER (WHERE event_name = 'match_completed')::int AS active_match_users,
        COUNT(*) FILTER (WHERE event_name = 'match_completed')::int AS completed_matches,
        COUNT(DISTINCT user_id) FILTER (WHERE event_name = 'rematch_completed')::int AS rematch_users,
        COUNT(*) FILTER (WHERE event_name = 'rematch_completed')::int AS rematch_completed_count
      FROM product_events
      WHERE event_name IN ('match_completed', 'rematch_completed')
        AND created_at <= $1::timestamptz
        AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
    ),
    per_game_first AS (
      SELECT
        attributed_game_id AS game_id,
        COUNT(*)::int AS first_game_users,
        COUNT(*) FILTER (WHERE has_first_match)::int AS first_match_users,
        COUNT(*) FILTER (WHERE has_otp)::int AS otp_verified_users,
        COUNT(*) FILTER (WHERE d1_mature)::int AS d1_mature_users,
        COUNT(*) FILTER (WHERE d1_retained)::int AS d1_retained_users,
        COUNT(*) FILTER (WHERE d7_mature)::int AS d7_mature_users,
        COUNT(*) FILTER (WHERE d7_retained)::int AS d7_retained_users
      FROM anchored_in_window
      WHERE attributed_game_id IS NOT NULL
      GROUP BY attributed_game_id
    )
    SELECT
      'overview' AS row_kind,
      NULL::text AS game_id,
      psf.total_signups,
      psf.otp_verified_users,
      psf.first_match_users,
      0::int AS first_game_users,
      pa.active_match_users,
      pa.completed_matches,
      pa.rematch_users,
      pa.rematch_completed_count,
      pr.d1_mature_users,
      pr.d1_retained_users,
      pr.d7_mature_users,
      pr.d7_retained_users
    FROM platform_signup_funnel psf, platform_retention pr, platform_activity pa
    UNION ALL
    SELECT
      'first_game' AS row_kind,
      pgf.game_id,
      0::int AS total_signups,
      pgf.otp_verified_users,
      pgf.first_match_users,
      pgf.first_game_users,
      0::int AS active_match_users,
      0::int AS completed_matches,
      0::int AS rematch_users,
      0::int AS rematch_completed_count,
      pgf.d1_mature_users,
      pgf.d1_retained_users,
      pgf.d7_mature_users,
      pgf.d7_retained_users
    FROM per_game_first pgf
  `;

  // Query 2: Per-game windowed signups + match/rematch activity (uses idx_product_events_game_event_created)
  const perGameActivityQuery = `
    SELECT
      game_id,
      COUNT(DISTINCT user_id) FILTER (WHERE event_name = 'signup')::int AS attributed_signups,
      COUNT(DISTINCT user_id) FILTER (WHERE event_name = 'match_completed')::int AS active_match_users,
      COUNT(*) FILTER (WHERE event_name = 'match_completed')::int AS completed_matches,
      COUNT(DISTINCT user_id) FILTER (WHERE event_name = 'rematch_completed')::int AS rematch_users,
      COUNT(*) FILTER (WHERE event_name = 'rematch_completed')::int AS rematch_completed_count
    FROM product_events
    WHERE game_id IS NOT NULL
      AND event_name IN ('signup', 'match_completed', 'rematch_completed')
      AND created_at <= $1::timestamptz
      AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
    GROUP BY game_id
  `;

  // Query 3: Per-Game Active Cohort retention (uses partial index idx_product_events_game_user_completed)
  const perGameActiveCohortQuery = `
    WITH game_anchors AS (
      SELECT
        game_id,
        user_id,
        MIN(created_at) AS anchor_at
      FROM product_events
      WHERE game_id IS NOT NULL
        AND event_name = 'match_completed'
        AND created_at <= $1::timestamptz
      GROUP BY game_id, user_id
    ),
    windowed_anchors AS (
      SELECT
        ga.game_id,
        ga.user_id,
        ga.anchor_at,
        ($1::timestamptz - ga.anchor_at >= INTERVAL '48 hours') AS d1_mature,
        (
          $1::timestamptz - ga.anchor_at >= INTERVAL '48 hours'
          AND EXISTS (
            SELECT 1
            FROM product_events r
            WHERE r.game_id = ga.game_id
              AND r.user_id = ga.user_id
              AND r.event_name = 'match_completed'
              AND r.created_at >= ga.anchor_at + INTERVAL '24 hours'
              AND r.created_at < ga.anchor_at + INTERVAL '48 hours'
              AND r.created_at <= $1::timestamptz
          )
        ) AS d1_retained,
        ($1::timestamptz - ga.anchor_at >= INTERVAL '14 days') AS d7_mature,
        (
          $1::timestamptz - ga.anchor_at >= INTERVAL '14 days'
          AND EXISTS (
            SELECT 1
            FROM product_events r
            WHERE r.game_id = ga.game_id
              AND r.user_id = ga.user_id
              AND r.event_name = 'match_completed'
              AND r.created_at >= ga.anchor_at + INTERVAL '7 days'
              AND r.created_at < ga.anchor_at + INTERVAL '14 days'
              AND r.created_at <= $1::timestamptz
          )
        ) AS d7_retained
      FROM game_anchors ga
      WHERE $2::timestamptz IS NULL OR ga.anchor_at >= $2::timestamptz
    )
    SELECT
      game_id,
      COUNT(*) FILTER (WHERE d1_mature)::int AS d1_mature_users,
      COUNT(*) FILTER (WHERE d1_retained)::int AS d1_retained_users,
      COUNT(*) FILTER (WHERE d7_mature)::int AS d7_mature_users,
      COUNT(*) FILTER (WHERE d7_retained)::int AS d7_retained_users
    FROM windowed_anchors
    GROUP BY game_id
  `;

  const [overviewRes, activityRes, activeCohortRes] = await Promise.all([
    pool.query(overviewAndFirstGameQuery, [nowIso, windowStartIso]),
    pool.query(perGameActivityQuery, [nowIso, windowStartIso]),
    pool.query(perGameActiveCohortQuery, [nowIso, windowStartIso]),
  ]);

  const overviewRow = overviewRes.rows.find((r) => r.row_kind === "overview");
  const firstGameById = new Map<string, Record<string, unknown>>();
  for (const row of overviewRes.rows) {
    if (row.row_kind === "first_game" && typeof row.game_id === "string") {
      firstGameById.set(row.game_id, row);
    }
  }

  const activityById = new Map<string, Record<string, unknown>>();
  for (const row of activityRes.rows) {
    if (typeof row.game_id === "string") {
      activityById.set(row.game_id, row);
    }
  }

  const activeCohortById = new Map<string, Record<string, unknown>>();
  for (const row of activeCohortRes.rows) {
    if (typeof row.game_id === "string") {
      activeCohortById.set(row.game_id, row);
    }
  }

  const totalSignups = toInt(overviewRow?.total_signups);
  const overviewOtpVerified = toInt(overviewRow?.otp_verified_users);
  const overviewFirstMatchUsers = toInt(overviewRow?.first_match_users);
  const overviewActiveUsers = toInt(overviewRow?.active_match_users);
  const overviewCompletedMatches = toInt(overviewRow?.completed_matches);
  const overviewRematchUsers = toInt(overviewRow?.rematch_users);
  const overviewRematchCount = toInt(overviewRow?.rematch_completed_count);
  const overviewD1Mature = toInt(overviewRow?.d1_mature_users);
  const overviewD1Retained = toInt(overviewRow?.d1_retained_users);
  const overviewD7Mature = toInt(overviewRow?.d7_mature_users);
  const overviewD7Retained = toInt(overviewRow?.d7_retained_users);

  const overviewDenominator = totalSignups > 0 ? totalSignups : overviewFirstMatchUsers;
  const overview: AnalyticsPlatformOverview = {
    totalSignups,
    otpVerifiedUsers: overviewOtpVerified,
    otpVerificationPct: computeRatePct(overviewOtpVerified, totalSignups),
    firstMatchUsers: overviewFirstMatchUsers,
    firstMatchConversionPct: computeRatePct(overviewFirstMatchUsers, overviewDenominator),
    activeMatchUsers: overviewActiveUsers,
    completedMatches: overviewCompletedMatches,
    rematchUsers: overviewRematchUsers,
    rematchCompletedCount: overviewRematchCount,
    rematchRatePct: computeRatePct(overviewRematchUsers, overviewActiveUsers),
    d1RetainedUsers: overviewD1Retained,
    d1MatureUsers: overviewD1Mature,
    d1RetentionPct: computeRatePct(overviewD1Retained, overviewD1Mature),
    d7RetainedUsers: overviewD7Retained,
    d7MatureUsers: overviewD7Mature,
    d7RetentionPct: computeRatePct(overviewD7Retained, overviewD7Mature),
    matchesPerUserPerWeek: computeMatchesPerUserPerWeek(
      overviewCompletedMatches,
      overviewActiveUsers,
      spanDays,
    ),
  };

  const firstGameCohort: AnalyticsGameRow[] = [];
  const perGameActiveCohort: AnalyticsGameRow[] = [];

  for (const manifest of GAME_MANIFESTS) {
    const fg = firstGameById.get(manifest.id);
    const act = activityById.get(manifest.id);
    const pga = activeCohortById.get(manifest.id);

    const attributedSignups = toInt(act?.attributed_signups);
    const firstGameUsers = toInt(fg?.first_game_users);
    const firstMatchUsers = toInt(fg?.first_match_users);
    const otpVerifiedUsers = toInt(fg?.otp_verified_users);
    const activeMatchUsers = toInt(act?.active_match_users);
    const completedMatches = toInt(act?.completed_matches);
    const rematchUsers = toInt(act?.rematch_users);
    const rematchCompletedCount = toInt(act?.rematch_completed_count);

    const sharedBase = {
      gameId: manifest.id,
      title: manifest.title,
      genre: manifest.genre,
      attributedSignups,
      firstGameUsers,
      firstMatchUsers,
      otpVerifiedUsers,
      otpVerificationPct: computeRatePct(otpVerifiedUsers, firstGameUsers),
      firstMatchConversionPct: computeRatePct(firstMatchUsers, firstGameUsers),
      activeMatchUsers,
      completedMatches,
      rematchUsers,
      rematchCompletedCount,
      rematchRatePct: computeRatePct(rematchUsers, activeMatchUsers),
      matchesPerUserPerWeek: computeMatchesPerUserPerWeek(
        completedMatches,
        activeMatchUsers,
        spanDays,
      ),
    };

    const fgD1Mature = toInt(fg?.d1_mature_users);
    const fgD1Retained = toInt(fg?.d1_retained_users);
    const fgD7Mature = toInt(fg?.d7_mature_users);
    const fgD7Retained = toInt(fg?.d7_retained_users);

    firstGameCohort.push({
      ...sharedBase,
      d1RetainedUsers: fgD1Retained,
      d1MatureUsers: fgD1Mature,
      d1RetentionPct: computeRatePct(fgD1Retained, fgD1Mature),
      d7RetainedUsers: fgD7Retained,
      d7MatureUsers: fgD7Mature,
      d7RetentionPct: computeRatePct(fgD7Retained, fgD7Mature),
    });

    const pgaD1Mature = toInt(pga?.d1_mature_users);
    const pgaD1Retained = toInt(pga?.d1_retained_users);
    const pgaD7Mature = toInt(pga?.d7_mature_users);
    const pgaD7Retained = toInt(pga?.d7_retained_users);

    perGameActiveCohort.push({
      ...sharedBase,
      d1RetainedUsers: pgaD1Retained,
      d1MatureUsers: pgaD1Mature,
      d1RetentionPct: computeRatePct(pgaD1Retained, pgaD1Mature),
      d7RetainedUsers: pgaD7Retained,
      d7MatureUsers: pgaD7Mature,
      d7RetentionPct: computeRatePct(pgaD7Retained, pgaD7Mature),
    });
  }

  return {
    range,
    generatedAt: nowIso,
    windowStart: windowStartIso,
    windowEnd: nowIso,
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
