export const LEXIDUEL_GAME_ID = "lexiduel" as const;
export const LEXIDUEL_WORD_LENGTH = 5;
export const LEXIDUEL_MAX_GUESSES = 6;
export const LEXIDUEL_DURATION_MS = 180_000;
export const LEXIDUEL_DEFAULT_LOCALE = "en" as const;

export type LexiDuelTileState = "correct" | "present" | "absent";

export type LexiDuelSeat = "p1" | "p2";

export type LexiDuelPlayerStatus = "playing" | "solved" | "exhausted" | "forfeited" | "timeout";

export type LexiDuelEndReason = "completed" | "timeout" | "forfeit" | "disconnect";

export type LexiDuelGuessRow = {
  guess: string;
  feedback: LexiDuelTileState[];
  submittedAtMs: number;
};

/** Sanitized opponent row — tile colors only, never reveals opponent letters. */
export type LexiDuelOpponentRow = {
  feedback: LexiDuelTileState[];
};

export type LexiDuelPlayerSummary = {
  seat: LexiDuelSeat;
  username: string;
  solved: boolean;
  guessesUsed: number;
  solveTimeMs: number | null;
  letterScore: number;
  status: LexiDuelPlayerStatus;
};

/**
 * Per-player sanitized live match state.
 * Deliberately omits the secret target word so it can never appear in network payloads during play.
 */
export type LexiDuelStatePayload = {
  matchId: string;
  gameId: typeof LEXIDUEL_GAME_ID;
  locale: string;
  wordLength: number;
  maxGuesses: number;
  yourSeat: LexiDuelSeat;
  p1Username: string;
  p2Username: string;
  remainingMs: number;
  serverTimeMs: number;
  durationMs: number;
  yourStatus: LexiDuelPlayerStatus;
  yourGuesses: LexiDuelGuessRow[];
  yourSolveTimeMs: number | null;
  yourLetterScore: number;
  opponentStatus: LexiDuelPlayerStatus;
  opponentRows: LexiDuelOpponentRow[];
  opponentSolveTimeMs: number | null;
  opponentLetterScore: number;
  ended: boolean;
};

export type LexiDuelEndedPayload = {
  matchId: string;
  gameId: typeof LEXIDUEL_GAME_ID;
  winnerSeat: LexiDuelSeat | null;
  reason: LexiDuelEndReason;
  solutionWord: string;
  p1: LexiDuelPlayerSummary;
  p2: LexiDuelPlayerSummary;
  finalState: LexiDuelStatePayload;
};

export type LexiDuelErrorCode =
  | "INVALID_LENGTH"
  | "INVALID_CHARACTERS"
  | "NOT_IN_DICTIONARY"
  | "ALREADY_FINISHED"
  | "MATCH_ENDED"
  | "NOT_A_PARTICIPANT"
  | "INVALID_PAYLOAD";

export type LexiDuelErrorPayload = {
  matchId: string;
  code: LexiDuelErrorCode;
  message: string;
};

export type LexiDuelGuessPayload = {
  matchId: string;
  guess: string;
};

export type LexiDuelSyncPayload = {
  matchId: string;
};

export type LexiDuelForfeitPayload = {
  matchId: string;
};

export type LexiDuelPracticeState = {
  sessionId: string;
  locale: string;
  wordLength: number;
  maxGuesses: number;
  durationMs: number;
  remainingMs: number;
  guesses: LexiDuelGuessRow[];
  status: LexiDuelPlayerStatus;
  solveTimeMs: number | null;
  letterScore: number;
  ended: boolean;
  /** Only populated once `ended === true`. */
  solutionWord?: string;
};
