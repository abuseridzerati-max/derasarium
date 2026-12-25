import type { MatchOutcome } from "./matchmaking";

export const HISTORY_DEFAULT_PAGE_SIZE = 20;
export const HISTORY_MAX_PAGE_SIZE = 50;

export interface CursorPaginationMeta {
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export interface MatchHistoryItem {
  id: string;
  gameId: string;
  opponentUsername: string;
  outcome: MatchOutcome;
  currency: string;
  stake: number;
  userScore: number | string | null;
  opponentScore: number | string | null;
  seed: number;
  status: string;
  createdAt: string;
  endedAt: string | null;
  competitionInstanceId: string | null;
  /** Signed Coins outcome for casual Coins matches (+stake win, -stake loss, 0 draw/void/free); null for tournament bracket rounds or GEL. */
  coinsOutcome: number | null;
  /** Per-match Glicko-1 rating update when the match was rated; null for unrated matches. */
  ratingChange?: {
    before: number;
    after: number;
    delta: number;
  } | null;
}

export interface MatchHistoryResponse {
  matches: MatchHistoryItem[];
  pagination: CursorPaginationMeta;
}

export interface MyCompetitionsResponse<TCompetition = Record<string, unknown>> {
  instances: TCompetition[];
  pagination: CursorPaginationMeta;
}
