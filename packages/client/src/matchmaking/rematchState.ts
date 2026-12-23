import {
  LEXIDUEL_GAME_ID,
  MEMORY_HEIST_GAME_ID,
  PEAKGUESS_GAME_ID,
  PENALTY_CLASH_GAME_ID,
  REMATCH_OFFER_TTL_MS,
  REMATCH_POST_MATCH_WINDOW_MS,
  TURN_BASED_PVP_GAME_IDS,
  type MatchResolvedPayload,
  type RematchEndedPayload,
  type RematchMeta,
  type RematchOfferedPayload,
  type RematchUnavailableCode,
  type RematchUnavailablePayload,
  type RematchWaitingPayload,
  type TurnMatchSeat,
} from '@derasarium/shared'

export { REMATCH_OFFER_TTL_MS, REMATCH_POST_MATCH_WINDOW_MS }

const TURN_BASED_PVP_SET = new Set<string>(TURN_BASED_PVP_GAME_IDS)

export type RematchState =
  | { kind: 'idle'; yourNextSeat?: TurnMatchSeat; stake?: number; currency?: 'COINS' }
  | {
      kind: 'waiting'
      offerId?: string
      toUsername?: string
      expiresAtMs: number
      ttlMs: number
      yourNextSeat?: TurnMatchSeat
      stake?: number
      currency?: 'COINS'
    }
  | {
      kind: 'offered'
      offerId?: string
      fromUserId?: string
      fromUsername: string
      expiresAtMs: number
      ttlMs: number
      yourNextSeat?: TurnMatchSeat
      stake?: number
      currency?: 'COINS'
    }
  | { kind: 'declined'; reason: string }
  | { kind: 'expired'; reason: string }
  | {
      kind: 'canceled'
      reason: string
      selfCanceled: boolean
      canOfferAgain: boolean
      yourNextSeat?: TurnMatchSeat
      stake?: number
      currency?: 'COINS'
    }
  | { kind: 'unavailable'; code?: RematchUnavailableCode; reason: string }

export type RematchReducerEvent =
  | { type: 'matchResolved'; payload: MatchResolvedPayload; unavailableReason?: string }
  | { type: 'rematch:waiting'; payload: RematchWaitingPayload }
  | { type: 'rematch:offered'; payload: RematchOfferedPayload }
  | { type: 'rematch:declined'; payload: RematchEndedPayload }
  | { type: 'rematch:expired'; payload: RematchEndedPayload }
  | { type: 'rematch:canceled'; payload: RematchEndedPayload }
  | { type: 'rematch:unavailable'; payload: RematchUnavailablePayload }
  | { type: 'local:waiting'; matchId: string; ttlMs?: number }
  | { type: 'local:declined'; matchId: string; reason: string }
  | { type: 'local:canceled'; matchId: string; reason: string }
  | { type: 'matched' }
  | { type: 'rematch:started' }

export type RematchReducerContext = {
  nowMs: number
  currentMatchId: string | null
  hasOffered: boolean
  meta?: RematchMeta | null
  cancelledLabel?: string
}

export function computeRemainingOfferMs(
  payload: { remainingMs?: number; expiresAt?: number; serverTimeMs?: number; ttlMs?: number },
  fallbackTtlMs = REMATCH_OFFER_TTL_MS,
): number {
  if (typeof payload.remainingMs === 'number' && Number.isFinite(payload.remainingMs)) {
    return Math.max(0, Math.round(payload.remainingMs))
  }
  if (
    typeof payload.expiresAt === 'number' &&
    Number.isFinite(payload.expiresAt) &&
    typeof payload.serverTimeMs === 'number' &&
    Number.isFinite(payload.serverTimeMs)
  ) {
    return Math.max(0, Math.round(payload.expiresAt - payload.serverTimeMs))
  }
  if (typeof payload.ttlMs === 'number' && Number.isFinite(payload.ttlMs)) {
    return Math.max(0, Math.round(payload.ttlMs))
  }
  return Math.max(0, Math.round(fallbackTtlMs))
}

export function formatRematchSeconds(remainingMs: number): number {
  return Math.max(0, Math.ceil(remainingMs / 1000))
}

export function getNextSeatLabelKey(gameId: string, seat?: TurnMatchSeat): string | null {
  if (!seat) return null
  if (gameId === 'blitz-chess') {
    return seat === 'p1' ? 'rematch.sideWhite' : 'rematch.sideBlack'
  }
  if (gameId === 'connect-4') {
    return seat === 'p1' ? 'rematch.sideRed' : 'rematch.sideGold'
  }
  if (gameId === 'checkers') {
    return seat === 'p1' ? 'rematch.sideRed' : 'rematch.sideBlack'
  }
  if (gameId === PENALTY_CLASH_GAME_ID) {
    return seat === 'p1' ? 'rematch.sideKickFirst' : 'rematch.sideKeepFirst'
  }
  return null
}

export function isPvpRevealGame(gameId: string): boolean {
  return (
    TURN_BASED_PVP_SET.has(gameId) ||
    gameId === LEXIDUEL_GAME_ID ||
    gameId === PEAKGUESS_GAME_ID ||
    gameId === PENALTY_CLASH_GAME_ID ||
    gameId === MEMORY_HEIST_GAME_ID
  )
}

export function shouldHoldFinalReveal(params: {
  prevPhaseKind: string
  gameId: string
  resolution: Pick<MatchResolvedPayload, 'outcome' | 'abortCode'>
}): boolean {
  return (
    params.prevPhaseKind === 'playing' &&
    isPvpRevealGame(params.gameId) &&
    params.resolution.outcome !== 'void' &&
    !params.resolution.abortCode
  )
}

function isStaleMatchEvent(payloadMatchId: string | undefined, currentMatchId: string | null): boolean {
  return Boolean(payloadMatchId && currentMatchId && payloadMatchId !== currentMatchId)
}

export function reduceRematchState(
  prev: RematchState,
  event: RematchReducerEvent,
  ctx: RematchReducerContext,
): RematchState {
  switch (event.type) {
    case 'matched':
    case 'rematch:started':
      return { kind: 'idle' }

    case 'matchResolved': {
      const { payload } = event
      if (payload.canRematch) {
        return {
          kind: 'idle',
          yourNextSeat: payload.rematchMeta?.yourNextSeat,
          stake: payload.rematchMeta?.stake,
          currency: payload.rematchMeta?.currency,
        }
      }
      const fallbackReason =
        payload.outcome === 'void'
          ? (event.unavailableReason ?? ctx.cancelledLabel ?? 'Match Cancelled')
          : (event.unavailableReason ?? 'Opponent left.')
      return {
        kind: 'unavailable',
        code: payload.outcome === 'void' ? 'NOT_ELIGIBLE' : 'OPPONENT_LEFT',
        reason: fallbackReason,
      }
    }

    case 'local:waiting': {
      if (isStaleMatchEvent(event.matchId, ctx.currentMatchId)) return prev
      const ttlMs = event.ttlMs && event.ttlMs > 0 ? event.ttlMs : REMATCH_OFFER_TTL_MS
      return {
        kind: 'waiting',
        expiresAtMs: ctx.nowMs + ttlMs,
        ttlMs,
        yourNextSeat: ctx.meta?.yourNextSeat,
        stake: ctx.meta?.stake,
        currency: ctx.meta?.currency,
      }
    }

    case 'local:declined': {
      if (isStaleMatchEvent(event.matchId, ctx.currentMatchId)) return prev
      return { kind: 'declined', reason: event.reason }
    }

    case 'local:canceled': {
      if (isStaleMatchEvent(event.matchId, ctx.currentMatchId)) return prev
      return {
        kind: 'canceled',
        reason: event.reason,
        selfCanceled: true,
        canOfferAgain: false,
        yourNextSeat: ctx.meta?.yourNextSeat,
        stake: ctx.meta?.stake,
        currency: ctx.meta?.currency,
      }
    }

    case 'rematch:waiting': {
      const { payload } = event
      if (isStaleMatchEvent(payload.matchId, ctx.currentMatchId)) return prev
      const ttlMs = payload.ttlMs && payload.ttlMs > 0 ? payload.ttlMs : REMATCH_OFFER_TTL_MS
      const remainingMs = computeRemainingOfferMs(payload, ttlMs)
      return {
        kind: 'waiting',
        offerId: payload.offerId,
        toUsername: payload.toUsername,
        expiresAtMs: ctx.nowMs + remainingMs,
        ttlMs,
        yourNextSeat: payload.yourNextSeat ?? ctx.meta?.yourNextSeat,
        stake: payload.stake ?? ctx.meta?.stake,
        currency: payload.currency ?? ctx.meta?.currency,
      }
    }

    case 'rematch:offered': {
      const { payload } = event
      if (isStaleMatchEvent(payload.matchId, ctx.currentMatchId)) return prev
      const ttlMs = payload.ttlMs && payload.ttlMs > 0 ? payload.ttlMs : REMATCH_OFFER_TTL_MS
      const remainingMs = computeRemainingOfferMs(payload, ttlMs)
      return {
        kind: 'offered',
        offerId: payload.offerId,
        fromUserId: payload.fromUserId,
        fromUsername: payload.fromUsername,
        expiresAtMs: ctx.nowMs + remainingMs,
        ttlMs,
        yourNextSeat: payload.yourNextSeat ?? ctx.meta?.yourNextSeat,
        stake: payload.stake ?? ctx.meta?.stake,
        currency: payload.currency ?? ctx.meta?.currency,
      }
    }

    case 'rematch:declined': {
      if (isStaleMatchEvent(event.payload.matchId, ctx.currentMatchId)) return prev
      return {
        kind: 'declined',
        reason: event.payload.reason,
      }
    }

    case 'rematch:expired': {
      if (isStaleMatchEvent(event.payload.matchId, ctx.currentMatchId)) return prev
      return {
        kind: 'expired',
        reason: event.payload.reason,
      }
    }

    case 'rematch:canceled': {
      if (isStaleMatchEvent(event.payload.matchId, ctx.currentMatchId)) return prev
      if (prev.kind === 'canceled' && prev.selfCanceled) {
        return prev
      }
      const selfCanceled = prev.kind === 'waiting'
      const canOfferAgain = !selfCanceled && !ctx.hasOffered
      return {
        kind: 'canceled',
        reason: event.payload.reason,
        selfCanceled,
        canOfferAgain,
        yourNextSeat: ctx.meta?.yourNextSeat,
        stake: ctx.meta?.stake,
        currency: ctx.meta?.currency,
      }
    }

    case 'rematch:unavailable': {
      if (isStaleMatchEvent(event.payload.matchId, ctx.currentMatchId)) return prev
      // Do not clobber an active outgoing wait state on a duplicate-click anti-spam rejection.
      if (event.payload.code === 'ALREADY_OFFERED' && prev.kind === 'waiting') {
        return prev
      }
      return {
        kind: 'unavailable',
        code: event.payload.code,
        reason: event.payload.reason,
      }
    }
  }
}
