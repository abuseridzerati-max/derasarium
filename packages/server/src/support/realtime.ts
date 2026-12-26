import { isStaffOrigin } from "../config/cors";
import { eq } from "drizzle-orm";
import type { Namespace, Socket } from "socket.io";
import {
  hasPermission,
  type SupportTypingPayload,
  type SupportUpdatePayload,
} from "@derasarium/shared";
import { verifySessionToken, type SessionTokenPayload } from "../auth/jwt";
import { ADMIN_SESSION_COOKIE_NAME } from "../auth/middleware";
import { sessionUser, trackSessionSocket } from "../auth/session";
import { db } from "../db/client";
import { supportThreads } from "../db/schema";
import type { MatchmakingServer } from "../matchmaking";
import type { MatchmakingSocket } from "../matchmaking/socketAuth";
import { checkSocketRateLimit } from "../utils/rateLimiter";

const ADMIN_SUPPORT_STAFF_ROOM = "support:staff";
const MAX_THREAD_ID_LEN = 128;

type AdminSupportClientToServerEvents = {
  "support:typing": (payload: SupportTypingPayload) => void;
};

type AdminSupportServerToClientEvents = {
  "support:update": (payload: SupportUpdatePayload) => void;
  "support:typing": (payload: SupportTypingPayload) => void;
};

type AdminSupportSocketData = {
  userId: string;
  username: string;
  role: string;
  sessionPayload: SessionTokenPayload;
};

type AdminSupportNamespace = Namespace<
  AdminSupportClientToServerEvents,
  AdminSupportServerToClientEvents,
  Record<string, never>,
  AdminSupportSocketData
>;

type AdminSupportSocket = Socket<
  AdminSupportClientToServerEvents,
  AdminSupportServerToClientEvents,
  Record<string, never>,
  AdminSupportSocketData
>;

let supportIo: MatchmakingServer | null = null;
let adminSupportNs: AdminSupportNamespace | null = null;

export function supportUserRoom(userId: string): string {
  return `support:user:${userId}`;
}

function extractCookieByName(cookieHeader: string | undefined, cookieName: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === cookieName) {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}

/**
 * Binds authenticated non-guest players into per-user support rooms and mounts
 * the dedicated `/admin-support` Socket.IO namespace strictly gated by
 * `ac_admin_session` + `sessionPurpose === "admin"` + `SUPPORT_VIEW`.
 */
export function attachSupportRealtime(io: MatchmakingServer): void {
  supportIo = io;

  // Player-side support room + server-verified typing relay -> staff
  io.on("connection", (socket: MatchmakingSocket) => {
    if (socket.data?.isGuest || typeof socket.data?.userId !== "string" || socket.data.userId.length === 0) {
      return;
    }

    const verifiedUserId = socket.data.userId;
    const verifiedUsername = socket.data.username;
    void socket.join(supportUserRoom(verifiedUserId));

    socket.on("support:typing", (rawPayload: SupportTypingPayload) => {
      if (!rawPayload || typeof rawPayload !== "object" || typeof rawPayload.isTyping !== "boolean") {
        return;
      }
      if (!checkSocketRateLimit(verifiedUserId, "support-player-typing", 20, 10_000)) {
        return;
      }
      if (!adminSupportNs) return;

      const threadId =
        typeof rawPayload.threadId === "string" && rawPayload.threadId.trim().length > 0
          ? rawPayload.threadId.trim().slice(0, MAX_THREAD_ID_LEN)
          : undefined;

      // Always overwrite userId and username with server-verified socket.data
      adminSupportNs.to(ADMIN_SUPPORT_STAFF_ROOM).emit("support:typing", {
        threadId,
        isTyping: rawPayload.isTyping,
        senderRole: "PLAYER",
        userId: verifiedUserId,
        username: verifiedUsername,
      });
    });
  });

  // Dedicated staff support namespace
  const ns = io.of("/admin-support") as unknown as AdminSupportNamespace;
  adminSupportNs = ns;

  ns.use(async (socket: AdminSupportSocket, next) => {
    try {
      if (!isStaffOrigin(socket.handshake.headers.origin)) {
        next(new Error("unauthorized"));
        return;
      }
      const adminToken = extractCookieByName(socket.handshake.headers.cookie, ADMIN_SESSION_COOKIE_NAME);
      const payload = adminToken ? verifySessionToken(adminToken) : null;
      if (!payload || !payload.sub || payload.sessionPurpose !== "admin") {
        next(new Error("unauthorized"));
        return;
      }

      const user = await sessionUser(payload);
      if (!user || user.status !== "active" || !hasPermission(user.role, "SUPPORT_VIEW")) {
        next(new Error("unauthorized"));
        return;
      }

      socket.data.userId = user.id;
      socket.data.username = user.username;
      socket.data.role = user.role;
      socket.data.sessionPayload = payload;
      next();
    } catch {
      next(new Error("authentication_unavailable"));
    }
  });

  ns.on("connection", (socket: AdminSupportSocket) => {
    const payload = socket.data.sessionPayload;
    void socket.join(ADMIN_SUPPORT_STAFF_ROOM);

    const forget = trackSessionSocket(payload, () => socket.disconnect(true));
    const recheckInterval = setInterval(() => {
      void sessionUser(payload)
        .then((user) => {
          if (!user || user.status !== "active" || !hasPermission(user.role, "SUPPORT_VIEW")) {
            socket.disconnect(true);
            return;
          }
          socket.data.role = user.role;
        })
        .catch(() => {
          socket.disconnect(true);
        });
    }, 10_000);
    recheckInterval.unref();

    socket.once("disconnect", () => {
      clearInterval(recheckInterval);
      forget();
    });

    socket.on("support:typing", async (rawPayload: SupportTypingPayload) => {
      if (!hasPermission(socket.data.role, "SUPPORT_MANAGE")) return;
      if (!rawPayload || typeof rawPayload !== "object" || typeof rawPayload.isTyping !== "boolean") {
        return;
      }
      if (!checkSocketRateLimit(socket.data.userId, "support-staff-typing", 30, 10_000)) {
        return;
      }

      const rawThreadId = typeof rawPayload.threadId === "string" ? rawPayload.threadId.trim() : "";
      if (rawThreadId.length === 0 || rawThreadId.length > MAX_THREAD_ID_LEN) return;
      if (!supportIo) return;

      try {
        const [threadRow] = await db
          .select({ id: supportThreads.id, userId: supportThreads.userId })
          .from(supportThreads)
          .where(eq(supportThreads.id, rawThreadId))
          .limit(1);

        if (!threadRow) return;

        supportIo.to(supportUserRoom(threadRow.userId)).emit("support:typing", {
          threadId: threadRow.id,
          isTyping: rawPayload.isTyping,
          senderRole: "STAFF",
        });
      } catch {
        // Ephemeral typing failure is non-fatal
      }
    });
  });
}

export function detachSupportRealtime(): void {
  supportIo = null;
  adminSupportNs = null;
}

export function emitSupportUpdateToUser(userId: string, payload: SupportUpdatePayload): void {
  if (!supportIo || !userId) return;
  supportIo.to(supportUserRoom(userId)).emit("support:update", payload);
}

export function emitSupportUpdateToStaff(payload: SupportUpdatePayload): void {
  if (!adminSupportNs) return;
  adminSupportNs.to(ADMIN_SUPPORT_STAFF_ROOM).emit("support:update", payload);
}
