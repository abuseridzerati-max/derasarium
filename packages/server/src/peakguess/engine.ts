import {
  PEAKGUESS_MAGNITUDE_MAX_PCT_ERROR,
  PEAKGUESS_MAX_ROUND_POINTS,
  PEAKGUESS_ROUND_MS,
  PEAKGUESS_ROUNDS,
  PEAKGUESS_YEAR_MAX_ERROR_YEARS,
  type PeakGuessScoringMode,
  type PeakGuessSeat,
} from "@derasarium/shared";

export type PeakGuessScoreResult = {
  points: number;
  delta: number | null;
  pctError: number | null;
};

/**
 * Computes deterministic closeness accuracy points in [0, 1000]:
 * - Unsubmitted (null): 0 points.
 * - Magnitude prompts (cities, mountains, rivers):
 *     `pctError = |guess - answer| / max(1, |answer|)`
 *     `points = round(1000 * max(0, 1 - pctError / 0.75))`
 * - Year prompts (world history):
 *     `yearDiff = |guess - answer|`
 *     `points = round(1000 * max(0, 1 - yearDiff / 100))`
 */
export function scorePeakGuessRound(
  guess: number | null,
  answer: number,
  scoringMode: PeakGuessScoringMode,
): PeakGuessScoreResult {
  if (guess === null || !Number.isFinite(guess)) {
    return { points: 0, delta: null, pctError: null };
  }

  const delta = guess - answer;
  const absDelta = Math.abs(delta);
  const rawPctError = absDelta / Math.max(1, Math.abs(answer));

  const normalizedError =
    scoringMode === "year"
      ? absDelta / PEAKGUESS_YEAR_MAX_ERROR_YEARS
      : rawPctError / PEAKGUESS_MAGNITUDE_MAX_PCT_ERROR;

  const accuracy = Math.max(0, Math.min(1, 1 - normalizedError));
  const points = Math.round(PEAKGUESS_MAX_ROUND_POINTS * accuracy);

  return {
    points,
    delta: Math.round(delta),
    pctError: Math.round(rawPctError * 10_000) / 10_000,
  };
}

/**
 * Computes cumulative summit altitude in meters (0..5000m) for the Alpine Summit Meter UI.
 * Accurate guesses (>= 350 pts) climb smoothly; far-off misses (< 350 pts) lose modest altitude
 * (clamped at 0m) so the climb dynamically mirrors precision across all 5 rounds.
 */
export function computeSummitAltitude(roundPoints: readonly number[]): number {
  let altitude = 0;
  for (const pts of roundPoints) {
    if (pts >= 350) {
      altitude += pts;
    } else if (altitude > 0) {
      const slip = Math.round((350 - pts) * 0.45);
      altitude = Math.max(0, altitude - slip);
    }
  }
  return Math.max(0, Math.min(5_000, Math.round(altitude)));
}

export type PeakGuessComparisonInput = {
  totalScore: number;
  totalResponseMs: number;
  forfeited?: boolean;
};

/**
 * Authoritative 1v1 PeakGuess winner resolver:
 * 1. Non-forfeited beats forfeited.
 * 2. Highest cumulative score across 5 rounds wins.
 * 3. Tiebreaker: lowest cumulative server-measured response time (ms).
 * 4. Exact tie -> draw (null).
 */
export function resolvePeakGuessWinner(
  p1: PeakGuessComparisonInput,
  p2: PeakGuessComparisonInput,
): PeakGuessSeat | null {
  if (p1.forfeited && !p2.forfeited) return "p2";
  if (p2.forfeited && !p1.forfeited) return "p1";
  if (p1.forfeited && p2.forfeited) return null;

  if (p1.totalScore !== p2.totalScore) {
    return p1.totalScore > p2.totalScore ? "p1" : "p2";
  }

  if (p1.totalResponseMs !== p2.totalResponseMs) {
    return p1.totalResponseMs < p2.totalResponseMs ? "p1" : "p2";
  }

  return null;
}

/**
 * Encodes PeakGuess performance into a non-negative 32-bit-safe integer whose ordering
 * strictly matches `resolvePeakGuessWinner`:
 *   `totalScore * 100_000 + (maxTotalMs - clamp(totalResponseMs))`
 * Max value for 5 rounds * 1000 pts = 500_075_000 (< 2,147,483,647 PG integer limit).
 */
export function encodePeakGuessMatchScore(
  input: PeakGuessComparisonInput,
  rounds: number = PEAKGUESS_ROUNDS,
  roundMs: number = PEAKGUESS_ROUND_MS,
): number {
  if (input.forfeited) return 0;
  const maxTotalMs = rounds * roundMs;
  const score = Math.max(0, Math.min(rounds * PEAKGUESS_MAX_ROUND_POINTS, Math.round(input.totalScore)));
  const clampedMs = Math.max(0, Math.min(maxTotalMs, Math.round(input.totalResponseMs)));
  return score * 100_000 + (maxTotalMs - clampedMs);
}
