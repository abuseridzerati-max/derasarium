import { Router } from "express";
import type { LobbyCountsPayload, QueueStateUpdatePayload } from "@derasarium/shared";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import { getLobbyCountsSnapshot, getPublicQueueState } from "./queue";

export type LobbyCountEmitter = {
  emit(event: "lobby:counts", payload: LobbyCountsPayload): unknown;
  emit(event: "queueStateUpdate", payload: QueueStateUpdatePayload): unknown;
};

/**
 * Broadcasts live in-memory per-game waiting counts and public queue entries.
 * Zero DB queries — reads exclusively from live matchmaking queue memory.
 */
export function emitLobbyCountsSnapshot(target: LobbyCountEmitter): void {
  const snapshot = getLobbyCountsSnapshot();
  const entries = getPublicQueueState();
  target.emit("lobby:counts", snapshot);
  target.emit("queueStateUpdate", {
    entries,
    counts: snapshot.counts,
    totalWaiting: snapshot.totalWaiting,
    updatedAt: snapshot.updatedAt,
  });
}

/**
 * Strictly DB-free public REST snapshot router for GET /api/matches/lobby-counts.
 * Rate-limited (120 req/min per IP), Cache-Control: no-store, zero PII.
 */
export function createLobbyCountsRouter(): Router {
  const router = Router();
  const lobbyCountsLimiter = createRateLimiterMiddleware({
    windowMs: 60 * 1000,
    maxRequests: 120,
    message: "Too many lobby count requests. Please wait a moment.",
  });

  router.get("/", lobbyCountsLimiter, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(getLobbyCountsSnapshot());
  });

  return router;
}
