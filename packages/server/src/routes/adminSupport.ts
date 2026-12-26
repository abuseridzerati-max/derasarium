import { randomUUID } from "node:crypto";
import { Router } from "express";
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import {
  hasPermission,
  isValidSupportCategory,
  isValidSupportStatus,
  validateSupportBody,
  type AdminSupportPlayerContext,
  type AdminSupportStaffOption,
  type AdminSupportThreadSummary,
  type SupportCategory,
  type SupportMessageItem,
  type SupportSenderRole,
  type SupportStatus,
} from "@derasarium/shared";
import { requirePermission } from "../auth/permissions";
import { db } from "../db/client";
import { adminAuditLogs, supportMessages, supportThreads, users } from "../db/schema";
import { getBalances } from "../wallet/ledger";
import { emitSupportUpdateToStaff, emitSupportUpdateToUser } from "../support/realtime";

const STAFF_ROLES = ["OWNER", "SUPER_ADMIN", "ADMIN", "MODERATOR", "SUPPORT"] as const;
const MAX_ID_LEN = 128;

function parseId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ID_LEN) return null;
  return trimmed;
}

function makePreview(body: string | null | undefined): string | null {
  if (!body) return null;
  const singleLine = body.replace(/\s+/g, " ").trim();
  return singleLine.length > 140 ? `${singleLine.slice(0, 137)}...` : singleLine;
}

export const adminSupportRouter = Router();

adminSupportRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

/**
 * GET /api/admin/support/staff
 * Lists active staff accounts eligible for support thread assignment.
 */
adminSupportRouter.get("/staff", requirePermission("SUPPORT_VIEW"), async (_req, res) => {
  const staffRows = await db
    .select({
      id: users.id,
      username: users.username,
      role: users.role,
    })
    .from(users)
    .where(and(inArray(users.role, [...STAFF_ROLES]), eq(users.status, "active")))
    .orderBy(asc(users.username));

  const staff: AdminSupportStaffOption[] = staffRows.map((row) => ({
    id: row.id,
    username: row.username,
    role: row.role,
  }));

  res.json({ staff });
});

/**
 * GET /api/admin/support/threads
 * Lists support threads with status, category, assignment, and search filters.
 */
adminSupportRouter.get("/threads", requirePermission("SUPPORT_VIEW"), async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
  const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
  const assigned = typeof req.query.assigned === "string" ? req.query.assigned.trim() : "";
  const query = typeof req.query.query === "string" ? req.query.query.trim() : "";
  const page = Math.max(1, Number(req.query.page ?? 1) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 25) || 25));
  const offset = (page - 1) * limit;

  const conditions = [];
  if (status === "ACTIVE") {
    conditions.push(inArray(supportThreads.status, ["OPEN", "PENDING_PLAYER"]));
  } else if (status && status !== "ALL" && isValidSupportStatus(status)) {
    conditions.push(eq(supportThreads.status, status));
  }
  if (category && category !== "ALL" && isValidSupportCategory(category)) {
    conditions.push(eq(supportThreads.category, category));
  }
  if (assigned === "me") {
    conditions.push(eq(supportThreads.assignedAdminId, req.userId!));
  } else if (assigned === "unassigned") {
    conditions.push(isNull(supportThreads.assignedAdminId));
  } else if (assigned && assigned !== "ALL") {
    conditions.push(eq(supportThreads.assignedAdminId, assigned));
  }

  if (query.length > 0) {
    const escaped = `%${query}%`;
    conditions.push(
      or(
        eq(supportThreads.id, query),
        ilike(supportThreads.subject, escaped),
        ilike(users.username, escaped),
        ilike(users.email, escaped),
      ),
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const rows = await db
    .select({
      thread: supportThreads,
      playerUsername: users.username,
      playerEmail: users.email,
      playerStatus: users.status,
    })
    .from(supportThreads)
    .innerJoin(users, eq(users.id, supportThreads.userId))
    .where(whereClause)
    .orderBy(desc(supportThreads.lastMessageAt), desc(supportThreads.createdAt))
    .limit(limit)
    .offset(offset);

  const [totalRes] = await db
    .select({ value: count() })
    .from(supportThreads)
    .innerJoin(users, eq(users.id, supportThreads.userId))
    .where(whereClause);

  // Global status counts for filter pills
  const statusCountsRows = await db.execute<{ status: string; cnt: number }>(sql`
    SELECT status, COUNT(*)::int AS cnt
    FROM support_threads
    GROUP BY status
  `).then((r) => r.rows);

  const statusCounts: Record<SupportStatus, number> = {
    OPEN: 0,
    PENDING_PLAYER: 0,
    RESOLVED: 0,
    CLOSED: 0,
  };
  for (const r of statusCountsRows) {
    if (isValidSupportStatus(r.status)) {
      statusCounts[r.status] = Number(r.cnt);
    }
  }

  // Total staff-unread threads across open/pending queues
  const [staffUnreadSummary] = await db.execute<{ unread_threads: number }>(sql`
    SELECT COUNT(DISTINCT t.id)::int AS unread_threads
    FROM support_threads t
    INNER JOIN support_messages m ON m.thread_id = t.id
    WHERE t.status IN ('OPEN', 'PENDING_PLAYER')
      AND m.sender_role = 'PLAYER'
      AND (t.staff_last_read_at IS NULL OR m.created_at > t.staff_last_read_at)
  `).then((r) => r.rows);

  const threadIds = rows.map((r) => r.thread.id);
  const assignedAdminIds = Array.from(
    new Set(rows.map((r) => r.thread.assignedAdminId).filter((id): id is string => Boolean(id))),
  );

  const adminNameMap = new Map<string, string>();
  if (assignedAdminIds.length > 0) {
    const adminRows = await db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(inArray(users.id, assignedAdminIds));
    for (const a of adminRows) {
      adminNameMap.set(a.id, a.username);
    }
  }

  const unreadByThread = new Map<string, number>();
  const countByThread = new Map<string, number>();
  const priorityByThread = new Map<string, AdminSupportThreadSummary['priority']>();
  const previewByThread = new Map<string, string | null>();

  if (threadIds.length > 0) {
    const priorities = await db.execute<{ target_id: string; priority: 'Low' | 'Normal' | 'High' | 'Urgent' }>(sql`
      SELECT DISTINCT ON (target_id) target_id, details->>'kind' AS priority
      FROM admin_audit_logs WHERE action='COMMAND_ENTRY' AND target_type='cc_support'
        AND target_id IN (${sql.join(threadIds.map((id) => sql`${id}`), sql`, `)})
        AND details->>'kind' IN ('Low','Normal','High','Urgent')
      ORDER BY target_id, created_at DESC
    `);
    for (const item of priorities.rows) priorityByThread.set(item.target_id, item.priority);
    const messageStats = await db.execute<{
      thread_id: string;
      total_count: number;
      unread_count: number;
    }>(sql`
      SELECT
        m.thread_id,
        COUNT(m.id)::int AS total_count,
        COUNT(m.id) FILTER (
          WHERE m.sender_role = 'PLAYER'
            AND (t.staff_last_read_at IS NULL OR m.created_at > t.staff_last_read_at)
        )::int AS unread_count
      FROM support_messages m
      INNER JOIN support_threads t ON t.id = m.thread_id
      WHERE m.thread_id IN (${sql.join(threadIds.map((id) => sql`${id}`), sql`, `)})
      GROUP BY m.thread_id
    `).then((r) => r.rows);

    for (const s of messageStats) {
      countByThread.set(s.thread_id, Number(s.total_count));
      unreadByThread.set(s.thread_id, Number(s.unread_count));
    }

    const latestMsgs = await db
      .selectDistinctOn([supportMessages.threadId], {
        threadId: supportMessages.threadId,
        body: supportMessages.body,
        createdAt: supportMessages.createdAt,
      })
      .from(supportMessages)
      .where(inArray(supportMessages.threadId, threadIds))
      .orderBy(supportMessages.threadId, desc(supportMessages.createdAt));

    for (const m of latestMsgs) {
      if (!previewByThread.has(m.threadId)) {
        previewByThread.set(m.threadId, makePreview(m.body));
      }
    }
  }

  const threads: AdminSupportThreadSummary[] = rows.map((r) => ({
    id: r.thread.id,
    userId: r.thread.userId,
    playerUsername: r.playerUsername,
    playerEmail: r.playerEmail,
    playerStatus: r.playerStatus,
    category: r.thread.category as SupportCategory,
    subject: r.thread.subject,
    priority: priorityByThread.get(r.thread.id) ?? 'Normal',
    status: r.thread.status as SupportStatus,
    assignedAdminId: r.thread.assignedAdminId,
    assignedAdminUsername: r.thread.assignedAdminId ? (adminNameMap.get(r.thread.assignedAdminId) ?? null) : null,
    lastMessageAt: r.thread.lastMessageAt.toISOString(),
    lastMessageBy: r.thread.lastMessageBy as SupportSenderRole,
    lastMessagePreview: previewByThread.get(r.thread.id) ?? null,
    unreadForStaffCount: unreadByThread.get(r.thread.id) ?? 0,
    messageCount: countByThread.get(r.thread.id) ?? 0,
    staffLastReadAt: r.thread.staffLastReadAt ? r.thread.staffLastReadAt.toISOString() : null,
    playerLastReadAt: r.thread.playerLastReadAt.toISOString(),
    createdAt: r.thread.createdAt.toISOString(),
    updatedAt: r.thread.updatedAt.toISOString(),
    closedAt: r.thread.closedAt ? r.thread.closedAt.toISOString() : null,
  }));

  const activeCount = statusCounts.OPEN + statusCounts.PENDING_PLAYER;

  res.json({
    threads,
    total: totalRes?.value ?? 0,
    page,
    limit,
    statusCounts,
    activeCount,
    staffUnreadThreadsCount: Number(staffUnreadSummary?.unread_threads ?? 0),
  });
});

/**
 * GET /api/admin/support/threads/:id
 * Returns full thread conversation + player context, and marks thread read by staff.
 */
adminSupportRouter.get("/threads/:id", requirePermission("SUPPORT_VIEW"), async (req, res) => {
  const threadId = parseId(req.params.id);
  if (!threadId) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const [updatedThread] = await db
    .update(supportThreads)
    .set({
      staffLastReadAt: sql`GREATEST(now(), ${supportThreads.lastMessageAt})`,
    })
    .where(eq(supportThreads.id, threadId))
    .returning();

  if (!updatedThread) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const [playerRow] = await db
    .select()
    .from(users)
    .where(eq(users.id, updatedThread.userId))
    .limit(1);

  if (!playerRow) {
    res.status(404).json({ error: "Player account not found." });
    return;
  }

  let assignedAdminUsername: string | null = null;
  if (updatedThread.assignedAdminId) {
    const [assignedRow] = await db
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, updatedThread.assignedAdminId))
      .limit(1);
    assignedAdminUsername = assignedRow?.username ?? null;
  }

  const [balances, openCountRes, msgRows] = await Promise.all([
    hasPermission(req.sessionUser!.role,'WALLET_VIEW') ? getBalances(playerRow.id) : null,
    db.execute<{ cnt: number }>(sql`
      SELECT COUNT(*)::int AS cnt
      FROM support_threads
      WHERE user_id = ${playerRow.id}
        AND status IN ('OPEN', 'PENDING_PLAYER')
    `),
    db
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
      .where(eq(supportMessages.threadId, updatedThread.id))
      .orderBy(asc(supportMessages.createdAt)),
  ]);

  const messages: SupportMessageItem[] = msgRows.map((m) => ({
    id: m.id,
    threadId: m.threadId,
    senderUserId: m.senderUserId,
    senderUsername: m.senderUsername ?? null,
    senderRole: m.senderRole as SupportSenderRole,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
  }));

  const threadSummary: AdminSupportThreadSummary = {
    id: updatedThread.id,
    userId: updatedThread.userId,
    playerUsername: playerRow.username,
    playerEmail: playerRow.email,
    playerStatus: playerRow.status,
    category: updatedThread.category as SupportCategory,
    subject: updatedThread.subject,
    status: updatedThread.status as SupportStatus,
    assignedAdminId: updatedThread.assignedAdminId,
    assignedAdminUsername,
    lastMessageAt: updatedThread.lastMessageAt.toISOString(),
    lastMessageBy: updatedThread.lastMessageBy as SupportSenderRole,
    lastMessagePreview: makePreview(msgRows.at(-1)?.body),
    unreadForStaffCount: 0,
    messageCount: msgRows.length,
    staffLastReadAt: updatedThread.staffLastReadAt ? updatedThread.staffLastReadAt.toISOString() : null,
    playerLastReadAt: updatedThread.playerLastReadAt.toISOString(),
    createdAt: updatedThread.createdAt.toISOString(),
    updatedAt: updatedThread.updatedAt.toISOString(),
    closedAt: updatedThread.closedAt ? updatedThread.closedAt.toISOString() : null,
  };

  const playerContext: AdminSupportPlayerContext = {
    id: playerRow.id,
    username: playerRow.username,
    email: playerRow.email,
    role: playerRow.role,
    status: playerRow.status,
    isEmailVerified: playerRow.isEmailVerified ?? false,
    coinsBalance: balances?.coins ?? null,
    gamesPlayed: playerRow.gamesPlayed,
    gamesWon: playerRow.gamesWon,
    openThreadsCount: Number(openCountRes.rows[0]?.cnt ?? 0),
    createdAt: playerRow.createdAt.toISOString(),
  };

  const readPayload = {
    threadId: updatedThread.id,
    event: "read" as const,
    status: updatedThread.status as SupportStatus,
    senderRole: "STAFF" as const,
    updatedAt: updatedThread.updatedAt.toISOString(),
    playerUserId: updatedThread.userId,
    playerUsername: playerRow.username,
    playerLastReadAt: updatedThread.playerLastReadAt.toISOString(),
    staffLastReadAt: updatedThread.staffLastReadAt ? updatedThread.staffLastReadAt.toISOString() : null,
  };
  emitSupportUpdateToUser(updatedThread.userId, readPayload);
  emitSupportUpdateToStaff(readPayload);

  res.json({
    thread: threadSummary,
    player: playerContext,
    messages,
  });
});

/**
 * POST /api/admin/support/threads/:id/messages
 * Sends a staff reply atomically with row lock + audit log + real-time notify.
 */
adminSupportRouter.post("/threads/:id/messages", requirePermission("SUPPORT_MANAGE"), async (req, res) => {
  const adminUserId = req.userId!;
  const threadId = parseId(req.params.id);
  if (!threadId) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const bodyResult = validateSupportBody(req.body?.message ?? req.body?.body);
  if (!bodyResult.valid) {
    res.status(400).json({ error: bodyResult.error });
    return;
  }

  const requestedStatus = req.body?.status;
  if (requestedStatus !== undefined) {
    if (
      !isValidSupportStatus(requestedStatus) ||
      requestedStatus === "CLOSED"
    ) {
      res.status(400).json({ error: "Invalid post-reply status. Choose OPEN, PENDING_PLAYER, or RESOLVED." });
      return;
    }
  }

  const now = new Date();
  const messageId = `smsg_${randomUUID()}`;

  const outcome = await db.transaction(async (tx) => {
    const locked = await tx.execute<{
      id: string;
      user_id: string;
      status: string;
      assigned_admin_id: string | null;
    }>(sql`
      SELECT id, user_id, status, assigned_admin_id
      FROM support_threads
      WHERE id = ${threadId}
      FOR UPDATE
    `);

    const threadRow = locked.rows[0];
    if (!threadRow) {
      return { kind: "not_found" as const };
    }

    if (threadRow.status === "CLOSED") {
      return { kind: "closed" as const };
    }

    const previousStatus = threadRow.status as SupportStatus;
    const nextStatus: SupportStatus = requestedStatus
      ? (requestedStatus as SupportStatus)
      : previousStatus === "OPEN" || previousStatus === "RESOLVED"
        ? "PENDING_PLAYER"
        : previousStatus;

    const assignedAdminId = threadRow.assigned_admin_id ?? adminUserId;

    const [createdMessage] = await tx
      .insert(supportMessages)
      .values({
        id: messageId,
        threadId: threadRow.id,
        senderUserId: adminUserId,
        senderRole: "STAFF",
        body: bodyResult.value,
        createdAt: now,
      })
      .returning();

    const [updatedThread] = await tx
      .update(supportThreads)
      .set({
        status: nextStatus,
        assignedAdminId,
        lastMessageAt: now,
        lastMessageBy: "STAFF",
        staffLastReadAt: sql`GREATEST(${now}, ${supportThreads.lastMessageAt})`,
        updatedAt: now,
        closedAt: null,
      })
      .where(eq(supportThreads.id, threadRow.id))
      .returning();

    await tx.insert(adminAuditLogs).values({
      id: `audit_${randomUUID()}`,
      adminUserId,
      action: "ADMIN_SUPPORT_REPLY",
      targetType: "support_thread",
      targetId: threadRow.id,
      reason: `Staff reply sent (${previousStatus} -> ${nextStatus})`,
      details: {
        messageId,
        playerUserId: threadRow.user_id,
        previousStatus,
        newStatus: nextStatus,
        autoAssigned: threadRow.assigned_admin_id === null,
      },
    });

    const [staffUser] = await tx
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, adminUserId))
      .limit(1);

    return {
      kind: "ok" as const,
      thread: updatedThread,
      message: createdMessage,
      staffUsername: staffUser?.username ?? null,
    };
  });

  if (outcome.kind === "not_found") {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  if (outcome.kind === "closed") {
    res.status(409).json({ error: "Cannot reply to a closed thread. Reopen the thread status first." });
    return;
  }

  const staffMessageItem: SupportMessageItem = {
    id: outcome.message.id,
    threadId: outcome.message.threadId,
    senderUserId: outcome.message.senderUserId,
    senderUsername: outcome.staffUsername,
    senderRole: "STAFF",
    body: outcome.message.body,
    createdAt: outcome.message.createdAt.toISOString(),
  };

  const playerMessageItem: SupportMessageItem = {
    ...staffMessageItem,
    senderUsername: "Derasarium Support",
  };

  const basePayload = {
    threadId: outcome.thread.id,
    event: "message" as const,
    status: outcome.thread.status as SupportStatus,
    senderRole: "STAFF" as const,
    updatedAt: outcome.thread.updatedAt.toISOString(),
    playerUserId: outcome.thread.userId,
    playerLastReadAt: outcome.thread.playerLastReadAt.toISOString(),
    staffLastReadAt: outcome.thread.staffLastReadAt ? outcome.thread.staffLastReadAt.toISOString() : null,
  };

  emitSupportUpdateToUser(outcome.thread.userId, {
    ...basePayload,
    message: playerMessageItem,
  });
  emitSupportUpdateToStaff({
    ...basePayload,
    message: staffMessageItem,
  });

  res.status(201).json({
    message: staffMessageItem,
    status: outcome.thread.status,
    assignedAdminId: outcome.thread.assignedAdminId,
    updatedAt: outcome.thread.updatedAt.toISOString(),
  });
});

/**
 * PATCH /api/admin/support/threads/:id/status
 * Updates thread status atomically with row lock + audit log + real-time notify.
 */
adminSupportRouter.patch("/threads/:id/status", requirePermission("SUPPORT_MANAGE"), async (req, res) => {
  const adminUserId = req.userId!;
  const threadId = parseId(req.params.id);
  if (!threadId) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const { status, reason } = req.body ?? {};
  if (!isValidSupportStatus(status)) {
    res.status(400).json({ error: "Invalid support status. Must be OPEN, PENDING_PLAYER, RESOLVED, or CLOSED." });
    return;
  }

  const trimmedReason =
    typeof reason === "string" && reason.trim().length > 0
      ? reason.trim().slice(0, 300)
      : `Status updated to ${status}`;
  const now = new Date();

  const outcome = await db.transaction(async (tx) => {
    const locked = await tx.execute<{
      id: string;
      user_id: string;
      status: string;
    }>(sql`
      SELECT id, user_id, status
      FROM support_threads
      WHERE id = ${threadId}
      FOR UPDATE
    `);

    const threadRow = locked.rows[0];
    if (!threadRow) {
      return { kind: "not_found" as const };
    }

    const previousStatus = threadRow.status as SupportStatus;
    const closedAt = status === "CLOSED" ? now : null;

    const [updatedThread] = await tx
      .update(supportThreads)
      .set({
        status,
        closedAt,
        updatedAt: now,
      })
      .where(eq(supportThreads.id, threadRow.id))
      .returning();

    await tx.insert(adminAuditLogs).values({
      id: `audit_${randomUUID()}`,
      adminUserId,
      action: "ADMIN_SUPPORT_STATUS_CHANGE",
      targetType: "support_thread",
      targetId: threadRow.id,
      reason: trimmedReason,
      details: {
        playerUserId: threadRow.user_id,
        previousStatus,
        newStatus: status,
      },
    });

    return { kind: "ok" as const, thread: updatedThread };
  });

  if (outcome.kind === "not_found") {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const statusPayload = {
    threadId: outcome.thread.id,
    event: "status" as const,
    status: outcome.thread.status as SupportStatus,
    updatedAt: outcome.thread.updatedAt.toISOString(),
    playerUserId: outcome.thread.userId,
    playerLastReadAt: outcome.thread.playerLastReadAt.toISOString(),
    staffLastReadAt: outcome.thread.staffLastReadAt ? outcome.thread.staffLastReadAt.toISOString() : null,
  };
  emitSupportUpdateToUser(outcome.thread.userId, statusPayload);
  emitSupportUpdateToStaff(statusPayload);

  res.json({
    id: outcome.thread.id,
    status: outcome.thread.status,
    closedAt: outcome.thread.closedAt ? outcome.thread.closedAt.toISOString() : null,
    updatedAt: outcome.thread.updatedAt.toISOString(),
  });
});

/**
 * PATCH /api/admin/support/threads/:id/assign
 * Assigns or unassigns a staff member atomically with audit logging.
 */
adminSupportRouter.patch("/threads/:id/assign", requirePermission("SUPPORT_MANAGE"), async (req, res) => {
  const adminUserId = req.userId!;
  const threadId = parseId(req.params.id);
  if (!threadId) {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  const rawAssignee = req.body?.assignedAdminId;
  let nextAssigneeId: string | null = null;
  if (rawAssignee !== null && rawAssignee !== undefined && rawAssignee !== "") {
    const parsed = parseId(rawAssignee);
    if (!parsed) {
      res.status(400).json({ error: "Invalid staff assignee ID." });
      return;
    }
    nextAssigneeId = parsed;
  }

  const now = new Date();

  const outcome = await db.transaction(async (tx) => {
    const locked = await tx.execute<{
      id: string;
      user_id: string;
      assigned_admin_id: string | null;
    }>(sql`
      SELECT id, user_id, assigned_admin_id
      FROM support_threads
      WHERE id = ${threadId}
      FOR UPDATE
    `);

    const threadRow = locked.rows[0];
    if (!threadRow) {
      return { kind: "not_found" as const };
    }

    let assigneeUsername: string | null = null;
    if (nextAssigneeId) {
      const [assignee] = await tx
        .select({ id: users.id, username: users.username, role: users.role, status: users.status })
        .from(users)
        .where(eq(users.id, nextAssigneeId))
        .limit(1);

      if (
        !assignee ||
        assignee.status !== "active" ||
        !(STAFF_ROLES as readonly string[]).includes(assignee.role)
      ) {
        return { kind: "invalid_assignee" as const };
      }
      assigneeUsername = assignee.username;
    }

    const [updatedThread] = await tx
      .update(supportThreads)
      .set({
        assignedAdminId: nextAssigneeId,
        updatedAt: now,
      })
      .where(eq(supportThreads.id, threadRow.id))
      .returning();

    await tx.insert(adminAuditLogs).values({
      id: `audit_${randomUUID()}`,
      adminUserId,
      action: "ADMIN_SUPPORT_ASSIGN",
      targetType: "support_thread",
      targetId: threadRow.id,
      reason: nextAssigneeId ? `Assigned thread to ${assigneeUsername}` : "Unassigned thread",
      details: {
        playerUserId: threadRow.user_id,
        previousAssignedAdminId: threadRow.assigned_admin_id,
        assignedAdminId: nextAssigneeId,
      },
    });

    return {
      kind: "ok" as const,
      thread: updatedThread,
      assigneeUsername,
    };
  });

  if (outcome.kind === "not_found") {
    res.status(404).json({ error: "Support thread not found." });
    return;
  }

  if (outcome.kind === "invalid_assignee") {
    res.status(400).json({ error: "Assignee must be an active staff account." });
    return;
  }

  emitSupportUpdateToStaff({
    threadId: outcome.thread.id,
    event: "assign",
    status: outcome.thread.status as SupportStatus,
    updatedAt: outcome.thread.updatedAt.toISOString(),
    playerUserId: outcome.thread.userId,
  });

  res.json({
    id: outcome.thread.id,
    assignedAdminId: outcome.thread.assignedAdminId,
    assignedAdminUsername: outcome.assigneeUsername,
    updatedAt: outcome.thread.updatedAt.toISOString(),
  });
});
