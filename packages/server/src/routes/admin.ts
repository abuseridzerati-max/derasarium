import { logger } from '../utils/safeLogger';
import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { and, count, desc, eq, gte, ilike, lte, notInArray, or, sql } from "drizzle-orm";
import { requireOwnerAdmin } from "../auth/middleware";
import { canManageAdminAccount, hasPermission, isStaffAdmin, requirePermission, type AdminPermission } from "../auth/permissions";
import { credentialVersion, signAdminProof, verifyAdminProof } from "../auth/jwt";
import { disconnectUserSessions, revokeAllUserSessions, sessionIsRevoked } from "../auth/session";
import { ACCESS_EVENT, ACCESS_INTERNAL, isReservedAccessKey, lockAccessUsers } from "../auth/adminSecurity";
import { adminAccessRouter, adminSignInRouter, revokePlayerSessions } from "./adminAccess";
import { intelligenceRouter } from "../analytics/intelligence";
import { commandRouter } from "./command";
import { db, pool } from "../db/client";
import { sandboxAccountingAdapter } from "../accounting/sandboxAdapter";
import { adminAuditLogs, ledgerEntries, matchesHistory, matchSettlements, users } from "../db/schema";
import { SIGNUP_COIN_GRANT, isValidAnalyticsTimeRange, type AnalyticsTimeRange } from "@derasarium/shared";
import { activitySnapshot } from "../analytics/activity";
import { getAdminFunnelAnalytics } from "../analytics/analyticsService";
import { getBalances, lockWalletUsers } from "../wallet/ledger";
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

export const adminRouter = Router();

adminRouter.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  next();
});
adminRouter.use(adminLimiter);
adminRouter.use(adminSignInRouter);
adminRouter.use(requireOwnerAdmin);
adminRouter.use((req, res, next) => {
  if (isReservedAccessKey(req.body?.idempotencyKey)) {
    res.status(400).json({ error: "Invalid idempotency key." });
    return;
  }
  next();
});

adminRouter.use("/access", adminAccessRouter);
adminRouter.use("/intelligence", intelligenceRouter);
adminRouter.use("/command", commandRouter);
adminRouter.use("/competitions", competitionAdminRouter);
adminRouter.use("/support", adminSupportRouter);
adminRouter.use("/partners", adminPartnersRouter);

adminRouter.get("/me", async (req, res) => {
  const user = req.sessionUser!;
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
    environment: getAppEnvironment(),
  });
});

const publicAuditLog = notInArray(adminAuditLogs.targetType, [ACCESS_INTERNAL, ACCESS_EVENT]);

adminRouter.get("/dashboard", requirePermission("ADMIN_VIEW_AUDIT"), requirePermission("WALLET_VIEW"), async (_req, res) => {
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
    where: publicAuditLog,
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
  const canViewWallet = hasPermission(req.sessionUser!.role, "WALLET_VIEW");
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

  if (canViewWallet && listedIds.length > 0) {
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
    balances: canViewWallet ? (ledgerMap.get(u.id) ?? { coins: 0 }) : null,
    sandboxBalances: canViewWallet ? (sandboxMap.get(u.id) ?? { availableMinor: 0, reservedMinor: 0 }) : null,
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

  const canViewWallet = hasPermission(req.sessionUser!.role, "WALLET_VIEW");
  const [coinsRes] = canViewWallet
    ? await db.select({ value: sql<number>`coalesce(sum(amount), 0)::int` }).from(ledgerEntries)
      .where(and(eq(ledgerEntries.userId, targetId), eq(ledgerEntries.currency, "COINS")))
    : [];
  const sandboxBalances = canViewWallet ? await sandboxAccountingAdapter.getUserBalance(targetId) : null;

  const recentMatches = await db.query.matchesHistory.findMany({
    where: or(eq(matchesHistory.player1Id, targetId), eq(matchesHistory.player2Id, targetId)),
    columns: {
      seed: false,
      inputLogP1: false,
      inputLogP2: false,
    },
    limit: 10,
    orderBy: [desc(matchesHistory.createdAt)],
  });

  const recentLedger = canViewWallet ? await db.query.ledgerEntries.findMany({
    where: and(eq(ledgerEntries.userId, targetId), eq(ledgerEntries.currency, "COINS")),
    limit: 15,
    orderBy: [desc(ledgerEntries.createdAt)],
  }) : [];

  const userAuditLogs = await db.query.adminAuditLogs.findMany({
    where: and(eq(adminAuditLogs.targetId, targetId), publicAuditLog),
    limit: 10,
    orderBy: [desc(adminAuditLogs.createdAt)],
  });

  const recentSandboxLedger = canViewWallet
    ? await sandboxAccountingAdapter.listSandboxLedgerEntries({ userId: targetId, page: 1, limit: 25 }) : null;
  const recentCompetitions = (await db.execute(sql`SELECT
      i.id AS "instanceId", i.currency, i.game_id AS "gameId", t.title AS "templateTitle", i.status AS "instanceStatus",
      p.status AS "participantStatus", CASE WHEN ${canViewWallet} THEN p.entry_fee_minor END AS "entryFeeMinor", p.score, p.rank,
      CASE WHEN ${canViewWallet} THEN p.prize_won_minor END AS "prizeWonMinor", p.registered_at AS "registeredAt", i.settled_at AS "settledAt"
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
      balances: canViewWallet ? { coins: coinsRes?.value ?? 0 } : null,
      sandboxBalances,
    },
    recentMatches: recentMatches.map((match) => visibleMatch(match)),
    recentLedger,
    userAuditLogs: canViewWallet ? userAuditLogs : userAuditLogs.filter((event) => event.currency === null),
    recentSandboxLedger: recentSandboxLedger?.entries ?? [],
    recentCompetitions,
  });
});

// Account changes serialize with enrollment, reauthentication, and other staff actions.
type AccountAction = "suspend" | "ban" | "unban" | "role";
const accountActions: Record<AccountAction, { permission: AdminPermission; audit: string }> = {
  suspend: { permission: "USERS_SUSPEND", audit: "ADMIN_SUSPEND_USER" },
  ban: { permission: "USERS_BAN", audit: "ADMIN_BAN_USER" },
  unban: { permission: "USERS_UNBAN", audit: "ADMIN_UNBAN_USER" },
  role: { permission: "ADMIN_MANAGE_ADMINS", audit: "ADMIN_UPDATE_USER_ROLE" },
};

for (const [action, policy] of Object.entries(accountActions)) {
  adminRouter.post("/users/:id/" + action, requirePermission(policy.permission), async (req, res) => {
    const session = req.sessionPayload!;
    const targetId = String(req.params.id);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    const role = req.body?.role;
    if (!reason || reason.length > 500) {
      res.status(400).json({ error: "An explicit reason of up to 500 characters is required." });
      return;
    }
    if (action === "role" && !["OWNER", "SUPER_ADMIN", "ADMIN", "MODERATOR", "SUPPORT", "user"].includes(role)) {
      res.status(400).json({ error: "Invalid role specified." });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const locked = await lockAccessUsers(tx, session.sub, targetId);
      const actor = locked.get(session.sub);
      const target = locked.get(targetId);
      if (!actor || actor.status !== "active" || !hasPermission(actor.role, policy.permission) ||
        credentialVersion(actor.passwordHash) !== session.credentialVersion || await sessionIsRevoked(session, tx)) {
        return { status: 403, body: { error: "Administrative permission required." } };
      }
      if (!target) return { status: 404, body: { error: "Target user not found." } };
      if (!canManageAdminAccount(actor.role, target.role)) {
        return { status: 403, body: { error: "This account is protected from the requested change." } };
      }
      if (action === "role" &&
        !((role === "OWNER" && actor.role === "OWNER" && target.status === "active") || canManageAdminAccount(actor.role, role))) {
        return { status: 403, body: { error: "This role cannot be assigned." } };
      }

      const status = action === "suspend" ? "suspended" : action === "ban" ? "banned" : "active";
      const patch = action === "role" ? { role } : { status, statusReason: status === "active" ? null : reason };
      await tx.update(users).set(patch).where(eq(users.id, targetId));
      if (action !== "unban") {
        await revokeAllUserSessions(tx, targetId, "user");
        if (isStaffAdmin(target.role) || (action === "role" && isStaffAdmin(role))) await revokeAllUserSessions(tx, targetId, "admin");
      }
      const auditLogId = "audit_" + randomUUID();
      await tx.insert(adminAuditLogs).values({
        id: auditLogId, adminUserId: actor.id, action: policy.audit, targetType: "user", targetId, reason,
        details: action === "role" ? { previousRole: target.role, newRole: role } : undefined,
      });
      return { status: 200, body: { success: true, ...(action === "role" ? { role } : { status }), auditLogId } };
    });

    if (result.status === 200 && action !== "unban") disconnectUserSessions(targetId);
    res.status(result.status).json(result.body);
  });
}

adminRouter.post("/users/:id/sessions/revoke-all", requirePermission("USERS_SUSPEND"), revokePlayerSessions);

function visibleMatch<T extends { status: string; scoreP1: number; scoreP2: number }>(match: T) {
  if (["COMPLETED", "VOIDED", "CANCELLED", "ABANDONED", "DISCONNECTED", "FORFEITED", "DRAW", "ABORTED"].includes(match.status)) return match;
  return { ...match, scoreP1: null, scoreP2: null };
}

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
      seed: false,
      inputLogP1: false,
      inputLogP2: false,
    },
    limit,
    offset,
    orderBy: [desc(matchesHistory.createdAt)],
  });

  const [totalRes] = await db.select({ value: count() }).from(matchesHistory).where(whereCondition);

  res.json({
    matches: matches.map(visibleMatch),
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
      seed: false,
      inputLogP1: false,
      inputLogP2: false,
    },
  });
  if (!match) {
    res.status(404).json({ error: "Match not found in history." });
    return;
  }

  const canViewWallet = hasPermission(req.sessionUser!.role, "WALLET_VIEW");
  const settlement = canViewWallet
    ? await db.query.matchSettlements.findFirst({ where: eq(matchSettlements.matchId, matchId) }) : null;

  const relatedLedger = canViewWallet ? await db.query.ledgerEntries.findMany({
    where: ilike(ledgerEntries.reason, `%${matchId}%`),
    limit: 100,
  }) : [];

  const relatedAuditLogs = await db.query.adminAuditLogs.findMany({
    where: and(eq(adminAuditLogs.targetId, matchId), publicAuditLog),
  });

  res.json({
    match: visibleMatch(match),
    settlement: settlement ?? null,
    relatedLedger,
    relatedAuditLogs: canViewWallet ? relatedAuditLogs : relatedAuditLogs.filter((event) => event.currency === null),
  });
});

// A database-only void can race the authoritative resolver and strand both clients.
// Reject old clients before any settlement, refund or state change.
adminRouter.post("/matches/:id/void", requirePermission("MATCHES_VOID"), (_req, res) => {
  res.status(409).json({ error: "Direct match voiding is unavailable. The authoritative match service handles cancellations and refunds." });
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
  if (currency && currency !== "COINS") { res.status(400).json({error:"Use the separate sandbox accounting ledger."}); return; }
  conditions.push(eq(ledgerEntries.currency, "COINS"));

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
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0 || amount > 100_000) {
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

type ResetBalanceRow = { id: string; coins: number };
const coinResetBalances = sql`
  SELECT u.id, COALESCE(SUM(le.amount), 0)::int AS coins
  FROM users u
  LEFT JOIN ledger_entries le ON le.user_id = u.id AND le.currency = 'COINS'
  WHERE u.id <> 'platform_rake_account'
  GROUP BY u.id
  ORDER BY u.id
`;

function calculateCoinResetImpact(rows: ResetBalanceRow[]) {
  const affected = rows.filter((row) => row.coins < SIGNUP_COIN_GRANT)
    .map((row) => ({ id: row.id, amount: SIGNUP_COIN_GRANT - row.coins }));
  return {
    target: SIGNUP_COIN_GRANT,
    totalUsersScanned: rows.length,
    usersToppedUp: affected.length,
    usersUntouched: rows.length - affected.length,
    totalCoinsGranted: affected.reduce((total, row) => total + row.amount, 0),
    fingerprint: createHash("sha256").update(JSON.stringify([rows.length, affected])).digest("hex"),
    affected,
  };
}

const requireBulkWalletPermissions = [
  requirePermission("ADMIN_MANAGE_ADMINS"), requirePermission("WALLET_GRANT_COINS"),
];

adminRouter.get("/wallet/reset-coins-all/preview", ...requireBulkWalletPermissions, async (req, res) => {
  const balances = await db.execute<ResetBalanceRow>(coinResetBalances);
  const { fingerprint, affected: _affected, ...impact } = calculateCoinResetImpact(balances.rows);
  const previewToken = signAdminProof("coin-reset-preview", {
    sub: req.userId, sessionId: req.sessionPayload!.jti, fingerprint,
  });
  res.json({ ...impact, previewToken });
});

// Reset all users with < 1,000 COINS up to exactly 1,000 COINS.
// Users already at >= 1,000 COINS are left untouched.
adminRouter.post("/wallet/reset-coins-all", ...requireBulkWalletPermissions, async (req, res) => {
  const adminUserId = req.userId!;
  const { reason, idempotencyKey, confirm, previewToken } = req.body ?? {};

  if (confirm !== true) {
    res.status(400).json({ error: "Review the impact and explicitly confirm the global COINS reset." });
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

  const trimmedReason = reason.trim();
  const trimmedKey = idempotencyKey.trim();

  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"admin-reset-coins-all"}))`);
      const existingAudit = await tx.query.adminAuditLogs.findFirst({
        where: eq(adminAuditLogs.idempotencyKey, trimmedKey),
      });
      if (existingAudit) {
        if (existingAudit.action !== "ADMIN_RESET_COINS_ALL" || existingAudit.adminUserId !== adminUserId) {
          return { status: 409, body: { error: "This idempotency key is already in use." } };
        }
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

      const preview = verifyAdminProof(previewToken, "coin-reset-preview");
      if (!preview || preview.sub !== adminUserId || preview.sessionId !== req.sessionPayload!.jti) {
        return { status: 409, body: { error: "The impact preview has expired. Review a new preview." } };
      }
      const balanceRows = await tx.execute<ResetBalanceRow>(coinResetBalances);
      const impact = calculateCoinResetImpact(balanceRows.rows);
      if (impact.fingerprint !== preview.fingerprint) {
        return { status: 409, body: { error: "Balances changed. Review a new impact preview." } };
      }

      const ledgerReason = `admin_coin_reset:${trimmedKey}`;
      const inserts = impact.affected.map((entry) => ({
        id: "ledger_" + randomUUID(), userId: entry.id, currency: "COINS", amount: entry.amount, reason: ledgerReason,
      }));
      if (inserts.length > 0) await tx.insert(ledgerEntries).values(inserts);
      const { totalUsersScanned, usersToppedUp, usersUntouched, totalCoinsGranted } = impact;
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

adminRouter.get("/operations", requirePermission("ADMIN_VIEW_AUDIT"), requirePermission("WALLET_VIEW"), async (_req, res) => {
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
      const originalEntry = await tx.query.ledgerEntries.findFirst({ where: eq(ledgerEntries.id, originalLedgerId) });
      if (!originalEntry) {
        return { status: 404, body: { error: "Original ledger entry not found." } };
      }

      if (originalEntry.currency !== 'COINS' || !/^(admin_grant_coins_|admin_coin_reset:)/.test(originalEntry.reason) || originalEntry.amount <= 0) {
        return { status: 409, body: { error: "Only administrative Coin credits can be reversed here." } };
      }
      await lockWalletUsers(tx, [originalEntry.userId]);
      const existingAudit = await tx.query.adminAuditLogs.findFirst({ where: eq(adminAuditLogs.idempotencyKey, idempotencyKey) });
      if (existingAudit && (existingAudit.action !== 'ADMIN_REVERSE_LEDGER_ENTRY' || existingAudit.targetId !== originalLedgerId)) {
        return { status: 409, body: { error: 'This key was already used for another action.' } };
      }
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

      if ((await getBalances(originalEntry.userId, tx)).coins < originalEntry.amount) {
        return { status: 409, body: { error: "Reversal would overdraw the Coin balance." } };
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
      });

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

  const conditions = [publicAuditLog];
  if (!hasPermission(req.sessionUser!.role, 'WALLET_VIEW')) {
    conditions.push(sql`${adminAuditLogs.currency} IS NULL AND ${adminAuditLogs.amount} IS NULL`);
  }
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
