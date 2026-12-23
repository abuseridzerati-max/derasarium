import { logger } from '../utils/safeLogger';
import { randomUUID } from "node:crypto";
import { Router } from "express";
import { and, count, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { ADMIN_SESSION_COOKIE_NAME, attachSession, requireAuth, requireOwnerAdmin } from "../auth/middleware";
import { requirePermission } from "../auth/permissions";
import { verifyPassword } from "../auth/password";
import { signSessionToken, verifySessionToken, getSessionCookieOptions, getClearCookieOptions } from "../auth/jwt";
import { revokeSession } from '../auth/session';
import { checkAdminLockout, recordFailedAdminLogin, resetAdminLockout } from "../auth/adminLockout";
import { db, pool } from "../db/client";
import { sandboxAccountingAdapter } from "../accounting/sandboxAdapter";
import { adminAuditLogs, ledgerEntries, matchesHistory, matchSettlements, users } from "../db/schema";
import { SIGNUP_COIN_GRANT, isValidAnalyticsTimeRange, type AnalyticsTimeRange } from "@derasarium/shared";
import { activitySnapshot } from "../analytics/activity";
import { getAdminFunnelAnalytics } from "../analytics/analyticsService";
import { ensureMatchSettlementsTable, getBalances, lockWalletUsers } from "../wallet/ledger";
import { getActiveMatchesSummary } from "../matchmaking/matches";
import { buildLiveMonitorSnapshot } from "../matchmaking/liveMonitor";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import { competitionAdminRouter } from "./adminCompetitions";
import { adminSupportRouter } from "./adminSupport";
import { adminPartnersRouter } from "./adminPartners";
import { getOperationsTelemetry } from "../competitions/operationsTelemetry";
import { getAppEnvironment, getRuntimeMode } from "../config/environment";
import { getBuildRevision, getDeploymentIdentity } from '../config/deploymentIdentity';
import { getCommercialSafety } from '../config/commercialSafety';
import { readMigrationIdentity } from '../config/migrationIdentity';

const adminLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 60,
  message: "Too many administrative requests. Please wait a moment.",
});

const adminLoginLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: "Too many admin login requests. Please wait a moment.",
});

export const adminRouter = Router();

adminRouter.use(adminLimiter);

// ---------------------------------------------------------------------------
// Owner Admin Authentication & Lockout Handling
// ---------------------------------------------------------------------------
adminRouter.post("/login", adminLoginLimiter, async (req, res) => {
  const { username, password } = req.body ?? {};
  const clientIp = req.ip || req.socket.remoteAddress || "127.0.0.1";

  // 1. Server-side 5-attempt lockout check
  const lockoutStatus = await checkAdminLockout(clientIp);
  if (lockoutStatus.isLocked) {
    res.status(429).json({ error: lockoutStatus.message });
    return;
  }

  if (typeof username !== "string" || typeof password !== "string" || !username.trim() || !password.trim()) {
    res.status(400).json({ error: "Username and password are required." });
    return;
  }

  const user = await db.query.users.findFirst({ where: eq(users.username, username.trim()) });

  const isValidPassword = user ? await verifyPassword(password, user.passwordHash) : false;
  const isStaffAdmin =
    user &&
    (user.role === "OWNER" ||
      user.role === "SUPER_ADMIN" ||
      user.role === "ADMIN" ||
      user.role === "MODERATOR" ||
      user.role === "SUPPORT");

  if (!user || !isValidPassword || !isStaffAdmin || user.status !== 'active') {
    // Record failed login attempt (5th attempt triggers 1-hour lockout)
    const newLockoutState = await recordFailedAdminLogin(clientIp);
    if (newLockoutState.isLocked) {
      res.status(429).json({ error: newLockoutState.message });
      return;
    }
    res.status(401).json({ error: "Invalid administrative credentials." });
    return;
  }

  // Reset lockout attempts on successful authentication
  await resetAdminLockout(clientIp);

  // Set HTTP-only admin session cookie
  const adminToken = signSessionToken({ sub: user.id, sessionPurpose: 'admin' }, user.passwordHash);
  res.cookie(ADMIN_SESSION_COOKIE_NAME, adminToken, getSessionCookieOptions());

  res.json({
    success: true,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
    },
  });
});

adminRouter.post("/logout", async (_req, res) => {
  await revokeSession(verifySessionToken(_req.cookies?.[ADMIN_SESSION_COOKIE_NAME]));
  res.clearCookie(ADMIN_SESSION_COOKIE_NAME, getClearCookieOptions());
  res.status(204).end();
});

// Guard all operational admin routes with server-side requireOwnerAdmin
adminRouter.use(requireOwnerAdmin);

adminRouter.use("/competitions", competitionAdminRouter);
adminRouter.use("/support", adminSupportRouter);
adminRouter.use("/partners", adminPartnersRouter);

adminRouter.get("/me", async (req, res) => {
  const user = await db.query.users.findFirst({ where: eq(users.id, req.userId!) });
  if (!user) {
    res.status(401).json({ error: "Admin session invalid." });
    return;
  }

  const { ROLE_PERMISSIONS } = await import("../auth/permissions");
  const role = (user.role in ROLE_PERMISSIONS ? user.role : "user") as import("../auth/permissions").AdminRole;
  res.json({
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      status: user.status,
    },
    permissions: ROLE_PERMISSIONS[role] ?? [],
  });
});

adminRouter.get("/dashboard", requirePermission("ADMIN_VIEW_AUDIT"), async (_req, res) => {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const [totalUsersRes] = await db.select({ value: count() }).from(users);
  const [activeUsersRes] = await db.select({ value: count() }).from(users).where(eq(users.status, "active"));
  const [suspendedUsersRes] = await db.select({ value: count() }).from(users).where(eq(users.status, "suspended"));
  const [bannedUsersRes] = await db.select({ value: count() }).from(users).where(eq(users.status, "banned"));

  const [totalMatchesRes] = await db.select({ value: count() }).from(matchesHistory).where(eq(matchesHistory.status, "COMPLETED"));
  const [todayMatchesRes] = await db.select({ value: count() }).from(matchesHistory).where(and(eq(matchesHistory.status, "COMPLETED"), gte(matchesHistory.createdAt, startOfDay)));
  const [todayVoidedRes] = await db.select({ value: count() }).from(matchesHistory).where(and(eq(matchesHistory.status, "VOIDED"), gte(matchesHistory.createdAt, startOfDay)));
  const [totalVoidedRes] = await db.select({ value: count() }).from(matchesHistory).where(eq(matchesHistory.status, "VOIDED"));

  const [coinsCirculationRes] = await db.select({ value: sql<number>`coalesce(sum(amount), 0)::int` }).from(ledgerEntries).where(eq(ledgerEntries.currency, "COINS"));

  const recentAuditLogs = await db.query.adminAuditLogs.findMany({
    limit: 10,
    orderBy: [desc(adminAuditLogs.createdAt)],
  });

  const activeMatchesCount = getActiveMatchesSummary().length;

  res.json({
    metrics: {
      registeredUsers: totalUsersRes?.value ?? 0,
      activeUsers: activeUsersRes?.value ?? 0,
      suspendedUsers: suspendedUsersRes?.value ?? 0,
      bannedUsers: bannedUsersRes?.value ?? 0,
      activeMatchesCount,
      completedMatchesTotal: totalMatchesRes?.value ?? 0,
      matchesCompletedToday: todayMatchesRes?.value ?? 0,
      matchesVoidedToday: todayVoidedRes?.value ?? 0,
      totalMatchesVoided: totalVoidedRes?.value ?? 0,
      coinsCirculation: coinsCirculationRes?.value ?? 0,
    },
    recentAuditLogs,
  });
});

// ---------------------------------------------------------------------------
// 1. User Search & Detail Management
// ---------------------------------------------------------------------------
adminRouter.get("/users", requirePermission("USERS_VIEW"), async (req, res) => {
  const query = typeof req.query.query === "string" ? req.query.query.trim() : "";
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  const role = typeof req.query.role === "string" ? req.query.role.trim() : "";
  const page = Math.max(1, Number(req.query.page ?? 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 20)));
  const offset = (page - 1) * limit;

  const conditions = [];
  if (query.length > 0) {
    conditions.push(or(ilike(users.username, `%${query}%`), eq(users.id, query), ilike(users.email, `%${query}%`)));
  }
  if (status.length > 0 && (status === "active" || status === "suspended" || status === "banned")) {
    conditions.push(eq(users.status, status));
  }
  if (role.length > 0 && ["OWNER", "SUPER_ADMIN", "ADMIN", "MODERATOR", "SUPPORT", "partner", "user"].includes(role)) {
    conditions.push(eq(users.role, role));
  }

  const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

  const userList = await db.query.users.findMany({
    where: whereCondition,
    limit,
    offset,
    orderBy: [desc(users.createdAt)],
  });

  const [totalRes] = await db.select({ value: count() }).from(users).where(whereCondition);

  // Batch-compute derived ledger balances (eliminates N+1 queries per user)
  const listedIds = userList.map((u) => u.id);
  const ledgerMap = new Map<string, { coins: number }>();
  const sandboxMap = new Map<string, { availableMinor: number; reservedMinor: number }>();

  if (listedIds.length > 0) {
    const [walletRows, sandboxRows] = await Promise.all([
      pool.query<{ user_id: string; total: number }>(
        `SELECT user_id, COALESCE(SUM(amount), 0)::int AS total
         FROM ledger_entries WHERE user_id = ANY($1::text[]) AND currency = 'COINS'
         GROUP BY user_id`,
        [listedIds],
      ),
      pool.query<{ user_id: string; available: number; reserved: number }>(
        `SELECT user_id,
                COALESCE(SUM(CASE WHEN balance_type = 'AVAILABLE' THEN amount_minor ELSE 0 END), 0)::int AS available,
                COALESCE(SUM(CASE WHEN balance_type = 'RESERVED' THEN amount_minor ELSE 0 END), 0)::int AS reserved
         FROM sandbox_ledger_entries WHERE user_id = ANY($1::text[]) AND currency = 'GEL'
         GROUP BY user_id`,
        [listedIds],
      ),
    ]);

    for (const row of walletRows.rows) {
      ledgerMap.set(row.user_id, { coins: Number(row.total) });
    }
    for (const row of sandboxRows.rows) {
      sandboxMap.set(row.user_id, { availableMinor: Number(row.available), reservedMinor: Number(row.reserved) });
    }
  }

  const userResults = userList.map((u) => ({
    id: u.id,
    username: u.username,
    email: u.email,
    role: u.role,
    status: u.status,
    statusReason: u.statusReason,
    gamesPlayed: u.gamesPlayed,
    gamesWon: u.gamesWon,
    createdAt: u.createdAt.toISOString(),
    balances: ledgerMap.get(u.id) ?? { coins: 0 },
    sandboxBalances: sandboxMap.get(u.id) ?? { availableMinor: 0, reservedMinor: 0 },
  }));

  res.json({
    users: userResults,
    pagination: { page, limit, total: totalRes?.value ?? 0 },
  });
});

adminRouter.get("/users/:id", requirePermission("USERS_VIEW"), async (req, res) => {
  const targetId = String(req.params.id);
  const user = await db.query.users.findFirst({ where: eq(users.id, targetId) });
  if (!user) {
    res.status(404).json({ error: "User not found." });
    return;
  }

  const [coinsRes] = await db.select({ value: sql<number>`coalesce(sum(amount), 0)::int` }).from(ledgerEntries).where(and(eq(ledgerEntries.userId, targetId), eq(ledgerEntries.currency, "COINS")));

  const sandboxBalances = await sandboxAccountingAdapter.getUserBalance(targetId);

  const recentMatches = await db.query.matchesHistory.findMany({
    where: or(eq(matchesHistory.player1Id, targetId), eq(matchesHistory.player2Id, targetId)),
    columns: {
      inputLogP1: false,
      inputLogP2: false,
    },
    limit: 10,
    orderBy: [desc(matchesHistory.createdAt)],
  });

  const recentLedger = await db.query.ledgerEntries.findMany({
    where: eq(ledgerEntries.userId, targetId),
    limit: 15,
    orderBy: [desc(ledgerEntries.createdAt)],
  });

  const userAuditLogs = await db.query.adminAuditLogs.findMany({
    where: eq(adminAuditLogs.targetId, targetId),
    limit: 10,
    orderBy: [desc(adminAuditLogs.createdAt)],
  });

  const recentSandboxLedger = await sandboxAccountingAdapter.listSandboxLedgerEntries({ userId: targetId, page: 1, limit: 25 });
  const recentCompetitions = (await db.execute(sql`SELECT
      i.id AS "instanceId", i.game_id AS "gameId", t.title AS "templateTitle", i.status AS "instanceStatus",
      p.status AS "participantStatus", p.entry_fee_minor AS "entryFeeMinor", p.score, p.rank,
      p.prize_won_minor AS "prizeWonMinor", p.registered_at AS "registeredAt", i.settled_at AS "settledAt"
    FROM competition_participants p
    JOIN competition_instances i ON i.id = p.instance_id
    LEFT JOIN competition_templates t ON t.id = i.template_id
    WHERE p.user_id = ${targetId}
    ORDER BY p.registered_at DESC
    LIMIT 10`)).rows;

  res.json({
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      status: user.status,
      statusReason: user.statusReason,
      gamesPlayed: user.gamesPlayed,
      gamesWon: user.gamesWon,
      createdAt: user.createdAt.toISOString(),
      balances: {
        coins: coinsRes?.value ?? 0,
      },
      sandboxBalances,
    },
    recentMatches,
    recentLedger,
    userAuditLogs,
    recentSandboxLedger: recentSandboxLedger.entries,
    recentCompetitions,
  });
});

// Moderation Actions
adminRouter.post("/users/:id/suspend", requirePermission("USERS_SUSPEND"), async (req, res) => {
  const adminUserId = req.userId!;
  const targetId = String(req.params.id);
  const { reason } = req.body ?? {};

  if (typeof reason !== "string" || reason.trim().length === 0) {
    res.status(400).json({ error: "An explicit reason is required for suspension." });
    return;
  }

  const target = await db.query.users.findFirst({ where: eq(users.id, targetId) });
  if (!target) {
    res.status(404).json({ error: "Target user not found." });
    return;
  }
  if (target.role === "OWNER") {
    res.status(403).json({ error: "Cannot suspend an OWNER account." });
    return;
  }

  await db.update(users).set({ status: "suspended", statusReason: reason }).where(eq(users.id, targetId));

  const auditLogId = `audit_${randomUUID()}`;
  await db.insert(adminAuditLogs).values({
    id: auditLogId,
    adminUserId,
    action: "ADMIN_SUSPEND_USER",
    targetType: "user",
    targetId,
    reason,
  });

  res.json({ success: true, status: "suspended", auditLogId });
});

adminRouter.post("/users/:id/ban", requirePermission("USERS_BAN"), async (req, res) => {
  const adminUserId = req.userId!;
  const targetId = String(req.params.id);
  const { reason } = req.body ?? {};

  if (typeof reason !== "string" || reason.trim().length === 0) {
    res.status(400).json({ error: "An explicit reason is required for account ban." });
    return;
  }

  const target = await db.query.users.findFirst({ where: eq(users.id, targetId) });
  if (!target) {
    res.status(404).json({ error: "Target user not found." });
    return;
  }
  if (target.role === "OWNER") {
    res.status(403).json({ error: "Cannot ban an OWNER account." });
    return;
  }

  await db.update(users).set({ status: "banned", statusReason: reason }).where(eq(users.id, targetId));

  const auditLogId = `audit_${randomUUID()}`;
  await db.insert(adminAuditLogs).values({
    id: auditLogId,
    adminUserId,
    action: "ADMIN_BAN_USER",
    targetType: "user",
    targetId,
    reason,
  });

  res.json({ success: true, status: "banned", auditLogId });
});

adminRouter.post("/users/:id/unban", requirePermission("USERS_UNBAN"), async (req, res) => {
  const adminUserId = req.userId!;
  const targetId = String(req.params.id);
  const { reason } = req.body ?? {};

  if (typeof reason !== "string" || reason.trim().length === 0) {
    res.status(400).json({ error: "An explicit reason is required for unbanning." });
    return;
  }

  const target = await db.query.users.findFirst({ where: eq(users.id, targetId) });
  if (!target) {
    res.status(404).json({ error: "Target user not found." });
    return;
  }

  await db.update(users).set({ status: "active", statusReason: null }).where(eq(users.id, targetId));

  const auditLogId = `audit_${randomUUID()}`;
  await db.insert(adminAuditLogs).values({
    id: auditLogId,
    adminUserId,
    action: "ADMIN_UNBAN_USER",
    targetType: "user",
    targetId,
    reason,
  });

  res.json({ success: true, status: "active", auditLogId });
});

adminRouter.post("/users/:id/role", requirePermission("ADMIN_MANAGE_ADMINS"), async (req, res) => {
  const adminUserId = req.userId!;
  const targetId = String(req.params.id);
  const { role, reason } = req.body ?? {};

  if (!["OWNER", "SUPER_ADMIN", "ADMIN", "MODERATOR", "SUPPORT", "user"].includes(role)) {
    res.status(400).json({ error: "Invalid role specified." });
    return;
  }
  if (typeof reason !== "string" || reason.trim().length === 0) {
    res.status(400).json({ error: "An explicit reason is required to modify user role." });
    return;
  }

  const target = await db.query.users.findFirst({ where: eq(users.id, targetId) });
  if (!target) {
    res.status(404).json({ error: "Target user not found." });
    return;
  }

  if (target.role === "OWNER" && role !== "OWNER") {
    const allUsers = await db.query.users.findMany();
    const owners = allUsers.filter((u) => u.role === "OWNER");
    if (owners.length <= 1) {
      res.status(400).json({ error: "Cannot demote the sole OWNER account in the system." });
      return;
    }
  }

  await db.update(users).set({ role }).where(eq(users.id, targetId));

  const auditLogId = `audit_${randomUUID()}`;
  await db.insert(adminAuditLogs).values({
    id: auditLogId,
    adminUserId,
    action: "ADMIN_UPDATE_USER_ROLE",
    targetType: "user",
    targetId,
    reason,
    details: { previousRole: target.role, newRole: role },
  });

  res.json({ success: true, role, auditLogId });
});

// ---------------------------------------------------------------------------
// 3. Match Administration
// ---------------------------------------------------------------------------
adminRouter.get("/matches", requirePermission("MATCHES_VIEW"), async (req, res) => {
  const matchId = typeof req.query.matchId === "string" ? req.query.matchId.trim() : "";
  const gameId = typeof req.query.gameId === "string" ? req.query.gameId.trim() : "";
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  const playerId = typeof req.query.playerId === "string" ? req.query.playerId.trim() : "";
  const currency = typeof req.query.currency === "string" ? req.query.currency.trim() : "";
  const fromDate = typeof req.query.fromDate === "string" ? req.query.fromDate.trim() : "";
  const toDate = typeof req.query.toDate === "string" ? req.query.toDate.trim() : "";
  const rawPage = Number(req.query.page ?? 1);
  const rawLimit = Number(req.query.limit ?? 20);
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.floor(rawPage)) : 1;
  const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 20;
  const offset = (page - 1) * limit;

  const conditions = [];
  if (matchId.length > 0) conditions.push(eq(matchesHistory.id, matchId));
  if (gameId.length > 0) conditions.push(eq(matchesHistory.gameId, gameId));
  if (status.length > 0) conditions.push(eq(matchesHistory.status, status));
  if (currency.length > 0) conditions.push(eq(matchesHistory.currency, currency));
  if (playerId.length > 0) conditions.push(or(eq(matchesHistory.player1Id, playerId), eq(matchesHistory.player2Id, playerId)));
  if (fromDate.length > 0 && !isNaN(Date.parse(fromDate))) conditions.push(gte(matchesHistory.createdAt, new Date(fromDate)));
  if (toDate.length > 0 && !isNaN(Date.parse(toDate))) conditions.push(lte(matchesHistory.createdAt, new Date(toDate)));

  const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

  const matches = await db.query.matchesHistory.findMany({
    where: whereCondition,
    columns: {
      inputLogP1: false,
      inputLogP2: false,
    },
    limit,
    offset,
    orderBy: [desc(matchesHistory.createdAt)],
  });

  const [totalRes] = await db.select({ value: count() }).from(matchesHistory).where(whereCondition);

  res.json({
    matches,
    pagination: { page, limit, total: totalRes?.value ?? 0 },
  });
});

adminRouter.get("/matches/active", requirePermission("MATCHES_VIEW"), async (_req, res) => {
  res.json({ activeMatches: getActiveMatchesSummary() });
});

adminRouter.get("/matches/:id", requirePermission("MATCHES_VIEW"), async (req, res) => {
  const matchId = String(req.params.id);
  const match = await db.query.matchesHistory.findFirst({
    where: eq(matchesHistory.id, matchId),
    columns: {
      inputLogP1: false,
      inputLogP2: false,
    },
  });
  if (!match) {
    res.status(404).json({ error: "Match not found in history." });
    return;
  }

  const settlement = await db.query.matchSettlements.findFirst({ where: eq(matchSettlements.matchId, matchId) });

  const relatedLedger = await db.query.ledgerEntries.findMany({
    where: ilike(ledgerEntries.reason, `%${matchId}%`),
  });

  const relatedAuditLogs = await db.query.adminAuditLogs.findMany({
    where: eq(adminAuditLogs.targetId, matchId),
  });

  res.json({
    match,
    settlement: settlement ?? null,
    relatedLedger,
    relatedAuditLogs,
  });
});

// Void Match
adminRouter.post("/matches/:id/void", requirePermission("MATCHES_VOID"), async (req, res) => {
  const adminUserId = req.userId!;
  const matchId = String(req.params.id);
  const { reason, idempotencyKey } = req.body ?? {};

  if (typeof reason !== "string" || reason.trim().length === 0) {
    res.status(400).json({ error: "An explicit reason is required to void a match." });
    return;
  }
  if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0) {
    res.status(400).json({ error: "An idempotencyKey is required." });
    return;
  }

  await ensureMatchSettlementsTable();

  try {
    const result = await db.transaction(async (tx) => {
      const existingAudit = await tx.query.adminAuditLogs.findFirst({ where: eq(adminAuditLogs.idempotencyKey, idempotencyKey) });
      if (existingAudit) {
        return { status: 200, body: { success: true, idempotencyKey, note: "Duplicate request handled idempotently." } };
      }

      const match = await tx.query.matchesHistory.findFirst({ where: eq(matchesHistory.id, matchId) });
      if (!match) {
        return { status: 404, body: { error: "Match not found." } };
      }

      // ATOMIC SETTLEMENT GUARD: Enforce primary key conflict on match_id
      const settlementRows = await tx
        .insert(matchSettlements)
        .values({
          matchId,
          status: "VOIDED",
          currency: match.currency,
          stake: match.stake,
        })
        .onConflictDoNothing()
        .returning();

      if (!settlementRows || settlementRows.length === 0 || match.status === "VOIDED") {
        return { status: 409, body: { error: "Match has already been settled or voided." } };
      }

      // Update match status atomically
      await tx.update(matchesHistory).set({ status: "VOIDED", statusReason: reason }).where(eq(matchesHistory.id, matchId));

      // If match had a non-zero stake, issue compensating refunds to both players
      if (match.stake > 0) {
        const refundP1Reason = `match_void_refund_${matchId}_${match.player1Id}`;
        const refundP2Reason = `match_void_refund_${matchId}_${match.player2Id}`;

        await tx.insert(ledgerEntries).values({
          id: `ledger_${randomUUID()}`,
          userId: match.player1Id,
          currency: match.currency,
          amount: match.stake,
          reason: refundP1Reason,
        }).onConflictDoNothing();

        await tx.insert(ledgerEntries).values({
          id: `ledger_${randomUUID()}`,
          userId: match.player2Id,
          currency: match.currency,
          amount: match.stake,
          reason: refundP2Reason,
        }).onConflictDoNothing();
      }

      const auditLogId = `audit_${randomUUID()}`;
      await tx.insert(adminAuditLogs).values({
        id: auditLogId,
        adminUserId,
        action: "ADMIN_VOID_MATCH",
        targetType: "match",
        targetId: matchId,
        reason,
        idempotencyKey,
        details: { gameId: match.gameId, stake: match.stake, currency: match.currency },
      });

      return { status: 200, body: { success: true, status: "VOIDED", auditLogId } };
    });

    res.status(result.status).json(result.body);
  } catch (err: any) {
    logger.error("[admin] Void match error:", err);
    res.status(500).json({ error: "Failed to void match due to an internal error." });
  }
});

// ---------------------------------------------------------------------------
// 4. Wallet & Ledger Administration
// ---------------------------------------------------------------------------
adminRouter.get("/ledger", requirePermission("WALLET_VIEW"), async (req, res) => {
  const userId = typeof req.query.userId === "string" ? req.query.userId.trim() : "";
  const currency = typeof req.query.currency === "string" ? req.query.currency.trim() : "";
  const page = Math.max(1, Number(req.query.page ?? 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 20)));
  const offset = (page - 1) * limit;

  const conditions = [];
  if (userId.length > 0) conditions.push(eq(ledgerEntries.userId, userId));
  if (currency.length > 0 && currency === "COINS") conditions.push(eq(ledgerEntries.currency, currency));

  const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

  const entries = await db.query.ledgerEntries.findMany({
    where: whereCondition,
    limit,
    offset,
    orderBy: [desc(ledgerEntries.createdAt)],
  });

  const [totalRes] = await db.select({ value: count() }).from(ledgerEntries).where(whereCondition);

  res.json({
    ledger: entries,
    pagination: { page, limit, total: totalRes?.value ?? 0 },
  });
});

// Grant Coins
adminRouter.post("/wallet/grant-coins", requirePermission("WALLET_GRANT_COINS"), async (req, res) => {
  const adminUserId = req.userId!;
  const { targetUserId, amount, reason, idempotencyKey } = req.body ?? {};

  if (typeof targetUserId !== "string" || targetUserId.length === 0) {
    res.status(400).json({ error: "Target user ID is required." });
    return;
  }
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > 100_000) {
    res.status(400).json({ error: "Amount must be a positive integer up to 100,000." });
    return;
  }
  if (typeof reason !== "string" || reason.trim().length === 0) {
    res.status(400).json({ error: "An explicit reason is required." });
    return;
  }
  if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0) {
    res.status(400).json({ error: "An idempotencyKey is required." });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      const existingAudit = await tx.query.adminAuditLogs.findFirst({ where: eq(adminAuditLogs.idempotencyKey, idempotencyKey) });
      if (existingAudit) {
        const balances = await getBalances(targetUserId, tx);
        return { status: 200, body: { success: true, idempotencyKey, note: "Duplicate grant request handled idempotently.", balances } };
      }

      const targetUser = await tx.query.users.findFirst({ where: eq(users.id, targetUserId) });
      if (!targetUser) {
        return { status: 404, body: { error: "Target user not found." } };
      }

      const grantReason = `admin_grant_coins_${idempotencyKey}`;
      const ledgerId = `ledger_${randomUUID()}`;

      await tx.insert(ledgerEntries).values({
        id: ledgerId,
        userId: targetUserId,
        currency: "COINS",
        amount: Math.floor(amount),
        reason: grantReason,
      }).onConflictDoNothing();

      const auditLogId = `audit_${randomUUID()}`;
      await tx.insert(adminAuditLogs).values({
        id: auditLogId,
        adminUserId,
        action: "ADMIN_GRANT_COINS",
        targetType: "user",
        targetId: targetUserId,
        amount: Math.floor(amount),
        currency: "COINS",
        reason,
        idempotencyKey,
      });

      const balances = await getBalances(targetUserId, tx);
      return { status: 200, body: { success: true, ledgerId, auditLogId, balances } };
    });

    res.status(result.status).json(result.body);
  } catch (err: any) {
    logger.error("[admin] Grant coins error:", err);
    res.status(500).json({ error: "Failed to grant coins due to an internal error." });
  }
});

// Reset a single user's COINS balance up to SIGNUP_COIN_GRANT (1,000 COINS).
// Users already at >= 1,000 COINS are left untouched.
adminRouter.post("/wallet/reset-coins", requirePermission("WALLET_GRANT_COINS"), async (req, res) => {
  const adminUserId = req.userId!;
  const { targetUserId, reason, idempotencyKey } = req.body ?? {};

  if (typeof targetUserId !== "string" || targetUserId.trim().length === 0) {
    res.status(400).json({ error: "Target user ID is required." });
    return;
  }
  if (typeof reason !== "string" || reason.trim().length === 0) {
    res.status(400).json({ error: "An explicit reason is required." });
    return;
  }
  if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0 || idempotencyKey.trim().length > 96) {
    res.status(400).json({ error: "A valid idempotencyKey (1-96 chars) is required." });
    return;
  }

  const trimmedTargetId = targetUserId.trim();
  const trimmedReason = reason.trim();
  const trimmedKey = idempotencyKey.trim();

  try {
    const result = await db.transaction(async (tx) => {
      const existingAudit = await tx.query.adminAuditLogs.findFirst({
        where: eq(adminAuditLogs.idempotencyKey, trimmedKey),
      });
      if (existingAudit) {
        const balances = await getBalances(trimmedTargetId, tx);
        const details = (existingAudit.details ?? {}) as Record<string, unknown>;
        return {
          status: 200,
          body: {
            success: true,
            duplicate: true,
            idempotencyKey: trimmedKey,
            auditLogId: existingAudit.id,
            target: SIGNUP_COIN_GRANT,
            previousCoins: typeof details.previousCoins === "number" ? details.previousCoins : balances.coins,
            topUp: typeof details.topUp === "number" ? details.topUp : 0,
            newCoins: balances.coins,
            toppedUp: Boolean(details.toppedUp),
            balances,
          },
        };
      }

      await lockWalletUsers(tx, [trimmedTargetId]);

      const targetUser = await tx.query.users.findFirst({ where: eq(users.id, trimmedTargetId) });
      if (!targetUser) {
        return { status: 404, body: { error: "Target user not found." } };
      }

      const balancesBefore = await getBalances(trimmedTargetId, tx);
      const topUp = balancesBefore.coins < SIGNUP_COIN_GRANT ? SIGNUP_COIN_GRANT - balancesBefore.coins : 0;
      let ledgerId: string | null = null;

      if (topUp > 0) {
        ledgerId = `ledger_${randomUUID()}`;
        await tx
          .insert(ledgerEntries)
          .values({
            id: ledgerId,
            userId: trimmedTargetId,
            currency: "COINS",
            amount: topUp,
            reason: `admin_coin_reset:${trimmedKey}`,
          })
          .onConflictDoNothing();
      }

      const balancesAfter = await getBalances(trimmedTargetId, tx);
      const auditLogId = `audit_${randomUUID()}`;
      await tx.insert(adminAuditLogs).values({
        id: auditLogId,
        adminUserId,
        action: "ADMIN_RESET_COINS",
        targetType: "user",
        targetId: trimmedTargetId,
        amount: topUp,
        currency: "COINS",
        reason: trimmedReason,
        idempotencyKey: trimmedKey,
        details: {
          target: SIGNUP_COIN_GRANT,
          previousCoins: balancesBefore.coins,
          topUp,
          newCoins: balancesAfter.coins,
          toppedUp: topUp > 0,
        },
      });

      return {
        status: 200,
        body: {
          success: true,
          ledgerId,
          auditLogId,
          target: SIGNUP_COIN_GRANT,
          previousCoins: balancesBefore.coins,
          topUp,
          newCoins: balancesAfter.coins,
          toppedUp: topUp > 0,
          balances: balancesAfter,
        },
      };
    });

    res.status(result.status).json(result.body);
  } catch (err: any) {
    logger.error("[admin] Reset user coins error:", err);
    res.status(500).json({ error: "Failed to reset user coins due to an internal error." });
  }
});

// Reset all users with < 1,000 COINS up to exactly 1,000 COINS.
// Users already at >= 1,000 COINS are left untouched.
adminRouter.post("/wallet/reset-coins-all", requirePermission("WALLET_GRANT_COINS"), async (req, res) => {
  const adminUserId = req.userId!;
  const { reason, idempotencyKey } = req.body ?? {};

  if (typeof reason !== "string" || reason.trim().length === 0) {
    res.status(400).json({ error: "An explicit reason is required." });
    return;
  }
  if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0 || idempotencyKey.trim().length > 96) {
    res.status(400).json({ error: "A valid idempotencyKey (1-96 chars) is required." });
    return;
  }

  const trimmedReason = reason.trim();
  const trimmedKey = idempotencyKey.trim();

  try {
    const result = await db.transaction(async (tx) => {
      const existingAudit = await tx.query.adminAuditLogs.findFirst({
        where: eq(adminAuditLogs.idempotencyKey, trimmedKey),
      });
      if (existingAudit) {
        const details = (existingAudit.details ?? {}) as Record<string, unknown>;
        return {
          status: 200,
          body: {
            success: true,
            duplicate: true,
            idempotencyKey: trimmedKey,
            auditLogId: existingAudit.id,
            target: SIGNUP_COIN_GRANT,
            totalUsersScanned: Number(details.totalUsersScanned ?? 0),
            usersToppedUp: Number(details.usersToppedUp ?? 0),
            usersUntouched: Number(details.usersUntouched ?? 0),
            totalCoinsGranted: Number(details.totalCoinsGranted ?? 0),
          },
        };
      }

      const allUserRows = await tx.execute<{ id: string }>(
        sql`SELECT id FROM users WHERE id <> 'platform_rake_account' ORDER BY id`,
      );
      const allUserIds = allUserRows.rows.map((r) => r.id);
      if (allUserIds.length > 0) {
        await lockWalletUsers(tx, allUserIds);
      }

      const balanceRows = await tx.execute<{ id: string; coins: number }>(sql`
        SELECT u.id, COALESCE(SUM(le.amount), 0)::int AS coins
        FROM users u
        LEFT JOIN ledger_entries le ON le.user_id = u.id AND le.currency = 'COINS'
        WHERE u.id <> 'platform_rake_account'
        GROUP BY u.id
        ORDER BY u.id
      `);

      const ledgerReason = `admin_coin_reset:${trimmedKey}`;
      const inserts: Array<{ id: string; userId: string; currency: string; amount: number; reason: string }> = [];
      let totalCoinsGranted = 0;

      for (const row of balanceRows.rows) {
        const currentCoins = Number(row.coins);
        if (currentCoins < SIGNUP_COIN_GRANT) {
          const topUp = SIGNUP_COIN_GRANT - currentCoins;
          totalCoinsGranted += topUp;
          inserts.push({
            id: `ledger_${randomUUID()}`,
            userId: row.id,
            currency: "COINS",
            amount: topUp,
            reason: ledgerReason,
          });
        }
      }

      if (inserts.length > 0) {
        await tx.insert(ledgerEntries).values(inserts).onConflictDoNothing();
      }

      const totalUsersScanned = balanceRows.rows.length;
      const usersToppedUp = inserts.length;
      const usersUntouched = totalUsersScanned - usersToppedUp;
      const auditLogId = `audit_${randomUUID()}`;

      await tx.insert(adminAuditLogs).values({
        id: auditLogId,
        adminUserId,
        action: "ADMIN_RESET_COINS_ALL",
        targetType: "system",
        targetId: "all_users",
        amount: totalCoinsGranted,
        currency: "COINS",
        reason: trimmedReason,
        idempotencyKey: trimmedKey,
        details: {
          target: SIGNUP_COIN_GRANT,
          totalUsersScanned,
          usersToppedUp,
          usersUntouched,
          totalCoinsGranted,
        },
      });

      return {
        status: 200,
        body: {
          success: true,
          auditLogId,
          target: SIGNUP_COIN_GRANT,
          totalUsersScanned,
          usersToppedUp,
          usersUntouched,
          totalCoinsGranted,
        },
      };
    });

    res.status(result.status).json(result.body);
  } catch (err: any) {
    logger.error("[admin] Global coin reset error:", err);
    res.status(500).json({ error: "Failed to run global coin reset due to an internal error." });
  }
});

adminRouter.get("/live", requirePermission("ADMIN_VIEW_AUDIT"), (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildLiveMonitorSnapshot());
});

adminRouter.get("/operations", requirePermission("ADMIN_VIEW_AUDIT"), async (_req, res) => {
  const checkedAt = new Date().toISOString();
  const results = await Promise.allSettled([
    db.execute(sql`select 1 as healthy`),
    db.execute(sql`select status, count(*)::int as count from competition_instances group by status`),
    db.execute(sql`select status, count(*)::int as count from competition_authority_sessions group by status`),
    sandboxAccountingAdapter.getSandboxAccountingSummary(),
    readMigrationIdentity(pool),
    pool.query(`SELECT
      (SELECT count(*)::int FROM commercial_transactions) AS transaction_count,
      (SELECT count(*)::int FROM commercial_operations WHERE kind IN ('DEPOSIT','WITHDRAWAL')
        AND status IN ('REQUESTED','EXTERNAL_PENDING','RESERVED','SUBMITTING','SUBMISSION_UNCERTAIN','PROCESSING')) AS pending_count,
      (SELECT count(*)::int FROM commercial_risk_cases WHERE status IN ('OPEN','IN_REVIEW','RESTRICTED')) AS review_count,
      (SELECT count(*)::int FROM commercial_provider_events WHERE status IN ('MISMATCH','UNMATCHED','OUT_OF_ORDER')) AS provider_anomaly_count,
      (SELECT COALESCE(sum(amount_minor),0)::text FROM commercial_postings) AS total_minor,
      (SELECT count(*)::int FROM (SELECT transaction_id FROM commercial_postings GROUP BY transaction_id HAVING sum(amount_minor)<>0 OR count(*)<2) bad) AS unbalanced_count`),
  ]);
  const value = <T,>(index: number): T | null => results[index].status === 'fulfilled' ? (results[index] as PromiseFulfilledResult<T>).value : null;
  const databaseOk = value<any>(0) !== null;
  const instanceRows = value<any>(1)?.rows ?? [];
  const authorityRows = value<any>(2)?.rows ?? [];
  const accounting = value<any>(3);
  const migrations = value<Awaited<ReturnType<typeof readMigrationIdentity>>>(4);
  const commercialFinance = value<any>(5)?.rows?.[0] ?? null;
  const counts = (rows: any[]) => Object.fromEntries(rows.map(row => [String(row.status), Number(row.count)]));
  const region = typeof process.env.DATABASE_REGION === 'string' && /^[a-zA-Z0-9-]{2,32}$/.test(process.env.DATABASE_REGION)
    ? process.env.DATABASE_REGION
    : null;
  const telemetry = getOperationsTelemetry();
  res.json({
    checkedAt,
    backend: { healthy: true, environment: getAppEnvironment(), runtimeMode: getRuntimeMode(), uptimeSeconds: Math.floor(process.uptime()), revision: getBuildRevision() },
    database: { healthy: databaseOk, region, identity: getDeploymentIdentity().database, migrations },
    frontend: { revision: typeof _req.query.frontendRevision === 'string' && /^[a-f0-9]{40}$/i.test(_req.query.frontendRevision) ? _req.query.frontendRevision.toLowerCase() : null, source: 'client-reported; verify against the provider deployment' },
    commercial: getCommercialSafety(),
    commercialFinance: commercialFinance ? {
      mode: 'MOCK_CANDIDATE_ONLY', transactionCount: Number(commercialFinance.transaction_count),
      pendingCount: Number(commercialFinance.pending_count), reviewCount: Number(commercialFinance.review_count),
      providerAnomalyCount: Number(commercialFinance.provider_anomaly_count),
      ledgerBalanced: commercialFinance.total_minor === '0' && Number(commercialFinance.unbalanced_count) === 0,
    } : null,
    competitions: { instances: counts(instanceRows), activeCount: Number(counts(instanceRows).ACTIVE ?? 0) },
    authority: { sessions: counts(authorityRows), activeSessionCount: Number(counts(authorityRows).ACTIVE ?? 0), recentAdmissions: telemetry.admissions.slice(0, 12), recentReconnects: telemetry.reconnects.slice(0, 12), recentErrors: telemetry.authorityErrors.slice(0, 12), telemetryLifetime: 'Current server process only; cleared on restart.' },
    accounting: accounting ? { discrepancyMinor: accounting.discrepancyMinor, reconciled: accounting.systemReconciled } : null,
    databaseRegionStatus: region ? 'configured' : 'not configured',
    sourceErrors: [...results.map((result, index) => result.status === 'rejected' ? ['database','competition counts','authority counts','accounting reconciliation','migration metadata','commercial candidate accounting'][index] : null).filter(Boolean), ...(migrations?.status !== 'match' ? ['migration identity'] : [])],
  });
});
// Reverse Ledger Entry (Compensating Transaction)
adminRouter.post("/wallet/reverse", requirePermission("WALLET_REVERSE_TRANSACTION"), async (req, res) => {
  const adminUserId = req.userId!;
  const { originalLedgerId, reason, idempotencyKey } = req.body ?? {};

  if (typeof originalLedgerId !== "string" || originalLedgerId.length === 0) {
    res.status(400).json({ error: "Original ledger ID is required." });
    return;
  }
  if (typeof reason !== "string" || reason.trim().length === 0) {
    res.status(400).json({ error: "An explicit reason is required for transaction reversal." });
    return;
  }
  if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0) {
    res.status(400).json({ error: "An idempotencyKey is required." });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      const existingAudit = await tx.query.adminAuditLogs.findFirst({ where: eq(adminAuditLogs.idempotencyKey, idempotencyKey) });
      if (existingAudit) {
        return { status: 200, body: { success: true, idempotencyKey, note: "Duplicate reversal handled idempotently." } };
      }

      // Check if original entry has already been reversed under any idempotencyKey
      const existingReversal = await tx.query.adminAuditLogs.findFirst({
        where: and(
          eq(adminAuditLogs.action, "ADMIN_REVERSE_LEDGER_ENTRY"),
          eq(adminAuditLogs.targetId, originalLedgerId),
        ),
      });
      if (existingReversal) {
        return { status: 409, body: { error: "Original ledger entry has already been reversed." } };
      }

      const originalEntry = await tx.query.ledgerEntries.findFirst({ where: eq(ledgerEntries.id, originalLedgerId) });
      if (!originalEntry) {
        return { status: 404, body: { error: "Original ledger entry not found." } };
      }

      const reversalReason = `admin_reversal_${originalLedgerId}_${idempotencyKey}`;
      const reversalId = `ledger_${randomUUID()}`;

      // Insert compensating inverse amount
      await tx.insert(ledgerEntries).values({
        id: reversalId,
        userId: originalEntry.userId,
        currency: originalEntry.currency,
        amount: -originalEntry.amount,
        reason: reversalReason,
      }).onConflictDoNothing();

      const auditLogId = `audit_${randomUUID()}`;
      await tx.insert(adminAuditLogs).values({
        id: auditLogId,
        adminUserId,
        action: "ADMIN_REVERSE_LEDGER_ENTRY",
        targetType: "ledger",
        targetId: originalLedgerId,
        amount: -originalEntry.amount,
        currency: originalEntry.currency,
        reason,
        idempotencyKey,
        details: { reversedUserId: originalEntry.userId, originalAmount: originalEntry.amount },
      });

      return { status: 200, body: { success: true, reversalId, auditLogId } };
    });

    res.status(result.status).json(result.body);
  } catch (err: any) {
    logger.error("[admin] Reverse ledger entry error:", err);
    res.status(500).json({ error: "Failed to reverse ledger entry due to an internal error." });
  }
});

// ---------------------------------------------------------------------------
// 5. Audit Log Explorer
// ---------------------------------------------------------------------------
adminRouter.get("/audit-logs", requirePermission("ADMIN_VIEW_AUDIT"), async (req, res) => {
  const action = typeof req.query.action === "string" ? req.query.action.trim() : "";
  const targetType = typeof req.query.targetType === "string" ? req.query.targetType.trim() : "";
  const targetId = typeof req.query.targetId === "string" ? req.query.targetId.trim() : "";
  const adminUserId = typeof req.query.adminUserId === "string" ? req.query.adminUserId.trim() : "";
  const page = Math.max(1, Number(req.query.page ?? 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 20)));
  const offset = (page - 1) * limit;

  const conditions = [];
  if (action.length > 0) conditions.push(eq(adminAuditLogs.action, action));
  if (targetType.length > 0) conditions.push(eq(adminAuditLogs.targetType, targetType));
  if (targetId.length > 0) conditions.push(eq(adminAuditLogs.targetId, targetId));
  if (adminUserId.length > 0) conditions.push(eq(adminAuditLogs.adminUserId, adminUserId));

  const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

  const logs = await db.query.adminAuditLogs.findMany({
    where: whereCondition,
    limit,
    offset,
    orderBy: [desc(adminAuditLogs.createdAt)],
  });

  const [totalRes] = await db.select({ value: count() }).from(adminAuditLogs).where(whereCondition);

  res.json({
    auditLogs: logs,
    pagination: { page, limit, total: totalRes?.value ?? 0 },
  });
});

// ---------------------------------------------------------------------------
// 6. Per-Game Funnel & Weekly Review Analytics (ADMIN+ only)
// ---------------------------------------------------------------------------
// The report contains platform-wide aggregates only. Share concurrent work
// behind the permission gate, never cache completed reports or failures.
const reports = new Map<AnalyticsTimeRange, ReturnType<typeof getAdminFunnelAnalytics>>();
function loadReport(range: AnalyticsTimeRange) {
  const pending = reports.get(range);
  if (pending) return pending;
  const next = getAdminFunnelAnalytics(range).finally(() => reports.delete(range));
  reports.set(range, next);
  return next;
}

adminRouter.get("/analytics", requirePermission("ANALYTICS_VIEW"), async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const rawRange = req.query.range;
  let range: AnalyticsTimeRange = "30d";
  if (rawRange !== undefined) {
    if (!isValidAnalyticsTimeRange(rawRange)) {
      res.status(400).json({ error: "Invalid range parameter. Expected '7d', '30d', or 'since_launch'." });
      return;
    }
    range = rawRange;
  }

  try {
    const report = await loadReport(range);
    res.json({ ...report, activity: activitySnapshot(pool) });
  } catch (err) {
    logger.error("[admin] Analytics query failed:", err);
    res.status(500).json({ error: "Failed to load funnel analytics." });
  }
});
