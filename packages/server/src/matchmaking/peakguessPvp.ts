import {
  PEAKGUESS_DEFAULT_LOCALE,
  PEAKGUESS_GAME_ID,
  PEAKGUESS_REVEAL_MS,
  PEAKGUESS_ROUND_MS,
  PEAKGUESS_ROUNDS,
  type PeakGuessEndReason,
  type PeakGuessEndedPayload,
  type PeakGuessErrorCode,
  type PeakGuessForfeitPayload,
  type PeakGuessGuessPayload,
  type PeakGuessPhase,
  type PeakGuessPlayerRoundDetail,
  type PeakGuessPlayerSummary,
  type PeakGuessRoundResultPayload,
  type PeakGuessRoundReveal,
  type PeakGuessSeat,
  type PeakGuessStatePayload,
  type PeakGuessSyncPayload,
} from "@derasarium/shared";
import {
  computeSummitAltitude,
  encodePeakGuessMatchScore,
  resolvePeakGuessWinner,
  scorePeakGuessRound,
} from "../peakguess/engine";
import {
  getPeakGuessPack,
  selectSeededPrompts,
  toPublicPrompt,
  type PeakGuessPack,
  type PeakGuessPromptRecord,
} from "../peakguess/packLoader";
import { logger } from "../utils/safeLogger";
import type { MatchmakingSocket } from "./socketAuth";

type PendingSubmission = {
  guess: number;
  responseTimeMs: number;
};

type PeakGuessSeatState = {
  seat: PeakGuessSeat;
  userId: string;
  username: string;
  socket?: MatchmakingSocket;
  currentSubmission: PendingSubmission | null;
  roundPoints: number[];
  totalScore: number;
  totalResponseMs: number;
  altitudeMeters: number;
  forfeited: boolean;
};

export type PeakGuessMatchCompletion = {
  winnerSeat: PeakGuessSeat | null;
  scoreP1: number;
  scoreP2: number;
  reason: PeakGuessEndReason;
};

type PeakGuessSession = {
  matchId: string;
  seed: number;
  pack: PeakGuessPack;
  prompts: PeakGuessPromptRecord[];
  totalRounds: number;
  roundDurationMs: number;
  revealDurationMs: number;
  p1: PeakGuessSeatState;
  p2: PeakGuessSeatState;
  phase: PeakGuessPhase;
  roundIndex: number;
  roundStartedAtMs: number;
  roundDeadlineMs: number;
  revealDeadlineMs: number;
  completedRounds: PeakGuessRoundReveal[];
  lastReveal: PeakGuessRoundReveal | null;
  ended: boolean;
  tickInterval: ReturnType<typeof setInterval>;
  onComplete: (completion: PeakGuessMatchCompletion) => void | Promise<void>;
};

const START_GRACE_MS = 2_400; // Matches MatchLoader's 3 * 800ms countdown
const TICK_INTERVAL_MS = 150;

export class PeakGuessPvpRuntime {
  private readonly sessions = new Map<string, PeakGuessSession>();

  public isSupported(gameId: string): boolean {
    return gameId === PEAKGUESS_GAME_ID;
  }

  public hasSession(matchId: string): boolean {
    return this.sessions.has(matchId);
  }

  public startSession(params: {
    matchId: string;
    seed: number;
    locale?: string;
    totalRounds?: number;
    roundDurationMs?: number;
    revealDurationMs?: number;
    startGraceMs?: number;
    p1: { userId: string; username: string; socket?: MatchmakingSocket };
    p2: { userId: string; username: string; socket?: MatchmakingSocket };
    onComplete: (completion: PeakGuessMatchCompletion) => void | Promise<void>;
  }): boolean {
    this.cleanupSession(params.matchId);

    const locale = params.locale ?? PEAKGUESS_DEFAULT_LOCALE;
    const pack = getPeakGuessPack(locale);
    const totalRounds = params.totalRounds ?? PEAKGUESS_ROUNDS;
    const prompts = selectSeededPrompts(params.seed, pack.locale, totalRounds);
    const roundDurationMs = params.roundDurationMs ?? PEAKGUESS_ROUND_MS;
    const revealDurationMs = params.revealDurationMs ?? PEAKGUESS_REVEAL_MS;
    const graceMs = params.startGraceMs ?? START_GRACE_MS;

    const now = Date.now();
    const roundStartedAtMs = now + graceMs;
    const roundDeadlineMs = roundStartedAtMs + roundDurationMs;

    const tickInterval = setInterval(() => {
      this.tickSession(params.matchId);
    }, TICK_INTERVAL_MS);
    if (typeof tickInterval === "object" && tickInterval !== null && "unref" in tickInterval) {
      (tickInterval as { unref: () => void }).unref();
    }

    const session: PeakGuessSession = {
      matchId: params.matchId,
      seed: params.seed,
      pack,
      prompts,
      totalRounds: prompts.length,
      roundDurationMs,
      revealDurationMs,
      p1: {
        seat: "p1",
        userId: params.p1.userId,
        username: params.p1.username,
        socket: params.p1.socket,
        currentSubmission: null,
        roundPoints: [],
        totalScore: 0,
        totalResponseMs: 0,
        altitudeMeters: 0,
        forfeited: false,
      },
      p2: {
        seat: "p2",
        userId: params.p2.userId,
        username: params.p2.username,
        socket: params.p2.socket,
        currentSubmission: null,
        roundPoints: [],
        totalScore: 0,
        totalResponseMs: 0,
        altitudeMeters: 0,
        forfeited: false,
      },
      phase: "guessing",
      roundIndex: 0,
      roundStartedAtMs,
      roundDeadlineMs,
      revealDeadlineMs: 0,
      completedRounds: [],
      lastReveal: null,
      ended: false,
      tickInterval,
      onComplete: params.onComplete,
    };

    this.sessions.set(params.matchId, session);
    this.broadcastState(session, now);
    logger.info(
      `[peakguess-pvp] Started session match=${params.matchId} locale=${pack.locale} rounds=${prompts.length} p1=${params.p1.username} p2=${params.p2.username}`,
    );
    return true;
  }

  public handleGuess(socket: MatchmakingSocket, payload: PeakGuessGuessPayload): void {
    if (
      !payload ||
      typeof payload.matchId !== "string" ||
      typeof payload.roundIndex !== "number" ||
      typeof payload.guess !== "number"
    ) {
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
    if (session.phase !== "guessing") {
      this.emitError(socket, session.matchId, "ROUND_NOT_ACCEPTING", "Round is currently locked.");
      return;
    }

    if (now >= session.roundDeadlineMs) {
      this.lockCurrentRound(session, now);
      return;
    }

    if (payload.roundIndex !== session.roundIndex) {
      this.emitError(socket, session.matchId, "WRONG_ROUND", "Submission does not match the active round.");
      return;
    }

    const player = seat === "p1" ? session.p1 : session.p2;
    if (player.currentSubmission !== null) {
      this.emitError(socket, session.matchId, "ALREADY_SUBMITTED", "Your estimate for this round is already locked.");
      return;
    }

    const prompt = session.prompts[session.roundIndex]!;
    const catCfg = session.pack.categories[prompt.category];
    if (!Number.isFinite(payload.guess) || payload.guess < catCfg.min || payload.guess > catCfg.max) {
      this.emitError(
        socket,
        session.matchId,
        "INVALID_GUESS",
        `Estimate must be between ${catCfg.min.toLocaleString()} and ${catCfg.max.toLocaleString()}.`,
      );
      return;
    }

    // If a player submits before the initial countdown grace completes, anchor round start now.
    if (now < session.roundStartedAtMs) {
      session.roundStartedAtMs = now;
      session.roundDeadlineMs = now + session.roundDurationMs;
    }

    const responseTimeMs = Math.max(0, Math.min(session.roundDurationMs, now - session.roundStartedAtMs));
    player.currentSubmission = {
      guess: Math.round(payload.guess),
      responseTimeMs,
    };

    if (session.p1.currentSubmission !== null && session.p2.currentSubmission !== null) {
      this.lockCurrentRound(session, now);
      return;
    }

    this.broadcastState(session, now);
  }

  public handleForfeit(socket: MatchmakingSocket, payload: PeakGuessForfeitPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session || session.ended) return;

    const seat = this.seatForSocket(session, socket);
    if (!seat) return;

    const player = seat === "p1" ? session.p1 : session.p2;
    player.forfeited = true;
    this.finishSession(session, "forfeit", Date.now());
  }

  public forfeitByDisconnect(matchId: string, userId: string): void {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return;

    if (session.p1.userId === userId) {
      session.p1.forfeited = true;
      this.finishSession(session, "forfeit", Date.now());
    } else if (session.p2.userId === userId) {
      session.p2.forfeited = true;
      this.finishSession(session, "forfeit", Date.now());
    }
  }

  public handleSync(socket: MatchmakingSocket, payload: PeakGuessSyncPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;

    const seat = this.seatForSocket(session, socket);
    if (!seat) return;

    const now = Date.now();
    this.advanceTimersIfDue(session, now);
    if (!session.ended && socket.connected) {
      socket.emit("peakguess:state", this.buildStatePayload(session, seat, now));
    }
  }

  public rebindSocket(matchId: string, userId: string, newSocket: MatchmakingSocket): void {
    const session = this.sessions.get(matchId);
    if (!session) return;

    let seat: PeakGuessSeat | null = null;
    if (session.p1.userId === userId) {
      session.p1.socket = newSocket;
      seat = "p1";
    } else if (session.p2.userId === userId) {
      session.p2.socket = newSocket;
      seat = "p2";
    }

    if (seat && newSocket.connected) {
      const now = Date.now();
      newSocket.emit("peakguess:state", this.buildStatePayload(session, seat, now));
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

  private seatForSocket(session: PeakGuessSession, socket: MatchmakingSocket): PeakGuessSeat | null {
    if (session.p1.socket === socket || session.p1.userId === socket.data.userId) return "p1";
    if (session.p2.socket === socket || session.p2.userId === socket.data.userId) return "p2";
    return null;
  }

  private emitError(socket: MatchmakingSocket, matchId: string, code: PeakGuessErrorCode, message: string): void {
    if (socket.connected) {
      socket.emit("peakguess:error", { matchId, code, message });
    }
  }

  private tickSession(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return;
    this.advanceTimersIfDue(session, Date.now());
  }

  private advanceTimersIfDue(session: PeakGuessSession, now: number): void {
    if (session.ended) return;
    if (session.phase === "guessing" && now >= session.roundDeadlineMs) {
      this.lockCurrentRound(session, now);
    } else if (session.phase === "reveal" && now >= session.revealDeadlineMs) {
      if (session.roundIndex + 1 >= session.totalRounds) {
        this.finishSession(session, "completed", now);
      } else {
        this.startNextRound(session, now);
      }
    }
  }

  private lockCurrentRound(session: PeakGuessSession, now: number): void {
    if (session.ended || session.phase !== "guessing") return;

    const prompt = session.prompts[session.roundIndex]!;
    const catCfg = session.pack.categories[prompt.category];

    const scorePlayer = (player: PeakGuessSeatState): PeakGuessPlayerRoundDetail => {
      const sub = player.currentSubmission;
      const guess = sub ? sub.guess : null;
      const responseTimeMs = sub ? sub.responseTimeMs : session.roundDurationMs;
      const scored = scorePeakGuessRound(guess, prompt.answer, catCfg.scoringMode);

      player.roundPoints.push(scored.points);
      player.totalScore += scored.points;
      player.totalResponseMs += responseTimeMs;
      player.altitudeMeters = computeSummitAltitude(player.roundPoints);

      return {
        guess,
        points: scored.points,
        responseTimeMs,
        delta: scored.delta,
        pctError: scored.pctError,
      };
    };

    const p1Detail = scorePlayer(session.p1);
    const p2Detail = scorePlayer(session.p2);

    const reveal: PeakGuessRoundReveal = {
      roundIndex: session.roundIndex,
      prompt: toPublicPrompt(prompt, session.pack),
      trueAnswer: prompt.answer,
      p1: p1Detail,
      p2: p2Detail,
    };

    session.completedRounds.push(reveal);
    session.lastReveal = reveal;
    session.phase = "reveal";
    session.revealDeadlineMs = now + session.revealDurationMs;

    const roundResult: PeakGuessRoundResultPayload = {
      matchId: session.matchId,
      gameId: PEAKGUESS_GAME_ID,
      reveal,
      p1TotalScore: session.p1.totalScore,
      p2TotalScore: session.p2.totalScore,
      p1AltitudeMeters: session.p1.altitudeMeters,
      p2AltitudeMeters: session.p2.altitudeMeters,
      nextRoundInMs: session.revealDurationMs,
    };

    if (session.p1.socket?.connected) {
      session.p1.socket.emit("peakguess:round_result", roundResult);
    }
    if (session.p2.socket?.connected) {
      session.p2.socket.emit("peakguess:round_result", roundResult);
    }

    if (session.revealDurationMs <= 0 && session.roundIndex + 1 >= session.totalRounds) {
      this.finishSession(session, "completed", now);
      return;
    }

    this.broadcastState(session, now);

    if (session.revealDurationMs <= 0) {
      this.startNextRound(session, now);
    }
  }

  private startNextRound(session: PeakGuessSession, now: number): void {
    if (session.ended) return;
    session.roundIndex += 1;
    session.p1.currentSubmission = null;
    session.p2.currentSubmission = null;
    session.phase = "guessing";
    session.lastReveal = null;
    session.roundStartedAtMs = now;
    session.roundDeadlineMs = now + session.roundDurationMs;
    this.broadcastState(session, now);
  }

  private computeRemainingMs(session: PeakGuessSession, now: number): number {
    if (session.ended) return 0;
    if (session.phase === "reveal") {
      return Math.max(0, session.revealDeadlineMs - now);
    }
    if (now < session.roundStartedAtMs) return session.roundDurationMs;
    return Math.max(0, session.roundDeadlineMs - now);
  }

  private buildStatePayload(session: PeakGuessSession, seat: PeakGuessSeat, now: number): PeakGuessStatePayload {
    const self = seat === "p1" ? session.p1 : session.p2;
    const opp = seat === "p1" ? session.p2 : session.p1;
    const currentRecord = session.prompts[Math.min(session.roundIndex, session.prompts.length - 1)]!;

    return {
      matchId: session.matchId,
      gameId: PEAKGUESS_GAME_ID,
      locale: session.pack.locale,
      totalRounds: session.totalRounds,
      roundDurationMs: session.roundDurationMs,
      revealDurationMs: session.revealDurationMs,
      yourSeat: seat,
      p1Username: session.p1.username,
      p2Username: session.p2.username,
      phase: session.phase,
      roundIndex: session.roundIndex,
      remainingMs: this.computeRemainingMs(session, now),
      serverTimeMs: now,
      // Security: strictly sanitized prompt — never includes `answer`.
      currentPrompt: toPublicPrompt(currentRecord, session.pack),
      yourSubmitted: self.currentSubmission !== null,
      yourLockedGuess: self.currentSubmission ? self.currentSubmission.guess : null,
      // Security: opponent's numeric guess is never sent before round lock.
      opponentSubmitted: opp.currentSubmission !== null,
      yourTotalScore: self.totalScore,
      opponentTotalScore: opp.totalScore,
      yourAltitudeMeters: self.altitudeMeters,
      opponentAltitudeMeters: opp.altitudeMeters,
      lastReveal: session.phase === "guessing" ? null : session.lastReveal,
      completedRounds: session.completedRounds,
      ended: session.ended,
    };
  }

  private buildSummary(player: PeakGuessSeatState): PeakGuessPlayerSummary {
    return {
      seat: player.seat,
      username: player.username,
      totalScore: player.totalScore,
      totalResponseMs: player.totalResponseMs,
      altitudeMeters: player.altitudeMeters,
      forfeited: player.forfeited,
    };
  }

  private broadcastState(session: PeakGuessSession, now: number): void {
    if (session.p1.socket?.connected) {
      session.p1.socket.emit("peakguess:state", this.buildStatePayload(session, "p1", now));
    }
    if (session.p2.socket?.connected) {
      session.p2.socket.emit("peakguess:state", this.buildStatePayload(session, "p2", now));
    }
  }

  private finishSession(session: PeakGuessSession, reason: PeakGuessEndReason, now: number): void {
    if (session.ended) return;
    session.ended = true;
    session.phase = "ended";
    clearInterval(session.tickInterval);
    this.sessions.delete(session.matchId);

    const p1Compare = {
      totalScore: session.p1.totalScore,
      totalResponseMs: session.p1.totalResponseMs,
      forfeited: session.p1.forfeited,
    };
    const p2Compare = {
      totalScore: session.p2.totalScore,
      totalResponseMs: session.p2.totalResponseMs,
      forfeited: session.p2.forfeited,
    };

    const winnerSeat = resolvePeakGuessWinner(p1Compare, p2Compare);
    let scoreP1 = encodePeakGuessMatchScore(p1Compare, session.totalRounds, session.roundDurationMs);
    let scoreP2 = encodePeakGuessMatchScore(p2Compare, session.totalRounds, session.roundDurationMs);

    // Guarantee numeric score ordering matches winnerSeat even on 0-point forfeit
    if (winnerSeat === "p1" && scoreP1 <= scoreP2) {
      scoreP1 = Math.max(1, scoreP2 + 1);
    } else if (winnerSeat === "p2" && scoreP2 <= scoreP1) {
      scoreP2 = Math.max(1, scoreP1 + 1);
    } else if (winnerSeat === null && scoreP1 !== scoreP2) {
      scoreP1 = scoreP2;
    }

    const p1Summary = this.buildSummary(session.p1);
    const p2Summary = this.buildSummary(session.p2);
    const p1State = this.buildStatePayload(session, "p1", now);
    const p2State = this.buildStatePayload(session, "p2", now);

    const p1Ended: PeakGuessEndedPayload = {
      matchId: session.matchId,
      gameId: PEAKGUESS_GAME_ID,
      winnerSeat,
      reason,
      p1: p1Summary,
      p2: p2Summary,
      rounds: session.completedRounds,
      finalState: p1State,
    };
    const p2Ended: PeakGuessEndedPayload = {
      matchId: session.matchId,
      gameId: PEAKGUESS_GAME_ID,
      winnerSeat,
      reason,
      p1: p1Summary,
      p2: p2Summary,
      rounds: session.completedRounds,
      finalState: p2State,
    };

    if (session.p1.socket?.connected) {
      session.p1.socket.emit("peakguess:state", p1State);
      session.p1.socket.emit("peakguess:ended", p1Ended);
    }
    if (session.p2.socket?.connected) {
      session.p2.socket.emit("peakguess:state", p2State);
      session.p2.socket.emit("peakguess:ended", p2Ended);
    }

    logger.info(
      `[peakguess-pvp] Ended session match=${session.matchId} winnerSeat=${winnerSeat ?? "draw"} reason=${reason} scoreP1=${scoreP1} scoreP2=${scoreP2}`,
    );

    void Promise.resolve(
      session.onComplete({
        winnerSeat,
        scoreP1,
        scoreP2,
        reason,
      }),
    ).catch((err) => {
      logger.error(`[peakguess-pvp] Failed to settle completed match ${session.matchId}:`, err);
    });
  }
}

export const peakguessPvpRuntime = new PeakGuessPvpRuntime();
