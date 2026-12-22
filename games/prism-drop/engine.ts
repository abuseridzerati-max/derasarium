import { createSeededRandom, type RandomFn } from "@derasarium/shared";
import {
  ARENA_COLORS,
  BANNER_DURATION_TICKS,
  BOARD_COLS,
  BOARD_ORIGIN_X,
  BOARD_ORIGIN_Y,
  BOARD_PIXEL_H,
  BOARD_PIXEL_W,
  BOARD_ROWS,
  BOARD_SIZE,
  CELL_SIZE,
  CLEAR_FLASH_DURATION_TICKS,
  GRAVITY_TICKS_BY_LEVEL,
  I_KICKS,
  JLSTZ_KICKS,
  LOCK_DELAY_TICKS,
  MATCH_DURATION_TICKS,
  MAX_LOCK_RESETS,
  PIECE_COLORS,
  PIECE_SHAPES,
  SOFT_DROP_INTERVAL_TICKS,
  VIRTUAL_HEIGHT,
  VIRTUAL_WIDTH,
  type PieceType,
} from "./constants";

export type PrismDropInput = {
  moveLeft?: boolean;
  moveRight?: boolean;
  softDrop?: boolean;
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

      let gained = LINE_BASE_POINTS[count] * this.level;
      let banner = count === 4 ? "PRISM QUAD!" : count === 3 ? "TRIPLE!" : count === 2 ? "DOUBLE!" : "CLEAR";

      if (count === 4) {
        if (this.backToBack) {
          gained = Math.round(gained * 1.5);
          banner = "B2B QUAD!";
        }
        this.backToBack = true;
      } else {
        this.backToBack = false;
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
    if (this.ticksRemaining > 0) {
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

    if (this.ticksRemaining <= 0) {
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
      this.score += dist * 2;
      this.lockActivePiece();
      return this.gameOver ? "collision" : null;
    }

    // 5. Gravity & soft drop
    const interval = input.softDrop
      ? Math.min(SOFT_DROP_INTERVAL_TICKS, this.gravityInterval())
      : this.gravityInterval();

    this.gravityCounter++;
    if (this.gravityCounter >= interval) {
      this.gravityCounter = 0;
      if (this.tryMove(0, 1)) {
        if (input.softDrop) {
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

  private drawPrismCell(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    type: PieceType,
    alpha = 1,
  ): void {
    const pal = PIECE_COLORS[type];
    const pad = 1.5;
    const rx = x + pad;
    const ry = y + pad;
    const rw = size - pad * 2;
    const rh = size - pad * 2;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Main crystal body
    ctx.fillStyle = pal.fill;
    ctx.fillRect(rx, ry, rw, rh);

    // Top-left bevel highlight
    ctx.fillStyle = pal.hi;
    ctx.fillRect(rx, ry, rw, 3);
    ctx.fillRect(rx, ry, 3, rh);

    // Bottom-right bevel shadow
    ctx.fillStyle = pal.lo;
    ctx.fillRect(rx, ry + rh - 3, rw, 3);
    ctx.fillRect(rx + rw - 3, ry, 3, rh);

    // Inner glass facet core
    ctx.fillStyle = pal.border;
    ctx.globalAlpha = alpha * 0.24;
    ctx.fillRect(rx + 5, ry + 5, Math.max(2, rw - 10), Math.max(2, rh - 10));

    // Crisp rim outline
    ctx.globalAlpha = alpha * 0.85;
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);

    ctx.restore();
  }

  private drawMiniPiece(
    ctx: CanvasRenderingContext2D,
    type: PieceType,
    centerX: number,
    centerY: number,
    cellSize: number,
    dimmed = false,
  ): void {
    const cells = PIECE_SHAPES[type][0];
    let minX = 4;
    let maxX = 0;
    let minY = 4;
    let maxY = 0;
    for (let i = 0; i < cells.length; i++) {
      minX = Math.min(minX, cells[i][0]);
      maxX = Math.max(maxX, cells[i][0]);
      minY = Math.min(minY, cells[i][1]);
      maxY = Math.max(maxY, cells[i][1]);
    }
    const pw = (maxX - minX + 1) * cellSize;
    const ph = (maxY - minY + 1) * cellSize;
    const startX = centerX - pw / 2;
    const startY = centerY - ph / 2;
    for (let i = 0; i < cells.length; i++) {
      const cx = startX + (cells[i][0] - minX) * cellSize;
      const cy = startY + (cells[i][1] - minY) * cellSize;
      this.drawPrismCell(ctx, cx, cy, cellSize, type, dimmed ? 0.42 : 1);
    }
  }

  public render(ctx: CanvasRenderingContext2D): void {
    const canvasW = (ctx.canvas as { width?: number } | undefined)?.width ?? this.width;
    const canvasH = (ctx.canvas as { height?: number } | undefined)?.height ?? this.height;
    const scaleX = canvasW / VIRTUAL_WIDTH;
    const scaleY = canvasH / VIRTUAL_HEIGHT;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    // Background fill
    ctx.fillStyle = ARENA_COLORS.bg;
    ctx.fillRect(0, 0, VIRTUAL_WIDTH, VIRTUAL_HEIGHT);

    // Subtle background architectural grid
    ctx.strokeStyle = ARENA_COLORS.bgGrid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = 40; gx < VIRTUAL_WIDTH; gx += 40) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, VIRTUAL_HEIGHT);
    }
    for (let gy = 40; gy < VIRTUAL_HEIGHT; gy += 40) {
      ctx.moveTo(0, gy);
      ctx.lineTo(VIRTUAL_WIDTH, gy);
    }
    ctx.stroke();

    // Accent strip frames flanking the central well
    ctx.fillStyle = "#0a111f";
    ctx.fillRect(BOARD_ORIGIN_X - 10, BOARD_ORIGIN_Y - 10, BOARD_PIXEL_W + 20, BOARD_PIXEL_H + 20);
    ctx.strokeStyle = ARENA_COLORS.boardBorder;
    ctx.lineWidth = 2;
    ctx.strokeRect(BOARD_ORIGIN_X - 10, BOARD_ORIGIN_Y - 10, BOARD_PIXEL_W + 20, BOARD_PIXEL_H + 20);

    // Playfield well interior
    ctx.fillStyle = ARENA_COLORS.boardBg;
    ctx.fillRect(BOARD_ORIGIN_X, BOARD_ORIGIN_Y, BOARD_PIXEL_W, BOARD_PIXEL_H);

    // Internal 10x20 grid lines
    ctx.strokeStyle = ARENA_COLORS.boardGrid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 1; c < BOARD_COLS; c++) {
      const lx = BOARD_ORIGIN_X + c * CELL_SIZE;
      ctx.moveTo(lx, BOARD_ORIGIN_Y);
      ctx.lineTo(lx, BOARD_ORIGIN_Y + BOARD_PIXEL_H);
    }
    for (let r = 1; r < BOARD_ROWS; r++) {
      const ly = BOARD_ORIGIN_Y + r * CELL_SIZE;
      ctx.moveTo(BOARD_ORIGIN_X, ly);
      ctx.lineTo(BOARD_ORIGIN_X + BOARD_PIXEL_W, ly);
    }
    ctx.stroke();

    // Top danger threshold line (row 2)
    ctx.strokeStyle = "rgba(239, 68, 68, 0.28)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(BOARD_ORIGIN_X, BOARD_ORIGIN_Y + 2 * CELL_SIZE);
    ctx.lineTo(BOARD_ORIGIN_X + BOARD_PIXEL_W, BOARD_ORIGIN_Y + 2 * CELL_SIZE);
    ctx.stroke();

    // Draw locked cells
    for (let row = 0; row < BOARD_ROWS; row++) {
      const offset = row * BOARD_COLS;
      for (let col = 0; col < BOARD_COLS; col++) {
        const val = this.board[offset + col];
        if (val >= 1 && val <= 7) {
          this.drawPrismCell(
            ctx,
            BOARD_ORIGIN_X + col * CELL_SIZE,
            BOARD_ORIGIN_Y + row * CELL_SIZE,
            CELL_SIZE,
            val as PieceType,
          );
        }
      }
    }

    // Line-clear luminous flash sweep
    if (this.clearFlashTicks > 0 && this.clearRows.length > 0) {
      const alpha = (this.clearFlashTicks / CLEAR_FLASH_DURATION_TICKS) * 0.72;
      ctx.save();
      ctx.fillStyle = "#d1fae5";
      ctx.globalAlpha = alpha;
      for (let i = 0; i < this.clearRows.length; i++) {
        const row = this.clearRows[i];
        if (row >= 0 && row < BOARD_ROWS) {
          ctx.fillRect(
            BOARD_ORIGIN_X,
            BOARD_ORIGIN_Y + row * CELL_SIZE,
            BOARD_PIXEL_W,
            CELL_SIZE,
          );
        }
      }
      ctx.restore();
    }

    // Active piece ghost preview + active piece
    if (this.activePiece) {
      const { type, rot, x, y, ghostY } = this.activePiece;
      const cells = PIECE_SHAPES[type][rot & 3];
      const pal = PIECE_COLORS[type];

      // Ghost silhouette
      if (ghostY > y) {
        ctx.save();
        for (let i = 0; i < cells.length; i++) {
          const gx = x + cells[i][0];
          const gy = ghostY + cells[i][1];
          if (gy >= 0 && gy < BOARD_ROWS && gx >= 0 && gx < BOARD_COLS) {
            const px = BOARD_ORIGIN_X + gx * CELL_SIZE + 2;
            const py = BOARD_ORIGIN_Y + gy * CELL_SIZE + 2;
            ctx.fillStyle = pal.fill;
            ctx.globalAlpha = 0.16;
            ctx.fillRect(px, py, CELL_SIZE - 4, CELL_SIZE - 4);
            ctx.strokeStyle = pal.hi;
            ctx.globalAlpha = 0.55;
            ctx.lineWidth = 1.5;
            ctx.strokeRect(px + 0.5, py + 0.5, CELL_SIZE - 5, CELL_SIZE - 5);
          }
        }
        ctx.restore();
      }

      // Active piece blocks
      for (let i = 0; i < cells.length; i++) {
        const ax = x + cells[i][0];
        const ay = y + cells[i][1];
        if (ay >= 0 && ay < BOARD_ROWS && ax >= 0 && ax < BOARD_COLS) {
          this.drawPrismCell(
            ctx,
            BOARD_ORIGIN_X + ax * CELL_SIZE,
            BOARD_ORIGIN_Y + ay * CELL_SIZE,
            CELL_SIZE,
            type,
          );
        }
      }
    }

    // --- LEFT HUD PANEL (HOLD + STATS) ---
    const leftX = 205;
    const panelW = 240;

    // Hold box
    ctx.fillStyle = ARENA_COLORS.panelBg;
    ctx.fillRect(leftX, BOARD_ORIGIN_Y, panelW, 146);
    ctx.strokeStyle = this.holdLocked ? "#334155" : ARENA_COLORS.panelBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(leftX, BOARD_ORIGIN_Y, panelW, 146);

    ctx.fillStyle = ARENA_COLORS.textSecondary;
    ctx.font = "700 14px 'Space Grotesk', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("HOLD  [C]", leftX + 18, BOARD_ORIGIN_Y + 14);

    if (this.holdPiece !== 0) {
      this.drawMiniPiece(
        ctx,
        this.holdPiece,
        leftX + panelW / 2,
        BOARD_ORIGIN_Y + 86,
        24,
        this.holdLocked,
      );
    } else {
      ctx.fillStyle = "#475569";
      ctx.font = "500 13px 'Inter', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("EMPTY", leftX + panelW / 2, BOARD_ORIGIN_Y + 86);
    }

    // Stats card (Level / Lines / Combo)
    const statsY = BOARD_ORIGIN_Y + 170;
    ctx.fillStyle = ARENA_COLORS.panelBg;
    ctx.fillRect(leftX, statsY, panelW, 250);
    ctx.strokeStyle = ARENA_COLORS.panelBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(leftX, statsY, panelW, 250);

    const drawStatRow = (label: string, value: string, rowY: number, valueColor: string) => {
      ctx.fillStyle = ARENA_COLORS.textSecondary;
      ctx.font = "700 12px 'Space Grotesk', sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(label, leftX + 18, rowY);

      ctx.fillStyle = valueColor;
      ctx.font = "700 30px 'JetBrains Mono', monospace";
      ctx.fillText(value, leftX + 18, rowY + 18);
    };

    drawStatRow("LEVEL", String(this.level), statsY + 18, ARENA_COLORS.accentCyan);
    drawStatRow("LINES", String(this.linesCleared), statsY + 96, ARENA_COLORS.accentEmerald);
    drawStatRow(
      this.backToBack ? "COMBO · B2B" : "COMBO",
      this.combo > 0 ? `${this.combo + 1}x` : "—",
      statsY + 174,
      this.combo > 0 ? ARENA_COLORS.accentGold : "#64748b",
    );

    // Controls legend card (bottom-left)
    const helpY = BOARD_ORIGIN_Y + 444;
    ctx.fillStyle = ARENA_COLORS.panelBg;
    ctx.fillRect(leftX, helpY, panelW, 176);
    ctx.strokeStyle = ARENA_COLORS.panelBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(leftX, helpY, panelW, 176);

    ctx.fillStyle = ARENA_COLORS.textSecondary;
    ctx.font = "700 12px 'Space Grotesk', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("CONTROLS", leftX + 18, helpY + 14);

    const hints: readonly [string, string][] = [
      ["◀ ▶ / A D", "Move"],
      ["▲ / W / Z", "Rotate"],
      ["▼ / S", "Soft Drop"],
      ["SPACE", "Hard Drop"],
      ["C / SHIFT", "Hold"],
    ];
    for (let i = 0; i < hints.length; i++) {
      const hy = helpY + 42 + i * 24;
      ctx.fillStyle = ARENA_COLORS.textPrimary;
      ctx.font = "700 12px 'JetBrains Mono', monospace";
      ctx.textAlign = "left";
      ctx.fillText(hints[i][0], leftX + 18, hy);
      ctx.fillStyle = ARENA_COLORS.textSecondary;
      ctx.font = "500 12px 'Inter', sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(hints[i][1], leftX + panelW - 18, hy);
    }

    // --- RIGHT HUD PANEL (SCORE + TIMER + NEXT QUEUE) ---
    const rightX = BOARD_ORIGIN_X + BOARD_PIXEL_W + 40;

    // Score & Timer card
    ctx.fillStyle = ARENA_COLORS.panelBg;
    ctx.fillRect(rightX, BOARD_ORIGIN_Y, panelW, 186);
    ctx.strokeStyle = ARENA_COLORS.panelBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(rightX, BOARD_ORIGIN_Y, panelW, 186);

    ctx.fillStyle = ARENA_COLORS.textSecondary;
    ctx.font = "700 12px 'Space Grotesk', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("SCORE", rightX + 18, BOARD_ORIGIN_Y + 16);

    ctx.fillStyle = ARENA_COLORS.textPrimary;
    ctx.font = "700 34px 'JetBrains Mono', monospace";
    ctx.fillText(this.score.toLocaleString("en-US"), rightX + 18, BOARD_ORIGIN_Y + 36);

    // Timer
    const secLeft = Math.max(0, Math.ceil(this.ticksRemaining / 60));
    const mm = Math.floor(secLeft / 60);
    const ss = String(secLeft % 60).padStart(2, "0");
    const timerColor =
      secLeft <= 10
        ? ARENA_COLORS.accentDanger
        : secLeft <= 20
          ? ARENA_COLORS.accentGold
          : ARENA_COLORS.accentEmerald;

    ctx.fillStyle = ARENA_COLORS.textSecondary;
    ctx.font = "700 12px 'Space Grotesk', sans-serif";
    ctx.fillText("TIME LEFT", rightX + 18, BOARD_ORIGIN_Y + 102);

    ctx.fillStyle = timerColor;
    ctx.font = "700 34px 'JetBrains Mono', monospace";
    ctx.fillText(`${mm}:${ss}`, rightX + 18, BOARD_ORIGIN_Y + 122);

    // Next 3 pieces panel
    const nextY = BOARD_ORIGIN_Y + 210;
    const nextH = 410;
    ctx.fillStyle = ARENA_COLORS.panelBg;
    ctx.fillRect(rightX, nextY, panelW, nextH);
    ctx.strokeStyle = ARENA_COLORS.panelBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(rightX, nextY, panelW, nextH);

    ctx.fillStyle = ARENA_COLORS.textSecondary;
    ctx.font = "700 14px 'Space Grotesk', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("NEXT", rightX + 18, nextY + 16);

    const previewCount = Math.min(3, this.nextQueue.length);
    for (let i = 0; i < previewCount; i++) {
      const slotY = nextY + 54 + i * 114;
      ctx.fillStyle = "#0a101d";
      ctx.fillRect(rightX + 16, slotY, panelW - 32, 96);
      ctx.strokeStyle = i === 0 ? "#2b4266" : "#18243a";
      ctx.lineWidth = 1.25;
      ctx.strokeRect(rightX + 16, slotY, panelW - 32, 96);

      this.drawMiniPiece(
        ctx,
        this.nextQueue[i],
        rightX + panelW / 2,
        slotY + 48,
        i === 0 ? 24 : 21,
        false,
      );
    }

    // Floating action callout banner over board
    if (this.bannerTicks > 0 && this.bannerText) {
      const alpha = Math.min(1, this.bannerTicks / 20);
      ctx.save();
      ctx.globalAlpha = alpha;
      const bw = 260;
      const bh = 40;
      const bx = BOARD_ORIGIN_X + (BOARD_PIXEL_W - bw) / 2;
      const by = BOARD_ORIGIN_Y + 18;
      ctx.fillStyle = "#0b1926";
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = ARENA_COLORS.accentEmerald;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = "#d1fae5";
      ctx.font = "700 16px 'Space Grotesk', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(this.bannerText, bx + bw / 2, by + bh / 2);
      ctx.restore();
    }

    // Top subtle title label above well
    ctx.fillStyle = ARENA_COLORS.textSecondary;
    ctx.font = "700 13px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("PRISM DROP · 120s BLITZ", BOARD_ORIGIN_X + BOARD_PIXEL_W / 2, 22);

    ctx.restore();
  }
}
