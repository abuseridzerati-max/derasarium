import type { RatingTierId } from "./ratings";

export type LeaderboardSort = "rating" | "score";

export interface LeaderboardEntry {
  rank: number;
  username: string;
  bestScore: number | string | null;
  wins: number;
  rating?: number;
  ratingDeviation?: number;
  tier?: RatingTierId;
  provisional?: boolean;
  ratedGames?: number;
  gameId?: string;
}

export interface LeaderboardResponse {
  gameId: string | null;
  sort?: LeaderboardSort;
  entries: LeaderboardEntry[];
}

export interface RecentTournamentWinner {
  username: string;
  gameId: string;
  bracketSize: number;
  prizeCoins: number;
  completedAt: string;
}

export interface RecentWinnersResponse {
  winners: RecentTournamentWinner[];
}

export interface PersonalBestsResponse {
  bests: Record<string, number | string>;
}
