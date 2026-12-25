import { CONNECT_4_AUTHORITY_VERSION, BLITZ_CHESS_AUTHORITY_VERSION, CHECKERS_AUTHORITY_VERSION } from "@derasarium/shared";
import type {
  TurnMatchEndReason,
  TurnMatchEndedPayload,
  TurnMatchMovePayload,
  TurnMatchResignPayload,
  TurnMatchSeat,
  TurnMatchStatePayload,
} from "@derasarium/shared";
import { Chess, hasMatingMaterial } from "@derasarium/games/blitz-chess/engine";
import { findDropRow, findWinningCells, isBoardFull } from "@derasarium/games/connect-4/engine";
import { BOARD_CELLS, COLS } from "@derasarium/games/connect-4/constants";
import {
  newCheckersPosition, stepCheckers, type CheckersPosition,
} from "@derasarium/games/checkers/engine";
import type { MatchmakingSocket } from "./socketAuth";
import { logger } from "../utils/safeLogger";

export interface TurnBasedPvpAdapter<TState = unknown, TMove = Record<string, unknown>> {
  readonly gameId: string;
  readonly initialClockMs: number;
  createInitialState(seed: number): TState;
  getActiveTurn(state: TState): TurnMatchSeat;
  getTurnNumber(state: TState): number;
  applyMove(
    state: TState,
    seat: TurnMatchSeat,
    move: TMove,
  ):
    | { ok: true; state: TState; ended?: { winnerSeat: TurnMatchSeat | null; reason: TurnMatchEndReason } }
    | { ok: false; code: string; message: string };
  serializeState(state: TState): {
    boardState: Record<string, unknown>;
    lastMove: Record<string, unknown> | null;
    inCheck?: boolean;
  };
}

export function supportsConnect(socket: MatchmakingSocket) {
  return socket.handshake?.auth?.connectVersion === CONNECT_4_AUTHORITY_VERSION;
}

export function supportsCheckers(socket: MatchmakingSocket) {
  return socket.handshake?.auth?.checkersVersion === CHECKERS_AUTHORITY_VERSION;
}

export function supportsChess(socket: MatchmakingSocket) {
  return socket.handshake?.auth?.chessVersion === BLITZ_CHESS_AUTHORITY_VERSION;
}

type BlitzChessPvpState = {
  moves: string[];
  chess: Chess;
  turnNumber: number;
  lastMoveFrom: string | null;
  lastMoveTo: string | null;
  lastMoveSan: string | null;
  capturedByWhite: string[];
  capturedByBlack: string[];
};

const VALID_PROMOTIONS = new Set(["q", "r", "b", "n"]);

export const blitzChessPvpAdapter: TurnBasedPvpAdapter<BlitzChessPvpState, Record<string, unknown>> = {
  gameId: "blitz-chess",
  initialClockMs: 180_000, // 3+0 Blitz
  createInitialState(): BlitzChessPvpState {
    return {
      chess: new Chess(),
      moves: [],
      turnNumber: 0,
      lastMoveFrom: null,
      lastMoveTo: null,
      lastMoveSan: null,
      capturedByWhite: [],
      capturedByBlack: [],
    };
  },
  getActiveTurn(state): TurnMatchSeat {
    return state.chess.turn() === "w" ? "p1" : "p2";
  },
  getTurnNumber(state): number {
    return state.turnNumber;
  },
  applyMove(state, seat, rawMove) {
    const expectedColor = seat === "p1" ? "w" : "b";
    if (state.chess.turn() !== expectedColor) {
      return { ok: false, code: "NOT_YOUR_TURN", message: "Wait for your opponent to move." };
    }

    const from = typeof rawMove.from === "string" ? rawMove.from.trim().toLowerCase() : "";
    const to = typeof rawMove.to === "string" ? rawMove.to.trim().toLowerCase() : "";
    const rawPromo = typeof rawMove.promotion === "string" ? rawMove.promotion.trim().toLowerCase() : "q";
    if (!VALID_PROMOTIONS.has(rawPromo)) return { ok: false, code: "INVALID_MOVE", message: "Choose a valid promotion." };
    const promotion = rawPromo;

    if (!from || !to) {
      return { ok: false, code: "INVALID_MOVE", message: "Move requires from and to squares." };
    }

    let executed;
    try {
      executed = state.chess.move({ from, to, promotion });
    } catch {
      return { ok: false, code: "ILLEGAL_MOVE", message: "Illegal chess move." };
    }
    if (!executed) {
      return { ok: false, code: "ILLEGAL_MOVE", message: "Illegal chess move." };
    }

    state.turnNumber += 1;
    state.lastMoveFrom = executed.from;
    state.lastMoveTo = executed.to;
    state.lastMoveSan = executed.san;
    state.moves.push(executed.san);
    if (executed.captured) {
      if (executed.color === "w") state.capturedByWhite.push(executed.captured);
      else state.capturedByBlack.push(executed.captured);
    }

    if (state.chess.isCheckmate()) {
      return { ok: true, state, ended: { winnerSeat: seat, reason: "checkmate" } };
    }
    if (state.chess.isStalemate()) {
      return { ok: true, state, ended: { winnerSeat: null, reason: "stalemate" } };
    }
    if (
      state.chess.isDraw() ||
      state.chess.isThreefoldRepetition() ||
      state.chess.isInsufficientMaterial()
    ) {
      return { ok: true, state, ended: { winnerSeat: null, reason: "draw" } };
    }

    return { ok: true, state };
  },
  serializeState(state) {
    return {
      boardState: {
        fen: state.chess.fen(),
        capturedByWhite: [...state.capturedByWhite],
        capturedByBlack: [...state.capturedByBlack],
      },
      lastMove:
        state.lastMoveFrom && state.lastMoveTo
          ? {
              from: state.lastMoveFrom,
              to: state.lastMoveTo,
              san: state.lastMoveSan,
            }
          : null,
      inCheck: state.chess.inCheck(),
    };
  },
};

type Connect4PvpState = {
  board: number[];
  activePlayer: 1 | 2;
  turnNumber: number;
  lastMoveCol: number | null;
  lastMoveRow: number | null;
  winningCells: number[];
};

export const connect4PvpAdapter: TurnBasedPvpAdapter<Connect4PvpState, Record<string, unknown>> = {
  gameId: "connect-4",
  initialClockMs: 60_000, // 60s Blitz per player
  createInitialState(): Connect4PvpState {
    return {
      board: new Array<number>(BOARD_CELLS).fill(0),
      activePlayer: 1,
      turnNumber: 0,
      lastMoveCol: null,
      lastMoveRow: null,
      winningCells: [],
    };
  },
  getActiveTurn(state): TurnMatchSeat {
    return state.activePlayer === 1 ? "p1" : "p2";
  },
  getTurnNumber(state): number {
    return state.turnNumber;
  },
  applyMove(state, seat, rawMove) {
    const expectedPlayer: 1 | 2 = seat === "p1" ? 1 : 2;
    if (state.activePlayer !== expectedPlayer) {
      return { ok: false, code: "NOT_YOUR_TURN", message: "Wait for your opponent to drop a disc." };
    }

    const col = typeof rawMove.col === "number" ? rawMove.col : Number.NaN;
    if (!Number.isInteger(col) || col < 0 || col >= COLS) {
      return { ok: false, code: "INVALID_COLUMN", message: "Column must be between 0 and 6." };
    }

    const row = findDropRow(state.board, col);
    if (row < 0) {
      return { ok: false, code: "COLUMN_FULL", message: "That column is already full." };
    }

    state.board[row * COLS + col] = expectedPlayer;
    state.turnNumber += 1;
    state.lastMoveCol = col;
    state.lastMoveRow = row;

    const winCells = findWinningCells(state.board, expectedPlayer);
    if (winCells) {
      state.winningCells = winCells;
      return { ok: true, state, ended: { winnerSeat: seat, reason: "win" } };
    }

    if (isBoardFull(state.board)) {
      return { ok: true, state, ended: { winnerSeat: null, reason: "draw" } };
    }

    state.activePlayer = expectedPlayer === 1 ? 2 : 1;
    return { ok: true, state };
  },
  serializeState(state) {
    return {
      boardState: {
        board: [...state.board],
        activePlayer: state.activePlayer,
        winningCells: [...state.winningCells],
      },
      lastMove:
        state.lastMoveCol !== null && state.lastMoveRow !== null
          ? { col: state.lastMoveCol, row: state.lastMoveRow }
          : null,
    };
  },
};

type CheckersPvpState = CheckersPosition & { revision: number; detail?: string };

export const checkersPvpAdapter: TurnBasedPvpAdapter<CheckersPvpState, Record<string, unknown>> = {
  gameId: "checkers",
  initialClockMs: 180_000,
  createInitialState: () => ({ ...newCheckersPosition(), revision: 0 }),
  getActiveTurn: state => state.active === 1 ? "p1" : "p2",
  getTurnNumber: state => state.paths.length - Number(state.chain !== null),
  applyMove(state, seat, rawMove) {
    if (state.active !== (seat === "p1" ? 1 : 2)) {
      return { ok: false, code: "NOT_YOUR_TURN", message: "Wait for your opponent to move." };
    }
    const { from, to } = rawMove;
    if (typeof from !== "number" || typeof to !== "number" ||
        !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= 64 || to < 0 || to >= 64) {
      return { ok: false, code: "INVALID_MOVE", message: "Move requires valid board indices." };
    }
    const result = stepCheckers(state, from, to);
    if (!result.ok) return result;
    state.revision++;
    if (!result.ended) return { ok: true, state };
    state.detail = result.ended.reason;
    const winner = result.ended.winner;
    return { ok: true, state, ended: {
      winnerSeat: winner === 1 ? "p1" : winner === 2 ? "p2" : null,
      reason: winner ? "win" : "draw",
    } };
  },
  serializeState(state) {
    const path = state.paths.at(-1);
    return {
      boardState: {
        board: [...state.board], activePlayer: state.active,
        chainFromIdx: state.chain, quietHalfMoves: state.quiet,
      },
      lastMove: path ? { from: path.at(-2), to: path.at(-1) } : null,
    };
  },
};

type PvpSeatPlayer = {
  userId: string;
  username: string;
  socket?: MatchmakingSocket;
};

type TurnBasedPvpSession = {
  matchId: string;
  gameId: string;
  mode: "PvP" | "Friend" | "Tournament";
  instanceId?: string;
  adapter: TurnBasedPvpAdapter<any, any>;
  state: unknown;
  p1: PvpSeatPlayer;
  p2: PvpSeatPlayer;
  p1ClockMs: number;
  p2ClockMs: number;
  incrementMs: number;
  initialMs: number;
  connect?: NonNullable<TurnMatchStatePayload["connect"]> & { transitionUntil: number; turnStarted: number };
  drawOffer: TurnMatchSeat | null;
  offerPly: number;
  clockStartedAtMs: number;
  lastClockUpdateMs: number;
  ended: boolean;
  tickInterval: ReturnType<typeof setInterval>;
  onComplete: (winnerSeat: TurnMatchSeat | null, reason: TurnMatchEndReason) => void | Promise<void>;
};

const START_GRACE_MS = 3_000;
const CLOCK_TICK_INTERVAL_MS = 250;

export class TurnBasedPvpRuntime {
  private readonly adapters = new Map<string, TurnBasedPvpAdapter<any, any>>();
  private readonly sessions = new Map<string, TurnBasedPvpSession>();

  constructor(
    initialAdapters: TurnBasedPvpAdapter<any, any>[] = [
      blitzChessPvpAdapter,
      connect4PvpAdapter,
      checkersPvpAdapter,
    ],
  ) {
    for (const adapter of initialAdapters) {
      this.registerAdapter(adapter);
    }
  }

  public registerAdapter<TState, TMove>(adapter: TurnBasedPvpAdapter<TState, TMove>): void {
    this.adapters.set(adapter.gameId, adapter);
  }

  public isSupported(gameId: string): boolean {
    return this.adapters.has(gameId);
  }

  public getInitialClockMs(gameId: string): number {
    return this.adapters.get(gameId)?.initialClockMs ?? 180_000;
  }

  public hasSession(matchId: string): boolean {
    return this.sessions.has(matchId);
  }

  public startSession(params: {
    matchId: string;
    gameId: string;
    seed: number;
    p1: PvpSeatPlayer;
    p2: PvpSeatPlayer;
    mode?: "PvP" | "Friend" | "Tournament";
    instanceId?: string;
    replayPair?: boolean;
    initialClockMs?: number;
    incrementMs?: number;
    onComplete: (winnerSeat: TurnMatchSeat | null, reason: TurnMatchEndReason) => void | Promise<void>;
  }): boolean {
    const adapter = this.adapters.get(params.gameId);
    if (!adapter) return false;

    this.cleanupSession(params.matchId);

    const now = Date.now();
    const state = adapter.createInitialState(params.seed);

    const tickInterval = setInterval(() => {
      this.tickSession(params.matchId);
    }, CLOCK_TICK_INTERVAL_MS);
    if (typeof tickInterval === "object" && tickInterval !== null && "unref" in tickInterval) {
      (tickInterval as { unref: () => void }).unref();
    }

    // Overrides belong exclusively to friend games. An authority instance
    // always uses the competitive preset even if passed inconsistent metadata.
    const competitive = params.mode !== "Friend" || !!params.instanceId;
    const fixedChess = params.gameId === "blitz-chess" && competitive;
    const fixedCheckers = params.gameId === "checkers" && competitive;
    const fixedConnect = params.gameId === "connect-4" && competitive;
    const initialMs = fixedConnect ? 60_000 : fixedChess || fixedCheckers ? 180_000 : params.initialClockMs ?? adapter.initialClockMs;
    const session: TurnBasedPvpSession = {
      matchId: params.matchId,
      gameId: params.gameId,
      mode: params.mode ?? "PvP",
      instanceId: params.instanceId,
      adapter,
      state,
      p1: { ...params.p1 },
      p2: { ...params.p2 },
      p1ClockMs: initialMs,
      p2ClockMs: initialMs,
      initialMs,
      drawOffer: null,
      offerPly: -1,
      incrementMs: fixedConnect ? 0 : fixedCheckers ? 1000 : fixedChess ? 0 : params.incrementMs ?? (params.gameId === "checkers" ? 1000 : 0),
      clockStartedAtMs: now + START_GRACE_MS,
      lastClockUpdateMs: now + START_GRACE_MS,
      ended: false,
      tickInterval,
      onComplete: params.onComplete,
    };

    if (params.gameId === "connect-4") {
      const replay = params.mode === "Tournament" && params.replayPair;
      if (replay) session.clockStartedAtMs = session.lastClockUpdateMs = now + 5000;
      session.connect = {
        tournament: params.mode === "Tournament" || (!!params.instanceId && params.mode !== "PvP"),
        initialMs, incrementMs: session.incrementMs, graceMs: 0, transitionMs: 0,
        revision: 0, starter: "p1", moves: [], times: [], games: [],
        transitionUntil: replay ? session.clockStartedAtMs : 0, turnStarted: session.clockStartedAtMs,
      };
    }
    this.sessions.set(params.matchId, session);
    this.broadcastState(session, now);
    logger.info(
      `[turn-pvp] Started session match=${params.matchId} mode=${session.mode} game=${params.gameId} p1=${params.p1.username} p2=${params.p2.username}`,
    );
    return true;
  }

  public handleMove(socket: MatchmakingSocket, payload: TurnMatchMovePayload): void {
    if (!payload || typeof payload.matchId !== "string" || !payload.move || typeof payload.move !== "object") {
      return;
    }

    const session = this.sessions.get(payload.matchId);
    if (!session || session.ended) return;

    const seat = this.seatForSocket(session, socket);
    if (!seat) {
      socket.emit("turn_match:error", {
        matchId: payload.matchId,
        code: "NOT_A_PARTICIPANT",
        message: "You are not a participant in this match.",
      });
      return;
    }

    const now = Date.now();
    if (this.expire(session, now)) return;
    const duel = session.connect;
    if (duel && (now < duel.transitionUntil || payload.move.ply !== duel.revision)) {
      socket.emit("turn_match:error", { matchId: session.matchId, code: "INVALID_MOVE", message: "Wait for the current board." });
      this.sendCurrent(session, seat, now);
      return;
    }
    const activeTurn = session.adapter.getActiveTurn(session.state);
    if (session.gameId === "blitz-chess" || session.gameId === "checkers") {
      const draughts = session.gameId === "checkers" ? session.state as CheckersPvpState : null;
      const completed = session.adapter.getTurnNumber(session.state);
      const ply = draughts?.revision ?? completed;
      if (payload.move.ply !== ply) {
        socket.emit("turn_match:error", { matchId: session.matchId, code: "INVALID_MOVE", message: "Position changed. Check the board." });
        this.sendCurrent(session, seat, now);
        return;
      }
      const action = payload.move.draw;
      if (action !== undefined) {
        if (action === "offer" && draughts?.chain == null && completed > 0 && activeTurn !== seat && session.offerPly !== completed) {
          session.drawOffer = seat;
          session.offerPly = completed;
        } else if (session.drawOffer && session.drawOffer !== seat && action === "accept") {
          this.finishSession(session, null, "draw", now);
          return;
        } else if (session.drawOffer && session.drawOffer !== seat && action === "decline") {
          session.drawOffer = null;
        } else {
          socket.emit("turn_match:error", { matchId: session.matchId, code: "INVALID_MOVE", message: "Draw offer unavailable." });
          return;
        }
        if (draughts) draughts.revision++;
        this.broadcastState(session, now);
        return;
      }
    }
    if (activeTurn !== seat) {
      socket.emit("turn_match:error", {
        matchId: session.matchId,
        code: "NOT_YOUR_TURN",
        message: "It is currently your opponent's turn.",
      });
      return;
    }

    const result = session.adapter.applyMove(session.state, seat, payload.move);
    if (!result.ok) {
      socket.emit("turn_match:error", {
        matchId: session.matchId,
        code: result.code,
        message: result.message,
      });
      return;
    }

    if (duel) {
      duel.moves.push(payload.move.col as number);
      duel.times.push(Math.max(0, now - duel.turnStarted));
      duel.turnStarted = now;
      duel.revision++;
    }
    session.state = result.state;
    session.drawOffer = null;
    session.clockStartedAtMs = Math.min(session.clockStartedAtMs, now);
    session.lastClockUpdateMs = now;

    const credit = session.gameId === "checkers"
      ? session.adapter.getActiveTurn(session.state) !== seat
      : !!duel || !result.ended;
    if (credit && session.incrementMs > 0) {
      if (seat === "p1") {
        session.p1ClockMs += session.incrementMs;
      } else {
        session.p2ClockMs += session.incrementMs;
      }
    }

    if (result.ended) {
      this.finishSession(session, result.ended.winnerSeat, result.ended.reason, now);
      return;
    }
    this.broadcastState(session, now);
  }

  public handleResign(socket: MatchmakingSocket, payload: TurnMatchResignPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session || session.ended) return;

    const seat = this.seatForSocket(session, socket);
    if (!seat) return;

    const now = Date.now();
    if (this.expire(session, now)) return;
    const winnerSeat: TurnMatchSeat = seat === "p1" ? "p2" : "p1";
    this.finishSession(session, winnerSeat, "resignation", now);
  }

  public handleSync(socket: MatchmakingSocket, payload: { matchId?: unknown }): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;

    const seat = this.seatForSocket(session, socket);
    if (!seat) return;

    const now = Date.now();
    if (this.expire(session, now)) return;
    if (socket.connected) {
      socket.emit("turn_match:state", this.buildStatePayload(session, seat, now));
    }
  }

  public getStateForUser(matchId: string, userId: string): TurnMatchStatePayload | null {
    const session = this.sessions.get(matchId);
    if (!session) return null;

    let seat: TurnMatchSeat | null = null;
    if (session.p1.userId === userId) seat = "p1";
    else if (session.p2.userId === userId) seat = "p2";
    if (!seat) return null;

    // Pure read-only clock projection — never starts, resets, or mutates session clocks.
    const now = Date.now();
    const activeTurn = session.adapter.getActiveTurn(session.state);
    const elapsed =
      !session.ended && now > session.lastClockUpdateMs && now >= session.clockStartedAtMs
        ? now - session.lastClockUpdateMs
        : 0;
    const p1ClockMs = activeTurn === "p1" ? Math.max(0, session.p1ClockMs - elapsed) : session.p1ClockMs;
    const p2ClockMs = activeTurn === "p2" ? Math.max(0, session.p2ClockMs - elapsed) : session.p2ClockMs;
    const serialized = session.adapter.serializeState(session.state);

    return {
      matchId: session.matchId,
      gameId: session.gameId,
      yourSeat: seat,
      activeTurn,
      turnNumber: session.adapter.getTurnNumber(session.state),
      p1Username: session.p1.username,
      p2Username: session.p2.username,
      p1ClockMs: Math.round(p1ClockMs),
      p2ClockMs: Math.round(p2ClockMs),
      serverTimeMs: now,
      chess: this.chessSnapshot(session, now),
      connect: this.connectSnapshot(session, now),
      checkers: this.checkersSnapshot(session, now),
      boardState: serialized.boardState,
      lastMove: serialized.lastMove,
      inCheck: serialized.inCheck,
      ended: session.ended,
    };
  }

  public rebindSocket(matchId: string, userId: string, newSocket: MatchmakingSocket): void {
    const session = this.sessions.get(matchId);
    if (!session) return;

    let seat: TurnMatchSeat | null = null;
    if (session.p1.userId === userId) {
      session.p1.socket = newSocket;
      seat = "p1";
    } else if (session.p2.userId === userId) {
      session.p2.socket = newSocket;
      seat = "p2";
    }

    if (seat && newSocket.connected) {
      const now = Date.now();
      if (this.expire(session, now)) return;
      newSocket.emit("turn_match:state", this.buildStatePayload(session, seat, now));
    }
  }

  public forfeitByDisconnect(matchId: string, disconnectedUserId: string): boolean {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return false;
    const winnerSeat: TurnMatchSeat | null =
      session.p1.userId === disconnectedUserId
        ? "p2"
        : session.p2.userId === disconnectedUserId
          ? "p1"
          : null;
    if (!winnerSeat) return false;
    const now = Date.now();
    if (this.expire(session, now) && session.ended) return true;
    this.finishSession(session, winnerSeat, "disconnect", now);
    return true;
  }

  public cleanupSession(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session) return;
    clearInterval(session.tickInterval);
    session.ended = true;
    this.sessions.delete(matchId);
  }

  public close(): void {
    for (const matchId of Array.from(this.sessions.keys())) {
      this.cleanupSession(matchId);
    }
  }

  private seatForSocket(session: TurnBasedPvpSession, socket: MatchmakingSocket): TurnMatchSeat | null {
    if (session.p1.socket === socket && session.p1.userId === socket.data.userId) return "p1";
    if (session.p2.socket === socket && session.p2.userId === socket.data.userId) return "p2";
    return null;
  }

  private deductElapsedClock(session: TurnBasedPvpSession, now: number): void {
    if (session.ended || now <= session.lastClockUpdateMs || now < session.clockStartedAtMs) return;
    const elapsed = now - session.lastClockUpdateMs;
    const activeTurn = session.adapter.getActiveTurn(session.state);
    if (activeTurn === "p1") {
      session.p1ClockMs = Math.max(0, session.p1ClockMs - elapsed);
    } else {
      session.p2ClockMs = Math.max(0, session.p2ClockMs - elapsed);
    }
    session.lastClockUpdateMs = now;
  }

  private checkTimeout(session: TurnBasedPvpSession): TurnMatchSeat | null {
    if (session.p1ClockMs <= 0) return "p1";
    if (session.p2ClockMs <= 0) return "p2";
    return null;
  }

  private tickSession(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return;

    this.expire(session, Date.now());
  }

  private expire(session: TurnBasedPvpSession, now: number) {
    this.deductElapsedClock(session, now);
    const loser = this.checkTimeout(session);
    if (!loser) return false;
    const winner = loser === "p1" ? "p2" : "p1";
    if (session.gameId === "blitz-chess") {
      const chess = (session.state as BlitzChessPvpState).chess;
      const color = winner === "p1" ? "w" : "b";
      if (!hasMatingMaterial(chess, color)) {
        this.finishSession(session, null, "draw", now);
        return true;
      }
    }
    this.finishSession(session, winner, "timeout", now);
    return true;
  }

  private sendCurrent(session: TurnBasedPvpSession, seat: TurnMatchSeat, now: number) {
    session[seat].socket?.emit("turn_match:state", this.buildStatePayload(session, seat, now));
  }

  private connectSnapshot(session: TurnBasedPvpSession, now: number): TurnMatchStatePayload["connect"] {
    const d = session.connect;
    if (!d) return undefined;
    return {
      tournament: d.tournament, initialMs: d.initialMs, incrementMs: d.incrementMs,
      graceMs: Math.max(0, session.clockStartedAtMs - now),
      transitionMs: Math.max(0, d.transitionUntil - now),
      revision: d.revision, starter: d.starter, moves: [...d.moves], times: [...d.times],
      games: d.games.map(g => ({ ...g, moves: [...g.moves], times: [...g.times] })),
    };
  }

  private checkersSnapshot(session: TurnBasedPvpSession, now: number) {
    if (session.gameId !== "checkers") return undefined;
    const { paths, revision, detail } = session.state as CheckersPvpState;
    return {
      paths: paths.map(path => [...path]), revision, detail,
      initialMs: session.initialMs, incrementMs: session.incrementMs,
      graceMs: Math.max(0, session.clockStartedAtMs - now), drawOffer: session.drawOffer,
      offeredThisTurn: session.offerPly === session.adapter.getTurnNumber(session.state), tournament: session.mode === "Tournament",
    };
  }

  private chessSnapshot(session: TurnBasedPvpSession, now: number) {
    if (session.gameId !== "blitz-chess") return undefined;
    const { moves } = session.state as BlitzChessPvpState;
    return {
      moves: [...moves], initialMs: session.initialMs, incrementMs: session.incrementMs,
      graceMs: Math.max(0, session.clockStartedAtMs - now), drawOffer: session.drawOffer,
      offeredThisTurn: session.offerPly === moves.length,
      tournament: session.mode === "Tournament",
    };
  }

  private buildStatePayload(
    session: TurnBasedPvpSession,
    yourSeat: TurnMatchSeat,
    now: number,
  ): TurnMatchStatePayload {
    const serialized = session.adapter.serializeState(session.state);
    return {
      matchId: session.matchId,
      gameId: session.gameId,
      yourSeat,
      activeTurn: session.adapter.getActiveTurn(session.state),
      turnNumber: session.adapter.getTurnNumber(session.state),
      p1Username: session.p1.username,
      p2Username: session.p2.username,
      p1ClockMs: Math.round(session.p1ClockMs),
      p2ClockMs: Math.round(session.p2ClockMs),
      serverTimeMs: now,
      chess: this.chessSnapshot(session, now),
      connect: this.connectSnapshot(session, now),
      checkers: this.checkersSnapshot(session, now),
      boardState: serialized.boardState,
      lastMove: serialized.lastMove,
      inCheck: serialized.inCheck,
      ended: session.ended,
    };
  }

  private broadcastState(session: TurnBasedPvpSession, now: number): void {
    if (session.p1.socket?.connected) {
      session.p1.socket.emit("turn_match:state", this.buildStatePayload(session, "p1", now));
    }
    if (session.p2.socket?.connected) {
      session.p2.socket.emit("turn_match:state", this.buildStatePayload(session, "p2", now));
    }
  }

  private finishSession(
    session: TurnBasedPvpSession,
    winnerSeat: TurnMatchSeat | null,
    reason: TurnMatchEndReason,
    now: number,
  ): void {
    if (session.ended) return;
    const d = session.connect;
    if (d) {
      const forfeit = reason === "disconnect" || reason === "resignation";
      if (!forfeit || !d.games.length || now >= d.transitionUntil) {
        d.games.push({
          starter: d.starter, moves: d.moves, times: d.times, winner: winnerSeat, reason,
          p1Ms: session.p1ClockMs, p2Ms: session.p2ClockMs,
        });
      }
      // Seats identify accounts throughout. Gold in game one becomes Red in game two.
      // A resignation or disconnect forfeits the matchup, even during the break.
      if (d.tournament && !forfeit) {
        if (d.games.length === 1) {
          d.starter = "p2";
          d.moves = [];
          d.times = [];
          d.revision++;
          d.transitionUntil = now + 5_000;
          d.turnStarted = d.transitionUntil;
          session.clockStartedAtMs = session.lastClockUpdateMs = d.transitionUntil;
          session.p1ClockMs = session.p2ClockMs = session.initialMs;
          session.state = { ...connect4PvpAdapter.createInitialState(0), activePlayer: 2 };
          this.broadcastState(session, now);
          return;
        }
        // A tied pair resolves as a bracket draw. The existing locked bracket
        // starts another complete pair with a fresh match ID and no new entry.
        const margin = d.games.reduce((sum, g) => sum + (g.winner === "p1" ? 1 : g.winner === "p2" ? -1 : 0), 0);
        winnerSeat = margin === 0 ? null : margin > 0 ? "p1" : "p2";
        reason = winnerSeat ? "win" : "draw";
      }
    }
    session.ended = true;
    clearInterval(session.tickInterval);
    this.sessions.delete(session.matchId);

    const p1State = this.buildStatePayload(session, "p1", now);
    const p2State = this.buildStatePayload(session, "p2", now);

    const p1Ended: TurnMatchEndedPayload = {
      matchId: session.matchId,
      gameId: session.gameId,
      winnerSeat,
      reason,
      finalState: p1State,
    };
    const p2Ended: TurnMatchEndedPayload = {
      matchId: session.matchId,
      gameId: session.gameId,
      winnerSeat,
      reason,
      finalState: p2State,
    };

    if (session.p1.socket?.connected) {
      session.p1.socket.emit("turn_match:state", p1State);
      session.p1.socket.emit("turn_match:ended", p1Ended);
    }
    if (session.p2.socket?.connected) {
      session.p2.socket.emit("turn_match:state", p2State);
      session.p2.socket.emit("turn_match:ended", p2Ended);
    }

    logger.info(
      `[turn-pvp] Ended session match=${session.matchId} game=${session.gameId} winnerSeat=${winnerSeat ?? "draw"} reason=${reason}`,
    );

    void Promise.resolve(session.onComplete(winnerSeat, reason)).catch((err) => {
      logger.error(`[turn-pvp] Failed to settle completed match ${session.matchId}:`, err);
    });
  }
}

export const turnBasedPvpRuntime = new TurnBasedPvpRuntime();
