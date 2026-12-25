import type { AuthorityBinding, AuthorityControls, AuthoritySnapshot, AuthorityOutcome } from './authority';
import type { FriendMatchRules } from './friendMatchRules';
import type { MatchRatingChange, RatingTierId } from './ratings';
import type { SupportTypingPayload, SupportUpdatePayload } from './support';
import type {
  LexiDuelEndedPayload,
  LexiDuelErrorPayload,
  LexiDuelForfeitPayload,
  LexiDuelGuessPayload,
  LexiDuelStatePayload,
  LexiDuelSyncPayload,
} from './games/lexiduel';
import type {
  PeakGuessEndedPayload,
  PeakGuessErrorPayload,
  PeakGuessForfeitPayload,
  PeakGuessGuessPayload,
  PeakGuessRoundResultPayload,
  PeakGuessStatePayload,
  PeakGuessSyncPayload,
} from './games/peakguess';
import type {
  PenaltyClashDivePayload,
  PenaltyClashEndedPayload,
  PenaltyClashErrorPayload,
  PenaltyClashForfeitPayload,
  PenaltyClashShootPayload,
  PenaltyClashSkipReplayPayload,
  PenaltyClashStancePayload,
  PenaltyClashStatePayload,
  PenaltyClashSyncPayload,
} from './games/penaltyClash';
import type {
  MemoryHeistAnswerPayload,
  MemoryHeistEndedPayload,
  MemoryHeistErrorPayload,
  MemoryHeistForfeitPayload,
  MemoryHeistRoundResultPayload,
  MemoryHeistStatePayload,
  MemoryHeistSyncPayload,
} from './games/memoryHeist';
// Wire protocol for casual matchmaking. TEST GEL prize competitions use the
// separate durable competition and authority protocol.
export type JoinQueuePayload = {
  gameId: string;
  currency?: "COINS";
  stake?: number;
};

export type MatchedPayload = {
  matchId: string;
  gameId: string;
  seed: number;
  opponentUsername: string;
  /** Only the receiving player's accepted score, including zero. */
  submittedScore?: number;
  currency?: "COINS";
  stake?: number;
  rules?: FriendMatchRules;
};
export type SubmitScorePayload = {
  matchId: string;
  score: number;
  reason: string;
};

// Only legacy arcade games accept client-reported casual scores. Prism duels use server frames.

// Explicit result-state union, not a `forfeited: boolean` + sentinel score —
// a casual score report has no prize authority, but a missing submission
// still needs a distinct reason so the interface can describe what happened:
// "never played because the opponent left" has to be a real,
// distinct state from "scored zero" or "forfeited by timeout," not something
// encoded into a free-form `reason` string alongside a fake `score: 0`. Three
// states:
//  - "completed": a result exists, simulated by the server for Prism Drop.
//  - "forfeited": never submitted anything, by choice or timeout (idle,
//    tabbed away, deliberately withholding, or the FORFEIT_GRACE_MS window
//    expired). See PROGRESS.md's forfeit-timeout section for why this is a
//    loss for them (the submitter wins) rather than voiding the match.
//  - "opponent_disconnected": this player's own run was still in progress —
//    never submitted, never had the chance to — when their opponent left.
//    Not their fault, not a forfeit; the match resolved because of the OTHER
//    side's action, not this side's inaction. See packages/server/src/
//    matchmaking/matches.ts's handleDisconnect and PROGRESS.md's session log.
export type PlayerResult =
  | { username: string; score: number; reason: string; status: "completed" }
  | { username: string; score: null; reason: null; status: "forfeited" }
  | { username: string; score: null; reason: null; status: "opponent_disconnected" };

// Outcome is already relative to the recipient (mirrors you/opponent, which
// emitResolved personalizes per socket) — "win"/"loss" from the recipient's
// own perspective, so the client never has to compare scores itself. "void"
// means neither player submitted a casual score; see matchOutcome.ts.
export type MatchOutcome = "win" | "loss" | "draw" | "void";

export type MatchAbortCode = "no_show" | "unready_disconnect" | "watchdog";

export const REMATCH_POST_MATCH_WINDOW_MS = 30_000;
export const REMATCH_OFFER_TTL_MS = 15_000;
export const LOBBY_QUEUE_TIMEOUT_MS = 25_000;

export type RematchUnavailableCode =
  | "WINDOW_CLOSED"
  | "ALREADY_OFFERED"
  | "NOT_ELIGIBLE"
  | "OPPONENT_LEFT"
  | "DECLINED"
  | "EXPIRED"
  | "INSUFFICIENT_COINS"
  | "BUSY"
  | "RATE_LIMITED"
  | "INVALID_REQUEST";

export type RematchMeta = {
  gameId: string;
  currency: "COINS";
  stake: number;
  yourSeat: TurnMatchSeat;
  yourNextSeat: TurnMatchSeat;
  windowExpiresAt: number;
  windowTtlMs: number;
  serverTimeMs: number;
};

export type MatchResolvedPayload = {
  matchId: string;
  outcome: MatchOutcome;
  you: PlayerResult;
  opponent: PlayerResult;
  // True when the opponent is still on the results screen and a rematch can
  // be offered. False after a disconnect resolution or if they already left.
  canRematch: boolean;
  // Optional metadata for the 1v1 rematch window (seat preview, wager, window expiry).
  rematchMeta?: RematchMeta;
  // Optional English explanation for cancelled/aborted/voided matches (backward compatible).
  reason?: string;
  // Structured abort reason code for client localization.
  abortCode?: MatchAbortCode;
  // Personalized per-game Glicko-1 rating update (present only for rated PvP matches).
  ratingChange?: MatchRatingChange;
};

// Evidence-only — logged server-side, never affects a casual match outcome.
// Sent by the client whenever document.visibilitychange fires hidden, for as
// long as MatchLoader is mounted (queued through resolved/ended), not just
// during active play — see PROGRESS.md's freeze-frame Known Gaps entry for
// why this is one signal among a client-side-only set, not a real defense on
// its own (a modified client can simply never emit it).
export type VisibilityHiddenPayload = {
  matchId: string;
};

export type QueueErrorPayload = {
  message: string;
};

// Direct friend invite — private match using the same async seeded flow as
// random queue pairing. Invite state is in-memory only (same as the queue).
export type InviteFriendPayload = {
  friendUserId: string;
  gameId: string;
};

export type RespondInvitePayload = {
  inviteId: string;
  accept: boolean;
};

export type InviteReceivedPayload = {
  inviteId: string;
  fromUserId: string;
  fromUsername: string;
  gameId: string;
};

export type InviteRejectedPayload = {
  inviteId: string;
  reason: string;
};

export type InviteErrorPayload = {
  message: string;
};

export type QueueStateEntry = {
  socketId: string;
  userId: string;
  username: string;
  avatarUrl?: string | null;
  gameId: string;
  currency: "COINS";
  stake: number;
  queuedAt: number;
  rating?: number;
  ratingTier?: RatingTierId;
  ratingProvisional?: boolean;
};

export type LobbyCountsPayload = {
  counts: Record<string, number>;
  totalWaiting: number;
  updatedAt: number;
};

export type QueueStateUpdatePayload = {
  entries: QueueStateEntry[];
  counts?: Record<string, number>;
  totalWaiting?: number;
  updatedAt?: number;
};

export type GuestLinkCreatedPayload = {
  code: string;
  gameId: string;
  expiresAt: number;
  currency: "COINS";
  stake: number;
  rules: FriendMatchRules;
};

export type GuestLinkPendingPayload = {
  message: string;
};

export type RematchOfferRequestPayload = {
  matchId: string;
};

export type RematchActionPayload = {
  matchId: string;
  offerId?: string;
};

export type RematchOfferedPayload = {
  matchId: string;
  fromUsername: string;
  offerId?: string;
  fromUserId?: string;
  expiresAt?: number;
  ttlMs?: number;
  remainingMs?: number;
  serverTimeMs?: number;
  gameId?: string;
  currency?: "COINS";
  stake?: number;
  yourNextSeat?: TurnMatchSeat;
};

export type RematchWaitingPayload = {
  matchId: string;
  offerId?: string;
  toUsername?: string;
  expiresAt?: number;
  ttlMs?: number;
  remainingMs?: number;
  serverTimeMs?: number;
  currency?: "COINS";
  stake?: number;
  yourNextSeat?: TurnMatchSeat;
};

export type RematchEndedPayload = {
  matchId: string;
  offerId: string;
  reason: string;
  byUserId?: string;
  byUsername?: string;
};

export type RematchStartedPayload = {
  previousMatchId: string;
  matchId: string;
  gameId: string;
  seed: number;
  opponentUsername: string;
  yourSeat: TurnMatchSeat;
  sidesSwapped: boolean;
  currency: "COINS";
  stake: number;
};

export type RematchUnavailablePayload = {
  matchId: string;
  reason: string;
  code?: RematchUnavailableCode;
};

export type JoinCompetitionPayload = {
  templateId: string;
  inviteCode?: string;
};

export type CompetitionJoinedPayload = {
  instanceId: string;
  templateId: string;
  seatIndex: number;
  currentParticipants: number;
  participantCapacity: number;
};

export type CompetitionMatchedPayload = {
  matchId: string;
  instanceId: string;
  gameId: string;
  seed: number;
  opponentUsername: string;
};

export type CompetitionErrorPayload = {
  code: string;
  message: string;
};

export type TurnMatchSeat = "p1" | "p2";

export type TurnMatchEndReason =
  | "checkmate"
  | "timeout"
  | "resignation"
  | "draw"
  | "stalemate"
  | "disconnect"
  | "win";

export type ConnectGame = {
  starter: TurnMatchSeat;
  moves: number[];
  times: number[];
  winner: TurnMatchSeat | null;
  reason: TurnMatchEndReason;
  p1Ms: number;
  p2Ms: number;
};

export type TurnMatchStatePayload = {
  connect?: {
    tournament: boolean;
    initialMs: number;
    incrementMs: number;
    graceMs: number;
    transitionMs: number;
    revision: number;
    starter: TurnMatchSeat;
    moves: number[];
    times: number[];
    games: ConnectGame[];
  };
  checkers?: {
    paths: number[][];
    revision: number;
    initialMs: number;
    incrementMs: number;
    graceMs: number;
    drawOffer: TurnMatchSeat | null;
    offeredThisTurn: boolean;
    tournament: boolean;
    detail?: string;
  };
  /** Chess snapshots include the server-selected rules and remaining start grace. */
  chess?: {
    moves: string[];
    initialMs: number;
    incrementMs: number;
    graceMs: number;
    drawOffer: TurnMatchSeat | null;
    offeredThisTurn: boolean;
    tournament: boolean;
  };
  matchId: string;
  gameId: string;
  yourSeat: TurnMatchSeat;
  activeTurn: TurnMatchSeat;
  turnNumber: number;
  p1Username: string;
  p2Username: string;
  p1ClockMs: number;
  p2ClockMs: number;
  serverTimeMs: number;
  boardState: Record<string, unknown>;
  lastMove: Record<string, unknown> | null;
  inCheck?: boolean;
  ended?: boolean;
};

export type TurnMatchMovePayload = {
  matchId: string;
  move: Record<string, unknown>;
};

export type TurnMatchResignPayload = {
  matchId: string;
};

export type TurnMatchEndedPayload = {
  matchId: string;
  gameId: string;
  winnerSeat: TurnMatchSeat | null;
  reason: TurnMatchEndReason;
  finalState: TurnMatchStatePayload;
};

export type TurnMatchErrorPayload = {
  matchId: string;
  code: string;
  message: string;
};

export type MatchLookupResult = {
  outcome: MatchOutcome;
  yourScore: number | null;
  opponentScore: number | null;
  winnerId: string | null;
  statusReason: string | null;
};

export type MatchLookupResponse = {
  matchId: string;
  gameId: string;
  seed: number;
  currency: "COINS";
  stake: number;
  status: string;
  yourUsername: string;
  opponentUsername: string;
  startedAt: string | null;
  endedAt: string | null;
  result: MatchLookupResult | null;
  turnMatchState: TurnMatchStatePayload | null;
};

export type MatchJoinErrorPayload = {
  matchId: string;
  code: "NOT_FOUND" | "INVALID_PAYLOAD" | "MATCH_ENDED";
  message: string;
};

export interface ClientToServerEvents {
  'authority:ready': (payload: AuthorityBinding) => void;
  'prism:input': (payload: AuthorityControls) => void;
  'authority:controls': (payload: AuthorityControls) => void;
  'authority:resume': (payload: { instanceId: string }) => void;
  'authority:forfeit': (payload: AuthorityBinding) => void;
  joinQueue: (payload: JoinQueuePayload) => void;
  cancelQueue: () => void;
  extendQueue: () => void;
  "match:join": (payload: { matchId: string }) => void;
  "match:ready": (payload: { matchId: string }) => void;
  submitScore: (payload: SubmitScorePayload) => void;
  visibilityHidden: (payload: VisibilityHiddenPayload) => void;
  inviteFriend: (payload: InviteFriendPayload) => void;
  respondInvite: (payload: RespondInvitePayload) => void;
  // Cancel a pending invite you sent (or leave the "waiting for accept" screen).
  cancelInvite: (payload: { inviteId: string }) => void;
  createGuestLink: (payload: {
    gameId: string;
    currency?: "COINS";
    stake?: number;
    rules?: Partial<FriendMatchRules>;
  }) => void;
  joinGuestLink: (payload: { code: string; expectedStake?: number }) => void;
  // Host explicitly cancelled the waiting screen — destroy the link immediately
  // rather than waiting out the reconnect grace window.
  cancelGuestLink: () => void;
  "rematch:offer": (payload: RematchOfferRequestPayload) => void;
  "rematch:accept": (payload: RematchActionPayload) => void;
  "rematch:decline": (payload: RematchActionPayload) => void;
  "rematch:cancel": (payload: RematchActionPayload) => void;
  requestRematch: (payload: { matchId: string }) => void;
  declineRematch: (payload: { matchId: string }) => void;
  "competition:join"?: (payload: JoinCompetitionPayload) => void;
  joinCompetition?: (payload: JoinCompetitionPayload) => void;
  "competition:cancel"?: (payload: { instanceId: string }) => void;
  "turn_match:move": (payload: TurnMatchMovePayload) => void;
  "turn_match:resign": (payload: TurnMatchResignPayload) => void;
  "turn_match:sync": (payload: { matchId: string }) => void;
  "lexiduel:guess": (payload: LexiDuelGuessPayload) => void;
  "lexiduel:sync": (payload: LexiDuelSyncPayload) => void;
  "lexiduel:forfeit": (payload: LexiDuelForfeitPayload) => void;
  "peakguess:guess": (payload: PeakGuessGuessPayload) => void;
  "peakguess:sync": (payload: PeakGuessSyncPayload) => void;
  "peakguess:forfeit": (payload: PeakGuessForfeitPayload) => void;
  "penalty:stance": (payload: PenaltyClashStancePayload) => void;
  "penalty:shoot": (payload: PenaltyClashShootPayload) => void;
  "penalty:dive": (payload: PenaltyClashDivePayload) => void;
  "penalty:skip_replay": (payload: PenaltyClashSkipReplayPayload) => void;
  "penalty:forfeit": (payload: PenaltyClashForfeitPayload) => void;
  "penalty:sync": (payload: PenaltyClashSyncPayload) => void;
  "memory_heist:answer": (payload: MemoryHeistAnswerPayload) => void;
  "memory_heist:forfeit": (payload: MemoryHeistForfeitPayload) => void;
  "memory_heist:sync": (payload: MemoryHeistSyncPayload) => void;
  "support:typing": (payload: SupportTypingPayload) => void;
}

export interface ServerToClientEvents {
  'authority:probe': (ack: () => void) => void;
  'authority:session': (payload: AuthorityBinding) => void;
  'prism:frame': (payload: AuthoritySnapshot) => void;
  'authority:snapshot': (payload: AuthoritySnapshot) => void;
  'authority:outcome': (payload: AuthorityOutcome) => void;
  'authority:error': (payload: { code: string }) => void;
  "match:replaced": (payload: { matchId: string }) => void;
  matched: (payload: MatchedPayload) => void;
  matchResolved: (payload: MatchResolvedPayload) => void;
  "match:error"?: (payload: MatchJoinErrorPayload) => void;
  queueError: (payload: QueueErrorPayload) => void;
  queueCancelled?: () => void;
  queueExpired?: (payload: { gameId: string; currency: "COINS"; stake: number; message: string }) => void;
  inviteReceived: (payload: InviteReceivedPayload) => void;
  inviteRejected: (payload: InviteRejectedPayload) => void;
  inviteError: (payload: InviteErrorPayload) => void;
  // Echoed to the inviter so the waiting UI knows which inviteId to cancel.
  inviteSent: (payload: { inviteId: string; gameId: string; toUsername: string }) => void;
  guestLinkCreated: (payload: GuestLinkCreatedPayload) => void;
  guestLinkPending: (payload: GuestLinkPendingPayload) => void;
  "rematch:waiting": (payload: RematchWaitingPayload) => void;
  "rematch:offered": (payload: RematchOfferedPayload) => void;
  "rematch:declined": (payload: RematchEndedPayload) => void;
  "rematch:expired": (payload: RematchEndedPayload) => void;
  "rematch:canceled": (payload: RematchEndedPayload) => void;
  "rematch:started": (payload: RematchStartedPayload) => void;
  "rematch:unavailable": (payload: RematchUnavailablePayload) => void;
  rematchOffered: (payload: RematchOfferedPayload) => void;
  rematchWaiting: (payload: RematchWaitingPayload) => void;
  rematchUnavailable: (payload: RematchUnavailablePayload) => void;
  // Real-time broadcast of waiting players in the public matchmaking lobby.
  queueStateUpdate: (payload: QueueStateUpdatePayload) => void;
  "lobby:counts": (payload: LobbyCountsPayload) => void;
  "competition:joined"?: (payload: CompetitionJoinedPayload) => void;
  "competition:matched"?: (payload: CompetitionMatchedPayload) => void;
  "competition:error"?: (payload: CompetitionErrorPayload) => void;
  "competition:cancelled"?: (payload: { instanceId: string; reason: string }) => void;
  "turn_match:state": (payload: TurnMatchStatePayload) => void;
  "turn_match:ended": (payload: TurnMatchEndedPayload) => void;
  "turn_match:error": (payload: TurnMatchErrorPayload) => void;
  "lexiduel:state": (payload: LexiDuelStatePayload) => void;
  "lexiduel:ended": (payload: LexiDuelEndedPayload) => void;
  "lexiduel:error": (payload: LexiDuelErrorPayload) => void;
  "peakguess:state": (payload: PeakGuessStatePayload) => void;
  "peakguess:round_result": (payload: PeakGuessRoundResultPayload) => void;
  "peakguess:ended": (payload: PeakGuessEndedPayload) => void;
  "peakguess:error": (payload: PeakGuessErrorPayload) => void;
  "penalty:state": (payload: PenaltyClashStatePayload) => void;
  "penalty:ended": (payload: PenaltyClashEndedPayload) => void;
  "penalty:error": (payload: PenaltyClashErrorPayload) => void;
  "memory_heist:state": (payload: MemoryHeistStatePayload) => void;
  "memory_heist:round_result": (payload: MemoryHeistRoundResultPayload) => void;
  "memory_heist:ended": (payload: MemoryHeistEndedPayload) => void;
  "memory_heist:error": (payload: MemoryHeistErrorPayload) => void;
  "support:update": (payload: SupportUpdatePayload) => void;
  "support:typing": (payload: SupportTypingPayload) => void;
}
