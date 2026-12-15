// Guard with centralized disposable database check before anything else
import "./require-disposable-test-database.ts";
import { tournamentTestDatabase } from "./tournament-test-database.ts";

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { Server } from "socket.io";
import { io as connectClient } from "socket.io-client";
import { SUPPORT_MAX_ACTIVE_THREADS, type SupportUpdatePayload } from "@fugluck/shared";
import { pool } from "../packages/server/src/db/client";
import { hashPassword } from "../packages/server/src/auth/password";
import { SESSION_COOKIE_NAME, signSessionToken } from "../packages/server/src/auth/jwt";
import { ADMIN_SESSION_COOKIE_NAME } from "../packages/server/src/auth/middleware";
import { corsOptions, isOriginAllowed } from "../packages/server/src/config/cors";
import { httpSecurity } from "../packages/server/src/config/httpSecurity";
import { socketAuthMiddleware, guardSocketSession } from "../packages/server/src/matchmaking/socketAuth";
import { attachSupportRealtime, detachSupportRealtime } from "../packages/server/src/support/realtime";
import { adminRouter } from "../packages/server/src/routes/admin";
import { competitionsRouter } from "../packages/server/src/routes/competitions";
import { supportRouter } from "../packages/server/src/routes/support";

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

async function main() {
  const cleanup = await tournamentTestDatabase();

  const app = express();
  app.use(httpSecurity, cors(corsOptions), cookieParser(), express.json());
  app.use("/api/support", supportRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/competitions", competitionsRouter);
  app.use(((err: unknown, _req: unknown, res: express.Response, _next: express.NextFunction) => {
    console.error("[support-chat-db-check] unhandled error:", err);
    res.status(500).json({ error: "Internal server error" });
  }) as express.ErrorRequestHandler);

  const server = createServer(app);
  const io = new Server(server, {
    cors: corsOptions,
    allowRequest: (request, done) => done(null, isOriginAllowed(request.headers.origin)),
  });
  io.use(socketAuthMiddleware);
  io.on("connection", (socket) => {
    guardSocketSession(socket as any);
  });
  attachSupportRealtime(io as any);

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;

  const suffix = randomUUID().slice(0, 8);
  const playerAId = `sup_pa_${suffix}`;
  const playerBId = `sup_pb_${suffix}`;
  const playerRateId = `sup_pr_${suffix}`;
  const playerCapId = `sup_pc_${suffix}`;
  const supportStaffId = `sup_stf_${suffix}`;
  const modStaffId = `sup_mod_${suffix}`;
  const adminStaffId = `sup_adm_${suffix}`;
  const password = "SupportTest-Password1!";
  const pwHash = await hashPassword(password);

  await pool.query(
    `INSERT INTO users (id, username, email, password_hash, role, status, is_email_verified) VALUES
      ($1, $1::text, $1::text || '@example.invalid', $8, 'user', 'active', true),
      ($2, $2::text, $2::text || '@example.invalid', $8, 'user', 'active', true),
      ($3, $3::text, $3::text || '@example.invalid', $8, 'user', 'active', true),
      ($4, $4::text, $4::text || '@example.invalid', $8, 'user', 'active', true),
      ($5, $5::text, $5::text || '@example.invalid', $8, 'SUPPORT', 'active', true),
      ($6, $6::text, $6::text || '@example.invalid', $8, 'MODERATOR', 'active', true),
      ($7, $7::text, $7::text || '@example.invalid', $8, 'ADMIN', 'active', true)`,
    [playerAId, playerBId, playerRateId, playerCapId, supportStaffId, modStaffId, adminStaffId, pwHash],
  );

  const cookieA = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerAId }, pwHash)}`;
  const cookieB = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerBId }, pwHash)}`;
  const cookieRate = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerRateId }, pwHash)}`;
  const cookieCap = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerCapId }, pwHash)}`;

  const supportUserCookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: supportStaffId }, pwHash)}`;
  const modUserCookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: modStaffId }, pwHash)}`;
  const adminAdminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${signSessionToken({ sub: adminStaffId, sessionPurpose: "admin" }, pwHash)}`;
  const playerForgedAdminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerAId, sessionPurpose: "admin" }, pwHash)}`;

  const call = (path: string, method = "GET", cookie?: string, body?: unknown) =>
    fetch(base + path, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  let playerASocket: ReturnType<typeof connectClient> | null = null;

  try {
    // 1. Unauthenticated rejection
    check("Unauthenticated GET /api/support/threads rejected (401)", (await call("/api/support/threads")).status === 401);
    check("Unauthenticated GET /api/admin/support/threads rejected (401)", (await call("/api/admin/support/threads")).status === 401);

    // 2. Validation bounds
    const badCat = await call("/api/support/threads", "POST", cookieA, {
      category: "INVALID_CAT",
      subject: "Valid subject",
      message: "Valid body",
    });
    check("Invalid category rejected (400)", badCat.status === 400);

    const shortSubject = await call("/api/support/threads", "POST", cookieA, {
      category: "ACCOUNT",
      subject: "Hi",
      message: "Valid body",
    });
    check("Too-short subject rejected (400)", shortSubject.status === 400);

    const longBody = await call("/api/support/threads", "POST", cookieA, {
      category: "ACCOUNT",
      subject: "Valid subject",
      message: "x".repeat(2001),
    });
    check("Too-long body rejected (400)", longBody.status === 400);

    // 3. Player A creates a thread with XSS-like plain text
    const xssPayload = "<img src=x onerror=alert(1)> Need help with match";
    const createRes = await call("/api/support/threads", "POST", cookieA, {
      category: "MATCH_ISSUE",
      subject: "Disconnected mid-match",
      message: xssPayload,
    });
    const createJson = (await createRes.json()) as any;
    check("Player A creates thread (201) with Cache-Control: no-store", createRes.status === 201 && createRes.headers.get("cache-control") === "no-store");
    const threadId: string = createJson.thread?.id;
    check("Created thread starts OPEN and preserves plain-text payload verbatim", Boolean(threadId) && createJson.thread?.status === "OPEN" && createJson.messages?.[0]?.body === xssPayload);

    // 4. Strict IDOR isolation across users
    const idorGet = await call(`/api/support/threads/${threadId}`, "GET", cookieB);
    check("Player B cannot read Player A thread (404 IDOR guard)", idorGet.status === 404);
    const idorReply = await call(`/api/support/threads/${threadId}/messages`, "POST", cookieB, { message: "Hijack attempt" });
    check("Player B cannot reply to Player A thread (404 IDOR guard)", idorReply.status === 404);
    const idorRead = await call(`/api/support/threads/${threadId}/read`, "POST", cookieB, {});
    check("Player B cannot mark Player A thread read (404 IDOR guard)", idorRead.status === 404);
    const listB = (await (await call("/api/support/threads", "GET", cookieB)).json()) as any;
    check("Player B thread list excludes Player A thread", Array.isArray(listB.threads) && listB.threads.length === 0);

    // 5. Staff RBAC login & access (SUPPORT + MODERATOR + ADMIN; standard user denied)
    check("Standard user with admin-purpose cookie denied /api/admin/support/threads (403)", (await call("/api/admin/support/threads", "GET", playerForgedAdminCookie)).status === 403);

    const supportLoginRes = await call("/api/admin/login", "POST", undefined, { username: supportStaffId, password });
    const supportAdminCookie = supportLoginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    check("SUPPORT role can sign into /api/admin/login (200)", supportLoginRes.status === 200 && supportAdminCookie.startsWith(`${ADMIN_SESSION_COOKIE_NAME}=`));

    const modLoginRes = await call("/api/admin/login", "POST", undefined, { username: modStaffId, password });
    const modAdminCookie = modLoginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    check("MODERATOR role can sign into /api/admin/login (200)", modLoginRes.status === 200 && modAdminCookie.startsWith(`${ADMIN_SESSION_COOKIE_NAME}=`));

    // Verify Blocking Finding #1 fix: SUPPORT & MODERATOR cannot mutate /api/competitions/templates
    const supportCompMut = await call(
      "/api/competitions/templates",
      "POST",
      `${supportUserCookie}; ${supportAdminCookie}`,
      { gameId: "space-blaster", title: "Illegal Support Template" },
    );
    check("SUPPORT role receives 403 on POST /api/competitions/templates", supportCompMut.status === 403, `status=${supportCompMut.status}`);

    const modCompMut = await call(
      "/api/competitions/templates",
      "POST",
      `${modUserCookie}; ${modAdminCookie}`,
      { gameId: "space-blaster", title: "Illegal Mod Template" },
    );
    check("MODERATOR role receives 403 on POST /api/competitions/templates", modCompMut.status === 403, `status=${modCompMut.status}`);

    // SUPPORT searches & views Player A thread
    const adminListRes = await call(`/api/admin/support/threads?query=${encodeURIComponent(playerAId)}`, "GET", supportAdminCookie);
    const adminListJson = (await adminListRes.json()) as any;
    check("SUPPORT lists & searches threads with Cache-Control: no-store", adminListRes.status === 200 && adminListRes.headers.get("cache-control") === "no-store" && adminListJson.threads?.some((t: any) => t.id === threadId));

    const adminDetailRes = await call(`/api/admin/support/threads/${threadId}`, "GET", supportAdminCookie);
    const adminDetailJson = (await adminDetailRes.json()) as any;
    check("SUPPORT views thread + player context summary", adminDetailRes.status === 200 && adminDetailJson.player?.id === playerAId && adminDetailJson.messages?.length === 1);

    // 6. Real-time Socket.IO notification when staff replies + unread count + audit log
    playerASocket = connectClient(base, {
      transports: ["websocket"],
      reconnection: false,
      extraHeaders: { Cookie: cookieA },
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Socket connect timeout")), 4000);
      playerASocket!.once("connect", () => {
        clearTimeout(timer);
        resolve();
      });
      playerASocket!.once("connect_error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const realtimePromise = new Promise<SupportUpdatePayload>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("support:update timeout")), 4000);
      playerASocket!.once("support:update", (payload: SupportUpdatePayload) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

    const staffReplyRes = await call(`/api/admin/support/threads/${threadId}/messages`, "POST", supportAdminCookie, {
      message: "We are investigating your match disconnect now.",
    });
    const staffReplyJson = (await staffReplyRes.json()) as any;
    check("SUPPORT staff reply succeeds (201) and transitions OPEN -> PENDING_PLAYER", staffReplyRes.status === 201 && staffReplyJson.status === "PENDING_PLAYER" && staffReplyJson.assignedAdminId === supportStaffId);

    const realtimeEvent = await realtimePromise;
    check("Connected player receives real-time support:update socket event on staff reply", realtimeEvent.threadId === threadId && realtimeEvent.senderRole === "STAFF" && realtimeEvent.status === "PENDING_PLAYER");

    const unreadBefore = (await (await call("/api/support/unread-count", "GET", cookieA)).json()) as any;
    check("Player unread count increments to 1 after staff reply", unreadBefore.unreadCount === 1 && unreadBefore.unreadThreadsCount === 1);

    const markReadRes = await call(`/api/support/threads/${threadId}/read`, "POST", cookieA, {});
    const markReadJson = (await markReadRes.json()) as any;
    check("Player mark-read clears unread count to 0", markReadRes.status === 200 && markReadJson.unreadCount === 0);

    // 7. Assignment + Audit logging
    const badAssign = await call(`/api/admin/support/threads/${threadId}/assign`, "PATCH", adminAdminCookie, {
      assignedAdminId: playerBId,
    });
    check("Assigning thread to non-staff user rejected (400)", badAssign.status === 400);

    const goodAssign = await call(`/api/admin/support/threads/${threadId}/assign`, "PATCH", adminAdminCookie, {
      assignedAdminId: modStaffId,
    });
    const goodAssignJson = (await goodAssign.json()) as any;
    check("ADMIN reassigns thread to MODERATOR (200)", goodAssign.status === 200 && goodAssignJson.assignedAdminId === modStaffId);

    // 8. Status transitions: RESOLVED (player can reopen) vs CLOSED (409 for player & staff)
    const resolveRes = await call(`/api/admin/support/threads/${threadId}/status`, "PATCH", modAdminCookie, {
      status: "RESOLVED",
      reason: "Issue fixed",
    });
    check("MODERATOR marks thread RESOLVED (200)", resolveRes.status === 200);

    const reopenReplyRes = await call(`/api/support/threads/${threadId}/messages`, "POST", cookieA, {
      message: "Actually I still see the issue after refreshing.",
    });
    const reopenReplyJson = (await reopenReplyRes.json()) as any;
    check("Player reply to RESOLVED thread reopens it cleanly to OPEN (201)", reopenReplyRes.status === 201 && reopenReplyJson.thread?.status === "OPEN");

    const closeRes = await call(`/api/admin/support/threads/${threadId}/status`, "PATCH", adminAdminCookie, {
      status: "CLOSED",
      reason: "Duplicate / finalized",
    });
    const closeJson = (await closeRes.json()) as any;
    check("ADMIN closes thread (200) with closedAt timestamp", closeRes.status === 200 && closeJson.status === "CLOSED" && Boolean(closeJson.closedAt));

    const closedPlayerReply = await call(`/api/support/threads/${threadId}/messages`, "POST", cookieA, {
      message: "Trying to reply after close",
    });
    check("Player reply to CLOSED thread rejected with 409 Conflict", closedPlayerReply.status === 409);

    const closedStaffReply = await call(`/api/admin/support/threads/${threadId}/messages`, "POST", supportAdminCookie, {
      message: "Staff reply after close",
    });
    check("Staff reply to CLOSED thread rejected with 409 Conflict", closedStaffReply.status === 409);

    // Verify all 3 admin audit log actions recorded
    const auditRes = await pool.query(
      `SELECT action FROM admin_audit_logs WHERE target_type = 'support_thread' AND target_id = $1`,
      [threadId],
    );
    const actions = new Set(auditRes.rows.map((r: any) => r.action));
    check(
      "Admin audit logs record reply, assignment, and status changes",
      actions.has("ADMIN_SUPPORT_REPLY") &&
        actions.has("ADMIN_SUPPORT_ASSIGN") &&
        actions.has("ADMIN_SUPPORT_STATUS_CHANGE"),
      `found=${Array.from(actions).join(",")}`,
    );

    // 9. Active open-thread cap (SUPPORT_MAX_ACTIVE_THREADS = 5)
    // Seed 4 open threads directly, then fire 3 concurrent POSTs -> exactly 1 succeeds (5th) and 2 get 409!
    for (let i = 0; i < SUPPORT_MAX_ACTIVE_THREADS - 1; i++) {
      const tid = `sup_cap_${suffix}_${i}`;
      await pool.query(
        `INSERT INTO support_threads (id, user_id, category, subject, status) VALUES ($1, $2, 'OTHER', $3, 'OPEN')`,
        [tid, playerCapId, `Seeded active thread ${i + 1}`],
      );
    }
    const concurrentBurst = await Promise.all([
      call("/api/support/threads", "POST", cookieCap, { category: "OTHER", subject: "Concurrent 1", message: "Body 1" }),
      call("/api/support/threads", "POST", cookieCap, { category: "OTHER", subject: "Concurrent 2", message: "Body 2" }),
      call("/api/support/threads", "POST", cookieCap, { category: "OTHER", subject: "Concurrent 3", message: "Body 3" }),
    ]);
    const burstStatuses = concurrentBurst.map((r) => r.status).sort();
    check(
      "Concurrent thread creation enforces max active threads cap atomically (one 201, two 409)",
      burstStatuses.filter((s) => s === 201).length === 1 && burstStatuses.filter((s) => s === 409).length === 2,
      `statuses=${burstStatuses.join(",")}`,
    );

    // 10. Per-user thread creation rate limit (5 per 15min -> 6th returns 429)
    let rateStatuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await call("/api/support/threads", "POST", cookieRate, {
        category: "BUG_REPORT",
        subject: `Rate limit check ${i + 1}`,
        message: `Testing creation rate limit ${i + 1}`,
      });
      rateStatuses.push(r.status);
    }
    check(
      "Thread creation rate limit blocks 6th request in 15min with HTTP 429",
      rateStatuses.slice(0, 5).every((s) => s === 201) && rateStatuses[5] === 429,
      `statuses=${rateStatuses.join(",")}`,
    );
  } finally {
    playerASocket?.disconnect();
    detachSupportRealtime();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await cleanup();
  }

  console.log(`\nSupport chat DB integration check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Fatal error in support-chat-db-check:", err);
  process.exit(1);
});
