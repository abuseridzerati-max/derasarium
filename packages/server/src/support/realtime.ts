import type { SupportUpdatePayload } from "@fugluck/shared";
import type { MatchmakingServer } from "../matchmaking";
import type { MatchmakingSocket } from "../matchmaking/socketAuth";

let supportIo: MatchmakingServer | null = null;

export function supportUserRoom(userId: string): string {
  return `support:user:${userId}`;
}

/**
 * Binds authenticated non-guest Socket.IO connections into per-user support rooms
 * so real-time support updates reach all open browser tabs for a player without
 * altering matchmaking queue or invite handlers.
 */
export function attachSupportRealtime(io: MatchmakingServer): void {
  supportIo = io;
  io.on("connection", (socket: MatchmakingSocket) => {
    if (!socket.data?.isGuest && typeof socket.data?.userId === "string" && socket.data.userId.length > 0) {
      void socket.join(supportUserRoom(socket.data.userId));
    }
  });
}

export function detachSupportRealtime(): void {
  supportIo = null;
}

export function emitSupportUpdateToUser(userId: string, payload: SupportUpdatePayload): void {
  if (!supportIo || !userId) return;
  supportIo.to(supportUserRoom(userId)).emit("support:update", payload);
}
