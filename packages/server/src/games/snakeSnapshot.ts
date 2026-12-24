import type { NeonSnakeEngine } from "@derasarium/games/neon-snake/engine";
import type { SnakeState } from "@derasarium/shared";

export function snakeSnapshot(engine: NeonSnakeEngine): SnakeState {
  return {
    snake: engine.snake.map(segment => ({ ...segment })),
    snakeDirection: engine.direction,
    food: { ...engine.food },
    bonusFood: engine.bonusFood ? { ...engine.bonusFood } : null,
    bonusFoodTicks: engine.bonusFoodTicks,
    stepIntervalTicks: engine.stepIntervalTicks,
    stepAccumulator: engine.stepAccumulator,
    orbsEaten: engine.orbsEaten,
    bonusEaten: engine.bonusEaten,
    ticksRemaining: engine.ticksRemaining,
    snakeEndCause: engine.endCause,
  };
}
