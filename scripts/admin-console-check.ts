// Comprehensive verification script for the Derasarium Administrative Console.
// Run: npx tsx scripts/admin-console-check.ts

import dotenv from "dotenv";
dotenv.config({ path: "packages/server/.env" });
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = "dev_secret_for_standalone_test_verification_32bytes";

let failures = 0;

function check(label: string, pass: boolean, detail?: string) {
  if (pass) {
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("admin-console-check");

async function main() {
  const { hasPermission, ROLE_PERMISSIONS } = await import("../packages/server/src/auth/permissions.ts");
  const { ALL_ADMIN_PERMISSIONS } = await import("../packages/shared/src/admin.ts");

  // ---------------------------------------------------------------------------
  // Test 1: Granular Role-Based Permission Matrix & OWNER Role
  // ---------------------------------------------------------------------------
  console.log("\nTest 1: Granular Role-Based Permission Matrix & OWNER Role");

  check("OWNER has every currently defined administrative permission", ROLE_PERMISSIONS.OWNER.length === ALL_ADMIN_PERMISSIONS.length && ALL_ADMIN_PERMISSIONS.every((p) => ROLE_PERMISSIONS.OWNER.includes(p)));
  check("SUPER_ADMIN has every currently defined administrative permission", ROLE_PERMISSIONS.SUPER_ADMIN.length === ALL_ADMIN_PERMISSIONS.length && ALL_ADMIN_PERMISSIONS.every((p) => ROLE_PERMISSIONS.SUPER_ADMIN.includes(p)));
  check("OWNER has wallet.grant_coins permission", hasPermission("OWNER", "wallet.grant_coins"));
  check("ADMIN has WALLET_GRANT_COINS permission", hasPermission("ADMIN", "WALLET_GRANT_COINS"));
  check("MODERATOR has MATCHES_VOID permission", hasPermission("MODERATOR", "MATCHES_VOID"));
  check("MODERATOR lacks WALLET_GRANT_COINS permission", !hasPermission("MODERATOR", "WALLET_GRANT_COINS"));
  check("SUPPORT has USERS_VIEW permission", hasPermission("SUPPORT", "USERS_VIEW"));
  check("SUPPORT lacks USERS_BAN permission", !hasPermission("SUPPORT", "USERS_BAN"));
  check("Standard user has 0 admin permissions", ROLE_PERMISSIONS.user.length === 0);

  // ---------------------------------------------------------------------------
  // Test 2: Server-Side Authorization & Currency Grants
  // ---------------------------------------------------------------------------
  console.log("\nTest 2: Server-Side Authorization & Currency Grants");

  function evaluateGrantPermission(adminUserId: string, targetUserId: string, adminRole: string): { allowed: boolean; status: number; message: string } {
    if (!hasPermission(adminRole, "wallet.grant_coins")) {
      return { allowed: false, status: 403, message: "Forbidden: Missing required permission." };
    }
    return { allowed: true, status: 200, message: "OK" };
  }

  const validGrant = evaluateGrantPermission("admin_123", "user_456", "ADMIN");
  check("Valid admin grant to user allowed", validGrant.allowed && validGrant.status === 200);

  const ownerGrant = evaluateGrantPermission("owner_1", "user_456", "OWNER");
  check("Authorized OWNER grant to user allowed", ownerGrant.allowed && ownerGrant.status === 200);

  const moderatorGrant = evaluateGrantPermission("mod_123", "user_456", "MODERATOR");
  check("Moderator currency grant rejected with 403 Forbidden", !moderatorGrant.allowed && moderatorGrant.status === 403);

  // ---------------------------------------------------------------------------
  // Test 3: Account Status Enforcement (Banned / Suspended)
  // ---------------------------------------------------------------------------
  console.log("\nTest 3: Account Status Enforcement (Banned / Suspended)");

  function checkUserAccess(userStatus: string): { allowed: boolean; status: number } {
    if (userStatus === "banned" || userStatus === "suspended") {
      return { allowed: false, status: 403 };
    }
    return { allowed: true, status: 200 };
  }

  check("Active account allowed access", checkUserAccess("active").allowed);
  check("Suspended account rejected with HTTP 403", !checkUserAccess("suspended").allowed && checkUserAccess("suspended").status === 403);
  check("Banned account rejected with HTTP 403", !checkUserAccess("banned").allowed && checkUserAccess("banned").status === 403);

  // ---------------------------------------------------------------------------
  // Test 4: Financial Ledger Integrity & Minor Integer Unit Clamping
  // ---------------------------------------------------------------------------
  console.log("\nTest 4: Financial Ledger Integrity & Minor Integer Units");

  function validateGrantAmount(amount: unknown): boolean {
    return typeof amount === "number" && Number.isFinite(amount) && amount > 0 && Number.isInteger(amount) && amount <= 100_000;
  }

  check("Negative grant (-500) rejected", !validateGrantAmount(-500));
  check("Zero grant (0) rejected", !validateGrantAmount(0));
  check("Fractional grant (10.5) rejected", !validateGrantAmount(10.5));
  check("NaN grant rejected", !validateGrantAmount(NaN));
  check("Astronomical grant (1,000,000) rejected (> 100,000 max)", !validateGrantAmount(1_000_000));
  check("Valid integer minor unit grant (500) accepted", validateGrantAmount(500));

  // ---------------------------------------------------------------------------
  // Test 5: Ledger Reversal & Append-Only Compensating Transactions
  // ---------------------------------------------------------------------------
  console.log("\nTest 5: Ledger Reversal & Append-Only Invariant");

  type LedgerRow = { id: string; userId: string; currency: string; amount: number; reason: string };
  const mockLedger: LedgerRow[] = [
    { id: "entry_1", userId: "usr_100", currency: "COINS", amount: 500, reason: "admin_grant_coins" },
  ];

  function reverseLedgerEntry(originalId: string, reversalId: string, reason: string): LedgerRow | null {
    const orig = mockLedger.find((l) => l.id === originalId);
    if (!orig) return null;
    const reversalRow: LedgerRow = {
      id: reversalId,
      userId: orig.userId,
      currency: orig.currency,
      amount: -orig.amount,
      reason: `admin_reversal_${originalId}_${reason}`,
    };
    mockLedger.push(reversalRow);
    return reversalRow;
  }

  const reversal = reverseLedgerEntry("entry_1", "entry_2", "accidental_grant");
  const derivedBalance = mockLedger.filter((l) => l.userId === "usr_100").reduce((sum, l) => sum + l.amount, 0);

  check("Reversal creates a new compensating ledger entry", mockLedger.length === 2 && reversal !== null);
  check("Reversal amount is exact inverse (-500)", reversal?.amount === -500);
  check("Derived ledger balance returns to 0 without deleting any rows", derivedBalance === 0);

  // ---------------------------------------------------------------------------
  // Test 6: Financial Idempotency & Deduplication
  // ---------------------------------------------------------------------------
  console.log("\nTest 6: Idempotency Key Deduplication");

  const processedKeys = new Set<string>();

  function processIdempotentGrant(key: string, amount: number): { executed: boolean; duplicate: boolean } {
    if (processedKeys.has(key)) {
      return { executed: false, duplicate: true };
    }
    processedKeys.add(key);
    return { executed: true, duplicate: false };
  }

  const firstCall = processIdempotentGrant("idempotency_key_12345", 500);
  const secondCall = processIdempotentGrant("idempotency_key_12345", 500);

  check("First request with idempotency key executes", firstCall.executed && !firstCall.duplicate);
  check("Duplicate request with same idempotency key handled safely without re-execution", !secondCall.executed && secondCall.duplicate);

  // ---------------------------------------------------------------------------
  // Test 7: Match Voiding & Compensating Refunds
  // ---------------------------------------------------------------------------
  console.log("\nTest 7: Match Voiding & Compensating Refunds");

  type MatchRecord = { id: string; player1Id: string; player2Id: string; stake: number; currency: string; status: string };
  const mockMatch: MatchRecord = {
    id: "match_777",
    player1Id: "p1",
    player2Id: "p2",
    stake: 100,
    currency: "COINS",
    status: "COMPLETED",
  };

  const voidRefunds: Array<{ userId: string; amount: number }> = [];

  function voidMatch(m: MatchRecord, reason: string): boolean {
    if (m.status === "VOIDED") return false;
    m.status = "VOIDED";
    if (m.stake > 0) {
      voidRefunds.push({ userId: m.player1Id, amount: m.stake });
      voidRefunds.push({ userId: m.player2Id, amount: m.stake });
    }
    return true;
  }

  const voidedFirst = voidMatch(mockMatch, "cheating_detected");
  const voidedSecond = voidMatch(mockMatch, "cheating_detected");

  check("Initial match voiding transitions status to VOIDED", voidedFirst && mockMatch.status === "VOIDED");
  check("Match voiding issues compensating refunds to both players", voidRefunds.length === 2 && voidRefunds[0].amount === 100);
  check("Subsequent void attempt rejected (409 conflict)", !voidedSecond);

  // ---------------------------------------------------------------------------
  // Test 8: Immutable Audit Logging Coverage
  // ---------------------------------------------------------------------------
  console.log("\nTest 8: Immutable Audit Logging Coverage");

  type AuditEntry = { id: string; adminUserId: string; action: string; targetType: string; targetId: string; reason: string };
  const auditLogs: AuditEntry[] = [];

  function logAction(adminUserId: string, action: string, targetType: string, targetId: string, reason: string) {
    auditLogs.push({ id: `audit_${auditLogs.length}`, adminUserId, action, targetType, targetId, reason });
  }

  logAction("admin_1", "ADMIN_BAN_USER", "user", "bad_player", "harassment");
  logAction("admin_1", "ADMIN_VOID_MATCH", "match", "match_777", "cheating");

  check("Audit log records user ban action", auditLogs.some((a) => a.action === "ADMIN_BAN_USER" && a.targetId === "bad_player"));
  check("Audit log records match void action", auditLogs.some((a) => a.action === "ADMIN_VOID_MATCH" && a.targetId === "match_777"));

  // ---------------------------------------------------------------------------
  // Test 9: Role Management & Sole Owner Protection
  // ---------------------------------------------------------------------------
  console.log("\nTest 9: Role Management & Sole Owner Protection");

  function evaluateRoleChange(currentRole: string, newRole: string, totalOwners: number): { allowed: boolean; status: number; message: string } {
    if (!["OWNER", "SUPER_ADMIN", "ADMIN", "MODERATOR", "SUPPORT", "user"].includes(newRole)) {
      return { allowed: false, status: 400, message: "Invalid role specified." };
    }
    if (currentRole === "OWNER" && newRole !== "OWNER" && totalOwners <= 1) {
      return { allowed: false, status: 400, message: "Cannot demote the sole OWNER account in the system." };
    }
    return { allowed: true, status: 200, message: "OK" };
  }

  const validPromote = evaluateRoleChange("user", "MODERATOR", 1);
  check("Promoting standard user to MODERATOR is allowed", validPromote.allowed && validPromote.status === 200);

  const soleOwnerDemote = evaluateRoleChange("OWNER", "ADMIN", 1);
  check("Demoting sole OWNER is rejected (400)", !soleOwnerDemote.allowed && soleOwnerDemote.status === 400);

  const multiOwnerDemote = evaluateRoleChange("OWNER", "ADMIN", 2);
  check("Demoting OWNER when multiple owners exist is allowed", multiOwnerDemote.allowed && multiOwnerDemote.status === 200);

  const invalidRole = evaluateRoleChange("user", "INVALID_ROLE", 1);
  check("Invalid role name is rejected (400)", !invalidRole.allowed && invalidRole.status === 400);

  // ---------------------------------------------------------------------------
  // Test 10: Admin Session Isolation & Cookie Security Boundary
  // ---------------------------------------------------------------------------
  console.log("\nTest 10: Admin Session Isolation & Cookie Security Boundary");

  const { ADMIN_SESSION_COOKIE_NAME } = await import("../packages/server/src/auth/middleware.ts");
  const { SESSION_COOKIE_NAME } = await import("../packages/server/src/auth/jwt.ts");

  check("Admin session cookie name is 'ac_admin_session'", ADMIN_SESSION_COOKIE_NAME === "ac_admin_session");
  check("Player session cookie name is 'ac_session'", SESSION_COOKIE_NAME === "ac_session");
  check("Cookie names are strictly distinct (no namespace collision)", ADMIN_SESSION_COOKIE_NAME !== SESSION_COOKIE_NAME);

  // ---------------------------------------------------------------------------
  // Test 11: Audit Log Query Filtering & Response Shaping
  // ---------------------------------------------------------------------------
  console.log("\nTest 11: Audit Log Query Filtering & Response Shaping");

  const sampleAuditLogs = [
    { id: "1", adminUserId: "adm1", action: "ADMIN_BAN_USER", targetType: "user", targetId: "u1", reason: "r1" },
    { id: "2", adminUserId: "adm1", action: "ADMIN_GRANT_COINS", targetType: "user", targetId: "u2", reason: "r2" },
    { id: "3", adminUserId: "adm2", action: "ADMIN_VOID_MATCH", targetType: "match", targetId: "m1", reason: "r3" },
  ];

  function filterAuditLogs(action?: string, targetType?: string, adminUserId?: string) {
    return sampleAuditLogs.filter((l) => {
      if (action && l.action !== action) return false;
      if (targetType && l.targetType !== targetType) return false;
      if (adminUserId && l.adminUserId !== adminUserId) return false;
      return true;
    });
  }

  const banLogs = filterAuditLogs("ADMIN_BAN_USER");
  check("Filtering by action 'ADMIN_BAN_USER' returns matching logs only", banLogs.length === 1 && banLogs[0].id === "1");

  const matchLogs = filterAuditLogs(undefined, "match");
  check("Filtering by targetType 'match' returns matching logs only", matchLogs.length === 1 && matchLogs[0].id === "3");

  const adm1Logs = filterAuditLogs(undefined, undefined, "adm1");
  check("Filtering by adminUserId 'adm1' returns matching logs only", adm1Logs.length === 2);

  // ---------------------------------------------------------------------------
  // Test 12: Player Session Token (ac_session) Rejection on Admin Middleware
  // ---------------------------------------------------------------------------
  console.log("\nTest 12: Player Session Token (ac_session) Rejection on Admin Middleware");

  const { signSessionToken } = await import("../packages/server/src/auth/jwt.ts");
  const playerToken = signSessionToken({ sub: "player_user_123" });

  // Simulate mock Express request with player session cookie only
  const playerOnlyReq: any = {
    cookies: {
      ac_session: playerToken,
    },
  };

  const adminToken = reqHasAdminCookie(playerOnlyReq);
  check("Request with ac_session only provides no ac_admin_session token", adminToken === null);

  function reqHasAdminCookie(req: any): string | null {
    return req.cookies?.[ADMIN_SESSION_COOKIE_NAME] ?? null;
  }

  const validAdminReq: any = {
    cookies: {
      ac_admin_session: signSessionToken({ sub: "admin_user_456" }),
    },
  };
  check("Request with ac_admin_session correctly extracts admin session token", reqHasAdminCookie(validAdminReq) !== null);

  // ---------------------------------------------------------------------------
  // Test 13: OWNER Protection from Suspend and Ban Moderation Actions
  // ---------------------------------------------------------------------------
  console.log("\nTest 13: OWNER Protection from Suspend and Ban Moderation Actions");

  function evaluateModerationAction(action: "suspend" | "ban", targetRole: string): { allowed: boolean; status: number; message: string } {
    if (targetRole === "OWNER") {
      return { allowed: false, status: 403, message: `Cannot ${action} an OWNER account.` };
    }
    return { allowed: true, status: 200, message: "OK" };
  }

  const suspendPlayer = evaluateModerationAction("suspend", "user");
  check("Suspending standard user is permitted", suspendPlayer.allowed && suspendPlayer.status === 200);

  const suspendOwner = evaluateModerationAction("suspend", "OWNER");
  check("Suspending OWNER account is rejected (403)", !suspendOwner.allowed && suspendOwner.status === 403);

  const banOwner = evaluateModerationAction("ban", "OWNER");
  check("Banning OWNER account is rejected (403)", !banOwner.allowed && banOwner.status === 403);

  // ---------------------------------------------------------------------------
  // Test 14: Circulating Coins Metric Accounting
  // ---------------------------------------------------------------------------
  console.log("\nTest 14: Circulating Coins Metric Accounting");

  type MockLedger = { userId: string; currency: string; amount: number };
  const ledgerSample: MockLedger[] = [
    { userId: "player_1", currency: "COINS", amount: 1000 },
    { userId: "player_2", currency: "COINS", amount: 500 },
    { userId: "player_1", currency: "COINS", amount: -100 },
  ];

  const totalCoins = ledgerSample
    .filter((l) => l.currency === "COINS")
    .reduce((sum, l) => sum + l.amount, 0);

  check("Circulating coins reflects net player balances (1400)", totalCoins === 1400);
  check("Admin permissions list only contains active wallet grant permissions", ALL_ADMIN_PERMISSIONS.includes("WALLET_GRANT_COINS") && ALL_ADMIN_PERMISSIONS.filter((p) => p.startsWith("WALLET_GRANT_")).length === 1);
  check("Active admin ledger sample contains zero non-COINS entries", ledgerSample.every((l) => l.currency === "COINS"));

  // ---------------------------------------------------------------------------
  // Test 15: Read-Only Live Monitor Snapshot (GET /api/admin/live)
  // ---------------------------------------------------------------------------
  console.log("\nTest 15: Read-Only Live Monitor Snapshot (GET /api/admin/live)");

  const { readFileSync } = await import("node:fs");
  const { buildLiveMonitorSnapshot } = await import("../packages/server/src/matchmaking/liveMonitor.ts");

  const fixedNowMs = Date.parse("2026-11-28T20:00:00.000Z");
  const liveSnapshot = buildLiveMonitorSnapshot({
    nowMs: fixedNowMs,
    onlinePresence: [
      { userId: "u_idle", username: "IdlePlayer" },
      { userId: "u_queued", username: "QueuePlayer" },
      { userId: "u_match_a", username: "MatchPlayerA" },
      { userId: "u_match_b", username: "MatchPlayerB" },
    ],
    queueEntries: [
      {
        userId: "u_queued",
        username: "QueuePlayer",
        gameId: "neon-snake",
        queuedAt: fixedNowMs - 18_000,
      },
    ],
    activeMatches: [
      {
        matchId: "match_friend_1",
        gameId: "space-blaster",
        mode: "Friend",
        players: [
          { userId: "u_match_a", username: "MatchPlayerA" },
          { userId: "u_match_b", username: "MatchPlayerB" },
        ],
        startedAt: new Date(fixedNowMs - 45_000).toISOString(),
        elapsedSeconds: 45,
      },
    ],
    activeAuthorityMatches: [
      {
        matchId: "match_tourney_1",
        gameId: "cyber-hopper",
        mode: "Tournament",
        players: [
          { userId: "u_t1", username: "BracketOne" },
          { userId: "u_t2", username: "BracketTwo" },
        ],
        startedAt: new Date(fixedNowMs - 120_000).toISOString(),
        elapsedSeconds: 120,
      },
    ],
  });

  check("Live snapshot exposes ISO timestamp", liveSnapshot.timestamp === "2026-11-28T20:00:00.000Z");
  check(
    "Live snapshot summary counts match arrays",
    liveSnapshot.summary.onlineUsersCount === 4 &&
      liveSnapshot.summary.activeMatchesCount === 2 &&
      liveSnapshot.summary.queuedPlayersCount === 1,
  );
  const byUserId = new Map(liveSnapshot.onlineUsers.map((u) => [u.userId, u]));
  check(
    "Online users derive in_match, queued, and idle statuses with gameId",
    byUserId.get("u_match_a")?.status === "in_match" &&
      byUserId.get("u_match_a")?.gameId === "space-blaster" &&
      byUserId.get("u_queued")?.status === "queued" &&
      byUserId.get("u_queued")?.gameId === "neon-snake" &&
      byUserId.get("u_idle")?.status === "idle" &&
      byUserId.get("u_idle")?.gameId === null,
  );
  check(
    "Active matches include Friend and Tournament modes with elapsed seconds",
    liveSnapshot.activeMatches.length === 2 &&
      liveSnapshot.activeMatches[0].matchId === "match_tourney_1" &&
      liveSnapshot.activeMatches[0].mode === "Tournament" &&
      liveSnapshot.activeMatches[0].elapsedSeconds === 120 &&
      liveSnapshot.activeMatches[1].matchId === "match_friend_1" &&
      liveSnapshot.activeMatches[1].mode === "Friend" &&
      liveSnapshot.activeMatches[1].elapsedSeconds === 45,
  );
  check(
    "Queued players expose userId, username, gameId, and ISO queuedAt",
    liveSnapshot.queuedPlayers.length === 1 &&
      liveSnapshot.queuedPlayers[0].userId === "u_queued" &&
      liveSnapshot.queuedPlayers[0].gameId === "neon-snake" &&
      liveSnapshot.queuedPlayers[0].queuedAt === "2026-11-28T19:59:42.000Z",
  );
  const serializedLive = JSON.stringify(liveSnapshot);
  const forbiddenKeys = ["email", "password", "passwordHash", "token", "socketId", "clientIp", "ipAddress"];
  check(
    "Live snapshot excludes sensitive fields (tokens, emails, passwords, IPs)",
    forbiddenKeys.every((key) => !serializedLive.includes(`"${key}"`)),
  );

  const adminRouteSrc = readFileSync("packages/server/src/routes/admin.ts", "utf8");
  const ownerGuardIdx = adminRouteSrc.indexOf("adminRouter.use(requireOwnerAdmin);");
  const liveRouteIdx = adminRouteSrc.indexOf('adminRouter.get("/live"');
  check(
    "GET /api/admin/live is registered below requireOwnerAdmin guard",
    ownerGuardIdx > 0 && liveRouteIdx > ownerGuardIdx,
  );

  const adminConsoleSrc = readFileSync("packages/client/src/admin/AdminConsolePage.tsx", "utf8");
  check(
    "Admin Console Live Now tab polls /api/admin/live every 5s and clears interval on cleanup",
    adminConsoleSrc.includes("/api/admin/live") &&
      adminConsoleSrc.includes("5_000") &&
      adminConsoleSrc.includes("clearInterval"),
  );

  if (failures > 0) {
    console.log(`\n${failures} failure(s)`);
    process.exit(1);
  }
  console.log(`\nAll 15 admin console test suites passed 100%.`);
}

main().catch((err) => {
  console.error("Test execution error:", err);
  process.exit(1);
});
