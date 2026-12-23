import { SnakeRenderer } from "./renderer";
import { createSeededRandom, type NeonSnakeEndCause, type RandomFn } from "@derasarium/shared";
import {
  BASE_STEP_TICKS,
  BONUS_ORB_INTERVAL,
  BONUS_ORB_LIFETIME_TICKS,
  BONUS_ORB_POINTS,
  GRID_COLS,
  GRID_ROWS,
  MATCH_DURATION_TICKS,
  MIN_STEP_TICKS,
  ORBS_PER_SPEED_TIER,
  STANDARD_ORB_POINTS,
  VIRTUAL_HEIGHT,
  VIRTUAL_WIDTH,
} from "./constants";

export type SnakeDirection = "up" | "down" | "left" | "right";

export type NeonSnakeInput = {
  moveUp?: boolean;
  moveDown?: boolean;
  moveLeft?: boolean;
  moveRight?: boolean;
};

export type GridPoint = {
  x: number;
  y: number;
};

function isOpposite(a: SnakeDirection, b: SnakeDirection): boolean {
  return (
    (a === "up" && b === "down") ||
    (a === "down" && b === "up") ||
    (a === "left" && b === "right") ||
    (a === "right" && b === "left")
  );
}

export class NeonSnakeEngine {
  public score = 0;
  public tickCount = 0;
  public gameOver = false;
  public ticksRemaining = MATCH_DURATION_TICKS;
  public orbsEaten = 0;
  public stepIntervalTicks = BASE_STEP_TICKS;

  public snake: GridPoint[] = [];
  public direction: SnakeDirection = "right";
  public food: GridPoint = { x: 20, y: 9 };
  public bonusFood: GridPoint | null = null;
  public bonusFoodTicks = 0;

  #endCause: NeonSnakeEndCause | null = null;
  private queuedDirection: SnakeDirection | null = null;
  private stepAccumulator = 0;
  private rng!: RandomFn;
  private width = VIRTUAL_WIDTH;
  private height = VIRTUAL_HEIGHT;

  public readonly seed: number;

  constructor(seed: number) {
    this.seed = seed;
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
    this.ticksRemaining = MATCH_DURATION_TICKS;
    this.orbsEaten = 0;
    this.stepIntervalTicks = BASE_STEP_TICKS;
    this.direction = "right";
    this.queuedDirection = null;
    this.stepAccumulator = 0;
    this.bonusFood = null;
    this.bonusFoodTicks = 0;

    this.rng = createSeededRandom(this.seed).stream("gameplay");

    // 4-segment starting snake near center-left moving right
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
    for (const seg of this.snake) {
      occupied.add(seg.y * GRID_COLS + seg.x);
    }
    if (excludeExtra) {
      occupied.add(excludeExtra.y * GRID_COLS + excludeExtra.x);
    }

    const empty: GridPoint[] = [];
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        if (!occupied.has(y * GRID_COLS + x)) {
          empty.push({ x, y });
        }
      }
    }
    if (empty.length === 0) return null;
    return empty[Math.floor(this.rng() * empty.length)];
  }

  private queueInput(input: NeonSnakeInput): void {
    let requested: SnakeDirection | null = null;
    if (input.moveUp) requested = "up";
    else if (input.moveDown) requested = "down";
    else if (input.moveLeft) requested = "left";
    else if (input.moveRight) requested = "right";

    if (!requested) return;
    // Prevent 180-degree self-reversal against the active movement direction
    if (requested !== this.direction && !isOpposite(this.direction, requested)) {
      this.queuedDirection = requested;
    }
  }

  public update(_dtSec: number, input: NeonSnakeInput): "collision" | null {
    if (this.gameOver) return "collision";

    this.tickCount++;
    this.ticksRemaining = Math.max(0, MATCH_DURATION_TICKS - this.tickCount);

    // 1. Buffer 1 upcoming turn per tick with strict 180-degree reversal guard
    this.queueInput(input);

    // 2. Tick bonus orb countdown
    if (this.bonusFood !== null) {
      this.bonusFoodTicks--;
      if (this.bonusFoodTicks <= 0) {
        this.bonusFood = null;
        this.bonusFoodTicks = 0;
      }
    }

    // 3. Advance snake on deterministic step cadence
    this.stepAccumulator++;
    if (this.stepAccumulator >= this.stepIntervalTicks) {
      this.stepAccumulator = 0;

      if (this.queuedDirection && !isOpposite(this.direction, this.queuedDirection)) {
        this.direction = this.queuedDirection;
      }
      this.queuedDirection = null;

      const head = this.snake[0];
      const nextHead: GridPoint = {
        x: head.x + (this.direction === "right" ? 1 : this.direction === "left" ? -1 : 0),
        y: head.y + (this.direction === "down" ? 1 : this.direction === "up" ? -1 : 0),
      };

      // Wall collision
      if (nextHead.x < 0 || nextHead.x >= GRID_COLS || nextHead.y < 0 || nextHead.y >= GRID_ROWS) {
        this.#endCause = "wall";
        this.gameOver = true;
        return "collision";
      }

      const willEatFood = nextHead.x === this.food.x && nextHead.y === this.food.y;
      const willEatBonus =
        this.bonusFood !== null && nextHead.x === this.bonusFood.x && nextHead.y === this.bonusFood.y;

      // Self-collision (tail cell is vacated if not growing on this step)
      const checkLen = willEatFood ? this.snake.length : this.snake.length - 1;
      for (let i = 0; i < checkLen; i++) {
        if (this.snake[i].x === nextHead.x && this.snake[i].y === nextHead.y) {
          this.#endCause = "body";
          this.gameOver = true;
          return "collision";
        }
      }

      // Move snake
      this.snake.unshift(nextHead);
      if (!willEatFood) {
        this.snake.pop();
      }

      if (willEatFood) {
        this.score += STANDARD_ORB_POINTS;
        this.orbsEaten++;
        this.stepIntervalTicks = Math.max(
          MIN_STEP_TICKS,
          BASE_STEP_TICKS - Math.floor(this.orbsEaten / ORBS_PER_SPEED_TIER),
        );

        const nextFood = this.spawnEmptyCell(this.bonusFood);
        if (!nextFood) {
          // No space remains for a new standard orb.
          this.#endCause = "no_space";
          this.gameOver = true;
          return "collision";
        }
        this.food = nextFood;

        // Deterministic bonus orb every 5th standard orb
        if (this.orbsEaten % BONUS_ORB_INTERVAL === 0 && this.bonusFood === null) {
          const bonusCell = this.spawnEmptyCell(this.food);
          if (bonusCell) {
            this.bonusFood = bonusCell;
            this.bonusFoodTicks = BONUS_ORB_LIFETIME_TICKS;
          }
        }
      }

      if (willEatBonus) {
        this.score += BONUS_ORB_POINTS;
        this.bonusFood = null;
        this.bonusFoodTicks = 0;
      }
    }

    if (this.ticksRemaining <= 0) {
      this.#endCause = "time";
      this.gameOver = true;
      return "collision";
    }

    return null;
  }

  private renderer?: SnakeRenderer;

  public render(ctx: CanvasRenderingContext2D): void {
    this.renderer ??= new SnakeRenderer();
    this.renderer.draw(ctx, this, this.width, this.height);
  }
}
