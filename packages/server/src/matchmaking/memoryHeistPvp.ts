import { randomInt } from 'node:crypto';
import {
  MEMORY_HEIST_DIFF_SPLIT_MS,
  MEMORY_HEIST_GAME_ID,
  MEMORY_HEIST_OBSERVE_MS,
  MEMORY_HEIST_QUESTION_MS,
  MEMORY_HEIST_REVEAL_MS,
  MEMORY_HEIST_ROUNDS,
  type MemoryHeistAnswerChoice,
  type MemoryHeistAnswerPayload,
  type MemoryHeistEndReason,
  type MemoryHeistEndedPayload,
  type MemoryHeistErrorCode,
  type MemoryHeistForfeitPayload,
  type MemoryHeistPhase,
  type MemoryHeistPlayerRoundDetail,
  type MemoryHeistPlayerSummary,
  type MemoryHeistRoundResultPayload,
  type MemoryHeistRoundReveal,
  type MemoryHeistSeat,
  type MemoryHeistStatePayload,
  type MemoryHeistSyncPayload,
} from "@derasarium/shared";
import {
  buildBlueprintForDiamond,
  encodeMemoryHeistMatchScore,
  generateMemoryHeistMatch,
  resolveMemoryHeistWinner,
  sanitizeSceneForObserve,
  scoreMemoryHeistRound,
  toPublicQuestion,
  type MemoryHeistRoundSecret,
} from "../../../../games/memory-heist/constants";
import { logger } from "../utils/safeLogger";
import type { MatchmakingSocket } from "./socketAuth";

type PendingSubmission = {
  answer: MemoryHeistAnswerChoice;
  answerTimeMs: number;
};

type MemoryHeistSeatState = {
  seat: MemoryHeistSeat;
  userId: string;
  username: string;
  socket?: MatchmakingSocket;
  currentSubmission: PendingSubmission | null;
  correctCount: number;
  totalScore: number;
  correctAnswerMs: number;
  totalAnswerMs: number;
  forfeited: boolean;
};

export type MemoryHeistMatchCompletion = {
  winnerSeat: MemoryHeistSeat | null;
  scoreP1: number;
  scoreP2: number;
  reason: MemoryHeistEndReason;
};

type MemoryHeistSession = {
  matchId: string;
  rounds: MemoryHeistRoundSecret[];
  totalRounds: number;
  observeDurationMs: number;
  diffSplitMs: number;
  questionDurationMs: number;
  revealDurationMs: number;
  nowFn: () => number;
  p1: MemoryHeistSeatState;
  p2: MemoryHeistSeatState;
  phase: MemoryHeistPhase;
  roundIndex: number;
  sceneVariant: "single" | "before" | "after";
  observeStartedAtMs: number;
  observeDeadlineMs: number;
  questionStartedAtMs: number;
  questionDeadlineMs: number;
  revealDeadlineMs: number;
  completedRounds: MemoryHeistRoundReveal[];
  lastReveal: MemoryHeistRoundReveal | null;
  ended: boolean;
  tickInterval: ReturnType<typeof setInterval>;
  onComplete: (completion: MemoryHeistMatchCompletion) => void | Promise<void>;
};

const START_GRACE_MS = 2_400; // Matches MatchLoader's 3 * 800ms countdown
const TICK_INTERVAL_MS = 120;

export class MemoryHeistPvpRuntime {
  private readonly sessions = new Map<string, MemoryHeistSession>();

  public isSupported(gameId: string): boolean {
    return gameId === MEMORY_HEIST_GAME_ID;
  }

  public hasSession(matchId: string): boolean {
    return this.sessions.has(matchId);
  }

  public startSession(params: {
    matchId: string;
    /** Deterministic fixtures only. Live matches must omit the public match seed. */
    seed?: number;
    totalRounds?: number;
    observeDurationMs?: number;
    questionDurationMs?: number;
    revealDurationMs?: number;
    startGraceMs?: number;
    nowFn?: () => number;
    p1: { userId: string; username: string; socket?: MatchmakingSocket };
    p2: { userId: string; username: string; socket?: MatchmakingSocket };
    onComplete: (completion: MemoryHeistMatchCompletion) => void | Promise<void>;
  }): boolean {
    this.cleanupSession(params.matchId);

    const totalRounds = params.totalRounds ?? MEMORY_HEIST_ROUNDS;
    // Both seats and reconnects share these rounds. The client-visible match
    // seed must not reveal upcoming questions, scenes or correct options.
    const rounds = generateMemoryHeistMatch(params.seed ?? randomInt(0x100000000), totalRounds);
    if (rounds.length === 0) return false;

    const observeDurationMs = params.observeDurationMs ?? MEMORY_HEIST_OBSERVE_MS;
    const diffSplitMs = Math.min(MEMORY_HEIST_DIFF_SPLIT_MS, Math.floor(observeDurationMs / 2));
    const questionDurationMs = params.questionDurationMs ?? MEMORY_HEIST_QUESTION_MS;
    const revealDurationMs = params.revealDurationMs ?? MEMORY_HEIST_REVEAL_MS;
    const graceMs = params.startGraceMs ?? START_GRACE_MS;
    const nowFn = params.nowFn ?? Date.now;

    const now = nowFn();
    const observeStartedAtMs = now + graceMs;
    const observeDeadlineMs = observeStartedAtMs + observeDurationMs;

    const tickInterval = setInterval(() => {
      this.tickSession(params.matchId);
    }, TICK_INTERVAL_MS);
    if (typeof tickInterval === "object" && tickInterval !== null && "unref" in tickInterval) {
      (tickInterval as { unref: () => void }).unref();
    }

    const firstRound = rounds[0];
    const session: MemoryHeistSession = {
      matchId: params.matchId,
      rounds,
      totalRounds: rounds.length,
      observeDurationMs,
      diffSplitMs,
      questionDurationMs,
      revealDurationMs,
      nowFn,
      p1: {
        seat: "p1",
        userId: params.p1.userId,
        username: params.p1.username,
        socket: params.p1.socket,
        currentSubmission: null,
        correctCount: 0,
        totalScore: 0,
        correctAnswerMs: 0,
        totalAnswerMs: 0,
        forfeited: false,
      },
      p2: {
        seat: "p2",
        userId: params.p2.userId,
        username: params.p2.username,
        socket: params.p2.socket,
        currentSubmission: null,
        correctCount: 0,
        totalScore: 0,
        correctAnswerMs: 0,
        totalAnswerMs: 0,
        forfeited: false,
      },
      phase: "observe",
      roundIndex: 0,
      sceneVariant: firstRound.kind === "missing_object" ? "before" : "single",
      observeStartedAtMs,
      observeDeadlineMs,
      questionStartedAtMs: 0,
      questionDeadlineMs: 0,
      revealDeadlineMs: 0,
      completedRounds: [],
      lastReveal: null,
      ended: false,
      tickInterval,
      onComplete: params.onComplete,
    };

    this.sessions.set(params.matchId, session);
    logger.info(
      `[memory-heist-pvp] Started session match=${params.matchId} p1=${params.p1.username} p2=${params.p2.username} rounds=${rounds.length}`,
    );
    this.broadcastState(session);
    return true;
  }

  public tickNow(matchId: string): void {
    this.tickSession(matchId);
  }

  public handleAnswer(socket: MatchmakingSocket, payload: MemoryHeistAnswerPayload): void {
    if (!payload || typeof payload.matchId !== "string") {
      this.emitError(socket, undefined, "INVALID_ANSWER", "Missing matchId.");
      return;
    }

    const session = this.sessions.get(payload.matchId);
    if (!session || session.ended) {
      this.emitError(socket, payload.matchId, "MATCH_ENDED", "Match has already ended.");
      return;
    }

    const seatState = this.getSeatByUserId(session, socket.data.userId);
    if (!seatState) {
      this.emitError(socket, payload.matchId, "NOT_A_PARTICIPANT", "You are not a participant in this match.");
      return;
    }

    // Rebind active socket transparently
    seatState.socket = socket;

    if (session.phase !== "question") {
      this.emitError(socket, payload.matchId, "ROUND_NOT_ACCEPTING", "Wait until the scene disappears before answering.");
      return;
    }

    if (
      typeof payload.roundIndex !== "number" ||
      !Number.isInteger(payload.roundIndex) ||
      payload.roundIndex !== session.roundIndex
    ) {
      this.emitError(socket, payload.matchId, "WRONG_ROUND", "Answer is not for the active round.");
      return;
    }

    if (seatState.currentSubmission !== null) {
      this.emitError(socket, payload.matchId, "ALREADY_SUBMITTED", "You already locked in your answer for this round.");
      return;
    }

    const round = session.rounds[session.roundIndex];
    const validated = this.validateAnswerChoice(round, payload.answer);
    if (!validated) {
      this.emitError(socket, payload.matchId, "INVALID_ANSWER", "Invalid answer payload for this question.");
      return;
    }

    const now = session.nowFn();
    const answerTimeMs = Math.max(
      0,
      Math.min(session.questionDurationMs, Math.round(now - session.questionStartedAtMs)),
    );

    seatState.currentSubmission = {
      answer: validated,
      answerTimeMs,
    };

    // If both players have submitted, resolve immediately!
    if (session.p1.currentSubmission !== null && session.p2.currentSubmission !== null) {
      this.resolveCurrentRound(session);
    } else {
      this.broadcastState(session);
    }
  }

  public handleForfeit(socket: MatchmakingSocket, payload: MemoryHeistForfeitPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session || session.ended) return;

    const seatState = this.getSeatByUserId(session, socket.data.userId);
    if (!seatState) {
      this.emitError(socket, payload.matchId, "NOT_A_PARTICIPANT", "You are not a participant in this match.");
      return;
    }

    seatState.forfeited = true;
    const winnerSeat: MemoryHeistSeat = seatState.seat === "p1" ? "p2" : "p1";
    this.finishSession(session, winnerSeat, "forfeit");
  }

  public handleSync(socket: MatchmakingSocket, payload: MemoryHeistSyncPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;

    const seatState = this.getSeatByUserId(session, socket.data.userId);
    if (!seatState) {
      this.emitError(socket, payload.matchId, "NOT_A_PARTICIPANT", "You are not a participant in this match.");
      return;
    }

    seatState.socket = socket;
    this.sendStateToSeat(session, seatState);
  }

  public rebindSocket(matchId: string, userId: string, socket: MatchmakingSocket): void {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return;
    const seatState = this.getSeatByUserId(session, userId);
    if (!seatState) return;
    seatState.socket = socket;
    this.sendStateToSeat(session, seatState);
  }

  public forfeitByDisconnect(matchId: string, disconnectedUserId: string): void {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return;
    const seatState = this.getSeatByUserId(session, disconnectedUserId);
    if (!seatState) return;
    seatState.forfeited = true;
    const winnerSeat: MemoryHeistSeat = seatState.seat === "p1" ? "p2" : "p1";
    this.finishSession(session, winnerSeat, "disconnect");
  }

  public cleanupSession(matchId: string): void {
    const existing = this.sessions.get(matchId);
    if (!existing) return;
    existing.ended = true;
    clearInterval(existing.tickInterval);
    this.sessions.delete(matchId);
  }

  public close(): void {
    for (const session of this.sessions.values()) {
      session.ended = true;
      clearInterval(session.tickInterval);
    }
    this.sessions.clear();
  }

  private tickSession(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return;

    const now = session.nowFn();
    const round = session.rounds[session.roundIndex];
    if (!round) return;

    if (session.phase === "observe") {
      // Two-image diff shutter split at 4s
      if (
        round.kind === "missing_object" &&
        session.sceneVariant === "before" &&
        now >= session.observeStartedAtMs + session.diffSplitMs &&
        now < session.observeDeadlineMs
      ) {
        session.sceneVariant = "after";
        this.broadcastState(session);
        return;
      }

      if (now >= session.observeDeadlineMs) {
        session.phase = "question";
        session.questionStartedAtMs = now;
        session.questionDeadlineMs = now + session.questionDurationMs;
        session.p1.currentSubmission = null;
        session.p2.currentSubmission = null;
        this.broadcastState(session);
      }
      return;
    }

    if (session.phase === "question") {
      if (now >= session.questionDeadlineMs) {
        this.resolveCurrentRound(session);
      }
      return;
    }

    if (session.phase === "reveal") {
      if (now >= session.revealDeadlineMs) {
        const nextIdx = session.roundIndex + 1;
        if (nextIdx >= session.totalRounds) {
          const winnerSeat = resolveMemoryHeistWinner(
            this.toStanding(session.p1),
            this.toStanding(session.p2),
          );
          this.finishSession(session, winnerSeat, "completed");
        } else {
          const nextRound = session.rounds[nextIdx];
          session.roundIndex = nextIdx;
          session.phase = "observe";
          session.sceneVariant = nextRound.kind === "missing_object" ? "before" : "single";
          session.observeStartedAtMs = now;
          session.observeDeadlineMs = now + session.observeDurationMs;
          session.p1.currentSubmission = null;
          session.p2.currentSubmission = null;
          session.lastReveal = null;
          this.broadcastState(session);
        }
      }
    }
  }

  private resolveCurrentRound(session: MemoryHeistSession): void {
    if (session.ended || session.phase !== "question") return;
    const round = session.rounds[session.roundIndex];
    if (!round) return;

    const p1Detail = this.scoreSeat(session, session.p1, round);
    const p2Detail = this.scoreSeat(session, session.p2, round);

    const reveal: MemoryHeistRoundReveal = {
      roundIndex: round.roundIndex,
      difficulty: round.difficulty,
      kind: round.kind,
      prompt: round.prompt,
      ...(round.options ? { options: [...round.options] } : {}),
      ...(round.correctOptionIndex !== undefined ? { correctOptionIndex: round.correctOptionIndex } : {}),
      correctAnswerLabel: round.correctAnswerLabel,
      ...(round.diamondTarget ? { diamondTarget: { ...round.diamondTarget } } : {}),
      ...(round.missingProp ? { missingProp: { ...round.missingProp } } : {}),
      ...(round.highlightCarId ? { highlightCarId: round.highlightCarId } : {}),
      ...(round.highlightHats ? { highlightHats: true } : {}),
      revealScene: sanitizeSceneForObserve(
        round,
        round.kind === "missing_object" ? "before" : "single",
      ),
      p1: p1Detail,
      p2: p2Detail,
    };

    const now = session.nowFn();
    session.completedRounds.push(reveal);
    session.lastReveal = reveal;
    session.phase = "reveal";
    session.revealDeadlineMs = now + session.revealDurationMs;

    const resultPayload: MemoryHeistRoundResultPayload = {
      matchId: session.matchId,
      roundIndex: round.roundIndex,
      reveal,
      p1: this.buildSummary(session, session.p1),
      p2: this.buildSummary(session, session.p2),
      serverTimeMs: now,
    };

    this.safeEmit(session.p1.socket, "memory_heist:round_result", resultPayload);
    this.safeEmit(session.p2.socket, "memory_heist:round_result", resultPayload);
    this.broadcastState(session);
  }

  private scoreSeat(
    session: MemoryHeistSession,
    seatState: MemoryHeistSeatState,
    round: MemoryHeistRoundSecret,
  ): MemoryHeistPlayerRoundDetail {
    const sub = seatState.currentSubmission;
    const res = scoreMemoryHeistRound(
      round,
      sub ? sub.answer : null,
      sub ? sub.answerTimeMs : session.questionDurationMs,
      session.questionDurationMs,
    );

    seatState.totalAnswerMs += res.answerTimeMs;
    if (res.correct) {
      seatState.correctCount += 1;
      seatState.correctAnswerMs += res.answerTimeMs;
    }
    seatState.totalScore += res.points;

    return {
      submitted: sub !== null,
      answer: sub ? sub.answer : null,
      correct: res.correct,
      points: res.points,
      answerTimeMs: res.answerTimeMs,
      ...(res.distancePx !== undefined ? { distancePx: res.distancePx } : {}),
    };
  }

  private finishSession(
    session: MemoryHeistSession,
    winnerSeat: MemoryHeistSeat | null,
    reason: MemoryHeistEndReason,
  ): void {
    if (session.ended) return;
    session.ended = true;
    session.phase = "ended";
    clearInterval(session.tickInterval);
    this.sessions.delete(session.matchId);

    const p1Summary = this.buildSummary(session, session.p1);
    const p2Summary = this.buildSummary(session, session.p2);

    const endedPayload: MemoryHeistEndedPayload = {
      matchId: session.matchId,
      winnerSeat,
      reason,
      p1: p1Summary,
      p2: p2Summary,
      rounds: session.completedRounds,
    };

    this.broadcastState(session);
    this.safeEmit(session.p1.socket, "memory_heist:ended", endedPayload);
    this.safeEmit(session.p2.socket, "memory_heist:ended", endedPayload);

    const scoreP1 = encodeMemoryHeistMatchScore(this.toStanding(session.p1), session.totalRounds);
    const scoreP2 = encodeMemoryHeistMatchScore(this.toStanding(session.p2), session.totalRounds);

    logger.info(
      `[memory-heist-pvp] Ended session match=${session.matchId} winner=${winnerSeat ?? "draw"} reason=${reason} acc=${session.p1.correctCount}-${session.p2.correctCount}`,
    );

    void Promise.resolve(
      session.onComplete({
        winnerSeat,
        scoreP1,
        scoreP2,
        reason,
      }),
    ).catch((err) => {
      logger.error(`[memory-heist-pvp] onComplete failed for match=${session.matchId}:`, err);
    });
  }

  private validateAnswerChoice(
    round: MemoryHeistRoundSecret | undefined,
    raw: MemoryHeistAnswerChoice | undefined,
  ): MemoryHeistAnswerChoice | null {
    if (!round || !raw || typeof raw !== "object") return null;
    if (round.kind === "diamond_location") {
      if (raw.kind !== "diamond") return null;
      if (
        typeof raw.x !== "number" ||
        typeof raw.y !== "number" ||
        !Number.isFinite(raw.x) ||
        !Number.isFinite(raw.y) ||
        raw.x < 0 ||
        raw.x > 1 ||
        raw.y < 0 ||
        raw.y > 1
      ) {
        return null;
      }
      return { kind: "diamond", x: raw.x, y: raw.y };
    }
    if (raw.kind !== "mcq") return null;
    const optionCount = round.options?.length ?? 0;
    if (
      typeof raw.choiceIndex !== "number" ||
      !Number.isInteger(raw.choiceIndex) ||
      raw.choiceIndex < 0 ||
      raw.choiceIndex >= optionCount
    ) {
      return null;
    }
    return { kind: "mcq", choiceIndex: raw.choiceIndex };
  }

  private broadcastState(session: MemoryHeistSession): void {
    this.sendStateToSeat(session, session.p1);
    this.sendStateToSeat(session, session.p2);
  }

  private sendStateToSeat(session: MemoryHeistSession, seatState: MemoryHeistSeatState): void {
    if (!seatState.socket) return;
    const other = seatState.seat === "p1" ? session.p2 : session.p1;
    const round = session.rounds[session.roundIndex];
    const now = session.nowFn();

    let remainingMs = 0;
    if (session.phase === "observe") {
      remainingMs = Math.max(0, session.observeDeadlineMs - Math.max(now, session.observeStartedAtMs));
    } else if (session.phase === "question") {
      remainingMs = Math.max(0, session.questionDeadlineMs - now);
    } else if (session.phase === "reveal") {
      remainingMs = Math.max(0, session.revealDeadlineMs - now);
    }

    // STRICT ZERO-LEAK SANITIZATION:
    // - observe: scene only (strictly single variant — never both before & after), question=null, blueprint=null, lastReveal=null
    // - question: scene=null, public question (no correctOptionIndex/diamondTarget), static blueprint for diamond only, opponent choice hidden
    // - reveal: annotated reveal in lastReveal
    const scene =
      session.phase === "observe" && round
        ? sanitizeSceneForObserve(round, session.sceneVariant)
        : null;
    const question =
      session.phase === "question" && round ? toPublicQuestion(round) : null;
    const blueprint =
      session.phase === "question" && round && round.kind === "diamond_location"
        ? buildBlueprintForDiamond(round)
        : null;

    const payload: MemoryHeistStatePayload = {
      matchId: session.matchId,
      yourSeat: seatState.seat,
      p1Username: session.p1.username,
      p2Username: session.p2.username,
      roundIndex: session.roundIndex,
      totalRounds: session.totalRounds,
      difficulty: round?.difficulty ?? 1,
      phase: session.phase,
      observeDurationMs: session.observeDurationMs,
      questionDurationMs: session.questionDurationMs,
      revealDurationMs: session.revealDurationMs,
      remainingMs,
      serverTimeMs: now,
      ...(session.phase === "observe" ? { sceneVariant: session.sceneVariant } : {}),
      scene,
      blueprint,
      question,
      yourSubmitted: seatState.currentSubmission !== null,
      yourLockedAnswer: seatState.currentSubmission?.answer ?? null,
      opponentSubmitted: other.currentSubmission !== null,
      yourCorrectCount: seatState.correctCount,
      opponentCorrectCount: other.correctCount,
      yourTotalScore: seatState.totalScore,
      opponentTotalScore: other.totalScore,
      yourCorrectAnswerMs: seatState.correctAnswerMs,
      opponentCorrectAnswerMs: other.correctAnswerMs,
      lastReveal: session.phase === "reveal" || session.phase === "ended" ? session.lastReveal : null,
      ended: session.ended,
    };

    this.safeEmit(seatState.socket, "memory_heist:state", payload);
  }

  private getSeatByUserId(session: MemoryHeistSession, userId: string): MemoryHeistSeatState | null {
    if (session.p1.userId === userId) return session.p1;
    if (session.p2.userId === userId) return session.p2;
    return null;
  }

  private toStanding(seat: MemoryHeistSeatState) {
    return {
      correctCount: seat.correctCount,
      correctAnswerMs: seat.correctAnswerMs,
      totalAnswerMs: seat.totalAnswerMs,
      forfeited: seat.forfeited,
    };
  }

  private buildSummary(session: MemoryHeistSession, seat: MemoryHeistSeatState): MemoryHeistPlayerSummary {
    return {
      userId: seat.userId,
      username: seat.username,
      seat: seat.seat,
      correctCount: seat.correctCount,
      totalRounds: session.totalRounds,
      totalScore: seat.totalScore,
      correctAnswerMs: seat.correctAnswerMs,
      totalAnswerMs: seat.totalAnswerMs,
      forfeited: seat.forfeited,
    };
  }

  private emitError(
    socket: MatchmakingSocket,
    matchId: string | undefined,
    code: MemoryHeistErrorCode,
    message: string,
  ): void {
    this.safeEmit(socket, "memory_heist:error", { matchId, code, message });
  }

  private safeEmit(socket: MatchmakingSocket | undefined, event: string, payload: unknown): void {
    if (!socket) return;
    try {
      (socket as unknown as { emit: (ev: string, data: unknown) => void }).emit(event, payload);
    } catch {
      // Ignore closed sockets
    }
  }
}

export const memoryHeistPvpRuntime = new MemoryHeistPvpRuntime();
