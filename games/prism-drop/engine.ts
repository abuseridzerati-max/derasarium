import { createSeededRandom, type RandomFn } from "@derasarium/shared";
import {
  BANNER_DURATION_TICKS,
  BOARD_COLS,
  BOARD_ROWS,
  BOARD_SIZE,
  CLEAR_FLASH_DURATION_TICKS,
  GRAVITY_TICKS_BY_LEVEL,
  I_KICKS,
  JLSTZ_KICKS,
  LOCK_DELAY_TICKS,
  MATCH_DURATION_TICKS,
  MAX_LOCK_RESETS,
  PIECE_SHAPES,
  SOFT_DROP_INTERVAL_TICKS,
  VIRTUAL_HEIGHT,
  VIRTUAL_WIDTH,
  type PieceType,
} from "./constants";
import { PrismDropRenderer, type PrismPresentation } from "./renderer";

export type PrismDropInput = {
  moveLeft?: boolean;
  moveRight?: boolean;
  softDrop?: boolean;
  softDropTap?: boolean;
  hardDrop?: boolean;
  rotateCw?: boolean;
  rotateCcw?: boolean;
  holdPiece?: boolean;
};

export interface ActivePrismPiece {
  type: PieceType;
  rot: number; // 0..3
  x: number;
  y: number;
  ghostY: number;
}

export interface PrismDropSnapshotLike {
  tickCount: number;
  score: number;
  gameOver: boolean;
  ticksRemaining?: number;
  pdRival?: {name:string; score:number; lines:number; finished:boolean; board:number[]};
  pdPieces?: number;
  pdLockProgress?: number;
  pdBoard?: number[];
  pdActive?: { type: number; rot: number; x: number; y: number; ghostY: number } | null;
  pdHold?: number;
  pdHoldLocked?: boolean;
  pdNext?: number[];
  pdLines?: number;
  pdLevel?: number;
  pdCombo?: number;
  pdB2b?: boolean;
  pdClearRows?: number[];
  pdClearFlashTicks?: number;
  pdBannerText?: string;
  pdBannerTicks?: number;
}

const LINE_BASE_POINTS = [0, 100, 300, 500, 800] as const;

export class PrismDropEngine {
  public unlimited = false;
  // Existing certified templates retain their published v1 points table.
  public twistBonus = true;
  public rival?: PrismDropSnapshotLike["pdRival"];
  public piecesPlaced = 0;
  private quads = 0;
  private twists = 0;
  private perfectClears = 0;
  private bestCombo = 0;
  private dropPoints = 0;
  private rotated = false;

  get lockProgress() { return this.lockCounter / LOCK_DELAY_TICKS; }

  statistics() {
    return {
      piecesPlaced: this.piecesPlaced, bestCombo: this.bestCombo, quads: this.quads,
      perfectClears: this.perfectClears, twists: this.twists, level: this.level, dropPoints: this.dropPoints,
    };
  }

  public score = 0;
  public tickCount = 0;
  public gameOver = false;
  public ticksRemaining = MATCH_DURATION_TICKS;

  public board: number[] = new Array<number>(BOARD_SIZE).fill(0);
  public activePiece: ActivePrismPiece | null = null;
  public holdPiece: PieceType | 0 = 0;
  public holdLocked = false;
  public nextQueue: PieceType[] = [];

  public linesCleared = 0;
  public level = 1;
  public combo = -1;
  public backToBack = false;
  public clearRows: number[] = [];
  public clearFlashTicks = 0;
  public bannerText = "";
  public bannerTicks = 0;

  private rng!: RandomFn;
  private bag: PieceType[] = [];
  private gravityCounter = 0;
  private lockCounter = 0;
  private lockResets = 0;
  private width = VIRTUAL_WIDTH;
  private height = VIRTUAL_HEIGHT;

  public readonly seed: number;

  constructor(seed: number) {
    this.seed = seed;
    this.reset();
  }

  public resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  public reset(): void {
    this.rng = createSeededRandom(this.seed).stream("gameplay");
    this.score = 0;
    this.piecesPlaced = this.bestCombo = this.quads = this.perfectClears = this.twists = this.dropPoints = 0;
    this.rival = undefined;
    this.tickCount = 0;
    this.gameOver = false;
    this.ticksRemaining = MATCH_DURATION_TICKS;
    this.board = new Array<number>(BOARD_SIZE).fill(0);
    this.activePiece = null;
    this.holdPiece = 0;
    this.holdLocked = false;
    this.nextQueue = [];
    this.bag = [];
    this.linesCleared = 0;
    this.level = 1;
    this.combo = -1;
    this.backToBack = false;
    this.clearRows = [];
    this.clearFlashTicks = 0;
    this.bannerText = "";
    this.bannerTicks = 0;
    this.gravityCounter = 0;
    this.lockCounter = 0;
    this.lockResets = 0;

    this.refillQueue();
    this.spawnNextPiece();
  }

  public hydrateFromSnapshot(snap: PrismDropSnapshotLike): void {
    this.tickCount = snap.tickCount;
    this.rival = snap.pdRival;
    this.piecesPlaced = snap.pdPieces ?? 0;
    this.lockCounter = (snap.pdLockProgress ?? 0) * LOCK_DELAY_TICKS;
    this.score = snap.score;
    this.gameOver = snap.gameOver;
    this.ticksRemaining = snap.ticksRemaining ?? 0;
    if (Array.isArray(snap.pdBoard) && snap.pdBoard.length === BOARD_SIZE) {
      this.board = [...snap.pdBoard];
    }
    if (snap.pdActive && snap.pdActive.type >= 1 && snap.pdActive.type <= 7) {
      this.activePiece = {
        type: snap.pdActive.type as PieceType,
        rot: snap.pdActive.rot & 3,
        x: snap.pdActive.x,
        y: snap.pdActive.y,
        ghostY: snap.pdActive.ghostY,
      };
    } else {
      this.activePiece = null;
    }
    this.holdPiece = snap.pdHold && snap.pdHold >= 1 && snap.pdHold <= 7 ? (snap.pdHold as PieceType) : 0;
    this.holdLocked = Boolean(snap.pdHoldLocked);
    this.nextQueue = Array.isArray(snap.pdNext)
      ? snap.pdNext.filter((n): n is PieceType => n >= 1 && n <= 7)
      : [];
    this.linesCleared = snap.pdLines ?? 0;
    this.level = snap.pdLevel ?? 1;
    this.combo = snap.pdCombo ?? -1;
    this.backToBack = Boolean(snap.pdB2b);
    this.clearRows = Array.isArray(snap.pdClearRows) ? [...snap.pdClearRows] : [];
    this.clearFlashTicks = snap.pdClearFlashTicks ?? 0;
    this.bannerText = snap.pdBannerText ?? "";
    this.bannerTicks = snap.pdBannerTicks ?? 0;
  }

  private nextBagPiece(): PieceType {
    if (this.bag.length === 0) {
      const fresh: PieceType[] = [1, 2, 3, 4, 5, 6, 7];
      // Deterministic Fisher-Yates shuffle
      for (let i = fresh.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        const tmp = fresh[i];
        fresh[i] = fresh[j];
        fresh[j] = tmp;
      }
      this.bag = fresh;
    }
    return this.bag.pop()!;
  }

  private refillQueue(): void {
    while (this.nextQueue.length < 5) {
      this.nextQueue.push(this.nextBagPiece());
    }
  }

  private canPlace(type: PieceType, rot: number, px: number, py: number): boolean {
    const cells = PIECE_SHAPES[type][rot & 3];
    for (let i = 0; i < cells.length; i++) {
      const cx = px + cells[i][0];
      const cy = py + cells[i][1];
      if (cx < 0 || cx >= BOARD_COLS || cy >= BOARD_ROWS) {
        return false;
      }
      if (cy >= 0 && this.board[cy * BOARD_COLS + cx] !== 0) {
        return false;
      }
    }
    return true;
  }

  private computeGhostY(type: PieceType, rot: number, px: number, py: number): number {
    let gy = py;
    while (this.canPlace(type, rot, px, gy + 1)) {
      gy++;
    }
    return gy;
  }

  private syncGhost(): void {
    if (!this.activePiece) return;
    this.activePiece.ghostY = this.computeGhostY(
      this.activePiece.type,
      this.activePiece.rot,
      this.activePiece.x,
      this.activePiece.y,
    );
  }

  private spawnPiece(type: PieceType): boolean {
    this.rotated = false;
    const spawnX = 3;
    const spawnY = type === 1 ? -1 : 0;
    if (!this.canPlace(type, 0, spawnX, spawnY)) {
      // Try one row higher before topping out
      if (!this.canPlace(type, 0, spawnX, spawnY - 1)) {
        this.activePiece = null;
        this.gameOver = true;
        return false;
      }
      this.activePiece = {
        type,
        rot: 0,
        x: spawnX,
        y: spawnY - 1,
        ghostY: this.computeGhostY(type, 0, spawnX, spawnY - 1),
      };
    } else {
      this.activePiece = {
        type,
        rot: 0,
        x: spawnX,
        y: spawnY,
        ghostY: this.computeGhostY(type, 0, spawnX, spawnY),
      };
    }
    this.gravityCounter = 0;
    this.lockCounter = 0;
    this.lockResets = 0;
    return true;
  }

  private spawnNextPiece(): boolean {
    this.refillQueue();
    const nextType = this.nextQueue.shift()!;
    this.refillQueue();
    this.holdLocked = false;
    return this.spawnPiece(nextType);
  }

  private tryMove(dx: number, dy: number): boolean {
    if (!this.activePiece) return false;
    const nx = this.activePiece.x + dx;
    const ny = this.activePiece.y + dy;
    if (!this.canPlace(this.activePiece.type, this.activePiece.rot, nx, ny)) {
      return false;
    }
    this.rotated = false;
    this.activePiece.x = nx;
    this.activePiece.y = ny;
    this.syncGhost();
    if (dx !== 0 && this.isGrounded() && this.lockResets < MAX_LOCK_RESETS) {
      this.lockCounter = 0;
      this.lockResets++;
    }
    return true;
  }

  private tryRotate(dir: 1 | -1): boolean {
    if (!this.activePiece) return false;
    const { type, rot, x, y } = this.activePiece;
    if (type === 2) return false; // O-piece does not change orientation
    const nextRot = (rot + dir + 4) & 3;
    const key = `${rot}>${nextRot}`;
    const kicks = type === 1 ? I_KICKS[key] : JLSTZ_KICKS[key];
    for (let i = 0; i < kicks.length; i++) {
      const [kx, ky] = kicks[i];
      if (this.canPlace(type, nextRot, x + kx, y + ky)) {
        this.rotated = true;
        this.activePiece.rot = nextRot;
        this.activePiece.x = x + kx;
        this.activePiece.y = y + ky;
        this.syncGhost();
        if (this.isGrounded() && this.lockResets < MAX_LOCK_RESETS) {
          this.lockCounter = 0;
          this.lockResets++;
        }
        return true;
      }
    }
    return false;
  }

  private tryHold(): boolean {
    if (!this.activePiece || this.holdLocked) return false;
    const currentType = this.activePiece.type;
    const prevHold = this.holdPiece;
    this.holdPiece = currentType;
    this.holdLocked = true;
    if (prevHold !== 0) {
      return this.spawnPiece(prevHold);
    }
    this.refillQueue();
    const nextType = this.nextQueue.shift()!;
    this.refillQueue();
    return this.spawnPiece(nextType);
  }

  private isGrounded(): boolean {
    if (!this.activePiece) return false;
    return !this.canPlace(
      this.activePiece.type,
      this.activePiece.rot,
      this.activePiece.x,
      this.activePiece.y + 1,
    );
  }

  private lockActivePiece(): void {
    if (!this.activePiece) return;
    const { type, rot, x, y } = this.activePiece;
    const cells = PIECE_SHAPES[type][rot & 3];
    // Three occupied corners around a rotated T centre make a twist.
    const twist = type === 3 && this.rotated && [[x,y],[x+2,y],[x,y+2],[x+2,y+2]].filter(
      ([cx,cy]) => cx < 0 || cx >= BOARD_COLS || cy >= BOARD_ROWS || (cy >= 0 && this.board[cy * BOARD_COLS + cx] !== 0)
    ).length >= 3;
    let lockedAboveTop = true;
    for (let i = 0; i < cells.length; i++) {
      const cx = x + cells[i][0];
      const cy = y + cells[i][1];
      if (cy >= 0 && cy < BOARD_ROWS && cx >= 0 && cx < BOARD_COLS) {
        this.board[cy * BOARD_COLS + cx] = type;
        lockedAboveTop = false;
      }
    }
    if (lockedAboveTop) {
      this.activePiece = null;
      this.gameOver = true;
      return;
    }

    this.piecesPlaced++;
    // Check completed rows
    const fullRows: number[] = [];
    for (let row = 0; row < BOARD_ROWS; row++) {
      let full = true;
      const offset = row * BOARD_COLS;
      for (let col = 0; col < BOARD_COLS; col++) {
        if (this.board[offset + col] === 0) {
          full = false;
          break;
        }
      }
      if (full) fullRows.push(row);
    }

    if (fullRows.length > 0) {
      this.clearRows = fullRows;
      this.clearFlashTicks = CLEAR_FLASH_DURATION_TICKS;

      // Collapse cleared rows immediately in board array while clearRows renders flash glow
      const fullSet = new Set(fullRows);
      const nextBoard = new Array<number>(BOARD_SIZE).fill(0);
      let writeRow = BOARD_ROWS - 1;
      for (let row = BOARD_ROWS - 1; row >= 0; row--) {
        if (fullSet.has(row)) continue;
        const srcOffset = row * BOARD_COLS;
        const dstOffset = writeRow * BOARD_COLS;
        for (let col = 0; col < BOARD_COLS; col++) {
          nextBoard[dstOffset + col] = this.board[srcOffset + col];
        }
        writeRow--;
      }
      this.board = nextBoard;

      const count = Math.min(4, fullRows.length);
      this.linesCleared += count;
      this.level = Math.min(15, 1 + Math.floor(this.linesCleared / 10));
      this.combo++;
      this.bestCombo = Math.max(this.bestCombo, this.combo + 1);

      let gained = LINE_BASE_POINTS[count] * this.level;
      let banner = count === 4 ? "PRISM QUAD!" : count === 3 ? "TRIPLE!" : count === 2 ? "DOUBLE!" : "CLEAR";

      if (count === 4) {
        this.quads++;
        if (this.backToBack) {
          gained = Math.round(gained * 1.5);
          banner = "B2B QUAD!";
        }
        this.backToBack = true;
      } else {
        this.backToBack = false;
      }

      if (twist) {
        this.twists++;
        if (this.twistBonus) gained += 200 * count * this.level;
        banner = "PRISM TWIST";
      }
      if (this.combo > 0) {
        gained += 50 * this.combo * this.level;
        banner = `${banner} ${this.combo + 1}x`;
      }

      // Check Perfect Clear (entire board empty)
      let boardEmpty = true;
      for (let i = 0; i < BOARD_SIZE; i++) {
        if (this.board[i] !== 0) {
          boardEmpty = false;
          break;
        }
      }
      if (boardEmpty) {
        this.perfectClears++;
        gained += 1500 * this.level;
        banner = "PERFECT CLEAR!";
      }

      this.score += gained;
      this.bannerText = `${banner} +${gained}`;
      this.bannerTicks = BANNER_DURATION_TICKS;
    } else {
      this.combo = -1;
    }

    this.spawnNextPiece();
  }

  private gravityInterval(): number {
    const idx = Math.max(0, Math.min(GRAVITY_TICKS_BY_LEVEL.length - 1, this.level - 1));
    return GRAVITY_TICKS_BY_LEVEL[idx];
  }

  public update(_dtSec: number, input: PrismDropInput): "collision" | null {
    if (this.gameOver) return "collision";

    this.tickCount++;
    if (!this.unlimited && this.ticksRemaining > 0) {
      this.ticksRemaining--;
    }
    if (this.clearFlashTicks > 0) {
      this.clearFlashTicks--;
      if (this.clearFlashTicks === 0) {
        this.clearRows = [];
      }
    }
    if (this.bannerTicks > 0) {
      this.bannerTicks--;
      if (this.bannerTicks === 0) {
        this.bannerText = "";
      }
    }

    if (!this.unlimited && this.ticksRemaining <= 0) {
      this.gameOver = true;
      return "collision";
    }

    if (!this.activePiece) {
      this.gameOver = true;
      return "collision";
    }

    // 1. Hold piece
    if (input.holdPiece) {
      this.tryHold();
      if (this.gameOver) return "collision";
    }

    // 2. Horizontal movement (ignore simultaneous left+right cancellation)
    if (input.moveLeft && !input.moveRight) {
      this.tryMove(-1, 0);
    } else if (input.moveRight && !input.moveLeft) {
      this.tryMove(1, 0);
    }

    // 3. Rotation
    if (input.rotateCw && !input.rotateCcw) {
      this.tryRotate(1);
    } else if (input.rotateCcw && !input.rotateCw) {
      this.tryRotate(-1);
    }

    // 4. Hard drop (instant lock + 2 pts per dropped row)
    if (input.hardDrop && this.activePiece) {
      const dist = Math.max(0, this.activePiece.ghostY - this.activePiece.y);
      this.activePiece.y = this.activePiece.ghostY;
      if (dist > 0) this.rotated = false;
      this.dropPoints += dist * 2;
      this.score += dist * 2;
      this.lockActivePiece();
      return this.gameOver ? "collision" : null;
    }

    // 5. Gravity & soft drop
    const interval = input.softDrop
      ? Math.min(SOFT_DROP_INTERVAL_TICKS, this.gravityInterval())
      : this.gravityInterval();

    this.gravityCounter++;
    if (input.softDropTap || this.gravityCounter >= interval) {
      this.gravityCounter = 0;
      if (this.tryMove(0, 1)) {
        if (input.softDropTap || input.softDrop) {
          this.dropPoints++;
          this.score += 1;
        }
        this.lockCounter = 0;
      }
    }

    // 6. Lock delay when resting on stack/floor
    if (this.isGrounded()) {
      this.lockCounter++;
      if (this.lockCounter >= LOCK_DELAY_TICKS) {
        this.lockActivePiece();
      }
    } else {
      this.lockCounter = 0;
    }

    return this.gameOver ? "collision" : null;
  }

  private readonly renderer = new PrismDropRenderer();

  public setPresentation(options: PrismPresentation): void {
    this.renderer.configure(options);
  }

  public render(ctx: CanvasRenderingContext2D): void {
    this.renderer.render(ctx, this, this.width, this.height);
  }
}