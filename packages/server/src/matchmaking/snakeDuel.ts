import { NeonSnakeEngine } from "@derasarium/games/neon-snake/engine";
import {
  FIXED_TIMESTEP_SEC,
  SNAKE_DUEL_VERSION,
  type AuthorityControls,
  type AuthoritySnapshot,
  type SnakeDirection,
  type SnakeEvent,
} from "@derasarium/shared";
import { snakeSnapshot } from "../games/snakeSnapshot";

const READY_TIMEOUT_MS = 15_000;
const COUNTDOWN_MS = 3_000;
const FRAME_INTERVAL_MS = 48;
const FRAME_LIFETIME_MS = 500;
const MOVE_BURST = 12;
const MOVES_PER_MS = 30 / 1000;
const DIRECTIONS = new Set<SnakeDirection>(["up", "down", "left", "right"]);
const CONTROL_KEYS = new Set([
  "sessionId", "instanceId", "matchId", "gameId", "version", "nonce",
  "epoch", "seq", "snapshot", "snakeDir",
]);

type FrameCitation = { sentAt: number; active: boolean };
type DuelUpdate = { frames: AuthoritySnapshot[]; done: boolean; timeout?: never } |
  { timeout: true; frames?: never; done?: never };

function makeSeat(seed: number, durationSec: number, now: number) {
  return {
    run: new NeonSnakeEngine(seed, { durationSec }),
    frames: new Map<number, FrameCitation>(),
    history: [] as SnakeEvent[],
    epoch: 1,
    lastSeq: 0,
    ack: undefined as number | undefined,
    ready: false,
    tokens: MOVE_BURST,
    refillAt: now,
  };
}

export class SnakeDuel {
  private readonly seats;
  private readonly durationMs: number;
  private start: number | null = null;
  private startAt: number | null = null;
  private frameSeq = 0;
  private lastFrame = -Infinity;
  private frameDirty = false;
  private done = false;

  constructor(
    private readonly id: string,
    private readonly seed: number,
    private readonly names: [string, string],
    private readonly created = performance.now(),
    durationSec = 120,
  ) {
    const seconds = durationSec === 60 || durationSec === 180 ? durationSec : 120;
    this.durationMs = seconds * 1000;
    this.seats = [makeSeat(seed, seconds, created), makeSeat(seed, seconds, created)] as const;
  }

  rebind(index: number): void {
    const seat = this.seats[index];
    if (!seat || this.done) return;
    seat.epoch++;
    seat.frames.clear();
    seat.lastSeq = 0;
    seat.ack = undefined;
    if (this.start === null) seat.ready = false;
    this.frameDirty = true;
  }

  accept(index: number, payload: AuthorityControls, now = performance.now()): boolean {
    const seat = this.seats[index];
    if (!seat || !payload || this.done || seat.run.gameOver ||
      payload.matchId !== this.id || payload.sessionId !== this.id || payload.instanceId !== this.id ||
      payload.gameId !== "neon-snake" || payload.version !== SNAKE_DUEL_VERSION || payload.nonce !== "" ||
      payload.epoch !== seat.epoch || !Number.isSafeInteger(payload.seq) || payload.seq <= seat.lastSeq ||
      !Number.isSafeInteger(payload.snapshot) || Object.keys(payload).some(key => !CONTROL_KEYS.has(key))) return false;
    const cited = seat.frames.get(payload.snapshot);
    if (!cited || now < cited.sentAt || now - cited.sentAt > FRAME_LIFETIME_MS) return false;

    const dir = payload.snakeDir;
    if (dir === undefined) {
      if (this.start !== null || now - this.created >= READY_TIMEOUT_MS) return false;
      seat.lastSeq = payload.seq;
      seat.ready = true;
      return true;
    }

    if (!DIRECTIONS.has(dir) || this.start === null || !cited.active ||
      now < this.start || now >= this.start + this.durationMs) return false;

    seat.tokens = Math.min(MOVE_BURST, seat.tokens + Math.max(0, now - seat.refillAt) * MOVES_PER_MS);
    seat.refillAt = now;
    if (seat.tokens < 1) return false;
    this.advanceRuns(now);
    if (seat.run.gameOver) return false;

    seat.tokens--;
    seat.lastSeq = payload.seq;
    seat.ack = payload.seq;
    if (seat.run.queueTurn(dir)) seat.history.push({ dir, tick: seat.run.tickCount });
    this.frameDirty = true;
    return true;
  }

  private advanceRuns(now: number): void {
    if (this.start === null || now < this.start) return;
    const elapsed = Math.min(this.durationMs, now - this.start);
    const target = Math.floor(elapsed * 60 / 1000);
    for (const seat of this.seats) {
      while (!seat.run.gameOver && seat.run.tickCount < target) {
        seat.run.update(FIXED_TIMESTEP_SEC, {});
      }
    }
  }

  advance(now = performance.now()): DuelUpdate | undefined {
    if (this.done) return;
    const wall = Date.now();
    if (this.start === null) {
      if (this.seats.every(seat => seat.ready)) {
        this.start = now + COUNTDOWN_MS;
        this.startAt = wall + COUNTDOWN_MS;
        this.frameDirty = true;
      } else if (now - this.created >= READY_TIMEOUT_MS) {
        this.done = true;
        return { timeout: true };
      }
    }

    const playing = this.start !== null && now >= this.start;
    this.advanceRuns(now);
    this.done = this.seats.every(seat => seat.run.gameOver);
    if (!this.done && !this.frameDirty && now - this.lastFrame < FRAME_INTERVAL_MS) return;
    this.frameDirty = false;
    this.lastFrame = now;
    const seq = ++this.frameSeq;
    const snapshots = this.seats.map(seat => snakeSnapshot(seat.run));

    const frames = this.seats.map((seat, index): AuthoritySnapshot => {
      const { run } = seat;
      const rival = this.seats[1 - index].run;
      seat.frames.set(seq, { sentAt: now, active: playing && !run.gameOver });
      for (const [key, cited] of seat.frames) {
        if (now - cited.sentAt > FRAME_LIFETIME_MS) seat.frames.delete(key);
      }
      return {
        sessionId: this.id, epoch: seat.epoch, createdAt: Math.round(wall + this.created - now),
        emittedAt: wall, serverTime: wall, seq,
        startAt: this.startAt, deadline: this.startAt === null ? null : this.startAt + this.durationMs,
        state: run.gameOver ? "COMPLETED" : playing ? "ACTIVE" : "READY",
        tickCount: run.tickCount, score: run.score, gameOver: run.gameOver,
        ...snapshots[index],
        snakeAck: seat.ack,
        snakeDurationMs: this.durationMs,
        snakeRival: {
          ...snapshots[1 - index], name: this.names[1 - index], score: rival.score,
          tickCount: rival.tickCount, finished: rival.gameOver,
        },
        ...(this.done ? {
          snakeSeed: this.seed,
          snakeHistory: seat.history.map(event => ({ ...event })),
        } : {}),
      };
    });
    return { frames, done: this.done };
  }
}
