import {
  PENALTY_CLASH_DIVE_GRACE_MS,
  PENALTY_CLASH_GAME_ID,
  PENALTY_CLASH_INTERMISSION_MS,
  PENALTY_CLASH_KEEPER_STANCE_MAX,
  PENALTY_CLASH_PREP_MS,
  PENALTY_CLASH_REGULATION_KICKS,
  PENALTY_CLASH_REPLAY_MS,
  type PenaltyClashActiveLaunch,
  type PenaltyClashDiveInput,
  type PenaltyClashDivePayload,
  type PenaltyClashEndReason,
  type PenaltyClashEndedPayload,
  type PenaltyClashErrorCode,
  type PenaltyClashForfeitPayload,
  type PenaltyClashKickRecord,
  type PenaltyClashPhase,
  type PenaltyClashPlayerSummary,
  type PenaltyClashSeat,
  type PenaltyClashShootPayload,
  type PenaltyClashShotInput,
  type PenaltyClashSkipReplayPayload,
  type PenaltyClashStancePayload,
  type PenaltyClashStatePayload,
  type PenaltyClashSyncPayload,
  type PenaltyClashTrajectory,
} from "@derasarium/shared";
import {
  computeShotTrajectory,
  evaluateShootoutStatus,
  resolveKickOutcome,
} from "../../../../games/penalty-clash/engine";
import { logger } from "../utils/safeLogger";
import type { MatchmakingSocket } from "./socketAuth";

type SeatState = {
  seat: PenaltyClashSeat;
  userId: string;
  username: string;
  socket?: MatchmakingSocket;
  goals: number;
  kicksTaken: number;
  saves: number;
  perfectShots: number;
  results: Array<"goal" | "miss">;
  forfeited: boolean;
  skippedReplay: boolean;
};

export type PenaltyClashMatchCompletion = {
  winnerSeat: PenaltyClashSeat | null;
  scoreP1: number;
  scoreP2: number;
  reason: PenaltyClashEndReason;
};

type PenaltyClashSession = {
  matchId: string;
  seed: number;
  regulationKicks: number;
  prepDurationMs: number;
  replayDurationMs: number;
  intermissionMs: number;
  p1: SeatState;
  p2: SeatState;
  phase: PenaltyClashPhase;
  kickIndex: number;
  roundNumber: number;
  suddenDeath: boolean;
  shooterSeat: PenaltyClashSeat;
  keeperSeat: PenaltyClashSeat;
  keeperStanceX: number;
  phaseStartedAtMs: number;
  phaseDeadlineMs: number;
  activeTrajectory: PenaltyClashTrajectory | null;
  activeLaunch: PenaltyClashActiveLaunch | null;
  pendingDive: PenaltyClashDiveInput | null;
  lastKick: PenaltyClashKickRecord | null;
  history: PenaltyClashKickRecord[];
  winnerSeat: PenaltyClashSeat | null;
  endReason: PenaltyClashEndReason | null;
  ended: boolean;
  tickInterval: ReturnType<typeof setInterval>;
  onComplete: (completion: PenaltyClashMatchCompletion) => void | Promise<void>;
};

const START_GRACE_MS = 2_400;
const TICK_INTERVAL_MS = 60;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function encodePlayerScore(s: SeatState): number {
  return s.goals * 100 + s.saves * 10 + s.perfectShots;
}

export class PenaltyClashPvpRuntime {
  private readonly sessions = new Map<string, PenaltyClashSession>();

  public isSupported(gameId: string): boolean {
    return gameId === PENALTY_CLASH_GAME_ID;
  }

  public hasSession(matchId: string): boolean {
    return this.sessions.has(matchId);
  }

  public startSession(params: {
    matchId: string;
    seed: number;
    regulationKicks?: number;
    prepDurationMs?: number;
    replayDurationMs?: number;
    intermissionMs?: number;
    startGraceMs?: number;
    p1: { userId: string; username: string; socket?: MatchmakingSocket };
    p2: { userId: string; username: string; socket?: MatchmakingSocket };
    onComplete: (completion: PenaltyClashMatchCompletion) => void | Promise<void>;
  }): boolean {
    this.cleanupSession(params.matchId);

    const regulationKicks = params.regulationKicks ?? PENALTY_CLASH_REGULATION_KICKS;
    const prepDurationMs = params.prepDurationMs ?? PENALTY_CLASH_PREP_MS;
    const replayDurationMs = params.replayDurationMs ?? PENALTY_CLASH_REPLAY_MS;
    const intermissionMs = params.intermissionMs ?? PENALTY_CLASH_INTERMISSION_MS;
    const graceMs = params.startGraceMs ?? START_GRACE_MS;
    const now = Date.now();

    const makeSeat = (seat: PenaltyClashSeat, info: { userId: string; username: string; socket?: MatchmakingSocket }): SeatState => ({
      seat,
      userId: info.userId,
      username: info.username,
      socket: info.socket,
      goals: 0,
      kicksTaken: 0,
      saves: 0,
      perfectShots: 0,
      results: [],
      forfeited: false,
      skippedReplay: false,
    });

    const initialPhase: PenaltyClashPhase = graceMs > 0 ? "countdown" : "aiming";
    const initialDeadline = graceMs > 0 ? now + graceMs : now + prepDurationMs;

    const session: PenaltyClashSession = {
      matchId: params.matchId,
      seed: params.seed,
      regulationKicks,
      prepDurationMs,
      replayDurationMs,
      intermissionMs,
      p1: makeSeat("p1", params.p1),
      p2: makeSeat("p2", params.p2),
      phase: initialPhase,
      kickIndex: 0,
      roundNumber: 1,
      suddenDeath: false,
      shooterSeat: "p1",
      keeperSeat: "p2",
      keeperStanceX: 0,
      phaseStartedAtMs: now,
      phaseDeadlineMs: initialDeadline,
      activeTrajectory: null,
      activeLaunch: null,
      pendingDive: null,
      lastKick: null,
      history: [],
      winnerSeat: null,
      endReason: null,
      ended: false,
      tickInterval: setInterval(() => this.onTick(params.matchId), TICK_INTERVAL_MS),
      onComplete: params.onComplete,
    };

    session.tickInterval.unref?.();
    this.sessions.set(params.matchId, session);
    this.broadcastState(session, now);
    logger.info(`[penalty-pvp] Started session match=${params.matchId} p1=${params.p1.username} p2=${params.p2.username} kicks=${regulationKicks}`);
    return true;
  }

  private getSeatForSocket(session: PenaltyClashSession, socket: MatchmakingSocket): SeatState | null {
    const uid = socket.data.userId;
    if (session.p1.userId === uid) return session.p1;
    if (session.p2.userId === uid) return session.p2;
    return null;
  }

  private emitError(socket: MatchmakingSocket, matchId: string, code: PenaltyClashErrorCode, message: string): void {
    socket.emit("penalty:error", { matchId, code, message });
  }

  private toSummary(s: SeatState): PenaltyClashPlayerSummary {
    return {
      seat: s.seat,
      userId: s.userId,
      username: s.username,
      goals: s.goals,
      kicksTaken: s.kicksTaken,
      saves: s.saves,
      perfectShots: s.perfectShots,
      results: [...s.results],
      forfeited: s.forfeited,
    };
  }

  private buildStateForSeat(session: PenaltyClashSession, viewer: SeatState, now: number): PenaltyClashStatePayload {
    const opp = viewer.seat === "p1" ? session.p2 : session.p1;
    const isKeeper = viewer.seat === session.keeperSeat;

    return {
      matchId: session.matchId,
      seed: session.seed,
      yourSeat: viewer.seat,
      phase: session.phase,
      regulationKicks: session.regulationKicks,
      kickIndex: session.kickIndex,
      roundNumber: session.roundNumber,
      suddenDeath: session.suddenDeath,
      shooterSeat: session.shooterSeat,
      keeperSeat: session.keeperSeat,
      keeperStanceX: session.keeperStanceX,
      phaseStartedAtMs: session.phaseStartedAtMs,
      phaseDeadlineMs: session.phaseDeadlineMs,
      serverTimeMs: now,
      activeLaunch: session.phase === "flight" ? session.activeLaunch : null,
      yourDiveLocked: isKeeper && Boolean(session.pendingDive),
      lastKick: session.lastKick,
      replayActive: session.phase === "replay",
      replaySkippedByYou: viewer.skippedReplay,
      you: this.toSummary(viewer),
      opponent: this.toSummary(opp),
      winnerSeat: session.winnerSeat,
      endReason: session.endReason,
    };
  }

  private broadcastState(session: PenaltyClashSession, now = Date.now()): void {
    session.p1.socket?.emit("penalty:state", this.buildStateForSeat(session, session.p1, now));
    session.p2.socket?.emit("penalty:state", this.buildStateForSeat(session, session.p2, now));
  }

  private beginKick(session: PenaltyClashSession, kickIndex: number, now: number): void {
    session.kickIndex = kickIndex;
    session.roundNumber = Math.floor(kickIndex / 2) + 1;
    session.suddenDeath = session.roundNumber > session.regulationKicks;
    session.shooterSeat = kickIndex % 2 === 0 ? "p1" : "p2";
    session.keeperSeat = session.shooterSeat === "p1" ? "p2" : "p1";
    session.keeperStanceX = 0;
    session.activeTrajectory = null;
    session.activeLaunch = null;
    session.pendingDive = null;
    session.p1.skippedReplay = false;
    session.p2.skippedReplay = false;
    session.phase = "aiming";
    session.phaseStartedAtMs = now;
    session.phaseDeadlineMs = now + session.prepDurationMs;
    this.broadcastState(session, now);
  }

  private launchShot(session: PenaltyClashSession, shot: PenaltyClashShotInput, now: number): void {
    const traj = computeShotTrajectory(shot, session.seed, session.kickIndex);
    session.activeTrajectory = traj;
    session.activeLaunch = {
      kickIndex: session.kickIndex,
      launchAtMs: now,
      flightMs: traj.flightMs,
      targetX: traj.targetX,
      targetY: traj.targetY,
      curveX: traj.curveX,
      power: traj.power,
      timingGrade: traj.timingGrade,
      woodworkHit: traj.woodworkHit,
    };

    // If keeper already pre-committed their dive before launch, resolve immediately!
    if (session.pendingDive) {
      this.resolveCurrentKick(session, now);
      return;
    }

    session.phase = "flight";
    session.phaseStartedAtMs = now;
    session.phaseDeadlineMs = now + traj.flightMs + PENALTY_CLASH_DIVE_GRACE_MS;
    this.broadcastState(session, now);
  }

  private resolveCurrentKick(session: PenaltyClashSession, now: number): void {
    if (!session.activeTrajectory || session.ended) return;

    const traj = session.activeTrajectory;
    const dive: PenaltyClashDiveInput = session.pendingDive ?? {
      diveX: session.keeperStanceX,
      diveY: 0.34,
      diveElapsedMs: traj.flightMs,
      preCommitted: false,
    };

    const previewStatus = evaluateShootoutStatus({
      p1Goals: session.p1.goals + (session.shooterSeat === "p1" ? 1 : 0),
      p2Goals: session.p2.goals + (session.shooterSeat === "p2" ? 1 : 0),
      p1Kicks: session.p1.kicksTaken + (session.shooterSeat === "p1" ? 1 : 0),
      p2Kicks: session.p2.kicksTaken + (session.shooterSeat === "p2" ? 1 : 0),
      regulationKicks: session.regulationKicks,
    });

    const record = resolveKickOutcome({
      kickIndex: session.kickIndex,
      roundNumber: session.roundNumber,
      suddenDeath: session.suddenDeath,
      shooter: session.shooterSeat,
      keeper: session.keeperSeat,
      keeperStartX: session.keeperStanceX,
      trajectory: traj,
      dive,
      isClutchWinner: previewStatus.ended && previewStatus.winner === session.shooterSeat,
    });

    session.history.push(record);
    session.lastKick = record;
    session.activeLaunch = null;
    session.activeTrajectory = null;
    session.pendingDive = null;

    const shooter = session.shooterSeat === "p1" ? session.p1 : session.p2;
    const keeper = session.keeperSeat === "p1" ? session.p1 : session.p2;

    shooter.kicksTaken++;
    if (record.scored) {
      shooter.goals++;
      shooter.results.push("goal");
    } else {
      shooter.results.push("miss");
    }
    if (record.trajectory.timingGrade === "perfect") shooter.perfectShots++;
    if (record.outcome === "saved" || record.outcome === "fingertip_save") keeper.saves++;

    const status = evaluateShootoutStatus({
      p1Goals: session.p1.goals,
      p2Goals: session.p2.goals,
      p1Kicks: session.p1.kicksTaken,
      p2Kicks: session.p2.kicksTaken,
      regulationKicks: session.regulationKicks,
    });
    session.suddenDeath = status.suddenDeath;
    if (status.ended) {
      session.winnerSeat = status.winner;
      session.endReason = status.reason;
    }

    session.phase = "result";
    session.phaseStartedAtMs = now;
    session.phaseDeadlineMs = now + session.intermissionMs;
    this.broadcastState(session, now);
  }

  private onTick(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return;

    const now = Date.now();
    if (now < session.phaseDeadlineMs) return;

    if (session.phase === "countdown") {
      this.beginKick(session, 0, now);
      return;
    }

    if (session.phase === "aiming") {
      // Anti-stall fallback: auto-execute weak scuffed center kick
      this.launchShot(session, { aimX: 0, aimY: 0.25, power: 0.25, timingOffset: 0.9 }, now);
      return;
    }

    if (session.phase === "flight") {
      this.resolveCurrentKick(session, now);
      return;
    }

    if (session.phase === "result") {
      if (session.lastKick?.dramatic && session.replayDurationMs > 0) {
        session.phase = "replay";
        session.p1.skippedReplay = false;
        session.p2.skippedReplay = false;
        session.phaseStartedAtMs = now;
        session.phaseDeadlineMs = now + session.replayDurationMs;
        this.broadcastState(session, now);
      } else if (session.winnerSeat !== null && session.endReason !== null) {
        this.finishSession(session, session.winnerSeat, session.endReason, now);
      } else {
        this.beginKick(session, session.kickIndex + 1, now);
      }
      return;
    }

    if (session.phase === "replay") {
      if (session.winnerSeat !== null && session.endReason !== null) {
        this.finishSession(session, session.winnerSeat, session.endReason, now);
      } else {
        this.beginKick(session, session.kickIndex + 1, now);
      }
    }
  }

  public handleStance(socket: MatchmakingSocket, payload: PenaltyClashStancePayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;
    if (session.ended) {
      this.emitError(socket, payload.matchId, "MATCH_ENDED", "Match has already ended.");
      return;
    }

    const seat = this.getSeatForSocket(session, socket);
    if (!seat) {
      this.emitError(socket, payload.matchId, "NOT_A_PARTICIPANT", "You are not a participant in this match.");
      return;
    }
    if (seat.seat !== session.keeperSeat) {
      this.emitError(socket, payload.matchId, "NOT_YOUR_TURN", "Only the goalkeeper can adjust stance.");
      return;
    }
    if (session.phase !== "aiming" || payload.kickIndex !== session.kickIndex) {
      this.emitError(socket, payload.matchId, "WRONG_KICK", "Stance update does not match the active kick.");
      return;
    }
    if (!isFiniteNum(payload.keeperX)) {
      this.emitError(socket, payload.matchId, "INVALID_PAYLOAD", "Invalid keeper stance coordinate.");
      return;
    }

    session.keeperStanceX = clamp(payload.keeperX, -PENALTY_CLASH_KEEPER_STANCE_MAX, PENALTY_CLASH_KEEPER_STANCE_MAX);
    this.broadcastState(session);
  }

  public handleShoot(socket: MatchmakingSocket, payload: PenaltyClashShootPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;
    if (session.ended) {
      this.emitError(socket, payload.matchId, "MATCH_ENDED", "Match has already ended.");
      return;
    }

    const seat = this.getSeatForSocket(session, socket);
    if (!seat) {
      this.emitError(socket, payload.matchId, "NOT_A_PARTICIPANT", "You are not a participant in this match.");
      return;
    }
    if (seat.seat !== session.shooterSeat) {
      this.emitError(socket, payload.matchId, "NOT_YOUR_TURN", "It is not your turn to shoot.");
      return;
    }
    if (session.phase !== "aiming") {
      this.emitError(socket, payload.matchId, "ALREADY_SUBMITTED", "Shot has already been launched.");
      return;
    }
    if (!Number.isInteger(payload.kickIndex) || payload.kickIndex !== session.kickIndex) {
      this.emitError(socket, payload.matchId, "WRONG_KICK", "Kick index mismatch.");
      return;
    }
    if (
      !isFiniteNum(payload.aimX) ||
      !isFiniteNum(payload.aimY) ||
      !isFiniteNum(payload.power) ||
      !isFiniteNum(payload.timingOffset)
    ) {
      this.emitError(socket, payload.matchId, "INVALID_PAYLOAD", "Shot coordinates must be finite numbers.");
      return;
    }

    this.launchShot(
      session,
      {
        aimX: clamp(payload.aimX, -1, 1),
        aimY: clamp(payload.aimY, 0, 1),
        power: clamp(payload.power, 0, 1),
        timingOffset: clamp(payload.timingOffset, -1, 1),
      },
      Date.now(),
    );
  }

  public handleDive(socket: MatchmakingSocket, payload: PenaltyClashDivePayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;
    if (session.ended) {
      this.emitError(socket, payload.matchId, "MATCH_ENDED", "Match has already ended.");
      return;
    }

    const seat = this.getSeatForSocket(session, socket);
    if (!seat) {
      this.emitError(socket, payload.matchId, "NOT_A_PARTICIPANT", "You are not a participant in this match.");
      return;
    }
    if (seat.seat !== session.keeperSeat) {
      this.emitError(socket, payload.matchId, "NOT_YOUR_TURN", "Only the goalkeeper can dive.");
      return;
    }
    if (!Number.isInteger(payload.kickIndex) || payload.kickIndex !== session.kickIndex) {
      this.emitError(socket, payload.matchId, "WRONG_KICK", "Kick index mismatch.");
      return;
    }
    if (!isFiniteNum(payload.diveX) || !isFiniteNum(payload.diveY)) {
      this.emitError(socket, payload.matchId, "INVALID_PAYLOAD", "Dive coordinates must be finite numbers.");
      return;
    }
    if (session.pendingDive) {
      this.emitError(socket, payload.matchId, "ALREADY_SUBMITTED", "Dive already locked for this kick.");
      return;
    }

    const now = Date.now();
    const diveX = clamp(payload.diveX, -1, 1);
    const diveY = clamp(payload.diveY, 0, 1);

    if (session.phase === "aiming") {
      // Optional pre-committed anticipation dive — hidden from shooter!
      session.pendingDive = { diveX, diveY, diveElapsedMs: 0, preCommitted: true };
      this.broadcastState(session, now);
      return;
    }

    if (session.phase === "flight" && session.activeLaunch) {
      const diveElapsedMs = clamp(now - session.activeLaunch.launchAtMs, 0, session.activeLaunch.flightMs);
      session.pendingDive = { diveX, diveY, diveElapsedMs, preCommitted: false };
      this.resolveCurrentKick(session, now);
      return;
    }

    this.emitError(socket, payload.matchId, "ALREADY_SUBMITTED", "Kick is not awaiting a dive.");
  }

  public handleSkipReplay(socket: MatchmakingSocket, payload: PenaltyClashSkipReplayPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session || session.ended || session.phase !== "replay") return;

    const seat = this.getSeatForSocket(session, socket);
    if (!seat) return;
    if (payload.kickIndex !== session.kickIndex) return;

    seat.skippedReplay = true;
    const now = Date.now();
    if (session.p1.skippedReplay && session.p2.skippedReplay) {
      if (session.winnerSeat !== null && session.endReason !== null) {
        this.finishSession(session, session.winnerSeat, session.endReason, now);
      } else {
        this.beginKick(session, session.kickIndex + 1, now);
      }
      return;
    }
    this.broadcastState(session, now);
  }

  public handleForfeit(socket: MatchmakingSocket, payload: PenaltyClashForfeitPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session || session.ended) return;

    const seat = this.getSeatForSocket(session, socket);
    if (!seat) {
      this.emitError(socket, payload.matchId, "NOT_A_PARTICIPANT", "You are not a participant in this match.");
      return;
    }
    seat.forfeited = true;
    const winner: PenaltyClashSeat = seat.seat === "p1" ? "p2" : "p1";
    this.finishSession(session, winner, "forfeit", Date.now());
  }

  public handleSync(socket: MatchmakingSocket, payload: PenaltyClashSyncPayload): void {
    if (!payload || typeof payload.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;

    const seat = this.getSeatForSocket(session, socket);
    if (!seat) {
      this.emitError(socket, payload.matchId, "NOT_A_PARTICIPANT", "You are not a participant in this match.");
      return;
    }
    seat.socket = socket;
    socket.emit("penalty:state", this.buildStateForSeat(session, seat, Date.now()));
  }

  public rebindSocket(matchId: string, userId: string, socket: MatchmakingSocket): boolean {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return false;
    if (session.p1.userId === userId) {
      session.p1.socket = socket;
      socket.emit("penalty:state", this.buildStateForSeat(session, session.p1, Date.now()));
      return true;
    }
    if (session.p2.userId === userId) {
      session.p2.socket = socket;
      socket.emit("penalty:state", this.buildStateForSeat(session, session.p2, Date.now()));
      return true;
    }
    return false;
  }

  public forfeitByDisconnect(matchId: string, disconnectedUserId: string): boolean {
    const session = this.sessions.get(matchId);
    if (!session || session.ended) return false;
    const loser = session.p1.userId === disconnectedUserId ? session.p1 : session.p2.userId === disconnectedUserId ? session.p2 : null;
    if (!loser) return false;
    loser.forfeited = true;
    const winner: PenaltyClashSeat = loser.seat === "p1" ? "p2" : "p1";
    this.finishSession(session, winner, "disconnect", Date.now());
    return true;
  }

  private finishSession(
    session: PenaltyClashSession,
    winnerSeat: PenaltyClashSeat | null,
    reason: PenaltyClashEndReason,
    now: number,
  ): void {
    if (session.ended) return;
    session.ended = true;
    session.phase = "ended";
    session.winnerSeat = winnerSeat;
    session.endReason = reason;
    clearInterval(session.tickInterval);
    this.sessions.delete(session.matchId);

    let scoreP1 = encodePlayerScore(session.p1);
    let scoreP2 = encodePlayerScore(session.p2);
    if (winnerSeat === "p1" && scoreP1 <= scoreP2) scoreP1 = scoreP2 + 1;
    if (winnerSeat === "p2" && scoreP2 <= scoreP1) scoreP2 = scoreP1 + 1;

    const endedPayload: PenaltyClashEndedPayload = {
      matchId: session.matchId,
      winnerSeat,
      reason,
      scoreP1,
      scoreP2,
      p1: this.toSummary(session.p1),
      p2: this.toSummary(session.p2),
      history: [...session.history],
    };

    this.broadcastState(session, now);
    session.p1.socket?.emit("penalty:ended", endedPayload);
    session.p2.socket?.emit("penalty:ended", endedPayload);

    logger.info(`[penalty-pvp] Ended session match=${session.matchId} winner=${winnerSeat ?? "draw"} reason=${reason} score=${session.p1.goals}-${session.p2.goals}`);
    void Promise.resolve(session.onComplete({ winnerSeat, scoreP1, scoreP2, reason })).catch((err) => {
      logger.error(`[penalty-pvp] onComplete error match=${session.matchId}:`, err);
    });
  }

  public cleanupSession(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session) return;
    session.ended = true;
    clearInterval(session.tickInterval);
    this.sessions.delete(matchId);
  }

  public close(): void {
    for (const session of this.sessions.values()) {
      session.ended = true;
      clearInterval(session.tickInterval);
    }
    this.sessions.clear();
  }
}

export const penaltyClashPvpRuntime = new PenaltyClashPvpRuntime();
