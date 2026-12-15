import { randomUUID } from "node:crypto";
import { Router } from "express";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  isValidSupportCategory,
  SUPPORT_ACTIVE_STATUSES,
  SUPPORT_MAX_ACTIVE_THREADS,
  validateSupportBody,
  validateSupportSubject,
  type SupportCategory,
  type SupportMessageItem,
  type SupportSenderRole,
  type SupportStatus,
  type SupportThreadSummary,
} from "@fugluck/shared";
import { attachSession, requireAuth } from "../auth/middleware";
import { db } from "../db/client";
import { supportMessages, supportThreads, users } from "../db/schema";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import { emitSupportUpdateToUser } from "../support/realtime";

// Distinct advisory lock namespace (wallet ledger uses 1094927180) so support
// thread cap checks never contend with wallet or match settlement locks.
const SUPPORT_LOCK_NAMESPACE = 1094927181;
const MAX_THREAD_ID_LEN = 128;

const supportReadLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 120,
  message: "Too many support requests. Please wait a moment.",
});

const supportCreateThreadLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  message: "You have created too many support threads recently. Please wait before opening another.",
});

const supportReplyLimiter = createRateLimiterMiddleware({
  windowMs: 5 * 60 * 1000,
  maxRequests: 20,
  message: "You are sending support messages too quickly. Please wait a moment.",
});

function parseThreadId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_THREAD_ID_LEN) return null;
  return trimmed;
}

function makePreview(body: string | null | undefined): string | null {
  if (!body) return null;
  const singleLine = body.replace(/\s+/g, " ").trim();
  return singleLine.length > 140 ? `${singleLine.slice(0, 137)}...` : singleLine;
}

async function getPlayerUnreadSummary(userId: string) {
  const [unreadRes] = await db.execute<{
    unread_count: number;
    unread_threads_count: number;
  }>(sql`
    SELECT
      COALESCE(COUNT(m.id), 0)::int AS unread_count,
      COALESCE(COUNT(DISTINCT m.thread_id), 0)::int AS unread_threads_count
    FROM support_messages m
    INNER JOIN support_threads t ON t.id = m.thread_id
    WHERE t.user_id = ${userId}
      AND m.sender_role = 'STAFF'
      AND m.created_at > t.player_last_read_at
  `).then((r) => r.rows);

  const [activeRes] = await db.execute<{ active_threads_count: number }>(sql`
    SELECT COUNT(*)::int AS active_threads_count
    FROM support_threads
    WHERE user_id = ${userId}
      AND status IN ('OPEN', 'PENDING_PLAYER')
  `).then((r) => r.rows);

  return {
    unreadCount: Number(unreadRes?.unread_count ?? 0),
    unreadThreadsCount: Number(unreadRes?.unread_threads_count ?? 0),
    activeThreadsCount: Number(activeRes?.active_threads_count ?? 0),
  };
}

export const supportRouter = Router();

supportRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

supportRouter.use(attachSession, requireAuth);

/**
 * GET /api/support/unread-count
 * Returns unread staff reply count and active thread count for the authenticated player.
 */
supportRouter.get("/unread-count", supportReadLimiter, async (req, res) => {
  const summary = await getPlayerUnreadSummary(req.userId!);
  res.json(summary);
});

/**
 * GET /api/support/threads
 * Lists only the authenticated player's support threads ordered by latest activity.
 */
supportRouter.get("/threads", supportReadLimiter, async (req, res) => {
  const userId = req.userId!;

  const rows = await db
    .select()
    .from(supportThreads)
    .where(eq(supportThreads.userId, userId))
    .orderBy(desc(supportThreads.lastMessageAt), desc(supportThreads.createdAt))
    .limit(50);

  if (rows.length === 0) {
    res.json({
      threads: [],
      maxActiveThreads: SUPPORT_MAX_ACTIVE_THREADS,
      activeThreadsCount: 0,
    });
    return;
  }

  const threadIds = rows.map((r) => r.id);

  // Batch unread counts per thread
  const unreadRows = await db.execute<{ thread_id: string; unread_count: number }>(sql`
    SELECT m.thread_id, COUNT(m.id)::int AS unread_count
    FROM support_messages m
    INNER JOIN support_threads t ON t.id = m.thread_id
    WHERE t.user_id = ${userId}
      AND m.sender_role = 'STAFF'
      AND m.created_at > t.player_last_read_at
    GROUP BY m.thread_id
  `).then((r) => r.rows);
  const unreadByThread = new Map(unreadRows.map((r) => [r.thread_id, Number(r.unread_count)]));

  // Batch latest message previews per thread
  const latestMessages = await db
    .select({
      threadId: supportMessages.threadId,
      body: supportMessages.body,
      createdAt: supportMessages.createdAt,
    })
    .from(supportMessages)
    .where(inArray(supportMessages.threadId, threadIds))
    .orderBy(desc(supportMessages.createdAt));

  const previewByThread = new Map<string, string | null>();
  for (const msg of latestMessages) {
    if (!previewByThread.has(msg.threadId)) {
      previewByThread.set(msg.threadId, makePreview(msg.body));
    }
  }

  const threads: SupportThreadSummary[] = rows.map((t) => ({
    id: t.id,
    category: t.category as SupportCategory,
    subject: t.subject,
    status: t.status as SupportStatus,
    lastMessageAt: t.lastMessageAt.toISOString(),
    lastMessageBy: t.lastMessageBy as SupportSenderRole,
    lastMessagePreview: previewByThread.get(t.id) ?? null,
    unreadCount: unreadByThread.get(t.id) ?? 0,
    playerLastReadAt: t.playerLastReadAt.toISOString(),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    closedAt: t.closedAt ? t.closedAt.toISOString() : null,
  }));

  const activeThreadsCount = rows.filter((r) =>
    (SUPPORT_ACTIVE_STATUSES as readonly string[]).includes(r.status),
  ).length;

  res.json({
    threads,
    maxActiveThreads: SUPPORT_MAX_ACTIVE_THREADS,
    activeThreadsCount,
  });
});

/**
 * POST /api/support/threads
 * Creates a new support thread and opening plain-text message for the authenticated player.
 */
supportRouter.post("/threads", supportCreateThreadLimiter, async (req, res) => {
  const userId = req.userId!;
  const { category, subject, message } = req.body ?? {};

  if (!isValidSupportCategory(category)) {
    res.status(400).json({ error: "Please choose a valid support category." });
    return;
  }

  const subjectResult = validateSupportSubject(subject);
  if (!subjectResult.valid) {
    res.status(400).json({ error: subjectResult.error });
    return;
  }

  const bodyResult = validateSupportBody(message);
  if (!bodyResult.valid) {
    res.status(400).json({ error: bodyResult.error });
    return;
  }

  const now = new Date();
  const threadId = `sup_${randomUUID()}`;
  const messageId = `smsg_${randomUUID()}`;

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SUPPORT_LOCK_NAMESPACE}, hashtext(${userId}))`);

    const activeCountRes = await tx.execute<{ cnt: number }>(sql`
      SELECT COUNT(*)::int AS cnt
      FROM support_threads
      WHERE user_id = ${userId}
        AND status IN ('OPEN', 'PENDING_PLAYER')
    `);
    const activeCount = Number(activeCountRes.rows[0]?.cnt ?? 0);
    if (activeCount >= SUPPORT_MAX_ACTIVE_THREADS) {
      return { capExceeded: true as const };
    }

    const [createdThread] = await tx
      .insert(supportThreads)
      .values({
        id: threadId,
        userId,
        category,
        subject: subjectResult.value,
        status: "OPEN",
        assignedAdminId: null,
        lastMessageAt: now,
        lastMessageBy: "PLAYER",
        playerLastReadAt: now,
        staffLastReadAt: null,
        createdAt: now,
        updatedAt: now,
        closedAt: null,
      })
      .returning();

    const [createdMessage] = await tx
      .insert(supportMessages)
      .values({
        id: messageId,
        threadId,
        senderUserId: userId,
        senderRole: "PLAYER",
        body: bodyResult.value,
        createdAt: now,
      })
      .returning();

    const [senderRow] = await tx
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    return {
      capExceeded: false as const,
      thread: createdThread,
      message: createdMessage,
      senderUsername: senderRow?.username ?? null,
    };
  });

  if (outcome.capExceeded) {
    res.status(409).json({
      error: `You can have at most ${SUPPORT_MAX_ACTIVE_THREADS} active support threads open at once. Please wait for an existing thread to be resolved or closed.`,
    });
    return;
  }

  emitSupportUpdateToUser(userId, {
    threadId: outcome.thread.id,
    event: "created",
    status: "OPEN",
    senderRole: "PLAYER",
    updatedAt: outcome.thread.updatedAt.toISOString(),
  });

  const threadSummary: SupportThreadSummary = {
    id: outcome.thread.id,
    category: outcome.thread.category as SupportCategory,
    subject: outcome.thread.subject,
    status: outcome.thread.status as SupportStatus,
    lastMessageAt: outcome.thread.lastMessageAt.toISOString(),
    lastMessageBy: outcome.thread.lastMessageBy as SupportSenderRole,
    lastMessagePreview: makePreview(outcome.message.body),
    unreadCount: 0,
    playerLastReadAt: outcome.thread.playerLastReadAt.toISOString(),
    createdAt: outcome.thread.createdAt.toISOString(),
    updatedAt: outcome.thread.updatedAt.toISOString(),
    closedAt: null,
  };

  const messageItem: SupportMessageItem = {
    id: outcome.message.id,
    threadId: outcome.message.threadId,
    senderUserId: outcome.message.senderUserId,
    senderUsername: outcome.senderUsername,
    senderRole: "PLAYER",
    body: outcome.message.body,
    createdAt: outcome.message.createdAt.toISOString(),
  };

  res.status(201).json({
    thread: threadSummary,
    messages: [messageItem],
  });
});

/**
 * GET /api/support/threads/:id
 * Returns one support thread and its ordered plain-text messages if owned by the authenticated player.
 */
supportRouter.get("/threads/:id", supportReadLimiter, async (req, res) => {
  const userId = req.userId!;
  const threadId = parseThreadId(req.params.id);
  if (!threadId) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const [thread] = await db
    .select()
    .from(supportThreads)
    .where(and(eq(supportThreads.id, threadId), eq(supportThreads.userId, userId)))
    .limit(1);

  if (!thread) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const msgRows = await db
    .select({
      id: supportMessages.id,
      threadId: supportMessages.threadId,
      senderUserId: supportMessages.senderUserId,
      senderUsername: users.username,
      senderRole: supportMessages.senderRole,
      body: supportMessages.body,
      createdAt: supportMessages.createdAt,
    })
    .from(supportMessages)
    .leftJoin(users, eq(users.id, supportMessages.senderUserId))
    .where(eq(supportMessages.threadId, thread.id))
    .orderBy(asc(supportMessages.createdAt));

  const unreadCount = msgRows.filter(
    (m) => m.senderRole === "STAFF" && m.createdAt.getTime() > thread.playerLastReadAt.getTime(),
  ).length;

  const messages: SupportMessageItem[] = msgRows.map((m) => ({
    id: m.id,
    threadId: m.threadId,
    senderUserId: m.senderUserId,
    senderUsername: m.senderRole === "STAFF" ? "Fugluck Support" : (m.senderUsername ?? null),
    senderRole: m.senderRole as SupportSenderRole,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
  }));

  const threadSummary: SupportThreadSummary = {
    id: thread.id,
    category: thread.category as SupportCategory,
    subject: thread.subject,
    status: thread.status as SupportStatus,
    lastMessageAt: thread.lastMessageAt.toISOString(),
    lastMessageBy: thread.lastMessageBy as SupportSenderRole,
    lastMessagePreview: makePreview(msgRows.at(-1)?.body),
    unreadCount,
    playerLastReadAt: thread.playerLastReadAt.toISOString(),
    createdAt: thread.createdAt.toISOString(),
    updatedAt: thread.updatedAt.toISOString(),
    closedAt: thread.closedAt ? thread.closedAt.toISOString() : null,
  };

  res.json({ thread: threadSummary, messages });
});

/**
 * POST /api/support/threads/:id/messages
 * Appends a player reply to their own thread.
 * - Rejects CLOSED threads with 409 Conflict.
 * - Reopens RESOLVED threads cleanly to OPEN (enforcing the active threads cap atomically).
 * - Transitions PENDING_PLAYER -> OPEN.
 */
supportRouter.post("/threads/:id/messages", supportReplyLimiter, async (req, res) => {
  const userId = req.userId!;
  const threadId = parseThreadId(req.params.id);
  if (!threadId) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const bodyResult = validateSupportBody(req.body?.message ?? req.body?.body);
  if (!bodyResult.valid) {
    res.status(400).json({ error: bodyResult.error });
    return;
  }

  const now = new Date();
  const messageId = `smsg_${randomUUID()}`;

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SUPPORT_LOCK_NAMESPACE}, hashtext(${userId}))`);

    const lockedRows = await tx.execute<{
      id: string;
      user_id: string;
      status: string;
      category: string;
      subject: string;
      created_at: Date;
    }>(sql`
      SELECT id, user_id, status, category, subject, created_at
      FROM support_threads
      WHERE id = ${threadId} AND user_id = ${userId}
      FOR UPDATE
    `);

    const threadRow = lockedRows.rows[0];
    if (!threadRow) {
      return { kind: "not_found" as const };
    }

    if (threadRow.status === "CLOSED") {
      return { kind: "closed" as const };
    }

    if (threadRow.status === "RESOLVED") {
      const activeCountRes = await tx.execute<{ cnt: number }>(sql`
        SELECT COUNT(*)::int AS cnt
        FROM support_threads
        WHERE user_id = ${userId}
          AND status IN ('OPEN', 'PENDING_PLAYER')
      `);
      const activeCount = Number(activeCountRes.rows[0]?.cnt ?? 0);
      if (activeCount >= SUPPORT_MAX_ACTIVE_THREADS) {
        return { kind: "cap_exceeded" as const };
      }
    }

    const nextStatus: SupportStatus = "OPEN";

    const [createdMessage] = await tx
      .insert(supportMessages)
      .values({
        id: messageId,
        threadId: threadRow.id,
        senderUserId: userId,
        senderRole: "PLAYER",
        body: bodyResult.value,
        createdAt: now,
      })
      .returning();

    const [updatedThread] = await tx
      .update(supportThreads)
      .set({
        status: nextStatus,
        lastMessageAt: now,
        lastMessageBy: "PLAYER",
        playerLastReadAt: sql`GREATEST(${now}, ${supportThreads.lastMessageAt})`,
        updatedAt: now,
        closedAt: null,
      })
      .where(eq(supportThreads.id, threadRow.id))
      .returning();

    const [senderRow] = await tx
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    return {
      kind: "ok" as const,
      thread: updatedThread,
      message: createdMessage,
      senderUsername: senderRow?.username ?? null,
    };
  });

  if (outcome.kind === "not_found") {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  if (outcome.kind === "closed") {
    res.status(409).json({
      error: "This support thread is closed. Please start a new thread if you still need help.",
    });
    return;
  }

  if (outcome.kind === "cap_exceeded") {
    res.status(409).json({
      error: `You already have ${SUPPORT_MAX_ACTIVE_THREADS} active support threads open and cannot reopen this thread right now.`,
    });
    return;
  }

  emitSupportUpdateToUser(userId, {
    threadId: outcome.thread.id,
    event: "message",
    status: outcome.thread.status as SupportStatus,
    senderRole: "PLAYER",
    updatedAt: outcome.thread.updatedAt.toISOString(),
  });

  const messageItem: SupportMessageItem = {
    id: outcome.message.id,
    threadId: outcome.message.threadId,
    senderUserId: outcome.message.senderUserId,
    senderUsername: outcome.senderUsername,
    senderRole: "PLAYER",
    body: outcome.message.body,
    createdAt: outcome.message.createdAt.toISOString(),
  };

  res.status(201).json({
    thread: {
      id: outcome.thread.id,
      category: outcome.thread.category as SupportCategory,
      subject: outcome.thread.subject,
      status: outcome.thread.status as SupportStatus,
      lastMessageAt: outcome.thread.lastMessageAt.toISOString(),
      lastMessageBy: outcome.thread.lastMessageBy as SupportSenderRole,
      lastMessagePreview: makePreview(outcome.message.body),
      unreadCount: 0,
      playerLastReadAt: outcome.thread.playerLastReadAt.toISOString(),
      createdAt: outcome.thread.createdAt.toISOString(),
      updatedAt: outcome.thread.updatedAt.toISOString(),
      closedAt: outcome.thread.closedAt ? outcome.thread.closedAt.toISOString() : null,
    } satisfies SupportThreadSummary,
    message: messageItem,
  });
});

/**
 * POST /api/support/threads/:id/read
 * Marks all staff replies in the owned thread as read using GREATEST(now(), last_message_at).
 */
supportRouter.post("/threads/:id/read", supportReadLimiter, async (req, res) => {
  const userId = req.userId!;
  const threadId = parseThreadId(req.params.id);
  if (!threadId) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const [updated] = await db
    .update(supportThreads)
    .set({
      playerLastReadAt: sql`GREATEST(now(), ${supportThreads.lastMessageAt})`,
    })
    .where(and(eq(supportThreads.id, threadId), eq(supportThreads.userId, userId)))
    .returning({
      id: supportThreads.id,
      playerLastReadAt: supportThreads.playerLastReadAt,
    });

  if (!updated) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const summary = await getPlayerUnreadSummary(userId);
  res.json({
    threadId: updated.id,
    playerLastReadAt: updated.playerLastReadAt.toISOString(),
    ...summary,
  });
});
