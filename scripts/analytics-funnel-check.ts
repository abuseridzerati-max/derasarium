// DB-free behavioral and static invariant check for first-party per-game funnel analytics,
// dual-cohort retention math, March 1 decision rule, RBAC, and migration 0022 safety.
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express from "express";
import {
  ALL_ADMIN_PERMISSIONS,
  ANALYTICS_COHORT_MODES,
  ANALYTICS_TIME_RANGES,
  D1_WINDOW_END_MS,
  D1_WINDOW_START_MS,
  D7_WINDOW_END_MS,
  D7_WINDOW_START_MS,
  DECISION_RULE_THRESHOLDS,
  GAME_MANIFESTS,
  PRODUCT_EVENT_NAMES,
  ROLE_PERMISSIONS,
  computeFunnelAnalyticsFromEvents,
  computeMatchesPerUserPerWeek,
  computeRatePct,
  evaluateDecisionRule,
  formatMondayReviewMarkdown,
  hasPermission,
  type AdminPermission,
  type AnalyticsEventInput,
  type AnalyticsGameRow,
} from "@derasarium/shared";

// Force unreachable DB to prove this entire check is strictly DB-free.
process.env.DATABASE_URL = "postgresql://unused@127.0.0.1:1/derasarium_application_unreachable";
process.env.NODE_ENV = "test";
process.env.APP_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-analytics-check-secret";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;

function check(label: string, condition: unknown, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;

function makeGameRow(overrides: Partial<AnalyticsGameRow> & { gameId: string }): AnalyticsGameRow {
  const manifest = GAME_MANIFESTS.find((m) => m.id === overrides.gameId);
  return {
    title: manifest?.title ?? overrides.gameId,
    genre: manifest?.genre ?? "Arcade",
    attributedSignups: 0,
    firstGameUsers: 0,
    firstMatchUsers: 0,
    otpVerifiedUsers: 0,
    otpVerificationPct: null,
    firstMatchConversionPct: null,
    activeMatchUsers: 0,
    completedMatches: 0,
    rematchUsers: 0,
    rematchCompletedCount: 0,
    rematchRatePct: null,
    d1RetainedUsers: 0,
    d1MatureUsers: 0,
    d1RetentionPct: null,
    d7RetainedUsers: 0,
    d7MatureUsers: 0,
    d7RetentionPct: null,
    matchesPerUserPerWeek: null,
    ...overrides,
  };
}

async function run(): Promise<void> {
  console.log("=== First-Party Per-Game Funnel Analytics & Decision Rule Check (DB-Free) ===\n");

  // ---------------------------------------------------------------------------
  // 1. Behavioral: RBAC Permission Matrix & HTTP Boundary
  // ---------------------------------------------------------------------------
  console.log("1. Behavioral: RBAC Permission Matrix & HTTP Boundary");

  const analyticsPerm = "ANALYTICS_VIEW" as AdminPermission;
  const analyticsAlias = "analytics.view" as AdminPermission;

  check(
    "ALL_ADMIN_PERMISSIONS includes ANALYTICS_VIEW and OWNER/SUPER_ADMIN/ADMIN hold it",
    ALL_ADMIN_PERMISSIONS.includes(analyticsPerm) &&
      hasPermission("OWNER", analyticsPerm) &&
      hasPermission("SUPER_ADMIN", analyticsPerm) &&
      hasPermission("ADMIN", analyticsPerm) &&
      hasPermission("ADMIN", analyticsAlias) &&
      ROLE_PERMISSIONS.OWNER.includes(analyticsPerm) &&
      ROLE_PERMISSIONS.ADMIN.includes(analyticsPerm),
  );

  check(
    "MODERATOR, SUPPORT, and standard user are strictly denied ANALYTICS_VIEW",
    !hasPermission("MODERATOR", analyticsPerm) &&
      !hasPermission("MODERATOR", analyticsAlias) &&
      !hasPermission("SUPPORT", analyticsPerm) &&
      !hasPermission("SUPPORT", analyticsAlias) &&
      !hasPermission("user", analyticsPerm) &&
      !ROLE_PERMISSIONS.MODERATOR.includes(analyticsPerm) &&
      !ROLE_PERMISSIONS.SUPPORT.includes(analyticsPerm),
  );

  const { adminRouter } = await import("../packages/server/src/routes/admin");
  const { requirePermission } = await import("../packages/server/src/auth/permissions");
  const { SESSION_COOKIE_NAME, signSessionToken } = await import("../packages/server/src/auth/jwt");
  const { ADMIN_SESSION_COOKIE_NAME } = await import("../packages/server/src/auth/middleware");

  const hasAnalyticsRoute = (adminRouter as unknown as { stack?: Array<{ route?: { path?: string; methods?: Record<string, boolean> } }> }).stack?.some(
    (layer) => layer.route?.path === "/analytics" && layer.route?.methods?.get === true,
  );
  check("adminRouter registers GET /analytics handler", Boolean(hasAnalyticsRoute));

  const app = express();
  app.use(cookieParser(), express.json());
  app.use("/api/admin", adminRouter);

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    const unauthRes = await fetch(`${base}/api/admin/analytics`);
    const playerToken = signSessionToken({ sub: "player_1" }, "fake-hash");
    const playerCookieRes = await fetch(`${base}/api/admin/analytics`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${playerToken}` },
    });
    const forgedAdminRes = await fetch(`${base}/api/admin/analytics`, {
      headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=forged.jwt.token` },
    });
    const playerInAdminCookieRes = await fetch(`${base}/api/admin/analytics`, {
      headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${playerToken}` },
    });

    check(
      "GET /api/admin/analytics rejects unauthenticated, player cookie, wrong-purpose cookie, and forged admin cookie with 401",
      Boolean(hasAnalyticsRoute) &&
        unauthRes.status === 401 &&
        playerCookieRes.status === 401 &&
        forgedAdminRes.status === 401 &&
        playerInAdminCookieRes.status === 401,
      `route=${Boolean(hasAnalyticsRoute)} statuses=${unauthRes.status},${playerCookieRes.status},${forgedAdminRes.status},${playerInAdminCookieRes.status}`,
    );

    // Direct middleware boundary: missing req.userId returns 401
    let middlewareStatus = 0;
    const middleware = requirePermission(analyticsPerm);
    await middleware(
      {} as Parameters<typeof middleware>[0],
      {
        status(code: number) {
          middlewareStatus = code;
          return { json() {} };
        },
      } as unknown as Parameters<typeof middleware>[1],
      () => {
        middlewareStatus = 200;
      },
    );
    check("requirePermission('ANALYTICS_VIEW') returns 401 when req.userId is missing", middlewareStatus === 401, `got ${middlewareStatus}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // ---------------------------------------------------------------------------
  // 2. Behavioral: Pure Funnel, Dual-Cohort D1/D7 Boundaries & Rate Math
  // ---------------------------------------------------------------------------
  console.log("\n2. Behavioral: Pure Funnel, Dual-Cohort D1/D7 Boundaries & Rate Math");

  check(
    "Shared constants define 6 event names, 3 ranges, 2 cohort modes, and exact D1/D7 windows",
    PRODUCT_EVENT_NAMES.length === 6 &&
      ANALYTICS_TIME_RANGES.join(",") === "7d,30d,since_launch" &&
      ANALYTICS_COHORT_MODES.join(",") === "first_game,per_game_active" &&
      D1_WINDOW_START_MS === 24 * HOUR &&
      D1_WINDOW_END_MS === 48 * HOUR &&
      D7_WINDOW_START_MS === 7 * DAY &&
      D7_WINDOW_END_MS === 14 * DAY,
  );

  check(
    "computeRatePct handles zero denominator as null and rounds to 1 decimal",
    computeRatePct(0, 0) === null &&
      computeRatePct(1, 3) === 33.3 &&
      computeRatePct(2, 4) === 50 &&
      computeRatePct(5, 4) === 100,
    `got ${computeRatePct(0, 0)}, ${computeRatePct(1, 3)}, ${computeRatePct(2, 4)}, ${computeRatePct(5, 4)}`,
  );

  check(
    "computeMatchesPerUserPerWeek normalizes correctly across 7d, 30d, and custom spans",
    computeMatchesPerUserPerWeek(14, 2, 7) === 7 &&
      computeMatchesPerUserPerWeek(30, 5, 30) === 1.4 &&
      computeMatchesPerUserPerWeek(10, 0, 7) === null,
    `got 7d=${computeMatchesPerUserPerWeek(14, 2, 7)}, 30d=${computeMatchesPerUserPerWeek(30, 5, 30)}`,
  );

  const now = new Date("2027-02-01T12:00:00.000Z");
  const nowMs = now.getTime();
  const anchorOld = nowMs - 20 * DAY; // Mature for both D1 (>=48h) and D7 (>=14d)
  const anchorD1Only = nowMs - 5 * DAY; // Mature for D1, immature for D7
  const anchorImmature = nowMs - 12 * HOUR; // Immature for both D1 and D7

  const boundaryEvents: AnalyticsEventInput[] = [
    // u_early: returned at 23h59m (EXCLUDED from D1) and Day 6 23h59m (EXCLUDED from D7)
    { userId: "u_early", eventName: "signup", gameId: "space-blaster", createdAt: anchorOld - 60_000 },
    { userId: "u_early", eventName: "otp_verified", gameId: "space-blaster", createdAt: anchorOld - 59_000 },
    { userId: "u_early", eventName: "first_match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_early", eventName: "match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_early", eventName: "return_activity", gameId: null, createdAt: anchorOld + 24 * HOUR - 1000 },
    { userId: "u_early", eventName: "return_activity", gameId: null, createdAt: anchorOld + 7 * DAY - 1000 },

    // u_exact_start: returned at EXACT 24h00m (INCLUDED in D1) and EXACT Day 7 00:00 (INCLUDED in D7)
    { userId: "u_exact_start", eventName: "signup", gameId: "space-blaster", createdAt: anchorOld - 60_000 },
    { userId: "u_exact_start", eventName: "otp_verified", gameId: "space-blaster", createdAt: anchorOld - 59_000 },
    { userId: "u_exact_start", eventName: "first_match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_exact_start", eventName: "match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_exact_start", eventName: "return_activity", gameId: null, createdAt: anchorOld + 24 * HOUR },
    { userId: "u_exact_start", eventName: "return_activity", gameId: null, createdAt: anchorOld + 7 * DAY },

    // u_exact_end: returned at 47h59m (INCLUDED in D1) and Day 13 23:59 (INCLUDED in D7)
    { userId: "u_exact_end", eventName: "signup", gameId: "space-blaster", createdAt: anchorOld - 60_000 },
    { userId: "u_exact_end", eventName: "otp_verified", gameId: "space-blaster", createdAt: anchorOld - 59_000 },
    { userId: "u_exact_end", eventName: "first_match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_exact_end", eventName: "match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_exact_end", eventName: "return_activity", gameId: null, createdAt: anchorOld + 48 * HOUR - 1000 },
    { userId: "u_exact_end", eventName: "return_activity", gameId: null, createdAt: anchorOld + 14 * DAY - 1000 },

    // u_past_end: returned at EXACT 48h00m (EXCLUDED from D1) and EXACT Day 14 00:00 (EXCLUDED from D7)
    { userId: "u_past_end", eventName: "signup", gameId: "space-blaster", createdAt: anchorOld - 60_000 },
    { userId: "u_past_end", eventName: "otp_verified", gameId: "space-blaster", createdAt: anchorOld - 59_000 },
    { userId: "u_past_end", eventName: "first_match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_past_end", eventName: "match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_past_end", eventName: "return_activity", gameId: null, createdAt: anchorOld + 48 * HOUR },
    { userId: "u_past_end", eventName: "return_activity", gameId: null, createdAt: anchorOld + 14 * DAY },

    // u_immature: only 12h old — MUST be excluded from BOTH D1 and D7 mature denominators
    { userId: "u_immature", eventName: "signup", gameId: "space-blaster", createdAt: anchorImmature - 60_000 },
    { userId: "u_immature", eventName: "otp_verified", gameId: "space-blaster", createdAt: anchorImmature - 59_000 },
    { userId: "u_immature", eventName: "first_match_completed", gameId: "space-blaster", createdAt: anchorImmature },
    { userId: "u_immature", eventName: "match_completed", gameId: "space-blaster", createdAt: anchorImmature },
  ];

  const boundaryReport = computeFunnelAnalyticsFromEvents(boundaryEvents, { range: "30d", now });
  const sbFirst = boundaryReport.firstGameCohort.find((g) => g.gameId === "space-blaster");

  check(
    "Report always returns all 12 registered games in both cohorts",
    boundaryReport.firstGameCohort.length === GAME_MANIFESTS.length &&
      boundaryReport.perGameActiveCohort.length === GAME_MANIFESTS.length &&
      GAME_MANIFESTS.length === 12,
    `first=${boundaryReport.firstGameCohort.length}, active=${boundaryReport.perGameActiveCohort.length}`,
  );

  check(
    "Exact D1 [24h, 48h) boundary & mature >=48h cohort filter yields 2/4 (50%) excluding 12h immature user",
    sbFirst?.d1MatureUsers === 4 && sbFirst?.d1RetainedUsers === 2 && sbFirst?.d1RetentionPct === 50,
    `got mature=${sbFirst?.d1MatureUsers}, retained=${sbFirst?.d1RetainedUsers}, pct=${sbFirst?.d1RetentionPct}`,
  );

  check(
    "Exact D7 Days 7-13 [168h, 336h) boundary & mature >=14d cohort filter yields 2/4 (50%)",
    sbFirst?.d7MatureUsers === 4 && sbFirst?.d7RetainedUsers === 2 && sbFirst?.d7RetentionPct === 50,
    `got mature=${sbFirst?.d7MatureUsers}, retained=${sbFirst?.d7RetainedUsers}, pct=${sbFirst?.d7RetentionPct}`,
  );

  // Dual-cohort separation + whale-resistant rematch rate
  const dualEvents: AnalyticsEventInput[] = [
    // u_cross: first game = space-blaster at anchorOld; plays cyber-hopper at anchorD1Only and returns to cyber-hopper +30h
    { userId: "u_cross", eventName: "signup", gameId: "space-blaster", createdAt: anchorOld - 60_000 },
    { userId: "u_cross", eventName: "otp_verified", gameId: "space-blaster", createdAt: anchorOld - 55_000 },
    { userId: "u_cross", eventName: "first_match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_cross", eventName: "match_completed", gameId: "space-blaster", createdAt: anchorOld },
    { userId: "u_cross", eventName: "match_completed", gameId: "cyber-hopper", createdAt: anchorD1Only },
    { userId: "u_cross", eventName: "match_completed", gameId: "cyber-hopper", createdAt: anchorD1Only + 30 * HOUR },
    // u_whale & u_whale_2: play 20 rematches in blitz-chess; u_no_rematch & u_no_rematch_2 play 1 match each without rematch
    ...["u_whale", "u_whale_2", "u_no_rematch", "u_no_rematch_2"].flatMap((uid) => [
      { userId: uid, eventName: "signup" as const, gameId: "blitz-chess", createdAt: anchorD1Only - 60_000 },
      { userId: uid, eventName: "otp_verified" as const, gameId: "blitz-chess", createdAt: anchorD1Only - 50_000 },
      { userId: uid, eventName: "first_match_completed" as const, gameId: "blitz-chess", createdAt: anchorD1Only },
      { userId: uid, eventName: "match_completed" as const, gameId: "blitz-chess", createdAt: anchorD1Only },
    ]),
    ...Array.from({ length: 20 }, (_, i) => [
      { userId: "u_whale", eventName: "match_completed" as const, gameId: "blitz-chess", createdAt: anchorD1Only + (i + 1) * 60_000 },
      { userId: "u_whale", eventName: "rematch_completed" as const, gameId: "blitz-chess", createdAt: anchorD1Only + (i + 1) * 60_000 },
      { userId: "u_whale_2", eventName: "match_completed" as const, gameId: "blitz-chess", createdAt: anchorD1Only + (i + 1) * 60_000 },
      { userId: "u_whale_2", eventName: "rematch_completed" as const, gameId: "blitz-chess", createdAt: anchorD1Only + (i + 1) * 60_000 },
    ]).flat(),
  ];

  const dualReport = computeFunnelAnalyticsFromEvents(dualEvents, { range: "30d", now });
  const sbFirstDual = dualReport.firstGameCohort.find((g) => g.gameId === "space-blaster");
  const chFirstDual = dualReport.firstGameCohort.find((g) => g.gameId === "cyber-hopper");
  const chActiveDual = dualReport.perGameActiveCohort.find((g) => g.gameId === "cyber-hopper");
  const bcActiveDual = dualReport.perGameActiveCohort.find((g) => g.gameId === "blitz-chess");

  check(
    "First-Game Cohort attributes cross-game player strictly to space-blaster while Per-Game Active Cohort tracks cyber-hopper D1 independently",
    sbFirstDual?.firstGameUsers === 1 &&
      chFirstDual?.firstGameUsers === 0 &&
      chActiveDual?.activeMatchUsers === 1 &&
      chActiveDual?.d1MatureUsers === 1 &&
      chActiveDual?.d1RetainedUsers === 1 &&
      chActiveDual?.d1RetentionPct === 100 &&
      chActiveDual?.d7MatureUsers === 0 &&
      chActiveDual?.d7RetentionPct === null,
    `sbFirst=${sbFirstDual?.firstGameUsers}, chFirst=${chFirstDual?.firstGameUsers}, chActiveD1=${chActiveDual?.d1RetentionPct}, chActiveD7=${chActiveDual?.d7RetentionPct}`,
  );

  check(
    "Whale-resistant Rematch Rate % computes user-level 2/4 = 50% despite 20 rematches by one pair",
    bcActiveDual?.activeMatchUsers === 4 &&
      bcActiveDual?.rematchUsers === 2 &&
      bcActiveDual?.rematchCompletedCount === 40 &&
      bcActiveDual?.rematchRatePct === 50,
    `active=${bcActiveDual?.activeMatchUsers}, rematchUsers=${bcActiveDual?.rematchUsers}, count=${bcActiveDual?.rematchCompletedCount}, pct=${bcActiveDual?.rematchRatePct}`,
  );

  // ---------------------------------------------------------------------------
  // 3. Behavioral: March 1 Decision Rule & Monday Markdown Formatter
  // ---------------------------------------------------------------------------
  console.log("\n3. Behavioral: March 1 Decision Rule & Monday Review Markdown");

  const passEval = evaluateDecisionRule([
    makeGameRow({
      gameId: "blitz-chess",
      firstGameUsers: 40,
      activeMatchUsers: 40,
      completedMatches: 120,
      d1MatureUsers: 30,
      d1RetainedUsers: 10,
      d1RetentionPct: 33.3,
      d7MatureUsers: 20,
      d7RetainedUsers: 3,
      d7RetentionPct: 15,
      rematchUsers: 18,
      rematchRatePct: 45,
    }),
  ]);
  check(
    "Decision Rule evaluates PASS when D1 > 25%, D7 > 10%, Rematch > 35%",
    passEval.status === "PASS" &&
      passEval.topGame?.gameId === "blitz-chess" &&
      passEval.criteria.d1Passed &&
      passEval.criteria.d7Passed &&
      passEval.criteria.rematchPassed &&
      passEval.passedCriteriaCount === 3,
    `status=${passEval.status}`,
  );

  const exactBoundaryEval = evaluateDecisionRule([
    makeGameRow({
      gameId: "space-blaster",
      firstGameUsers: 40,
      activeMatchUsers: 40,
      completedMatches: 80,
      d1MatureUsers: 40,
      d1RetainedUsers: 10,
      d1RetentionPct: 25,
      d7MatureUsers: 40,
      d7RetainedUsers: 4,
      d7RetentionPct: 10,
      rematchUsers: 14,
      rematchRatePct: 35,
    }),
  ]);
  check(
    "Decision Rule evaluates MISS on exact boundary equality (25% / 10% / 35%) since bar is strictly above",
    exactBoundaryEval.status === "MISS" &&
      !exactBoundaryEval.criteria.d1Passed &&
      !exactBoundaryEval.criteria.d7Passed &&
      !exactBoundaryEval.criteria.rematchPassed &&
      exactBoundaryEval.passedCriteriaCount === 0,
    `status=${exactBoundaryEval.status}, passed=${exactBoundaryEval.passedCriteriaCount}`,
  );

  const immatureEval = evaluateDecisionRule([
    makeGameRow({
      gameId: "stack-tower",
      firstGameUsers: 10,
      activeMatchUsers: 10,
      completedMatches: 25,
      d1MatureUsers: 10,
      d1RetainedUsers: 4,
      d1RetentionPct: 40,
      d7MatureUsers: 0,
      d7RetainedUsers: 0,
      d7RetentionPct: null,
      rematchUsers: 5,
      rematchRatePct: 50,
    }),
  ]);
  check(
    "Decision Rule evaluates IN_PROGRESS when D7 cohort has not yet matured",
    immatureEval.status === "IN_PROGRESS" && immatureEval.topGame?.gameId === "stack-tower",
    `status=${immatureEval.status}`,
  );

  const emptyEval = evaluateDecisionRule(GAME_MANIFESTS.map((m) => makeGameRow({ gameId: m.id })));
  check(
    "Decision Rule evaluates INSUFFICIENT_DATA when zero games have activity",
    emptyEval.status === "INSUFFICIENT_DATA" && emptyEval.topGame === null,
    `status=${emptyEval.status}`,
  );

  const md = formatMondayReviewMarkdown(dualReport, "first_game");
  check(
    "formatMondayReviewMarkdown includes all 12 games, March 1 bar (25%/10%/35%), cohort legend, and REAL_MONEY_* = false",
    GAME_MANIFESTS.every((m) => md.includes(m.title)) &&
      md.includes(`>${DECISION_RULE_THRESHOLDS.d1RetentionPct}%`) &&
      md.includes(`>${DECISION_RULE_THRESHOLDS.d7RetentionPct}%`) &&
      md.includes(`>${DECISION_RULE_THRESHOLDS.rematchRatePct}%`) &&
      md.includes("24–48h") &&
      md.includes("Days 7–13") &&
      md.includes("REAL_MONEY_*"),
    `mdLength=${md.length}`,
  );

  // ---------------------------------------------------------------------------
  // 4. Static Invariant Guards (Explicitly Labeled)
  // ---------------------------------------------------------------------------
  console.log("\n4. Static Invariant Guards (Migration 0022, Decision Doc & Design Tokens)");

  const migPath = path.join(root, "packages/server/drizzle/0022_product_analytics_events.sql");
  const migExists = existsSync(migPath);
  const migSql = migExists ? readFileSync(migPath, "utf8") : "";
  const forbiddenDmlOrDestructive = /\b(DROP|RENAME|ALTER\s+TABLE\s+[^\n;]*ALTER\s+COLUMN\s+[^\n;]*TYPE|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|TRUNCATE|MERGE\s+INTO|COPY\s+)\b/i;

  check(
    "[STATIC GUARD] 0022_product_analytics_events.sql exists, is strictly additive schema-only DDL, includes composite indexes & browser-role REVOKE ALL",
    migExists &&
      !forbiddenDmlOrDestructive.test(migSql) &&
      migSql.includes("CREATE TABLE IF NOT EXISTS \"product_events\"") &&
      migSql.includes("idx_product_events_event_created") &&
      migSql.includes("idx_product_events_game_event_created") &&
      migSql.includes("uq_product_events_dedupe_key") &&
      migSql.includes("REVOKE ALL ON TABLE"),
  );

  const docPath = path.join(root, "docs/DECISION_RULE_MARCH_1.md");
  const docExists = existsSync(docPath);
  const docContent = docExists ? readFileSync(docPath, "utf8") : "";
  check(
    "[STATIC GUARD] docs/DECISION_RULE_MARCH_1.md locks Jan 10 -> March 1, 2027 dates, 25%/10%/35% pass bar, catalog freeze, and REAL_MONEY_* = false",
    docExists &&
      docContent.includes("January 10, 2027") &&
      docContent.includes("March 1, 2027") &&
      docContent.includes("25%") &&
      docContent.includes("10%") &&
      docContent.includes("35%") &&
      docContent.includes("REAL_MONEY_*") &&
      /zero new games/i.test(docContent),
  );

  const viewPath = path.join(root, "packages/client/src/admin/AdminAnalyticsView.tsx");
  const cssPath = path.join(root, "packages/client/src/admin/adminConsole.css");
  const viewExists = existsSync(viewPath);
  const viewContent = viewExists ? readFileSync(viewPath, "utf8") : "";
  const cssContent = existsSync(cssPath) ? readFileSync(cssPath, "utf8") : "";
  const purplePinkRe = /#(7c3aed|6d28d9|8b5cf6|a855f7|9333ea|ec4899|db2777|f472b6)|rgba\(\s*(124,\s*58,\s*237|139,\s*92,\s*246|168,\s*85,\s*247|236,\s*72,\s*153)/i;

  check(
    "[STATIC GUARD] AdminAnalyticsView.tsx exists, uses Copy Monday Review Markdown + JetBrains Mono CSS, and contains zero purple/pink",
    viewExists &&
      viewContent.includes("Copy Monday Review Markdown") &&
      viewContent.includes("copyTextToClipboard") &&
      !viewContent.includes("dangerouslySetInnerHTML") &&
      !purplePinkRe.test(viewContent) &&
      cssContent.includes(".admin-analytics-") &&
      !purplePinkRe.test(cssContent),
  );

  console.log(`\nResult: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("Fatal error in analytics-funnel-check:", err);
  process.exit(1);
});
