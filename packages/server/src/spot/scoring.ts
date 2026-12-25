import { SPOT_GAME_ID, SPOT_MISS, SPOT_ROUNDS, SPOT_ROUND_MS, type SpotSummary } from "@derasarium/shared";

const timeRange = SPOT_ROUNDS * SPOT_ROUND_MS;
// Each guess costs at least 250ms. At most 900 misses over five rounds.
// Count in 25-point units, then append the time tie-break inside one unit.
// A positive rank even for an all-miss player reserves zero for no-shows.
export function spotRank(summary: SpotSummary) {
  return (1000 + summary.totalScore / SPOT_MISS) * (timeRange + 1) + timeRange - summary.totalResponseMs;
}

// Only the nonnegative authority receipt needs to encode the tie-break.
// Never expose that sorting key as points in history or player views.
export function playerPoints(gameId: string, receipt: number): number;
export function playerPoints(gameId: string, receipt: number | null): number | null;
export function playerPoints(gameId: string, receipt: number | null) {
  if (gameId !== SPOT_GAME_ID || !receipt) return receipt;
  return (Math.floor(receipt / (timeRange + 1)) - 1000) * SPOT_MISS;
}
