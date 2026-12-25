import { getGameTitle, type CompetitionTemplate, type CompetitionStatus, type PlayerTournamentView } from '@derasarium/shared'

export type PlayerCompetition = {
  tournament?:PlayerTournamentView;
  privateTournament?: { inviteCode: string; title: string; hostUsername: string; expiresAt: string };
  id: string; templateId: string; gameId: string; format: CompetitionTemplate['format'];
  participantCapacity: number; currentParticipants: number; currency: CompetitionTemplate['currency'];
  entryFeeMinor: number; status: CompetitionStatus; winnerUserId?: string | null;
  rulesVersion: string; skillAssessmentVersion: string; jurisdiction: string; createdAt: string;
  prizes: Array<{ placement: number; amountMinor: number; currency: CompetitionTemplate['currency'] }>;
  resultKind?: string | null;
  participants: Array<{ userId: string; score?: number | string | null; prizeWonMinor: number; status: string; entryReturned?: boolean }>;
}
export type CatalogRoom = Pick<PlayerCompetition, 'id'|'templateId'|'currentParticipants'|'participantCapacity'|'status'|'entryFeeMinor'|'currency'|'prizes'> & {viewerJoined?:boolean}
export type PublicStatus = 'open'|'full'|'starting'|'live'|'finished'|'canceled'|'voided'|'unavailable'
export function publicCompetitionStatus(status: string, joined = 0, capacity = 2): PublicStatus {
  switch (status) {
    case 'PENDING_ENTRANTS': return joined >= capacity ? 'full' : 'open'
    case 'LOCKED': return 'starting'
    case 'ACTIVE': return 'live'
    case 'VERIFYING': case 'SETTLED': return 'finished'
    case 'CANCELLED': return 'canceled'
    case 'VOIDED': return 'voided'
    default: return 'unavailable'
  }
}
export function competitionAction(status: string, participant: boolean, joined = 0, capacity = 2) {
  const publicStatus = publicCompetitionStatus(status, joined, capacity)
  if (participant) {
    if (publicStatus === 'open' || publicStatus === 'full') return 'view' as const
    if (publicStatus === 'starting') return 'getReady' as const
    if (publicStatus === 'live') return 'returnToGame' as const
    return 'viewResult' as const
  }
  return publicStatus === 'open' ? 'join' as const : 'unavailable' as const
}
export function joinBlockReason({ signedIn, balanceMinor, entryMinor, status, joined, capacity, participant = false, sandbox = true }:
  {signedIn:boolean;balanceMinor:number;entryMinor:number;status:string;joined:number;capacity:number;participant?:boolean;sandbox?:boolean}) {
  if (!sandbox) return 'unavailable'
  if (participant) return 'alreadyJoined'
  if (publicCompetitionStatus(status, joined, capacity) !== 'open') return 'unavailable'
  if (!signedIn) return 'signIn'
  if (balanceMinor < entryMinor) return 'insufficient'
  return null
}
export function competitionErrorKey(code: string): string {
  if (code === 'INVITE_INVALID') return 'inviteInvalid'
  if (code === 'INVITE_EXPIRED') return 'inviteExpired'
  if (code === 'INVITE_NOT_FOUND') return 'inviteNotFound'
  if (code === 'PRIVATE_TOURNAMENT_LIMIT_REACHED') return 'privateLimit'
  if (code === 'CURRENCY_COINS_ONLY') return 'coinsOnly'
  if (['QUALIFICATION_REQUIRED','QUALIFICATION_INVALIDATED'].includes(code)) return 'qualify'
  if (['CYCLE_CLOSED','CYCLE_FULL','TICKET_ALREADY_USED'].includes(code)) return 'cycleClosed'
  if (['INSUFFICIENT_FUNDS','INSUFFICIENT_BALANCE'].includes(code)) return 'insufficient'
  if (['DUPLICATE_USER_IN_INSTANCE','ALREADY_JOINED'].includes(code)) return 'alreadyJoined'
  if (['GUEST_NOT_ALLOWED','AUTH_REQUIRED'].includes(code)) return 'signIn'
  if (['IDENTITY_UNVERIFIED','IDENTITY_VERIFICATION_REQUIRED'].includes(code)) return 'identity'
  if (['LIMIT_EXCEEDED','ENTRY_LIMIT_EXCEEDED'].includes(code)) return 'limit'
  if (['JURISDICTION_UNAPPROVED','RISK_REVIEW_REQUIRED','ACCOUNT_INACTIVE'].includes(code)) return 'account'
  if (code === 'RATE_LIMITED') return 'retryLater'
  if (code === 'CANCEL_REJECTED') return 'cannotLeave'
  return 'unavailable'
}

const CRITICAL_COMPETITION_STATUSES = new Set([
  'connectionDelayed',
  'reconnecting',
  'connectionError',
  'recovering',
  'otherWindow',
  'waitingRetry',
])

export function isCriticalCompetitionStatus(status: string): boolean {
  return CRITICAL_COMPETITION_STATUSES.has(status)
}

export function resolveCompetitionErrorReason(
  reason: string,
  currency?: CompetitionTemplate['currency'],
): string {
  if (currency === 'COINS') {
    if (reason === 'signIn') return 'signInCoins'
    if (reason === 'insufficient') return 'insufficientCoins'
  }
  return reason
}
export function moneyLabel(minor: number, currency = 'GEL') {
  if (currency === 'COINS') return `${minor} COINS`
  return `${(minor / 100).toFixed(2)} ${currency}`
}
export function moneyLabelForDisplay(minor: number, currency = 'GEL'): string {
  if (currency === 'COINS') {
    return `${minor.toLocaleString()} ${minor === 1 ? 'Coin' : 'Coins'}`
  }
  return moneyLabel(minor, currency)
}

export function catalogPresentation(template: CompetitionTemplate, room?: CatalogRoom) {
  // Existing open rooms own snapshotted terms; never derive a prize from entry fees.
  const terms = room ?? template
  const joined = room?.currentParticipants ?? 0
  const capacity = terms.participantCapacity
  const prizeMinor = terms.prizes?.find(p => p.placement === 1)?.amountMinor ?? 0
  return { gameName:getGameTitle(template.gameId), entryMinor:terms.entryFeeMinor, prizeMinor,
    currency:terms.currency, joined, capacity, status:room?.status ?? 'PENDING_ENTRANTS',
    isFree:terms.entryFeeMinor === 0, isPromo:terms.entryFeeMinor > 0 && /promo/i.test(template.title) }
}
export function templateForInstance(instance: PlayerCompetition): CompetitionTemplate {
  return { ...instance, tournament:undefined, id:instance.templateId, title:getGameTitle(instance.gameId), enabled:true,
    updatedAt:instance.createdAt, prizes:instance.prizes.map((p,i)=>({...p,id:`display_${i}`,templateId:instance.templateId})) }
}
export function competitionResult(instance: PlayerCompetition | null, userId?: string) {
  if (!instance || !userId) return {kind:'pending' as const}
  const you=instance.participants.find(p=>p.userId===userId)
  if (!you) return {kind:'pending' as const}
  const opponent=instance.participants.find(p=>p.userId!==userId)
  const scores=instance.tournament?{yourScore:instance.tournament.yourScore,opponentScore:instance.tournament.opponentScore}:{yourScore:you.score,opponentScore:opponent?.score}
  if (instance.status === 'VOIDED' || instance.status === 'CANCELLED')
    return {kind:instance.resultKind==='DRAW'?'draw' as const:instance.status==='VOIDED'?'void' as const:you.entryReturned?'refund' as const:'canceled' as const,
      returnedMinor:you.entryReturned ? instance.entryFeeMinor : undefined,
      ...scores, currency:instance.currency}
  if(instance.tournament?.playerState==='ELIMINATED')return {kind:'loss' as const,...scores,prizeMinor:0,currency:instance.currency}
  if (instance.status !== 'SETTLED' || !instance.winnerUserId) return {kind:'pending' as const}
  return {kind:instance.winnerUserId===userId?'win' as const:'loss' as const,
    ...scores,prizeMinor:you.prizeWonMinor,currency:instance.currency}
}
