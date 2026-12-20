import { randomUUID } from "node:crypto";
import {
  REMATCH_OFFER_TTL_MS,
  REMATCH_POST_MATCH_WINDOW_MS,
  type FriendMatchRules,
  type RematchEndedPayload,
  type RematchOfferedPayload,
  type RematchStartedPayload,
  type RematchUnavailableCode,
  type RematchUnavailablePayload,
  type RematchWaitingPayload,
  type TurnMatchSeat,
} from "@derasarium/shared";
import type { MatchmakingSocket } from "./socketAuth";

export { REMATCH_OFFER_TTL_MS, REMATCH_POST_MATCH_WINDOW_MS };

const MAX_ID_LENGTH = 128;

export type RematchMode = "PvP" | "Friend";

export type RematchPlayerInput = {
  userId: string;
  username: string;
  socket: MatchmakingSocket;
};

export type RematchLaunchParams = {
  gameId: string;
  p1: RematchPlayerInput;
  p2: RematchPlayerInput;
  currency: "COINS";
  stake: number;
  seed: number;
  mode: RematchMode;
  previousMatchId?: string;
  customRules?: FriendMatchRules;
};

export type RematchLaunchOutcome = {
  matchId: string | null;
  insufficientUserIds?: string[];
  errorMessage?: string;
};

export type RematchManagerDeps = {
  isUserBusy?: (userId: string) => boolean;
  removeFromQueue?: (socket: MatchmakingSocket) => void;
  clearPendingInvites?: (a: MatchmakingSocket, b: MatchmakingSocket) => void;
  generateSeed?: () => number;
  launchMatch?: (params: RematchLaunchParams) => Promise<RematchLaunchOutcome>;
  now?: () => number;
};

export type OpenRematchWindowInput = {
  matchId: string;
  gameId: string;
  mode: string;
  currency: string;
  stake: number;
  customRules?: FriendMatchRules;
  p1: RematchPlayerInput;
  p2: RematchPlayerInput;
};

export type OpenedRematchWindowInfo = {
  matchId: string;
  gameId: string;
  currency: "COINS";
  stake: number;
  windowExpiresAt: number;
  windowTtlMs: number;
  serverTimeMs: number;
};

type RematchPlayerState = {
  userId: string;
  username: string;
  socket: MatchmakingSocket;
};

type ActiveRematchOffer = {
  offerId: string;
  fromUserId: string;
  fromUsername: string;
  toUserId: string;
  toUsername: string;
  createdAt: number;
  expiresAt: number;
  ttlMs: number;
  timer: ReturnType<typeof setTimeout>;
};

type RematchWindowState = {
  originalMatchId: string;
  gameId: string;
  mode: RematchMode;
  currency: "COINS";
  stake: number;
  customRules?: FriendMatchRules;
  players: [RematchPlayerState, RematchPlayerState];
  openedAt: number;
  windowExpiresAt: number;
  windowTtlMs: number;
  windowTimer: ReturnType<typeof setTimeout> | null;
  offeredByUserIds: Set<string>;
  activeOffer: ActiveRematchOffer | null;
  status: "OPEN" | "STARTING" | "CLOSED";
};

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === "object" && timer !== null && "unref" in timer) {
    (timer as { unref: () => void }).unref();
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseBoundedId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_ID_LENGTH) return null;
  return trimmed;
}

function emitUnavailable(
  socket: MatchmakingSocket,
  matchId: string,
  code: RematchUnavailableCode,
  reason: string,
): void {
  if (!socket.connected) return;
  const payload: RematchUnavailablePayload = { matchId, code, reason };
  socket.emit("rematch:unavailable", payload);
  socket.emit("rematchUnavailable", payload);
}

export class RematchManager {
  private deps: RematchManagerDeps;
  private defaultPostMatchWindowMs: number;
  private defaultOfferTtlMs: number;
  private postMatchWindowOverrideMs: number | null = null;
  private offerTtlOverrideMs: number | null = null;
  private windowsByMatchId = new Map<string, RematchWindowState>();
  private socketToMatchId = new Map<MatchmakingSocket, string>();

  constructor(
    deps: RematchManagerDeps = {},
    options?: { postMatchWindowMs?: number; offerTtlMs?: number },
  ) {
    this.deps = { ...deps };
    this.defaultPostMatchWindowMs = options?.postMatchWindowMs ?? REMATCH_POST_MATCH_WINDOW_MS;
    this.defaultOfferTtlMs = options?.offerTtlMs ?? REMATCH_OFFER_TTL_MS;
  }

  configureDeps(partial: Partial<RematchManagerDeps>): void {
    this.deps = { ...this.deps, ...partial };
  }

  configureTimersForTests(options: {
    postMatchWindowMs?: number | null;
    offerTtlMs?: number | null;
  }): void {
    if (process.env.NODE_ENV !== "test") {
      throw new Error("Rematch timer test controls require NODE_ENV=test.");
    }
    if ("postMatchWindowMs" in options) {
      this.postMatchWindowOverrideMs = options.postMatchWindowMs ?? null;
    }
    if ("offerTtlMs" in options) {
      this.offerTtlOverrideMs = options.offerTtlMs ?? null;
    }
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private effectivePostMatchWindowMs(): number {
    return this.postMatchWindowOverrideMs ?? this.defaultPostMatchWindowMs;
  }

  private effectiveOfferTtlMs(): number {
    return this.offerTtlOverrideMs ?? this.defaultOfferTtlMs;
  }

  private playerForSocket(window: RematchWindowState, socket: MatchmakingSocket): RematchPlayerState | null {
    const userId = socket.data?.userId;
    if (typeof userId !== "string" || userId.length === 0) return null;
    if (window.players[0].socket === socket && window.players[0].userId === userId) {
      return window.players[0];
    }
    if (window.players[1].socket === socket && window.players[1].userId === userId) {
      return window.players[1];
    }
    return null;
  }

  private otherPlayer(window: RematchWindowState, player: RematchPlayerState): RematchPlayerState {
    return window.players[0] === player ? window.players[1] : window.players[0];
  }

  private detachWindow(window: RematchWindowState): void {
    if (window.windowTimer) {
      clearTimeout(window.windowTimer);
      window.windowTimer = null;
    }
    if (window.activeOffer) {
      clearTimeout(window.activeOffer.timer);
      window.activeOffer = null;
    }
    if (this.windowsByMatchId.get(window.originalMatchId) === window) {
      this.windowsByMatchId.delete(window.originalMatchId);
    }
    for (const player of window.players) {
      if (this.socketToMatchId.get(player.socket) === window.originalMatchId) {
        this.socketToMatchId.delete(player.socket);
      }
    }
  }

  openWindow(input: OpenRematchWindowInput): OpenedRematchWindowInfo | null {
    const matchId = parseBoundedId(input.matchId);
    if (!matchId) return null;
    if (input.currency !== "COINS") return null;
    if (input.mode !== "PvP" && input.mode !== "Friend") return null;
    if (!input.p1.userId || !input.p2.userId || input.p1.userId === input.p2.userId) return null;
    if (!input.p1.socket.connected || !input.p2.socket.connected) return null;
    if (!Number.isFinite(input.stake) || input.stake < 0) return null;

    const existing = this.windowsByMatchId.get(matchId);
    if (existing) {
      existing.status = "CLOSED";
      this.detachWindow(existing);
    }

    // Clear stale socket bindings from earlier windows if sockets stayed connected.
    for (const sock of [input.p1.socket, input.p2.socket]) {
      const priorMatchId = this.socketToMatchId.get(sock);
      if (priorMatchId && priorMatchId !== matchId) {
        this.socketToMatchId.delete(sock);
      }
    }

    const effectiveStake =
      input.p1.socket.data.isGuest || input.p2.socket.data.isGuest ? 0 : Math.floor(input.stake);
    const openedAt = this.now();
    const windowTtlMs = this.effectivePostMatchWindowMs();
    const windowExpiresAt = openedAt + windowTtlMs;

    const windowState: RematchWindowState = {
      originalMatchId: matchId,
      gameId: input.gameId,
      mode: input.mode,
      currency: "COINS",
      stake: effectiveStake,
      customRules: input.customRules,
      players: [
        { userId: input.p1.userId, username: input.p1.username, socket: input.p1.socket },
        { userId: input.p2.userId, username: input.p2.username, socket: input.p2.socket },
      ],
      openedAt,
      windowExpiresAt,
      windowTtlMs,
      windowTimer: null,
      offeredByUserIds: new Set<string>(),
      activeOffer: null,
      status: "OPEN",
    };

    windowState.windowTimer = setTimeout(() => {
      this.onWindowTimeout(matchId);
    }, windowTtlMs);
    unrefTimer(windowState.windowTimer);

    this.windowsByMatchId.set(matchId, windowState);
    this.socketToMatchId.set(input.p1.socket, matchId);
    this.socketToMatchId.set(input.p2.socket, matchId);

    return {
      matchId,
      gameId: input.gameId,
      currency: "COINS",
      stake: effectiveStake,
      windowExpiresAt,
      windowTtlMs,
      serverTimeMs: openedAt,
    };
  }

  private onWindowTimeout(matchId: string): void {
    const window = this.windowsByMatchId.get(matchId);
    if (!window || window.status !== "OPEN") return;
    window.windowTimer = null;
    // Let an in-flight 15s offer complete or expire on its own timer.
    if (window.activeOffer !== null) return;

    window.status = "CLOSED";
    this.detachWindow(window);
    for (const player of window.players) {
      emitUnavailable(player.socket, matchId, "WINDOW_CLOSED", "Rematch window closed.");
    }
  }

  offerRematch(socket: MatchmakingSocket, payload: unknown): void {
    if (!isPlainObject(payload)) {
      emitUnavailable(socket, "", "INVALID_REQUEST", "Invalid rematch request.");
      return;
    }
    const matchId = parseBoundedId(payload.matchId);
    if (!matchId) {
      emitUnavailable(socket, "", "INVALID_REQUEST", "Invalid rematch request.");
      return;
    }

    const window = this.windowsByMatchId.get(matchId);
    const player = window ? this.playerForSocket(window, socket) : null;
    if (!window || !player || window.status !== "OPEN") {
      emitUnavailable(socket, matchId, "WINDOW_CLOSED", "Rematch is no longer available.");
      return;
    }

    const now = this.now();

    if (window.activeOffer) {
      if (window.activeOffer.fromUserId === player.userId) {
        emitUnavailable(socket, matchId, "ALREADY_OFFERED", "You can only send one rematch offer per match.");
        return;
      }
      if (window.activeOffer.toUserId === player.userId) {
        if (now > window.activeOffer.expiresAt) {
          this.expireOffer(matchId, window.activeOffer.offerId);
          return;
        }
        window.offeredByUserIds.add(player.userId);
        void this.consumeOfferAndStartMatch(window);
        return;
      }
    }

    if (now > window.windowExpiresAt) {
      window.status = "CLOSED";
      this.detachWindow(window);
      for (const p of window.players) {
        emitUnavailable(p.socket, matchId, "WINDOW_CLOSED", "Rematch window closed.");
      }
      return;
    }

    if (window.offeredByUserIds.has(player.userId)) {
      emitUnavailable(socket, matchId, "ALREADY_OFFERED", "You can only send one rematch offer per match.");
      return;
    }

    const opponent = this.otherPlayer(window, player);
    if (!player.socket.connected || !opponent.socket.connected) {
      window.status = "CLOSED";
      this.detachWindow(window);
      for (const p of window.players) {
        emitUnavailable(p.socket, matchId, "OPPONENT_LEFT", "Opponent left.");
      }
      return;
    }

    if (this.deps.isUserBusy?.(player.userId) || this.deps.isUserBusy?.(opponent.userId)) {
      emitUnavailable(socket, matchId, "BUSY", "A player is already in another match.");
      return;
    }

    window.offeredByUserIds.add(player.userId);
    const offerId = randomUUID();
    const ttlMs = this.effectiveOfferTtlMs();
    const expiresAt = now + ttlMs;
    const timer = setTimeout(() => {
      this.expireOffer(matchId, offerId);
    }, ttlMs);
    unrefTimer(timer);

    window.activeOffer = {
      offerId,
      fromUserId: player.userId,
      fromUsername: player.username,
      toUserId: opponent.userId,
      toUsername: opponent.username,
      createdAt: now,
      expiresAt,
      ttlMs,
      timer,
    };

    const senderNextSeat: TurnMatchSeat = window.players[0] === player ? "p2" : "p1";
    const opponentNextSeat: TurnMatchSeat = window.players[0] === opponent ? "p2" : "p1";

    const waitingPayload: RematchWaitingPayload = {
      matchId,
      offerId,
      toUsername: opponent.username,
      expiresAt,
      ttlMs,
      remainingMs: ttlMs,
      serverTimeMs: now,
      currency: window.currency,
      stake: window.stake,
      yourNextSeat: senderNextSeat,
    };
    const offeredPayload: RematchOfferedPayload = {
      matchId,
      offerId,
      fromUserId: player.userId,
      fromUsername: player.username,
      expiresAt,
      ttlMs,
      remainingMs: ttlMs,
      serverTimeMs: now,
      gameId: window.gameId,
      currency: window.currency,
      stake: window.stake,
      yourNextSeat: opponentNextSeat,
    };

    if (player.socket.connected) {
      player.socket.emit("rematch:waiting", waitingPayload);
      player.socket.emit("rematchWaiting", waitingPayload);
    }
    if (opponent.socket.connected) {
      opponent.socket.emit("rematch:offered", offeredPayload);
      opponent.socket.emit("rematchOffered", offeredPayload);
    }
  }

  acceptRematch(socket: MatchmakingSocket, payload: unknown): void {
    if (!isPlainObject(payload)) {
      emitUnavailable(socket, "", "INVALID_REQUEST", "Invalid rematch request.");
      return;
    }
    const matchId = parseBoundedId(payload.matchId);
    if (!matchId) {
      emitUnavailable(socket, "", "INVALID_REQUEST", "Invalid rematch request.");
      return;
    }
    let offerId: string | undefined;
    if (payload.offerId !== undefined) {
      const parsed = parseBoundedId(payload.offerId);
      if (!parsed) {
        emitUnavailable(socket, matchId, "INVALID_REQUEST", "Invalid rematch offer id.");
        return;
      }
      offerId = parsed;
    }

    const window = this.windowsByMatchId.get(matchId);
    const player = window ? this.playerForSocket(window, socket) : null;
    if (!window || !player || window.status !== "OPEN") {
      emitUnavailable(socket, matchId, "WINDOW_CLOSED", "Rematch is no longer available.");
      return;
    }

    const offer = window.activeOffer;
    if (!offer) {
      emitUnavailable(socket, matchId, "WINDOW_CLOSED", "Rematch offer is no longer active.");
      return;
    }
    if (offer.toUserId !== player.userId) {
      emitUnavailable(socket, matchId, "INVALID_REQUEST", "You cannot accept your own rematch offer.");
      return;
    }
    if (offerId && offer.offerId !== offerId) {
      emitUnavailable(socket, matchId, "INVALID_REQUEST", "Rematch offer mismatch.");
      return;
    }
    if (this.now() > offer.expiresAt) {
      this.expireOffer(matchId, offer.offerId);
      return;
    }

    void this.consumeOfferAndStartMatch(window);
  }

  private async consumeOfferAndStartMatch(window: RematchWindowState): Promise<void> {
    // Synchronous critical section BEFORE the first await prevents concurrent
    // accepts, mutual offers, declines, cancels, or expiry timers from double-launching.
    if (window.status !== "OPEN" || !window.activeOffer) return;
    window.status = "STARTING";
    const offer = window.activeOffer;
    clearTimeout(offer.timer);
    window.activeOffer = null;
    this.detachWindow(window);

    const [prevP1, prevP2] = window.players;
    if (!prevP1.socket.connected || !prevP2.socket.connected) {
      window.status = "CLOSED";
      const canceledPayload: RematchEndedPayload = {
        matchId: window.originalMatchId,
        offerId: offer.offerId,
        reason: "Opponent left.",
      };
      for (const p of window.players) {
        if (p.socket.connected) {
          p.socket.emit("rematch:canceled", canceledPayload);
          emitUnavailable(p.socket, window.originalMatchId, "OPPONENT_LEFT", "Opponent left.");
        }
      }
      return;
    }

    if (this.deps.isUserBusy?.(prevP1.userId) || this.deps.isUserBusy?.(prevP2.userId)) {
      window.status = "CLOSED";
      for (const p of window.players) {
        emitUnavailable(p.socket, window.originalMatchId, "BUSY", "A player is already in another match.");
      }
      return;
    }

    this.deps.removeFromQueue?.(prevP1.socket);
    this.deps.removeFromQueue?.(prevP2.socket);
    this.deps.clearPendingInvites?.(prevP1.socket, prevP2.socket);

    // Swap sides/colors: previous p2 becomes p1 (White/Red/first-mover), previous p1 becomes p2.
    const nextP1: RematchPlayerInput = {
      userId: prevP2.userId,
      username: prevP2.username,
      socket: prevP2.socket,
    };
    const nextP2: RematchPlayerInput = {
      userId: prevP1.userId,
      username: prevP1.username,
      socket: prevP1.socket,
    };
    const effectiveStake =
      nextP1.socket.data.isGuest || nextP2.socket.data.isGuest ? 0 : window.stake;
    const seed = this.deps.generateSeed ? this.deps.generateSeed() : Math.floor(Math.random() * 0x7fffffff);

    if (!this.deps.launchMatch) {
      window.status = "CLOSED";
      for (const p of [nextP1, nextP2]) {
        emitUnavailable(p.socket, window.originalMatchId, "WINDOW_CLOSED", "Could not start rematch.");
      }
      return;
    }

    let outcome: RematchLaunchOutcome;
    try {
      outcome = await this.deps.launchMatch({
        gameId: window.gameId,
        p1: nextP1,
        p2: nextP2,
        currency: window.currency,
        stake: effectiveStake,
        seed,
        mode: window.mode,
        previousMatchId: window.originalMatchId,
        ...(window.customRules ? { customRules: window.customRules } : {}),
      });
    } catch {
      outcome = { matchId: null, errorMessage: "Could not start rematch." };
    }

    window.status = "CLOSED";

    if (!outcome.matchId) {
      const insufficient = outcome.insufficientUserIds ?? [];
      if (insufficient.length > 0) {
        for (const p of [nextP1, nextP2]) {
          const isSelf = insufficient.includes(p.userId);
          const reason = isSelf
            ? "You do not have enough COINS for this rematch wager."
            : "Opponent does not have enough COINS for this rematch wager.";
          emitUnavailable(p.socket, window.originalMatchId, "INSUFFICIENT_COINS", reason);
        }
        return;
      }
      const reason = outcome.errorMessage || "Could not start rematch.";
      for (const p of [nextP1, nextP2]) {
        emitUnavailable(p.socket, window.originalMatchId, "WINDOW_CLOSED", reason);
      }
      return;
    }

    const p1Started: RematchStartedPayload = {
      previousMatchId: window.originalMatchId,
      matchId: outcome.matchId,
      gameId: window.gameId,
      seed,
      opponentUsername: nextP2.username,
      yourSeat: "p1",
      sidesSwapped: true,
      currency: window.currency,
      stake: effectiveStake,
    };
    const p2Started: RematchStartedPayload = {
      previousMatchId: window.originalMatchId,
      matchId: outcome.matchId,
      gameId: window.gameId,
      seed,
      opponentUsername: nextP1.username,
      yourSeat: "p2",
      sidesSwapped: true,
      currency: window.currency,
      stake: effectiveStake,
    };

    if (nextP1.socket.connected) {
      nextP1.socket.emit("rematch:started", p1Started);
    }
    if (nextP2.socket.connected) {
      nextP2.socket.emit("rematch:started", p2Started);
    }
  }

  declineRematch(socket: MatchmakingSocket, payload?: unknown): void {
    let matchId: string | null = null;
    let offerId: string | undefined;
    let explicitMatchId = false;

    if (payload === undefined || payload === null) {
      matchId = this.socketToMatchId.get(socket) ?? null;
    } else if (isPlainObject(payload)) {
      if (payload.matchId === undefined) {
        matchId = this.socketToMatchId.get(socket) ?? null;
      } else {
        explicitMatchId = true;
        matchId = parseBoundedId(payload.matchId);
        if (!matchId) {
          emitUnavailable(socket, "", "INVALID_REQUEST", "Invalid rematch request.");
          return;
        }
      }
      if (payload.offerId !== undefined) {
        const parsed = parseBoundedId(payload.offerId);
        if (!parsed) {
          emitUnavailable(socket, matchId ?? "", "INVALID_REQUEST", "Invalid rematch offer id.");
          return;
        }
        offerId = parsed;
      }
    } else {
      emitUnavailable(socket, "", "INVALID_REQUEST", "Invalid rematch request.");
      return;
    }

    if (!matchId) return;

    const window = this.windowsByMatchId.get(matchId);
    const player = window ? this.playerForSocket(window, socket) : null;
    if (!window || !player || window.status !== "OPEN") {
      if (explicitMatchId) {
        emitUnavailable(socket, matchId, "WINDOW_CLOSED", "Rematch is no longer available.");
      }
      return;
    }

    const opponent = this.otherPlayer(window, player);

    if (window.activeOffer) {
      if (window.activeOffer.toUserId !== player.userId) {
        emitUnavailable(
          socket,
          matchId,
          "INVALID_REQUEST",
          "Only the challenged player can decline a rematch offer.",
        );
        return;
      }
      if (offerId && window.activeOffer.offerId !== offerId) {
        emitUnavailable(socket, matchId, "INVALID_REQUEST", "Rematch offer mismatch.");
        return;
      }

      const offer = window.activeOffer;
      clearTimeout(offer.timer);
      window.activeOffer = null;
      window.status = "CLOSED";
      this.detachWindow(window);

      const declinedPayload: RematchEndedPayload = {
        matchId,
        offerId: offer.offerId,
        reason: "Opponent declined a rematch.",
        byUserId: player.userId,
        byUsername: player.username,
      };
      if (player.socket.connected) {
        player.socket.emit("rematch:declined", declinedPayload);
      }
      if (opponent.socket.connected) {
        opponent.socket.emit("rematch:declined", declinedPayload);
        opponent.socket.emit("rematchUnavailable", {
          matchId,
          code: "DECLINED",
          reason: "Opponent declined a rematch.",
        });
      }
      return;
    }

    // Legacy pre-offer decline (e.g., player explicitly leaving the post-match screen).
    window.status = "CLOSED";
    this.detachWindow(window);
    if (opponent.socket.connected) {
      emitUnavailable(opponent.socket, matchId, "OPPONENT_LEFT", "Opponent left.");
    }
  }

  cancelRematch(socket: MatchmakingSocket, payload: unknown): void {
    if (!isPlainObject(payload)) {
      emitUnavailable(socket, "", "INVALID_REQUEST", "Invalid rematch request.");
      return;
    }
    const matchId = parseBoundedId(payload.matchId);
    if (!matchId) {
      emitUnavailable(socket, "", "INVALID_REQUEST", "Invalid rematch request.");
      return;
    }
    let offerId: string | undefined;
    if (payload.offerId !== undefined) {
      const parsed = parseBoundedId(payload.offerId);
      if (!parsed) {
        emitUnavailable(socket, matchId, "INVALID_REQUEST", "Invalid rematch offer id.");
        return;
      }
      offerId = parsed;
    }

    const window = this.windowsByMatchId.get(matchId);
    const player = window ? this.playerForSocket(window, socket) : null;
    if (!window || !player || window.status !== "OPEN") {
      emitUnavailable(socket, matchId, "WINDOW_CLOSED", "Rematch is no longer available.");
      return;
    }

    const offer = window.activeOffer;
    if (!offer) {
      emitUnavailable(socket, matchId, "WINDOW_CLOSED", "No active rematch offer to cancel.");
      return;
    }
    if (offer.fromUserId !== player.userId) {
      emitUnavailable(socket, matchId, "INVALID_REQUEST", "Only the sender can cancel a rematch offer.");
      return;
    }
    if (offerId && offer.offerId !== offerId) {
      emitUnavailable(socket, matchId, "INVALID_REQUEST", "Rematch offer mismatch.");
      return;
    }

    clearTimeout(offer.timer);
    window.activeOffer = null;
    // Keep player.userId in offeredByUserIds so sender cannot spam repeated offers.

    const windowClosed = this.now() >= window.windowExpiresAt;
    if (windowClosed) {
      window.status = "CLOSED";
      this.detachWindow(window);
    }

    const canceledPayload: RematchEndedPayload = {
      matchId,
      offerId: offer.offerId,
      reason: "Rematch offer canceled.",
      byUserId: player.userId,
      byUsername: player.username,
    };
    for (const p of window.players) {
      if (p.socket.connected) {
        p.socket.emit("rematch:canceled", canceledPayload);
        if (windowClosed) {
          emitUnavailable(p.socket, matchId, "WINDOW_CLOSED", "Rematch window closed.");
        }
      }
    }
  }

  private expireOffer(matchId: string, offerId: string): void {
    const window = this.windowsByMatchId.get(matchId);
    if (!window || window.status !== "OPEN" || !window.activeOffer || window.activeOffer.offerId !== offerId) {
      return;
    }
    clearTimeout(window.activeOffer.timer);
    window.activeOffer = null;
    window.status = "CLOSED";
    this.detachWindow(window);

    const expiredPayload: RematchEndedPayload = {
      matchId,
      offerId,
      reason: "Rematch offer expired.",
    };
    for (const p of window.players) {
      if (p.socket.connected) {
        p.socket.emit("rematch:expired", expiredPayload);
        p.socket.emit("rematchUnavailable", {
          matchId,
          code: "EXPIRED",
          reason: "Rematch offer expired.",
        });
      }
    }
  }

  handleDisconnect(socket: MatchmakingSocket): void {
    const matchId = this.socketToMatchId.get(socket);
    if (!matchId) return;
    const window = this.windowsByMatchId.get(matchId);
    if (!window) {
      this.socketToMatchId.delete(socket);
      return;
    }
    const player = this.playerForSocket(window, socket);
    if (!player) {
      this.socketToMatchId.delete(socket);
      return;
    }
    if (window.status !== "OPEN") {
      this.socketToMatchId.delete(socket);
      return;
    }

    const activeOffer = window.activeOffer;
    window.status = "CLOSED";
    this.detachWindow(window);

    const opponent = this.otherPlayer(window, player);
    if (opponent.socket.connected) {
      if (activeOffer) {
        opponent.socket.emit("rematch:canceled", {
          matchId,
          offerId: activeOffer.offerId,
          reason: "Opponent left.",
          byUserId: player.userId,
          byUsername: player.username,
        });
      }
      emitUnavailable(opponent.socket, matchId, "OPPONENT_LEFT", "Opponent left.");
    }
  }

  rebindSocket(userId: string, newSocket: MatchmakingSocket): void {
    if (this.socketToMatchId.has(newSocket)) return;
    for (const window of this.windowsByMatchId.values()) {
      if (window.status !== "OPEN") continue;
      const player =
        window.players[0].userId === userId
          ? window.players[0]
          : window.players[1].userId === userId
            ? window.players[1]
            : null;
      if (!player) continue;
      // Never steal an active rematch socket from another still-connected tab.
      if (player.socket.connected) continue;
      if (this.socketToMatchId.get(player.socket) === window.originalMatchId) {
        this.socketToMatchId.delete(player.socket);
      }
      player.socket = newSocket;
      this.socketToMatchId.set(newSocket, window.originalMatchId);
    }
  }

  handleLegacyRequestRematch(socket: MatchmakingSocket, payload: unknown): void {
    this.offerRematch(socket, payload);
  }

  clearAll(): void {
    for (const window of this.windowsByMatchId.values()) {
      if (window.windowTimer) {
        clearTimeout(window.windowTimer);
        window.windowTimer = null;
      }
      if (window.activeOffer) {
        clearTimeout(window.activeOffer.timer);
        window.activeOffer = null;
      }
      window.status = "CLOSED";
    }
    this.windowsByMatchId.clear();
    this.socketToMatchId.clear();
  }

  hasOpenWindow(matchId: string): boolean {
    const window = this.windowsByMatchId.get(matchId);
    return Boolean(window && window.status === "OPEN");
  }
}

export const rematchManager = new RematchManager();
