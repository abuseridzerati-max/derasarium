// Guard with centralized disposable database check before anything else
import "./require-disposable-test-database.ts";
import { tournamentTestDatabase } from "./tournament-test-database.ts";

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import {
  CURRENT_POLICY_VERSIONS,
  GAME_MANIFESTS,
  PRISM_DUEL_VERSION,
  type AuthoritySnapshot,
  type MatchResolvedPayload,
  type AdminAnalyticsResponse,
} from "@derasarium/shared";
import { pool } from "../packages/server/src/db/client";
import { hashPassword } from "../packages/server/src/auth/password";
import { SESSION_COOKIE_NAME, signSessionToken } from "../packages/server/src/auth/jwt";
import { ADMIN_SESSION_COOKIE_NAME } from "../packages/server/src/auth/middleware";
import { corsOptions } from "../packages/server/src/config/cors";
import { httpSecurity } from "../packages/server/src/config/httpSecurity";
import { authRouter } from "../packages/server/src/routes/auth";
import { measureApi, receiveActivity } from "../packages/server/src/analytics/activity";
import { createRateLimiterMiddleware } from "../packages/server/src/utils/rateLimiter";
import { adminRouter } from "../packages/server/src/routes/admin";
import {
  clearAllActiveMatchTimers,
  createMatch,
  createMatchForQueue,
  createMatchForRematch,
  submitScore,
  prismInput,
  handleDisconnect,
  handleReconnect,
  triggerNoShowAbort,
} from "../packages/server/src/matchmaking/matches";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";
import {
  clearReturnActivityCacheForTests,
  recordCompletedMatchAnalytics,
} from "../packages/server/src/analytics/productEvents";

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

interface MockSocketRecord {
  socket: MatchmakingSocket;
  events: Array<{ event: string; payload: unknown }>;
}

function createMockSocket(userId: string, username: string, isGuest = false): MockSocketRecord {
  const events: Array<{ event: string; payload: unknown }> = [];
  const socket = {
    id: `sock_${randomUUID()}`,
    connected: true,
    data: {
      userId,
      username,
      isGuest,
      readyAck: true,
    },
    get volatile() { return this; },
    emit(event: string, payload?: unknown) {
      events.push({ event, payload });
      return true;
    },
  } as unknown as MatchmakingSocket;
  return { socket, events };
}

// Drive the real two-seat clock through readiness and top-out. Fake scores
// must not resolve a Prism duel or generate analytics before it ends.
async function completePrism(id: string, players: MockSocketRecord[]) {
  for(const {socket} of players) await submitScore(socket,{matchId:id,score:999999,reason:"finished"});
  const end = Date.now()+15000;
  const seen = [0,0];
  let spectatorScore: number | undefined;
  while(Date.now()<end) {
    const result = players[0].events.find(e=>e.event==="matchResolved" && (e.payload as MatchResolvedPayload).matchId===id);
    if(result) {
      const payload = result.payload as MatchResolvedPayload;
      check("Prism duel resolves only simulated scores",payload.you.status==="completed" && payload.opponent.status==="completed" &&
        Number(payload.you.score)>0 && Number(payload.you.score)<999999 && payload.you.score===spectatorScore &&
        Number(payload.opponent.score)>0 && Number(payload.opponent.score)<999999 &&
        players.every((record,i)=>record.events.some(event=>{
          const frame=event.payload as AuthoritySnapshot;
          return event.event==='prism:frame' && frame.sessionId===id && frame.gameOver && frame.score===(i===0?payload.you.score:payload.opponent.score);
        })));
      return;
    }
    const last = [...players[0].events].reverse().find(e=>e.event==='prism:frame')?.payload as AuthoritySnapshot | undefined;
    if (spectatorScore===undefined && last?.sessionId===id && last.gameOver) {
      spectatorScore = last.score;
      const viewer=players[0].socket;
      await handleDisconnect(viewer,0);
      const rebound=createMockSocket(viewer.data.userId,viewer.data.username);
      Object.assign(players[0],rebound);
      check("Finished seat can rejoin as a spectator without forfeiting",handleReconnect(viewer.data.userId,rebound.socket));
    }
    players.forEach(({socket,events},i)=>{
      const latest = [...events].reverse().find(e=>e.event==="prism:frame")?.payload as AuthoritySnapshot | undefined;
      if(!latest || latest.sessionId!==id || latest.seq<=seen[i])return;
      seen[i]=latest.seq;
      prismInput(socket,{gameId:"prism-drop",matchId:id,instanceId:id,sessionId:id,version:PRISM_DUEL_VERSION,
        epoch:latest.epoch,seq:latest.seq,nonce:"",snapshot:latest.seq,hardDrop:latest.state==="ACTIVE" && (i===0 || spectatorScore!==undefined)});
    });
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  throw Error("Prism duel did not complete");
}

async function seedUser(
  id: string,
  username: string,
  pwHash: string,
  role: "OWNER" | "ADMIN" | "MODERATOR" | "SUPPORT" | "user" = "user",
): Promise<void> {
  await pool.query(
    `INSERT INTO users (id, username, email, password_hash, role, status, is_email_verified)
     VALUES ($1, $2, $3, $4, $5, 'active', true)`,
    [id, username, `${username}@example.test`, pwHash, role],
  );
}

async function main() {
  console.log("=== First-Party Per-Game Funnel Analytics DB Integration Check ===\n");
  const cleanup = await tournamentTestDatabase();
  clearReturnActivityCacheForTests();

  const app = express();
  app.use(httpSecurity, cors(corsOptions), cookieParser());
  app.use('/api', measureApi);
  app.post('/api/activity', createRateLimiterMiddleware({ windowMs: 60_000, maxRequests: 8 }), receiveActivity);
  const escaped: unknown[] = [];
  const captureErrors: import("express").ErrorRequestHandler = (error, _req, res, _next) => {
    escaped.push(error);
    res.status(500).end();
  };
  app.use(express.json());
  app.use(captureErrors);
  app.use("/api/auth", authRouter);
  app.use("/api/admin", adminRouter);

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    const activity = async (body: unknown, extra: Record<string,string> = {}) =>
      (await fetch(base + '/api/activity', { method: 'POST', headers: {
        Origin: 'http://127.0.0.1:5173', 'Content-Type': 'application/json', ...extra,
      }, body: JSON.stringify(body) })).status;
    const malformed = (body: string, headers: Record<string, string> = {}) =>
      fetch(base + '/api/activity', { method: 'POST', headers: {
        Origin: 'http://127.0.0.1:5173', 'Content-Type': 'application/json', ...headers,
      }, body });
    const invalid = await malformed('{"sensitive-test":bad}');
    const oversized = await malformed('x'.repeat(2048));
    const privateRequest = await malformed('{"sensitive-test":bad}', { DNT: '1' });
    check("Parser errors never reach the unhandled error logger or echo activity payloads",
      invalid.status === 400 && oversized.status === 400 && escaped.length === 0 &&
      await invalid.text() === '' && await oversized.text() === '');
    check("Privacy opt-out precedes JSON parsing", privateRequest.status === 204);
    const sample = { event: 'discovery', gameId: 'prism-drop' };
    check("Anonymous view counted without a session", await activity(sample) === 204);
    check("Reject extra metadata, unknown games and unknown event keys",
      await activity({ ...sample, name: 'sensitive-test' }) === 400 &&
      await activity({ ...sample, gameId: 'constructor' }) === 400 &&
      await activity({ ...sample, event: '__proto__' }) === 400);
    check("Global privacy control accepted without tracking", await activity(sample, { 'Sec-GPC': '1' }) === 204);
    check("Activity burst is rate limited", await activity(sample) === 429);
    const suffix = randomUUID().slice(0, 8);
    const pw = "AnalyticsPass123!";
    const pwHash = await hashPassword(pw);

    // Clear prior product_events so SQL assertions are deterministic in this disposable DB
    await pool.query("DELETE FROM product_events");

    // ----------------------------------------------------------------------
    // 1. Real Signup + OTP Verification + Attributed Game + Login/Me Return
    // ----------------------------------------------------------------------
    console.log("1. Auth signup/OTP instrumentation & PII exclusion");
    const regEmail = `funnel_${suffix}@example.test`;
    const regUsername = `fnl_${suffix}`;

    const sendCodeRes = await fetch(`${base}/api/auth/register/send-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: regEmail,
        username: regUsername,
        password: pw,
        acceptedPolicies: {
          termsVersion: CURRENT_POLICY_VERSIONS.TERMS,
          privacyVersion: CURRENT_POLICY_VERSIONS.PRIVACY,
        },
      }),
    });
    const sendCodeJson = (await sendCodeRes.json()) as { devCode?: string };
    check("POST /api/auth/register/send-code returns 200 with devCode in test env", sendCodeRes.status === 200 && Boolean(sendCodeJson.devCode));

    const verifyCodeRes = await fetch(`${base}/api/auth/register/verify-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: regEmail, code: sendCodeJson.devCode }),
    });
    const verifyCodeJson = (await verifyCodeRes.json()) as { verificationToken?: string };
    check("POST /api/auth/register/verify-code returns verificationToken", verifyCodeRes.status === 200 && Boolean(verifyCodeJson.verificationToken));

    const signupRes = await fetch(`${base}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: regUsername,
        password: pw,
        email: regEmail,
        verificationToken: verifyCodeJson.verificationToken,
        attributedGameId: "blitz-chess",
        acceptedPolicies: {
          termsVersion: CURRENT_POLICY_VERSIONS.TERMS,
          privacyVersion: CURRENT_POLICY_VERSIONS.PRIVACY,
        },
      }),
    });
    const signupJson = (await signupRes.json()) as { user?: { id: string } };
    const signedUpUserId = signupJson.user?.id ?? "";
    check("POST /api/auth/signup succeeds (201) with attributedGameId", signupRes.status === 201 && Boolean(signedUpUserId));

    const signupEventsRes = await pool.query(
      `SELECT event_name, game_id, dedupe_key, metadata FROM product_events WHERE user_id = $1 ORDER BY event_name`,
      [signedUpUserId],
    );
    const eventNames = signupEventsRes.rows.map((r) => r.event_name);
    const metadataBlob = JSON.stringify(signupEventsRes.rows.map((r) => r.metadata));
    check(
      "Signup records exactly 1 signup + 1 otp_verified with game_id='blitz-chess' and zero PII",
      eventNames.length === 2 &&
        eventNames.includes("signup") &&
        eventNames.includes("otp_verified") &&
        signupEventsRes.rows.every((r) => r.game_id === "blitz-chess") &&
        !metadataBlob.includes(regEmail) &&
        !metadataBlob.includes(pw),
      `events=${JSON.stringify(signupEventsRes.rows)}`,
    );

    // Login & repeated /me calls record exactly 1 return_activity for today
    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: regUsername, password: pw }),
    });
    const setCookie = loginRes.headers.get("set-cookie") ?? "";
    const sessionPair = setCookie.split(";")[0] ?? "";
    await fetch(`${base}/api/auth/me`, { headers: { Cookie: sessionPair } });
    await fetch(`${base}/api/auth/me`, { headers: { Cookie: sessionPair } });
    const returnRes = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM product_events WHERE user_id = $1 AND event_name = 'return_activity'`,
      [signedUpUserId],
    );
    check("Login + repeated /me on same UTC day produce exactly 1 return_activity row", returnRes.rows[0]?.cnt === 1, `cnt=${returnRes.rows[0]?.cnt}`);

    // ----------------------------------------------------------------------
    // 2. Casual PvP Match, Rematch, Aborted Match, Guest Match & Idempotency
    // ----------------------------------------------------------------------
    console.log("\n2. Match completion, rematch, guest/aborted exclusion & idempotency");
    const p1Id = signedUpUserId;
    const p2Id = `an_p2_${suffix}`;
    const guestId = `guest_${randomUUID().slice(0, 12)}`;
    await seedUser(p2Id, `an_p2_${suffix}`, pwHash);

    const p1Sock = createMockSocket(p1Id, regUsername, false);
    const p2Sock = createMockSocket(p2Id, `an_p2_${suffix}`, false);

    // Match 1: normal completed casual PvP match
    const match1Id = await createMatch(
      "prism-drop",
      { socket: p1Sock.socket, userId: p1Id, username: regUsername, currency: "COINS", stake: 0 },
      { socket: p2Sock.socket, userId: p2Id, username: `an_p2_${suffix}`, currency: "COINS", stake: 0 },
      12345,
      undefined,
      "PvP",
    );
    check("Created Match 1 for analytics instrumentation", Boolean(match1Id));
    await completePrism(match1Id!,[p1Sock,p2Sock]);

    // Match 2: rematch of Match 1
    const rematchOutcome = await createMatchForRematch({
      gameId: "prism-drop",
      p1: { userId: p2Id, username: `an_p2_${suffix}`, socket: p2Sock.socket },
      p2: { userId: p1Id, username: regUsername, socket: p1Sock.socket },
      currency: "COINS",
      stake: 0,
      seed: 67890,
      mode: "PvP",
      previousMatchId: match1Id!,
    });
    check("Created Rematch 2 with previousMatchId", Boolean(rematchOutcome.matchId));
    await completePrism(rematchOutcome.matchId!,[p2Sock,p1Sock]);

    // Replay duplicate completion call — must be a no-op via dedupe_key
    await recordCompletedMatchAnalytics({
      matchId: rematchOutcome.matchId!,
      gameId: "prism-drop",
      mode: "PvP",
      participants: [{ userId: p1Id }, { userId: p2Id }],
      isRematch: true,
      previousMatchId: match1Id!,
    });

    // Match 3: aborted no-show match — must record ZERO events
    const abortOutcome = await createMatchForQueue(
      "stack-tower",
      { socket: p1Sock.socket, userId: p1Id, username: regUsername, currency: "COINS", stake: 0 },
      { socket: p2Sock.socket, userId: p2Id, username: `an_p2_${suffix}`, currency: "COINS", stake: 0 },
      54321,
      undefined,
      "PvP",
    );
    await triggerNoShowAbort(abortOutcome.matchId!);

    // Match 4: guest vs registered — guest must record ZERO events (registered gets 1)
    const guestSock = createMockSocket(guestId, "GuestPlayer", true);
    const guestMatchId = await createMatch(
      "neon-snake",
      { socket: guestSock.socket, userId: guestId, username: "GuestPlayer", currency: "COINS", stake: 0 },
      { socket: p2Sock.socket, userId: p2Id, username: `an_p2_${suffix}`, currency: "COINS", stake: 0 },
      98765,
      undefined,
      "Friend",
    );
    await submitScore(guestSock.socket, { matchId: guestMatchId!, score: 100, reason: "finished" });
    await submitScore(p2Sock.socket, { matchId: guestMatchId!, score: 200, reason: "finished" });

    const p1Counts = await pool.query(
      `SELECT event_name, COUNT(*)::int AS cnt FROM product_events WHERE user_id = $1 GROUP BY event_name`,
      [p1Id],
    );
    const p1Map = new Map(p1Counts.rows.map((r) => [r.event_name as string, Number(r.cnt)]));
    const abortEvents = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM product_events WHERE match_id = $1`,
      [abortOutcome.matchId],
    );
    const guestEvents = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM product_events WHERE user_id = $1`,
      [guestId],
    );

    check(
      "p1 has 1 first_match_completed, 2 match_completed, 1 rematch_completed (deduped across replay)",
      p1Map.get("first_match_completed") === 1 &&
        p1Map.get("match_completed") === 2 &&
        p1Map.get("rematch_completed") === 1,
      `p1Map=${JSON.stringify([...p1Map.entries()])}`,
    );
    check(
      "Aborted match and guest participant produce zero product_events",
      abortEvents.rows[0]?.cnt === 0 && guestEvents.rows[0]?.cnt === 0,
      `abort=${abortEvents.rows[0]?.cnt}, guest=${guestEvents.rows[0]?.cnt}`,
    );

    // ----------------------------------------------------------------------
    // 3. Deterministic Backdated Cohort SQL + Range Filtering + HTTP RBAC
    // ----------------------------------------------------------------------
    console.log("\n3. Backdated SQL cohort math, range filtering & live HTTP RBAC");
    await pool.query("DELETE FROM product_events");

    const ownerId = `an_owner_${suffix}`;
    const adminId = `an_admin_${suffix}`;
    const modId = `an_mod_${suffix}`;
    const supportId = `an_sup_${suffix}`;
    const playerId = `an_usr_${suffix}`;
    await seedUser(ownerId, `an_owner_${suffix}`, pwHash, "OWNER");
    await seedUser(adminId, `an_admin_${suffix}`, pwHash, "ADMIN");
    await seedUser(modId, `an_mod_${suffix}`, pwHash, "MODERATOR");
    await seedUser(supportId, `an_sup_${suffix}`, pwHash, "SUPPORT");
    await seedUser(playerId, `an_usr_${suffix}`, pwHash, "user");

    // Seed 4 cohort users for deterministic D1/D7 SQL verification
    const c1 = `coh_1_${suffix}`; // 20d ago: retained D1 (30h) + retained D7 (9d) + rematch + plays neon-snake 5d ago with D1 return
    const c2 = `coh_2_${suffix}`; // 20d ago: retained D1 (30h), NOT D7, no rematch
    const c3 = `coh_3_${suffix}`; // 20d ago: NOT D1 (only 12h), NOT D7, no rematch
    const c4 = `coh_4_${suffix}`; // 6h ago: IMMATURE for both D1 and D7
    for (const [id, name] of [
      [c1, `c1_${suffix}`],
      [c2, `c2_${suffix}`],
      [c3, `c3_${suffix}`],
      [c4, `c4_${suffix}`],
    ]) {
      await seedUser(id, name, pwHash, "user");
    }

    const nowMs = Date.now();
    const HOUR = 3600_000;
    const DAY = 24 * HOUR;
    const t20d = new Date(nowMs - 20 * DAY);
    const t5d = new Date(nowMs - 5 * DAY);
    const t6h = new Date(nowMs - 6 * HOUR);

    async function insertEvt(
      userId: string,
      eventName: string,
      gameId: string | null,
      createdAt: Date,
    ) {
      await pool.query(
        `INSERT INTO product_events (id, user_id, event_name, game_id, metadata, created_at)
         VALUES ($1, $2, $3, $4, '{}'::jsonb, $5)`,
        [`pe_${randomUUID()}`, userId, eventName, gameId, createdAt.toISOString()],
      );
    }

    for (const [uid, anchor] of [
      [c1, t20d],
      [c2, t20d],
      [c3, t20d],
      [c4, t6h],
    ] as const) {
      await insertEvt(uid, "signup", "blitz-chess", new Date(anchor.getTime() - 60_000));
      await insertEvt(uid, "otp_verified", "blitz-chess", new Date(anchor.getTime() - 30_000));
      await insertEvt(uid, "first_match_completed", "blitz-chess", anchor);
      await insertEvt(uid, "match_completed", "blitz-chess", anchor);
    }

    // c1 returns at +30h (D1), +9d (D7), completes rematch in blitz-chess, and plays neon-snake at -5d + (-5d + 30h)
    await insertEvt(c1, "return_activity", null, new Date(t20d.getTime() + 30 * HOUR));
    await insertEvt(c1, "return_activity", null, new Date(t20d.getTime() + 9 * DAY));
    await insertEvt(c1, "match_completed", "blitz-chess", new Date(t20d.getTime() + 10 * 60_000));
    await insertEvt(c1, "rematch_completed", "blitz-chess", new Date(t20d.getTime() + 10 * 60_000));
    await insertEvt(c1, "match_completed", "neon-snake", t5d);
    await insertEvt(c1, "match_completed", "neon-snake", new Date(t5d.getTime() + 30 * HOUR));

    // c2 returns at +30h (D1) only
    await insertEvt(c2, "return_activity", null, new Date(t20d.getTime() + 30 * HOUR));
    // c3 returns at +12h (too early for D1)
    await insertEvt(c3, "return_activity", null, new Date(t20d.getTime() + 12 * HOUR));

    function adminCookieFor(userId: string): string {
      const token = signSessionToken({ sub: userId, sessionPurpose: "admin" }, pwHash);
      return `${ADMIN_SESSION_COOKIE_NAME}=${token}`;
    }

    // RBAC matrix over real HTTP
    const unauthStatus = (await fetch(`${base}/api/admin/analytics`)).status;
    const userStatus = (
      await fetch(`${base}/api/admin/analytics`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerId }, pwHash)}` },
      })
    ).status;
    const modStatus = (
      await fetch(`${base}/api/admin/analytics`, { headers: { Cookie: adminCookieFor(modId) } })
    ).status;
    const supportStatus = (
      await fetch(`${base}/api/admin/analytics`, { headers: { Cookie: adminCookieFor(supportId) } })
    ).status;
    const adminRes = await fetch(`${base}/api/admin/analytics?range=30d`, {
      headers: { Cookie: adminCookieFor(adminId) },
    });
    const ownerRes = await fetch(`${base}/api/admin/analytics?range=30d`, {
      headers: { Cookie: adminCookieFor(ownerId) },
    });
    const badRangeRes = await fetch(`${base}/api/admin/analytics?range=999d`, {
      headers: { Cookie: adminCookieFor(adminId) },
    });

    check(
      "RBAC enforces 401 unauth/player, 403 MODERATOR & SUPPORT, 200 ADMIN & OWNER, and 400 invalid range",
      unauthStatus === 401 &&
        userStatus === 401 &&
        modStatus === 403 &&
        supportStatus === 403 &&
        adminRes.status === 200 &&
        ownerRes.status === 200 &&
        badRangeRes.status === 400,
      `unauth=${unauthStatus}, user=${userStatus}, mod=${modStatus}, sup=${supportStatus}, admin=${adminRes.status}, owner=${ownerRes.status}, badRange=${badRangeRes.status}`,
    );

    const cacheHeader = adminRes.headers.get("cache-control") ?? "";
    const report30d = (await adminRes.json()) as AdminAnalyticsResponse;
    const activityReport = report30d.activity;
    check("Only one anonymous view appears in the permission-protected snapshot",
      activityReport?.games.find(g => g.gameId === 'prism-drop')?.counts.discovery === 1 &&
      activityReport.games.length === GAME_MANIFESTS.length &&
      !JSON.stringify(activityReport).includes('sensitive-test'));
    check("API timing and main pool counts are available without URLs or identities",
      !!activityReport && activityReport.api.some(group => group.group === 'activity' && group.requests === 9) &&
      activityReport.pool.open >= activityReport.pool.idle &&
      !JSON.stringify(activityReport).includes('127.0.0.1'));

    check(
      "GET /api/admin/analytics sets Cache-Control: no-store and returns all 12 games",
      cacheHeader.includes("no-store") &&
        report30d.firstGameCohort.length === GAME_MANIFESTS.length &&
        report30d.perGameActiveCohort.length === GAME_MANIFESTS.length,
      `cache=${cacheHeader}, games=${report30d.firstGameCohort.length}`,
    );

    const bcFirst = report30d.firstGameCohort.find((g) => g.gameId === "blitz-chess");
    const chFirst = report30d.firstGameCohort.find((g) => g.gameId === "neon-snake");
    const chActive = report30d.perGameActiveCohort.find((g) => g.gameId === "neon-snake");

    check(
      "SQL First-Game Cohort computes exact D1=2/3 (66.7%), D7=1/3 (33.3%), Rematch=1/4 (25%), excluding 6h immature user",
      bcFirst?.firstGameUsers === 4 &&
        bcFirst?.otpVerificationPct === 100 &&
        bcFirst?.firstMatchConversionPct === 100 &&
        bcFirst?.d1MatureUsers === 3 &&
        bcFirst?.d1RetainedUsers === 2 &&
        bcFirst?.d1RetentionPct === 66.7 &&
        bcFirst?.d7MatureUsers === 3 &&
        bcFirst?.d7RetainedUsers === 1 &&
        bcFirst?.d7RetentionPct === 33.3 &&
        bcFirst?.rematchUsers === 1 &&
        bcFirst?.activeMatchUsers === 4 &&
        bcFirst?.rematchRatePct === 25,
      `bcFirst=${JSON.stringify(bcFirst)}`,
    );

    check(
      "SQL Per-Game Active Cohort tracks neon-snake independently (D1=1/1=100%, D7=null immature) while First-Game keeps neon-snake at 0",
      chFirst?.firstGameUsers === 0 &&
        chActive?.activeMatchUsers === 1 &&
        chActive?.d1MatureUsers === 1 &&
        chActive?.d1RetainedUsers === 1 &&
        chActive?.d1RetentionPct === 100 &&
        chActive?.d7MatureUsers === 0 &&
        chActive?.d7RetentionPct === null,
      `chFirst=${chFirst?.firstGameUsers}, chActive=${JSON.stringify(chActive)}`,
    );

    // Verify 7d vs since_launch range filtering
    const report7d = (await (
      await fetch(`${base}/api/admin/analytics?range=7d`, {
        headers: { Cookie: adminCookieFor(adminId) },
      })
    ).json()) as AdminAnalyticsResponse;
    const reportLaunch = (await (
      await fetch(`${base}/api/admin/analytics?range=since_launch`, {
        headers: { Cookie: adminCookieFor(adminId) },
      })
    ).json()) as AdminAnalyticsResponse;

    check(
      "Range filtering separates 7d (1 signup, 1 blitz-chess player, 1 neon-snake player) from since_launch (4 signups)",
      report7d.overview.totalSignups === 1 &&
        report7d.overview.d1MatureUsers === 0 &&
        report7d.overview.d1RetentionPct === null &&
        reportLaunch.overview.totalSignups === 4 &&
        reportLaunch.overview.d1MatureUsers === 3 &&
        reportLaunch.overview.d1RetainedUsers === 2,
      `7dSignups=${report7d.overview.totalSignups}, 7dD1=${report7d.overview.d1RetentionPct}, launchSignups=${reportLaunch.overview.totalSignups}`,
    );
  } finally {
    clearAllActiveMatchTimers();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanup();
  }

  console.log(`\nResult: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Fatal error in analytics-funnel-db-check:", err);
  process.exit(1);
});
