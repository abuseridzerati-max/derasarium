// Guard with centralized disposable database check before anything else
import "./require-disposable-test-database.ts";
import { tournamentTestDatabase } from "./tournament-test-database.ts";

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { Server } from "socket.io";
import { io as connectClient, type Socket as ClientSocket } from "socket.io-client";
import type { SupportUpdatePayload } from "@derasarium/shared";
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

function connectSocket(url: string, cookie?: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = connectClient(url, {
      forceNew: true,
      transports: ["websocket"],
      reconnection: false,
      ...(cookie ? { extraHeaders: { Cookie: cookie } } : {}),
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error(`Socket connect timeout (${url})`));
    }, 4000);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

async function expectSocketRejected(url: string, cookie?: string): Promise<boolean> {
  try {
    const s = await connectSocket(url, cookie);
    s.disconnect();
    return false;
  } catch {
    return true;
  }
}

function waitForEvent<T>(socket: ClientSocket, event: string, predicate?: (payload: T) => boolean, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload: T) => {
      if (!predicate || predicate(payload)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      }
    };
    socket.on(event, handler);
  });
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
  const playerBurstId = `sup_pbr_${suffix}`;
  const playerRateId = `sup_pr_${suffix}`;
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
    [playerAId, playerBId, playerBurstId, playerRateId, supportStaffId, modStaffId, adminStaffId, pwHash],
  );

  const cookieA = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerAId }, pwHash)}`;
  const cookieB = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerBId }, pwHash)}`;
  const cookieBurst = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerBurstId }, pwHash)}`;
  const cookieRate = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: playerRateId }, pwHash)}`;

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

  let playerASocket: ClientSocket | null = null;
  let staffSocket: ClientSocket | null = null;

  try {
    // 1. Unauthenticated 401 rejections on chat & admin endpoints
    check("Unauthenticated GET /api/support/chat rejected (401)", (await call("/api/support/chat")).status === 401);
    check(
      "Unauthenticated POST /api/support/chat/messages rejected (401)",
      (await call("/api/support/chat/messages", "POST", undefined, { message: "Hi" })).status === 401,
    );
    check(
      "Unauthenticated POST /api/support/chat/read rejected (401)",
      (await call("/api/support/chat/read", "POST", undefined, {})).status === 401,
    );
    check("Unauthenticated GET /api/admin/support/threads rejected (401)", (await call("/api/admin/support/threads")).status === 401);

    // 2. Fresh player GET /api/support/chat returns { conversation: null, messages: [] } with 0 DB writes
    const emptyChatRes = await call("/api/support/chat", "GET", cookieA);
    const emptyChatJson = emptyChatRes.status === 200 ? ((await emptyChatRes.json()) as any) : null;
    const preRows = await pool.query(`SELECT COUNT(*)::int AS cnt FROM support_threads WHERE user_id = $1`, [playerAId]);
    check(
      "Fresh player GET /api/support/chat returns { conversation: null, messages: [] } with zero DB writes",
      emptyChatRes.status === 200 &&
        emptyChatRes.headers.get("cache-control") === "no-store" &&
        emptyChatJson?.conversation === null &&
        Array.isArray(emptyChatJson?.messages) &&
        emptyChatJson.messages.length === 0 &&
        Number(preRows.rows[0]?.cnt ?? -1) === 0,
      `status=${emptyChatRes.status}`,
    );

    // 3. Validation bounds on POST /api/support/chat/messages
    check(
      "Empty chat message rejected (400)",
      (await call("/api/support/chat/messages", "POST", cookieA, { message: "   \n  " })).status === 400,
    );
    check(
      "Too-long chat message rejected (400)",
      (await call("/api/support/chat/messages", "POST", cookieA, { message: "x".repeat(2001) })).status === 400,
    );

    // 4. First chat message with no subject/category auto-creates canonical thread + preserves XSS text verbatim
    const xssPayload = "<img src=x onerror=alert(1)> Hello support";
    const firstMsgRes = await call("/api/support/chat/messages", "POST", cookieA, { message: xssPayload });
    const firstMsgJson = firstMsgRes.status === 201 ? ((await firstMsgRes.json()) as any) : null;
    const threadId: string = firstMsgJson?.conversation?.id ?? "";
    check(
      "First POST /api/support/chat/messages (no subject/category) returns 201 with Cache-Control: no-store",
      firstMsgRes.status === 201 && firstMsgRes.headers.get("cache-control") === "no-store",
      `status=${firstMsgRes.status}`,
    );
    check(
      "Auto-created canonical chat uses subject='Support Chat', category='OTHER', status='OPEN', and preserves plain text verbatim",
      Boolean(threadId) &&
        firstMsgJson?.conversation?.subject === "Support Chat" &&
        firstMsgJson?.conversation?.category === "OTHER" &&
        firstMsgJson?.conversation?.status === "OPEN" &&
        firstMsgJson?.message?.body === xssPayload,
      `conv=${JSON.stringify(firstMsgJson?.conversation ?? null)}`,
    );

    // 5. Concurrent first-message burst creates strictly 1 thread row and persists all 3 messages
    const burstResponses = await Promise.all([
      call("/api/support/chat/messages", "POST", cookieBurst, { message: "Burst message 1" }),
      call("/api/support/chat/messages", "POST", cookieBurst, { message: "Burst message 2" }),
      call("/api/support/chat/messages", "POST", cookieBurst, { message: "Burst message 3" }),
    ]);
    const burstThreadRows = await pool.query(`SELECT id FROM support_threads WHERE user_id = $1`, [playerBurstId]);
    const burstMsgRows = await pool.query(
      `SELECT m.id FROM support_messages m INNER JOIN support_threads t ON t.id = m.thread_id WHERE t.user_id = $1`,
      [playerBurstId],
    );
    check(
      "Concurrent first-message burst (3 parallel POSTs) creates strictly 1 thread and persists all 3 messages",
      burstResponses.every((r) => r.status === 201) &&
        burstThreadRows.rows.length === 1 &&
        burstMsgRows.rows.length === 3,
      `statuses=${burstResponses.map((r) => r.status).join(",")}, threads=${burstThreadRows.rows.length}, msgs=${burstMsgRows.rows.length}`,
    );

    // 6. Strict IDOR isolation across players
    const chatBRes = await call("/api/support/chat", "GET", cookieB);
    const chatBJson = chatBRes.status === 200 ? ((await chatBRes.json()) as any) : null;
    check(
      "Player B GET /api/support/chat returns null/empty and never leaks Player A's conversation",
      chatBRes.status === 200 && chatBJson?.conversation === null && Array.isArray(chatBJson?.messages) && chatBJson.messages.length === 0,
    );
    if (threadId) {
      check(
        "Player B cannot access Player A's thread via legacy /threads/:id (404 IDOR guard)",
        (await call(`/api/support/threads/${threadId}`, "GET", cookieB)).status === 404,
      );
    }

    // 7. Staff login & RBAC verification (SUPPORT + MODERATOR + ADMIN; standard user denied)
    check(
      "Standard user with admin-purpose cookie denied /api/admin/support/threads (403)",
      (await call("/api/admin/support/threads", "GET", playerForgedAdminCookie)).status === 403,
    );

    const supportLoginRes = await call("/api/admin/login", "POST", undefined, { username: supportStaffId, password });
    const supportAdminCookie = supportLoginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    check(
      "SUPPORT role signs into /api/admin/login (200)",
      supportLoginRes.status === 200 && supportAdminCookie.startsWith(`${ADMIN_SESSION_COOKIE_NAME}=`),
    );

    const modLoginRes = await call("/api/admin/login", "POST", undefined, { username: modStaffId, password });
    const modAdminCookie = modLoginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    check(
      "MODERATOR role signs into /api/admin/login (200)",
      modLoginRes.status === 200 && modAdminCookie.startsWith(`${ADMIN_SESSION_COOKIE_NAME}=`),
    );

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

    // 8. /admin-support Socket.IO namespace security checks
    const adminNsUrl = `${base}/admin-support`;
    check("Unauthenticated socket rejected from /admin-support", await expectSocketRejected(adminNsUrl));
    check("Player ac_session cookie rejected from /admin-support", await expectSocketRejected(adminNsUrl, cookieA));
    check(
      "Standard user with admin-purpose cookie rejected from /admin-support",
      await expectSocketRejected(adminNsUrl, playerForgedAdminCookie),
    );

    let staffConnected = false;
    try {
      staffSocket = await connectSocket(adminNsUrl, supportAdminCookie);
      staffConnected = true;
    } catch {
      staffConnected = false;
    }
    check("Authenticated SUPPORT staff with ac_admin_session accepted on /admin-support", staffConnected);

    // Connect Player A socket
    playerASocket = await connectSocket(base, cookieA);

    // 9. Bidirectional real-time delivery + typing indicators
    if (staffSocket && threadId) {
      const staffRecvPromise = waitForEvent<SupportUpdatePayload>(
        staffSocket,
        "support:update",
        (p) => p.threadId === threadId && p.senderRole === "PLAYER" && p.event === "message",
      ).catch(() => null);

      const secondPlayerMsgRes = await call("/api/support/chat/messages", "POST", cookieA, {
        message: "Second live message from player",
      });
      const secondPlayerMsgJson = secondPlayerMsgRes.status === 201 ? ((await secondPlayerMsgRes.json()) as any) : null;
      const staffEvt = await staffRecvPromise;
      check(
        "Player message delivers real-time support:update with full message object to /admin-support staff socket",
        secondPlayerMsgRes.status === 201 &&
          Boolean(staffEvt) &&
          staffEvt?.message?.id === secondPlayerMsgJson?.message?.id &&
          staffEvt?.message?.body === "Second live message from player" &&
          staffEvt?.playerUserId === playerAId,
        `evt=${JSON.stringify(staffEvt)}`,
      );

      // Staff views thread (marks read) and replies -> Player receives full message via Socket.IO
      const adminDetailRes = await call(`/api/admin/support/threads/${threadId}`, "GET", supportAdminCookie);
      const adminDetailJson = (await adminDetailRes.json()) as any;
      check(
        "SUPPORT views thread + player context summary",
        adminDetailRes.status === 200 && adminDetailJson.player?.id === playerAId && adminDetailJson.messages?.length === 2,
      );

      const playerRecvPromise = waitForEvent<SupportUpdatePayload>(
        playerASocket,
        "support:update",
        (p) => p.threadId === threadId && p.senderRole === "STAFF" && p.event === "message",
      ).catch(() => null);

      const staffReplyRes = await call(`/api/admin/support/threads/${threadId}/messages`, "POST", supportAdminCookie, {
        message: "Live reply from Derasarium Support!",
      });
      const staffReplyJson = (await staffReplyRes.json()) as any;
      const playerEvt = await playerRecvPromise;
      check(
        "Staff reply succeeds (201), transitions OPEN -> PENDING_PLAYER, and delivers full message to player socket",
        staffReplyRes.status === 201 &&
          staffReplyJson.status === "PENDING_PLAYER" &&
          staffReplyJson.assignedAdminId === supportStaffId &&
          Boolean(playerEvt) &&
          playerEvt?.message?.id === staffReplyJson.message?.id &&
          playerEvt?.message?.body === "Live reply from Derasarium Support!",
        `evt=${JSON.stringify(playerEvt)}`,
      );

      // status=ACTIVE includes both OPEN (burst player) and PENDING_PLAYER (player A) + activeCount
      const activeListRes = await call("/api/admin/support/threads?status=ACTIVE", "GET", supportAdminCookie);
      const activeListJson = (await activeListRes.json()) as any;
      const activeStatuses = new Set((activeListJson.threads ?? []).map((t: any) => t.status));
      check(
        "GET /api/admin/support/threads?status=ACTIVE returns OPEN and PENDING_PLAYER chats plus activeCount",
        activeListRes.status === 200 &&
          activeListRes.headers.get("cache-control") === "no-store" &&
          activeStatuses.has("OPEN") &&
          activeStatuses.has("PENDING_PLAYER") &&
          typeof activeListJson.activeCount === "number" &&
          activeListJson.activeCount >= 2,
        `statuses=${Array.from(activeStatuses).join(",")}, activeCount=${activeListJson.activeCount}`,
      );

      // Typing indicators: Player -> Staff (server-verified userId/username, ignoring spoofed fields)
      const staffTypingPromise = waitForEvent<any>(
        staffSocket,
        "support:typing",
        (p) => p.senderRole === "PLAYER" && p.isTyping === true,
      ).catch(() => null);
      playerASocket.emit("support:typing", {
        threadId,
        isTyping: true,
        userId: "spoofed_attacker_id",
        username: "spoofed_user",
      });
      const staffTypingEvt = await staffTypingPromise;
      check(
        "Player typing event reaches /admin-support staff with server-verified userId & username",
        Boolean(staffTypingEvt) && staffTypingEvt?.userId === playerAId && staffTypingEvt?.username === playerAId,
        `typing=${JSON.stringify(staffTypingEvt)}`,
      );

      // Typing indicators: Staff -> Player (target looked up by threadId in DB)
      const playerTypingPromise = waitForEvent<any>(
        playerASocket,
        "support:typing",
        (p) => p.senderRole === "STAFF" && p.isTyping === true,
      ).catch(() => null);
      staffSocket.emit("support:typing", {
        threadId,
        isTyping: true,
      });
      const playerTypingEvt = await playerTypingPromise;
      check(
        "Staff typing event reaches target player socket via DB thread lookup",
        Boolean(playerTypingEvt) && playerTypingEvt?.threadId === threadId && playerTypingEvt?.senderRole === "STAFF",
        `typing=${JSON.stringify(playerTypingEvt)}`,
      );

      // Player mark-read via POST /api/support/chat/read clears unread and emits "read" to staff
      const unreadBefore = (await (await call("/api/support/unread-count", "GET", cookieA)).json()) as any;
      check("Player unread count is 1 before mark-read", unreadBefore.unreadCount === 1);

      const staffReadPromise = waitForEvent<SupportUpdatePayload>(
        staffSocket,
        "support:update",
        (p) => p.threadId === threadId && p.event === "read",
      ).catch(() => null);

      const readRes = await call("/api/support/chat/read", "POST", cookieA, {});
      const readJson = readRes.status === 200 ? ((await readRes.json()) as any) : null;
      const staffReadEvt = await staffReadPromise;
      check(
        "POST /api/support/chat/read clears unread count to 0 and emits 'read' update to staff",
        readRes.status === 200 &&
          readJson?.unreadCount === 0 &&
          Boolean(staffReadEvt) &&
          Boolean(staffReadEvt?.playerLastReadAt),
        `status=${readRes.status}, readEvt=${JSON.stringify(staffReadEvt)}`,
      );

      // Assignment + Audit logs
      check(
        "Assigning thread to non-staff user rejected (400)",
        (await call(`/api/admin/support/threads/${threadId}/assign`, "PATCH", adminAdminCookie, { assignedAdminId: playerBId })).status === 400,
      );
      const goodAssign = await call(`/api/admin/support/threads/${threadId}/assign`, "PATCH", adminAdminCookie, {
        assignedAdminId: modStaffId,
      });
      const goodAssignJson = (await goodAssign.json()) as any;
      check("ADMIN reassigns chat to MODERATOR (200)", goodAssign.status === 200 && goodAssignJson.assignedAdminId === modStaffId);

      // Seamless chat reopen from RESOLVED and CLOSED
      check(
        "MODERATOR marks chat RESOLVED (200)",
        (await call(`/api/admin/support/threads/${threadId}/status`, "PATCH", modAdminCookie, { status: "RESOLVED", reason: "Fixed" })).status === 200,
      );

      // Staff replying on a RESOLVED chat reopens cleanly to PENDING_PLAYER (stays Active)
      const staffReopenRes = await call(`/api/admin/support/threads/${threadId}/messages`, "POST", modAdminCookie, {
        message: "Following up just in case!",
      });
      const staffReopenJson = (await staffReopenRes.json()) as any;
      check(
        "Staff reply on RESOLVED chat reopens it to PENDING_PLAYER",
        staffReopenRes.status === 201 && staffReopenJson.status === "PENDING_PLAYER",
        `status=${staffReopenJson.status}`,
      );

      // Close chat, then player sends a new chat message -> seamlessly reopens to OPEN with closedAt=null
      check(
        "ADMIN marks chat CLOSED (200)",
        (await call(`/api/admin/support/threads/${threadId}/status`, "PATCH", adminAdminCookie, { status: "CLOSED", reason: "Done" })).status === 200,
      );

      const playerReopenRes = await call("/api/support/chat/messages", "POST", cookieA, {
        message: "Hi again, quick follow-up question!",
      });
      const playerReopenJson = playerReopenRes.status === 201 ? ((await playerReopenRes.json()) as any) : null;
      check(
        "Player sending chat message on CLOSED conversation seamlessly reopens same chat to OPEN with closedAt=null",
        playerReopenRes.status === 201 &&
          playerReopenJson?.conversation?.id === threadId &&
          playerReopenJson?.conversation?.status === "OPEN" &&
          playerReopenJson?.conversation?.closedAt === null,
        `status=${playerReopenRes.status}, conv=${JSON.stringify(playerReopenJson?.conversation ?? null)}`,
      );

      // Verify GET /api/support/chat returns full chronological history + staffLastReadAt
      const fullChatRes = await call("/api/support/chat", "GET", cookieA);
      const fullChatJson = (await fullChatRes.json()) as any;
      check(
        "GET /api/support/chat returns conversation with staffLastReadAt and full chronological history (5 messages)",
        fullChatRes.status === 200 &&
          fullChatJson?.conversation?.id === threadId &&
          Boolean(fullChatJson?.conversation?.staffLastReadAt) &&
          Array.isArray(fullChatJson?.messages) &&
          fullChatJson.messages.length === 5,
        `count=${fullChatJson?.messages?.length}`,
      );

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
    } else {
      check("Skipped bidirectional/typing/reopen checks because /admin-support or /chat/messages failed", false);
    }

    // 10. Chat message burst rate limit (30 per 5min -> 31st returns 429)
    const rateStatuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      const r = await call("/api/support/chat/messages", "POST", cookieRate, {
        message: `Rate limit check ${i + 1}`,
      });
      rateStatuses.push(r.status);
    }
    check(
      "Chat message rate limit allows 30 messages in 5min and blocks 31st with HTTP 429",
      rateStatuses.slice(0, 30).every((s) => s === 201) && rateStatuses[30] === 429,
      `first30_201=${rateStatuses.slice(0, 30).filter((s) => s === 201).length}, status31=${rateStatuses[30]}`,
    );
  } finally {
    playerASocket?.disconnect();
    staffSocket?.disconnect();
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
