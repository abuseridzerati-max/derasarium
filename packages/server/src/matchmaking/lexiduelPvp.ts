import {
  LEXIDUEL_DEFAULT_LOCALE,
  LEXIDUEL_DURATION_MS,
  LEXIDUEL_GAME_ID,
  LEXIDUEL_MAX_GUESSES,
  type LexiDuelEndReason,
  type LexiDuelEndedPayload,
  type LexiDuelErrorCode,
  type LexiDuelForfeitPayload,
  type LexiDuelGuessPayload,
  type LexiDuelGuessRow,
  type LexiDuelPlayerStatus,
  type LexiDuelPlayerSummary,
  type LexiDuelSeat,
  type LexiDuelStatePayload,
  type LexiDuelSyncPayload,
} from "@derasarium/shared";
import { getLexiDuelWordPack, selectSeededTargetWord } from "../lexiduel/dictionary";
import {
  computeUniqueLetterScore,
  encodeLexiDuelMatchScore,
  evaluateLexiDuelGuess,
  resolveLexiDuelWinner,
} from "../lexiduel/engine";
import { logger } from "../utils/safeLogger";
import type { MatchmakingSocket } from "./socketAuth";

type LexiDuelSeatState = {
  seat: LexiDuelSeat;
  userId: string;
  username: string;
  socket?: MatchmakingSocket;
  guesses: LexiDuelGuessRow[];
  status: LexiDuelPlayerStatus;
  solveTimeMs: number | null;
  letterScore: number;
};

export type LexiDuelMatchCompletion = {
  winnerSeat: LexiDuelSeat | null;
  scoreP1: number;
  scoreP2: number;
  reason: LexiDuelEndReason;
  solutionWord: string;
};

type LexiDuelSession = {
  matchId: string;
  seed: number;
  locale: string;
  wordLength: number;
  maxGuesses: number;
  durationMs: number;
  /** Strictly server-private; never included in live `lexiduel:state` payloads. */
  targetWord: string;
  p1: LexiDuelSeatState;
  p2: LexiDuelSeatState;
  clockStartedAtMs: number;
  deadlineMs: number;
  ended: boolean;
  tickInterval: ReturnType<typeof setInterval>;
  onComplete: (completion: LexiDuelMatchCompletion) => void | Promise<void>;
};

const START_GRACE_MS = 2_400; // Matches MatchLoader's 3 * 800ms countdown
const TICK_INTERVAL_MS = 250;

export class LexiDuelPvpRuntime {
  private readonly sessions = new Map<string, LexiDuelSession>();

  public isSupported(gameId: string): boolean {
    return gameId === LEXIDUEL_GAME_ID;
  }

  public hasSession(matchId: string): boolean {
    return this.sessions.has(matchId);
  }

  public startSession(params: {
    matchId: string;
    seed: number;
    locale?: string;
    durationMs?: number;
    maxGuesses?: number;
    startGraceMs?: number;
    p1: { userId: string; username: string; socket?: MatchmakingSocket };
    p2: { userId: string; username: string; socket?: MatchmakingSocket };
    onComplete: (completion: LexiDuelMatchCompletion) => void | Promise<void>;
  }): boolean {
    this.cleanupSession(params.matchId);

    const locale = params.locale ?? LEXIDUEL_DEFAULT_LOCALE;
    const pack = getLexiDuelWordPack(locale);
    const targetWord = selectSeededTargetWord(params.seed, pack.locale);
    const durationMs = params.durationMs ?? LEXIDUEL_DURATION_MS;
    const graceMs = params.startGraceMs ?? START_GRACE_MS;

    const now = Date.now();
    const clockStartedAtMs = now + graceMs;
    const deadlineMs = clockStartedAtMs + durationMs;

    const tickInterval = setInterval(() => {
      this.tickSession(params.matchId);
    }, TICK_INTERVAL_MS);
    if (typeof tickInterval === "object" && tickInterval !== null && "unref" in tickInterval) {
      (tickInterval as { unref: () => void }).unref();
    }

    const session: LexiDuelSession = {
      matchId: params.matchId,
      seed: params.seed,
      locale: pack.locale,
      wordLength: pack.wordLength,
      maxGuesses: params.maxGuesses ?? LEXIDUEL_MAX_GUESSES,
      durationMs,
      targetWord,
      p1: {
        seat: "p1",
        userId: params.p1.userId,
        username: params.p1.username,
        socket: params.p1.socket,
        guesses: [],
        status: "playing",
        solveTimeMs: null,
        letterScore: 0,
      },
      p2: {
        seat: "p2",
        userId: params.p2.userId,
        username: params.p2.username,
        socket: params.p2.socket,
        guesses: [],
        status: "playing",
        solveTimeMs: null,
        letterScore: 0,
      },
      clockStartedAtMs,
      deadlineMs,
      ended: false,
      tickInterval,
      onComplete: params.onComplete,
    };

    this.sessions.set(params.matchId, session);
    this.broadcastState(session, now);
    logger.info(
      `[lexiduel-pvp] Started session match=${params.matchId} locale=${pack.locale} p1=${params.p1.username} p2=${params.p2.username}`,
    );
    return true;
  }

  public handleGuess(socket: MatchmakingSocket, payload: LexiDuelGuessPayload): void {
    if (!payload || typeof payload.matchId !== "string" || typeof payload.guess !== "string") {
      this.emitError(socket, payload?.matchId ?? "", "INVALID_PAYLOAD", "Invalid guess payload.");
      return;
    }

    const session = this.sessions.get(payload.matchId);
    if (!session || session.ended) {
      this.emitError(socket, payload.matchId, "MATCH_ENDED", "This match has already ended.");
      return;
    }

    const seat = this.seatForSocket(session, socket);
    if (!seat) {
      this.emitError(socket, payload.matchId, "NOT_A_PARTICIPANT", "You are not a participant in this match.");
      return;
    }

    const now = Date.now();
    if (now >= session.deadlineMs) {
      this.expireSession(session, now);
      return;
    }

    const player = seat === "p1" ? session.p1 : session.p2;
    if (player.status !== "playing" || player.guesses.length >= session.maxGuesses) {
      this.emitError(socket, session.matchId, "ALREADY_FINISHED", "You have already finished your board.");
      return;
    }

    const pack = getLexiDuelWordPack(session.locale);
    const normalized = payload.guess.trim().toUpperCase();
    const chars = Array.from(normalized);

    if (chars.length !== pack.wordLength) {
      this.emitError(
        socket,
        session.matchId,
        "INVALID_LENGTH",
        `Guess must be ${pack.wordLength} letters.`,
      );
      return;
    }

    const alphabetSet = new Set(Array.from(pack.alphabet));
    if (!chars.every((ch) => alphabetSet.has(ch))) {
      this.emitError(socket, session.matchId, "INVALID_CHARACTERS", "Guess contains unsupported characters.");
      return;
    }

    if (!pack.allowedSet.has(normalized)) {
      this.emitError(socket, session.matchId, "NOT_IN_DICTIONARY", "Not in word list.");
      return;
    }

    // If a player submits before the initial countdown grace finishes, anchor clocks now.
    if (now < session.clockStartedAtMs) {
      session.clockStartedAtMs = now;
      session.deadlineMs = now + session.durationMs;
    }

    const elapsedMs = Math.max(0, now - session.clockStartedAtMs);
    const feedback = evaluateLexiDuelGuess(normalized, session.targetWord);

    player.guesses.push({
      guess: normalized,
      feedback,
      submittedAtMs: elapsedMs,
    });
    player.letterScore = computeUniqueLetterScore(player.guesses);

    if (normalized === session.targetWord) {
      player.status = "solved";
      player.solveTimeMs = elapsedMs;
    } else if (player.guesses.length >= session.maxGuesses) {
      player.status = "exhausted";
    }

    if (session.p1.status !== "playing" && session.p2.status !== "playing") {
      this.finishSession(session, "completed", now);
      return;
    }

    this.broadcastState(session, now);
  }

  public handleForfeit(socket: MatchmakingSocket, payload: LexiDuelForfeitPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session || session.ended) return;

    const seat = this.seatForSocket(session, socket);
    if (!seat) return;

    const player = seat === "p1" ? session.p1 : session.p2;
    player.status = "forfeited";
    this.finishSession(session, "forfeit", Date.now());
  }

  public forfeitByDisconnect(matchId: string, userId: string): void {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return;

    if (session.p1.userId === userId) {
      session.p1.status = "forfeited";
      this.finishSession(session, "forfeit", Date.now());
    } else if (session.p2.userId === userId) {
      session.p2.status = "forfeited";
      this.finishSession(session, "forfeit", Date.now());
    }
  }

  public handleSync(socket: MatchmakingSocket, payload: LexiDuelSyncPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;

    const seat = this.seatForSocket(session, socket);
    if (!seat) return;

    const now = Date.now();
    if (!session.ended && now >= session.deadlineMs) {
      this.expireSession(session, now);
      return;
    }

    if (socket.connected) {
      socket.emit("lexiduel:state", this.buildStatePayload(session, seat, now));
    }
  }

  public rebindSocket(matchId: string, userId: string, newSocket: MatchmakingSocket): void {
    const session = this.sessions.get(matchId);
    if (!session) return;

    let seat: LexiDuelSeat | null = null;
    if (session.p1.userId === userId) {
      session.p1.socket = newSocket;
      seat = "p1";
    } else if (session.p2.userId === userId) {
      session.p2.socket = newSocket;
      seat = "p2";
    }

    if (seat && newSocket.connected) {
      const now = Date.now();
      newSocket.emit("lexiduel:state", this.buildStatePayload(session, seat, now));
    }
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

  private seatForSocket(session: LexiDuelSession, socket: MatchmakingSocket): LexiDuelSeat | null {
    if (session.p1.socket === socket || session.p1.userId === socket.data.userId) return "p1";
    if (session.p2.socket === socket || session.p2.userId === socket.data.userId) return "p2";
    return null;
  }

  private emitError(socket: MatchmakingSocket, matchId: string, code: LexiDuelErrorCode, message: string): void {
    if (socket.connected) {
      socket.emit("lexiduel:error", { matchId, code, message });
    }
  }

  private tickSession(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return;

    const now = Date.now();
    if (now >= session.deadlineMs) {
      this.expireSession(session, now);
    }
  }

  private expireSession(session: LexiDuelSession, now: number): void {
    if (session.p1.status === "playing") session.p1.status = "timeout";
    if (session.p2.status === "playing") session.p2.status = "timeout";
    this.finishSession(session, "timeout", now);
  }

  private computeRemainingMs(session: LexiDuelSession, now: number): number {
    if (session.ended) return 0;
    if (now < session.clockStartedAtMs) return session.durationMs;
    return Math.max(0, session.deadlineMs - now);
  }

  private buildStatePayload(session: LexiDuelSession, seat: LexiDuelSeat, now: number): LexiDuelStatePayload {
    const self = seat === "p1" ? session.p1 : session.p2;
    const opp = seat === "p1" ? session.p2 : session.p1;

    return {
      matchId: session.matchId,
      gameId: LEXIDUEL_GAME_ID,
      locale: session.locale,
      wordLength: session.wordLength,
      maxGuesses: session.maxGuesses,
      yourSeat: seat,
      p1Username: session.p1.username,
      p2Username: session.p2.username,
      remainingMs: this.computeRemainingMs(session, now),
      serverTimeMs: now,
      durationMs: session.durationMs,
      yourStatus: self.status,
      yourGuesses: self.guesses.map((row) => ({
        guess: row.guess,
        feedback: [...row.feedback],
        submittedAtMs: row.submittedAtMs,
      })),
      yourSolveTimeMs: self.solveTimeMs,
      yourLetterScore: self.letterScore,
      opponentStatus: opp.status,
      // Security: opponentRows ONLY includes tile colors, never opponent's guessed letters.
      opponentRows: opp.guesses.map((row) => ({
        feedback: [...row.feedback],
      })),
      opponentSolveTimeMs: opp.solveTimeMs,
      opponentLetterScore: opp.letterScore,
      ended: session.ended,
    };
  }

  private buildPlayerSummary(player: LexiDuelSeatState): LexiDuelPlayerSummary {
    return {
      seat: player.seat,
      username: player.username,
      solved: player.status === "solved",
      guessesUsed: player.guesses.length,
      solveTimeMs: player.solveTimeMs,
      letterScore: player.letterScore,
      status: player.status,
    };
  }

  private broadcastState(session: LexiDuelSession, now: number): void {
    if (session.p1.socket?.connected) {
      session.p1.socket.emit("lexiduel:state", this.buildStatePayload(session, "p1", now));
    }
    if (session.p2.socket?.connected) {
      session.p2.socket.emit("lexiduel:state", this.buildStatePayload(session, "p2", now));
    }
  }

  private finishSession(session: LexiDuelSession, reason: LexiDuelEndReason, now: number): void {
    if (session.ended) return;
    session.ended = true;
    clearInterval(session.tickInterval);
    this.sessions.delete(session.matchId);

    const p1Compare = {
      solved: session.p1.status === "solved",
      guessesUsed: session.p1.guesses.length,
      solveTimeMs: session.p1.solveTimeMs,
      letterScore: session.p1.letterScore,
      forfeited: session.p1.status === "forfeited",
    };
    const p2Compare = {
      solved: session.p2.status === "solved",
      guessesUsed: session.p2.guesses.length,
      solveTimeMs: session.p2.solveTimeMs,
      letterScore: session.p2.letterScore,
      forfeited: session.p2.status === "forfeited",
    };

    const winnerSeat = resolveLexiDuelWinner(p1Compare, p2Compare);
    let scoreP1 = encodeLexiDuelMatchScore(p1Compare, session.maxGuesses, session.durationMs);
    let scoreP2 = encodeLexiDuelMatchScore(p2Compare, session.maxGuesses, session.durationMs);

    // Guarantee numeric score ordering strictly matches `winnerSeat` (e.g. on 0-guess forfeit).
    if (winnerSeat === "p1" && scoreP1 <= scoreP2) {
      scoreP1 = Math.max(1, scoreP2 + 1);
    } else if (winnerSeat === "p2" && scoreP2 <= scoreP1) {
      scoreP2 = Math.max(1, scoreP1 + 1);
    } else if (winnerSeat === null && scoreP1 !== scoreP2) {
      scoreP1 = scoreP2;
    }

    const p1Summary = this.buildPlayerSummary(session.p1);
    const p2Summary = this.buildPlayerSummary(session.p2);
    const p1State = this.buildStatePayload(session, "p1", now);
    const p2State = this.buildStatePayload(session, "p2", now);

    const p1Ended: LexiDuelEndedPayload = {
      matchId: session.matchId,
      gameId: LEXIDUEL_GAME_ID,
      winnerSeat,
      reason,
      solutionWord: session.targetWord,
      p1: p1Summary,
      p2: p2Summary,
      finalState: p1State,
    };
    const p2Ended: LexiDuelEndedPayload = {
      matchId: session.matchId,
      gameId: LEXIDUEL_GAME_ID,
      winnerSeat,
      reason,
      solutionWord: session.targetWord,
      p1: p1Summary,
      p2: p2Summary,
      finalState: p2State,
    };

    if (session.p1.socket?.connected) {
      session.p1.socket.emit("lexiduel:state", p1State);
      session.p1.socket.emit("lexiduel:ended", p1Ended);
    }
    if (session.p2.socket?.connected) {
      session.p2.socket.emit("lexiduel:state", p2State);
      session.p2.socket.emit("lexiduel:ended", p2Ended);
    }

    logger.info(
      `[lexiduel-pvp] Ended session match=${session.matchId} winnerSeat=${winnerSeat ?? "draw"} reason=${reason} scoreP1=${scoreP1} scoreP2=${scoreP2}`,
    );

    void Promise.resolve(
      session.onComplete({
        winnerSeat,
        scoreP1,
        scoreP2,
        reason,
        solutionWord: session.targetWord,
      }),
    ).catch((err) => {
      logger.error(`[lexiduel-pvp] Failed to settle completed match ${session.matchId}:`, err);
    });
  }
}

export const lexiduelPvpRuntime = new LexiDuelPvpRuntime();
