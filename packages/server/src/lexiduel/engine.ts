import {
  LEXIDUEL_DURATION_MS,
  LEXIDUEL_MAX_GUESSES,
  type LexiDuelGuessRow,
  type LexiDuelSeat,
  type LexiDuelTileState,
} from "@derasarium/shared";

/**
 * Standard duplicate-letter-accurate two-pass evaluation:
 * Pass 1 marks exact matches ("correct") and decrements remaining letter counts.
 * Pass 2 marks misplaced letters ("present") only up to remaining count in target.
 */
export function evaluateLexiDuelGuess(guess: string, target: string): LexiDuelTileState[] {
  const len = target.length;
  const gChars = Array.from(guess);
  const tChars = Array.from(target);
  const feedback: LexiDuelTileState[] = new Array<LexiDuelTileState>(len).fill("absent");
  const remaining = new Map<string, number>();

  for (let i = 0; i < len; i++) {
    if (gChars[i] === tChars[i]) {
      feedback[i] = "correct";
    } else {
      const ch = tChars[i]!;
      remaining.set(ch, (remaining.get(ch) ?? 0) + 1);
    }
  }

  for (let i = 0; i < len; i++) {
    if (feedback[i] === "correct") continue;
    const ch = gChars[i]!;
    const count = remaining.get(ch) ?? 0;
    if (count > 0) {
      feedback[i] = "present";
      remaining.set(ch, count - 1);
    }
  }

  return feedback;
}

/**
 * Computes a player's unique discovered-letter score across all submitted rows.
 * For each unique letter: best discovered status "correct" = 2 pts, "present" = 1 pt, "absent" = 0 pts.
 * Using unique letters prevents gaming the tiebreaker by repeating already-known letters.
 */
export function computeUniqueLetterScore(guesses: readonly LexiDuelGuessRow[]): number {
  const bestByLetter = new Map<string, 1 | 2>();

  for (const row of guesses) {
    const chars = Array.from(row.guess);
    for (let i = 0; i < chars.length; i++) {
      const state = row.feedback[i];
      const ch = chars[i]!;
      if (state === "correct") {
        bestByLetter.set(ch, 2);
      } else if (state === "present" && bestByLetter.get(ch) !== 2) {
        bestByLetter.set(ch, 1);
      }
    }
  }

  let total = 0;
  for (const pts of bestByLetter.values()) {
    total += pts;
  }
  return total;
}

export type LexiDuelComparisonInput = {
  solved: boolean;
  guessesUsed: number;
  solveTimeMs: number | null;
  letterScore: number;
  forfeited?: boolean;
};

/**
 * Authoritative 1v1 LexiDuel winner resolver:
 * 1. Non-forfeited beats forfeited.
 * 2. Solved beats unsolved.
 * 3. Both solved -> fewest guesses wins.
 * 4. Equal guesses -> fastest server-measured solveTimeMs wins.
 * 5. Neither solved -> highest unique correct/misplaced letter score wins.
 * 6. Exact tie -> draw (returns null).
 */
export function resolveLexiDuelWinner(
  p1: LexiDuelComparisonInput,
  p2: LexiDuelComparisonInput,
): LexiDuelSeat | null {
  if (p1.forfeited && !p2.forfeited) return "p2";
  if (p2.forfeited && !p1.forfeited) return "p1";
  if (p1.forfeited && p2.forfeited) return null;

  if (p1.solved && !p2.solved) return "p1";
  if (p2.solved && !p1.solved) return "p2";

  if (p1.solved && p2.solved) {
    if (p1.guessesUsed !== p2.guessesUsed) {
      return p1.guessesUsed < p2.guessesUsed ? "p1" : "p2";
    }
    const t1 = p1.solveTimeMs ?? LEXIDUEL_DURATION_MS;
    const t2 = p2.solveTimeMs ?? LEXIDUEL_DURATION_MS;
    if (t1 !== t2) {
      return t1 < t2 ? "p1" : "p2";
    }
    return null;
  }

  if (p1.letterScore !== p2.letterScore) {
    return p1.letterScore > p2.letterScore ? "p1" : "p2";
  }

  return null;
}

export const LEXIDUEL_SOLVE_SCORE_UNIT = 1_000_000;

/**
 * Encodes a player's LexiDuel performance into a non-negative integer score whose
 * natural numeric ordering strictly agrees with `resolveLexiDuelWinner`:
 * - Solved in `g` guesses (1..6) at `solveTimeMs` (0..180_000):
 *     `(maxGuesses + 1 - g) * 1_000_000 + (durationMs - clamp(solveTimeMs))`
 *   Range: [1_000_000, 6_180_000] (< 2_147_483_647 PG 32-bit int max). Fewer guesses always outranks faster time.
 * - Unsolved: `letterScore` (0..52), always strictly below any solved score.
 * - Forfeited: `0`.
 */
export function encodeLexiDuelMatchScore(
  input: LexiDuelComparisonInput,
  maxGuesses: number = LEXIDUEL_MAX_GUESSES,
  durationMs: number = LEXIDUEL_DURATION_MS,
): number {
  if (input.forfeited) return 0;
  if (input.solved) {
    const guesses = Math.max(1, Math.min(maxGuesses, input.guessesUsed));
    const clampedMs = Math.max(0, Math.min(durationMs, Math.round(input.solveTimeMs ?? durationMs)));
    return (maxGuesses + 1 - guesses) * LEXIDUEL_SOLVE_SCORE_UNIT + (durationMs - clampedMs);
  }
  return Math.max(0, Math.round(input.letterScore));
}
