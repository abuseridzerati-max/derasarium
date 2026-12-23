import { BlitzRun } from "@derasarium/games/2048-blitz/rules";
import { BLITZ_DUEL_VERSION, type AuthorityControls, type AuthoritySnapshot, type BlitzDir, type BlitzEvent } from "@derasarium/shared";

const READY_TIMEOUT_MS = 15_000;
const COUNTDOWN_MS = 3_000;
const FRAME_INTERVAL_MS = 48;
const FRAME_LIFETIME_MS = 500;
const MOVE_BURST = 12;
const MOVES_PER_MS = 30 / 1000;
const DIRECTIONS = new Set<BlitzDir>(["up", "down", "left", "right"]);
const CONTROL_KEYS = new Set([
  "sessionId", "instanceId", "matchId", "gameId", "version", "nonce",
  "epoch", "seq", "snapshot", "blitzDir",
]);

type FrameCitation = { sentAt: number; active: boolean };
type DuelUpdate = { frames: AuthoritySnapshot[]; done: boolean; timeout?: never } |
  { timeout: true; frames?: never; done?: never };

function makeSeat(seed: number, durationMs: number, now: number) {
  return {
    run: new BlitzRun(seed, durationMs),
    frames: new Map<number, FrameCitation>(),
    history: [] as BlitzEvent[],
    epoch: 1,
    lastSeq: 0,
    ack: undefined as number | undefined,
    ready: false,
    tokens: MOVE_BURST,
    refillAt: now,
  };
}

export class BlitzDuel {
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
    this.durationMs = (durationSec === 60 || durationSec === 180 ? durationSec : 120) * 1000;
    this.seats = [makeSeat(seed, this.durationMs, created), makeSeat(seed, this.durationMs, created)];
  }

  rebind(index: number): void {
    const seat = this.seats[index];
    if (!seat || this.done) return;
    seat.epoch++;
    seat.frames.clear();
    seat.lastSeq = 0;
    if (!seat.run.over) seat.ack = undefined;
    if (this.start === null) seat.ready = false;
    this.frameDirty = true;
  }

  accept(index: number, payload: AuthorityControls, now = performance.now()): boolean {
    const seat = this.seats[index];
    if (!seat || !payload || this.done || seat.run.over ||
      payload.matchId !== this.id || payload.sessionId !== this.id || payload.instanceId !== this.id ||
      payload.gameId !== "2048-blitz" || payload.version !== BLITZ_DUEL_VERSION || payload.nonce !== "" ||
      payload.epoch !== seat.epoch || !Number.isSafeInteger(payload.seq) || payload.seq <= seat.lastSeq ||
      !Number.isSafeInteger(payload.snapshot) || Object.keys(payload).some(key => !CONTROL_KEYS.has(key))) return false;
    const cited = seat.frames.get(payload.snapshot);
    if (!cited || now < cited.sentAt || now - cited.sentAt > FRAME_LIFETIME_MS) return false;

    const dir = payload.blitzDir;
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
    seat.tokens--;
    seat.lastSeq = payload.seq;
    seat.ack = payload.seq;

    // Socket.IO delivers a controller's accepted commands in order. Each
    // command gets its own move, including legal directions that change no tile.
    const ms = Math.floor(now - this.start);
    seat.run.move(dir, ms);
    seat.history.push({ dir, ms });
    this.frameDirty = true;
    return true;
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
    const elapsed = playing ? Math.min(this.durationMs, Math.floor(now - this.start!)) : 0;
    if (playing) {
      for (const seat of this.seats) seat.run.advance(elapsed);
    }
    this.done = this.seats.every(seat => seat.run.over);
    if (!this.done && !this.frameDirty && now - this.lastFrame < FRAME_INTERVAL_MS) return;
    this.frameDirty = false;
    this.lastFrame = now;
    const seq = ++this.frameSeq;
    const snapshots = this.seats.map(seat => seat.run.snapshot());
    const frames = this.seats.map((seat, index): AuthoritySnapshot => {
      const blitz = snapshots[index];
      const rival = snapshots[1 - index];
      seat.frames.set(seq, { sentAt: now, active: playing && !blitz.over });
      for (const [key, cited] of seat.frames) {
        if (now - cited.sentAt > FRAME_LIFETIME_MS) seat.frames.delete(key);
      }
      return {
        sessionId: this.id, epoch: seat.epoch, createdAt: Math.round(wall + this.created - now),
        emittedAt: wall, serverTime: wall, seq,
        startAt: this.startAt, deadline: this.startAt === null ? null : this.startAt + this.durationMs,
        state: blitz.over ? "COMPLETED" : playing ? "ACTIVE" : "READY",
        tickCount: Math.floor(elapsed * 60 / 1000), score: blitz.score, gameOver: blitz.over,
        ticksRemaining: Math.ceil((this.durationMs - elapsed) * 60 / 1000),
        blitz, blitzAck: seat.ack, blitzDurationMs: this.durationMs,
        blitzRival: {
          name: this.names[1 - index], board: rival.board.slice(), score: rival.score,
          bestTile: rival.bestTile, finished: rival.over,
        },
        ...(this.done ? {
          blitzSeed: this.seed,
          blitzHistory: seat.history.map(event => ({ ...event })),
        } : {}),
      };
    });
    return { frames, done: this.done };
  }
}
