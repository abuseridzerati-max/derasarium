import { getGameTitle } from './gameModule';
import { isCertifiedGame } from './games/registry';

/** Frozen product terms and player-safe tournament projections. Money is integer tetri. */
export const TOURNAMENT_CAPACITIES = [2, 4, 8, 16] as const;
export type TournamentCapacity = typeof TOURNAMENT_CAPACITIES[number];

export const PRIVATE_TOURNAMENT_MIN_ENTRY_COINS = 0;
export const PRIVATE_TOURNAMENT_MAX_ENTRY_COINS = 10_000;
export const PRIVATE_TOURNAMENT_ENTRY_PRESETS = [0, 10, 25, 50, 100, 250, 500] as const;
export const PRIVATE_TOURNAMENT_TITLE_MIN_LENGTH = 2;
export const PRIVATE_TOURNAMENT_TITLE_MAX_LENGTH = 64;
export const PRIVATE_TOURNAMENT_WAITING_MS = 30 * 60 * 1000;
export const PRIVATE_TOURNAMENT_MAX_ACTIVE_PER_HOST = 3;
export const PRIVATE_TOURNAMENT_INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{12,32}$/;

const PRIVATE_TITLE_CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

export function sanitizePrivateTournamentTitle(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(PRIVATE_TITLE_CONTROL_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface CreatePrivateTournamentRequest {
  gameId: string;
  participantCapacity: TournamentCapacity;
  entryFeeCoins: number;
  title?: string;
  currency?: 'COINS';
}

export interface ValidatedPrivateTournamentInput {
  gameId: string;
  participantCapacity: TournamentCapacity;
  entryFeeCoins: number;
  prizePoolCoins: number;
  title: string;
  currency: 'COINS';
}

export type PrivateTournamentValidationResult =
  | { valid: true; value: ValidatedPrivateTournamentInput; code?: undefined; error?: undefined }
  | { valid: false; code: string; error: string; value?: undefined };

export function validatePrivateTournamentInput(raw: unknown): PrivateTournamentValidationResult {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, code: 'INVALID_PAYLOAD', error: 'Invalid tournament configuration.' };
  }
  const input = raw as Record<string, unknown>;

  if (input.currency !== undefined && String(input.currency).toUpperCase() !== 'COINS') {
    return {
      valid: false,
      code: 'CURRENCY_COINS_ONLY',
      error: 'Private tournaments use free virtual Coins only.',
    };
  }

  if (Object.keys(input).some(key => !['gameId', 'participantCapacity', 'entryFeeCoins', 'title', 'currency'].includes(key))) {
    return { valid: false, code: 'INVALID_PAYLOAD', error: 'Tournaments use the official game rules.' };
  }

  const gameId = typeof input.gameId === 'string' ? input.gameId.trim() : '';
  if (!gameId || !isCertifiedGame(gameId)) {
    return {
      valid: false,
      code: 'GAME_NOT_CERTIFIED',
      error: 'Please select a tournament-certified game.',
    };
  }

  const cap = input.participantCapacity;
  if (typeof cap !== 'number' || !Number.isSafeInteger(cap) || !(TOURNAMENT_CAPACITIES as readonly number[]).includes(cap)) {
    return {
      valid: false,
      code: 'INVALID_TOURNAMENT_CAPACITY',
      error: 'Bracket size must be 2, 4, 8, or 16 players.',
    };
  }
  const participantCapacity = cap as TournamentCapacity;

  const entry = input.entryFeeCoins;
  if (
    typeof entry !== 'number' ||
    !Number.isSafeInteger(entry) ||
    entry < PRIVATE_TOURNAMENT_MIN_ENTRY_COINS ||
    entry > PRIVATE_TOURNAMENT_MAX_ENTRY_COINS
  ) {
    return {
      valid: false,
      code: 'INVALID_ENTRY_FEE',
      error: `Entry fee must be a whole number between ${PRIVATE_TOURNAMENT_MIN_ENTRY_COINS} and ${PRIVATE_TOURNAMENT_MAX_ENTRY_COINS.toLocaleString()} Coins.`,
    };
  }

  let title: string;
  if (input.title === undefined || input.title === null || (typeof input.title === 'string' && input.title.trim() === '')) {
    const defaultTitle = `${getGameTitle(gameId)} Private Cup`;
    title = defaultTitle.slice(0, PRIVATE_TOURNAMENT_TITLE_MAX_LENGTH);
  } else {
    if (typeof input.title !== 'string') {
      return { valid: false, code: 'INVALID_TITLE', error: 'Tournament title must be text.' };
    }
    const sanitized = sanitizePrivateTournamentTitle(input.title);
    if (sanitized.length < PRIVATE_TOURNAMENT_TITLE_MIN_LENGTH) {
      return {
        valid: false,
        code: 'INVALID_TITLE',
        error: `Tournament title must be at least ${PRIVATE_TOURNAMENT_TITLE_MIN_LENGTH} characters.`,
      };
    }
    if (sanitized.length > PRIVATE_TOURNAMENT_TITLE_MAX_LENGTH) {
      return {
        valid: false,
        code: 'INVALID_TITLE',
        error: `Tournament title must not exceed ${PRIVATE_TOURNAMENT_TITLE_MAX_LENGTH} characters.`,
      };
    }
    title = sanitized;
  }

  return {
    valid: true,
    value: {
      gameId,
      participantCapacity,
      entryFeeCoins: entry,
      prizePoolCoins: entry * participantCapacity,
      title,
      currency: 'COINS',
    },
  };
}

export interface PrivateTournamentParticipantView {
  username: string;
  seatIndex: number;
  isHost: boolean;
  isViewer: boolean;
}

export interface PrivateTournamentView {
  rulesVersion: string;
  id: string;
  inviteCode: string;
  templateId: string;
  instanceId: string;
  gameId: string;
  title: string;
  hostUsername: string;
  currency: 'COINS';
  participantCapacity: TournamentCapacity;
  currentParticipants: number;
  entryFeeCoins: number;
  prizePoolCoins: number;
  status: string;
  tournamentState: string;
  expiresAt: string;
  createdAt: string;
  viewerIsHost: boolean;
  viewerJoined: boolean;
  participants: PrivateTournamentParticipantView[];
}
export type CompetitionProduct = 'STANDARD' | 'PROMO' | 'GIFT';
export interface TournamentConfig {
  referenceEntryMinor: number;
  capacities: TournamentCapacity[];
  platformRateBps: number;
  promoPrizeBps: number;
  giftPrizeBps: number;
  promoThreshold: number;
  giftThreshold: number;
  promoHours: number;
  giftHours: number;
  timezone: 'Asia/Tbilisi' | 'UTC';
  promoCapacities: TournamentCapacity[];
  giftCapacities: TournamentCapacity[];
  cutoffMinutes: number;
  readyMs: number;
  waitingMs: number;
  recoveryAttempts: number;
}
export interface TournamentTerms {
  product: CompetitionProduct;
  capacity: TournamentCapacity;
  referenceEntryMinor: number;
  entryMinor: number;
  referenceTotalMinor: number;
  scheduledEntryTotalMinor: number;
  prizeMinor: number;
  marginMinor: number;
  subsidyMinor: number;
  prizeRateBps: number;
  rounding: 'FLOOR_TETRI' | 'WHOLE_COINS';
  currency?: import('./competitions').CompetitionCurrency;
  configRevision: number;
  config: TournamentConfig;
}
export interface SpecialCycle {
  id: string;
  gameId: string;
  product: 'PROMO' | 'GIFT';
  opensAt: string;
  cutoffAt: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  capacity: TournamentCapacity;
}
export interface QualificationTrackView {
  progress: number;
  threshold: number;
  ticketStatus: 'AVAILABLE' | 'CONSUMED' | null;
  targetCycleId: string | null;
  expiresAt: string | null;
}
export interface TournamentCardInfo {
  product: CompetitionProduct;
  cycle: SpecialCycle | null;
  eligibility: 'AVAILABLE' | 'QUALIFY' | 'SIGN_IN' | 'CLOSED' | 'USED';
  promosEnabled?: boolean;
  promo: QualificationTrackView;
  gift: QualificationTrackView;
  nextPromoCycle: SpecialCycle | null;
  nextGiftCycle: SpecialCycle | null;
}
export interface BracketMatchView {
  id: string;
  round: number;
  roundName: 'ROUND_OF_16' | 'QUARTERFINAL' | 'SEMIFINAL' | 'FINAL';
  position: number;
  players: (string | null)[];
  playerNames: (string | null)[];
  winnerUserId: string | null;
  status: string;
  attempt: number;
}
export interface PlayerTournamentView {
  refundReason?: 'LATENCY_ADMISSION_FAILED';
  product: CompetitionProduct;
  cycle: SpecialCycle | null;
  state: string;
  matches: BracketMatchView[];
  currentMatch: BracketMatchView | null;
  playerState: 'WAITING' | 'READY' | 'PLAYING' | 'ELIMINATED' | 'CHAMPION' | 'REFUNDED';
  yourScore: number | string | null;
  opponentScore: number | string | null;
}
