import { createSeededRandom, type NeonSnakeEndCause, type RandomFn, type SnakeDirection } from "@derasarium/shared";
import { SnakeRenderer } from "./renderer";
import {
  BASE_STEP_TICKS,
  BONUS_ORB_INTERVAL,
  BONUS_ORB_LIFETIME_TICKS,
  BONUS_ORB_POINTS,
  GRID_COLS,
  GRID_ROWS,
  MATCH_DURATION_SEC,
  MIN_STEP_TICKS,
  ORBS_PER_SPEED_TIER,
  STANDARD_ORB_POINTS,
  VIRTUAL_HEIGHT,
  VIRTUAL_WIDTH,
} from "./constants";

export type { SnakeDirection } from "@derasarium/shared";

export type NeonSnakeInput = {
  moveUp?: boolean;
  moveDown?: boolean;
  moveLeft?: boolean;
  moveRight?: boolean;
};

export type GridPoint = { x: number; y: number };

export type NeonSnakeOptions = {
  durationSec?: number;
  fixedStep?: number;
  invincible?: boolean;
};

const VECTOR: Record<SnakeDirection, GridPoint> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const OPPOSITE: Record<SnakeDirection, SnakeDirection> = {
  up: "down", down: "up", left: "right", right: "left",
};

export class NeonSnakeEngine {
  public score = 0;
  public tickCount = 0;
  public gameOver = false;
  public ticksRemaining = 0;
  public orbsEaten = 0;
  public bonusEaten = 0;
  public stepIntervalTicks = BASE_STEP_TICKS;
  public stepAccumulator = 0;

  public snake: GridPoint[] = [];
  public direction: SnakeDirection = "right";
  public food: GridPoint = { x: 20, y: 9 };
  public bonusFood: GridPoint | null = null;
  public bonusFoodTicks = 0;

  #endCause: NeonSnakeEndCause | null = null;
  private readonly queuedDirections: SnakeDirection[] = [];
  private readonly durationTicks: number;
  private readonly fixedStep?: number;
  private readonly invincible: boolean;
  private rng!: RandomFn;
  private width = VIRTUAL_WIDTH;
  private height = VIRTUAL_HEIGHT;
  private renderer?: SnakeRenderer;

  public readonly seed: number;

  constructor(seed: number, options: NeonSnakeOptions = {}) {
    this.seed = seed;
    this.durationTicks = Math.round((options.durationSec ?? MATCH_DURATION_SEC) * 60);
    this.fixedStep = options.fixedStep;
    this.invincible = options.invincible ?? false;
    this.reset();
  }

  public get endCause(): NeonSnakeEndCause | null {
    return this.#endCause;
  }

  public resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  public reset(): void {
    this.score = 0;
    this.tickCount = 0;
    this.gameOver = false;
    this.#endCause = null;
    this.ticksRemaining = this.durationTicks;
    this.orbsEaten = 0;
    this.bonusEaten = 0;
    this.stepIntervalTicks = this.fixedStep ?? BASE_STEP_TICKS;
    this.direction = "right";
    this.clearQueuedTurns();
    this.stepAccumulator = 0;
    this.bonusFood = null;
    this.bonusFoodTicks = 0;
    this.rng = createSeededRandom(this.seed).stream("gameplay");

    const startY = Math.floor(GRID_ROWS / 2);
    this.snake = [
      { x: 10, y: startY },
      { x: 9, y: startY },
      { x: 8, y: startY },
      { x: 7, y: startY },
    ];
    this.food = this.spawnEmptyCell() ?? { x: 22, y: startY };
  }

  private spawnEmptyCell(excludeExtra?: GridPoint | null): GridPoint | null {
    const occupied = new Set<number>();
    for (const segment of this.snake) occupied.add(segment.y * GRID_COLS + segment.x);
    if (excludeExtra) occupied.add(excludeExtra.y * GRID_COLS + excludeExtra.x);

    const capacity = GRID_COLS * GRID_ROWS;
    const emptyCount = capacity - occupied.size;
    if (emptyCount === 0) return null;
    // Select the same row-major empty cell using the same RNG draw.
    let ordinal = Math.floor(this.rng() * emptyCount);
    for (let index = 0; index < capacity; index++) {
      if (occupied.has(index)) continue;
      if (ordinal-- === 0) return { x: index % GRID_COLS, y: Math.floor(index / GRID_COLS) };
    }
    return null;
  }

  public clearQueuedTurns(): void {
    this.queuedDirections.length = 0;
  }

  public queueTurn(direction: SnakeDirection): boolean {
    const previous = this.queuedDirections.at(-1) ?? this.direction;
    if (this.gameOver || this.queuedDirections.length >= 2 ||
        direction === previous || OPPOSITE[previous] === direction) return false;
    this.queuedDirections.push(direction);
    return true;
  }

  private finish(cause: NeonSnakeEndCause): "collision" {
    this.#endCause = cause;
    this.gameOver = true;
    return "collision";
  }

  public update(_dtSec: number, input: NeonSnakeInput): "collision" | null {
    if (this.gameOver) return "collision";

    this.tickCount++;
    this.ticksRemaining = Math.max(0, this.durationTicks - this.tickCount);
    if (input.moveUp) this.queueTurn("up");
    else if (input.moveDown) this.queueTurn("down");
    else if (input.moveLeft) this.queueTurn("left");
    else if (input.moveRight) this.queueTurn("right");

    if (this.bonusFood && --this.bonusFoodTicks <= 0) {
      this.bonusFood = null;
      this.bonusFoodTicks = 0;
    }

    this.stepAccumulator++;
    if (this.stepAccumulator >= this.stepIntervalTicks) {
      this.stepAccumulator = 0;
      const cause = this.step();
      if (cause) return this.finish(cause);
    }

    if (this.durationTicks > 0 && this.ticksRemaining === 0) return this.finish("time");
    return null;
  }

  private step(): NeonSnakeEndCause | null {
    this.direction = this.queuedDirections.shift() ?? this.direction;
    const head = this.snake[0];
    const vector = VECTOR[this.direction];
    const next = { x: head.x + vector.x, y: head.y + vector.y };
    if (next.x < 0 || next.x >= GRID_COLS || next.y < 0 || next.y >= GRID_ROWS) {
      if (!this.invincible) return "wall";
      next.x = (next.x + GRID_COLS) % GRID_COLS;
      next.y = (next.y + GRID_ROWS) % GRID_ROWS;
    }

    const willEatFood = next.x === this.food.x && next.y === this.food.y;
    const checkLength = this.snake.length - (willEatFood ? 0 : 1);
    if (!this.invincible) {
      for (let i = 0; i < checkLength; i++) {
        if (this.snake[i].x === next.x && this.snake[i].y === next.y) return "body";
      }
    }

    this.snake.unshift(next);
    if (willEatFood) return this.eatFood();

    this.snake.pop();
    if (this.bonusFood && next.x === this.bonusFood.x && next.y === this.bonusFood.y) {
      this.score += BONUS_ORB_POINTS;
      this.bonusEaten++;
      this.bonusFood = null;
      this.bonusFoodTicks = 0;
    }
    return null;
  }

  private eatFood(): NeonSnakeEndCause | null {
    this.score += STANDARD_ORB_POINTS;
    this.orbsEaten++;
    this.stepIntervalTicks = this.fixedStep ?? Math.max(
      MIN_STEP_TICKS,
      BASE_STEP_TICKS - Math.floor(this.orbsEaten / ORBS_PER_SPEED_TIER),
    );

    const nextFood = this.spawnEmptyCell(this.bonusFood);
    if (!nextFood) {
      if (!this.bonusFood) return "no_space";
      this.food = this.bonusFood;
      this.bonusFood = null;
      this.bonusFoodTicks = 0;
      return null;
    }

    this.food = nextFood;
    if (this.orbsEaten % BONUS_ORB_INTERVAL === 0 && !this.bonusFood) {
      this.bonusFood = this.spawnEmptyCell(this.food);
      if (this.bonusFood) this.bonusFoodTicks = BONUS_ORB_LIFETIME_TICKS;
    }
    return null;
  }

  public render(ctx: CanvasRenderingContext2D): void {
    this.renderer ??= new SnakeRenderer();
    this.renderer.draw(ctx, this, this.width, this.height);
  }
}
