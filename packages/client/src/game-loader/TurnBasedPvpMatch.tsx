import { ConnectLive } from './ConnectLive'
import { CheckersLive } from './CheckersLive'
import { ChessLive } from './ChessLive'
import type { MatchedPayload, TurnMatchEndedPayload, TurnMatchErrorPayload, TurnMatchStatePayload } from '@derasarium/shared'

export type TurnBasedPvpMatchProps = {
  match: MatchedPayload
  state: TurnMatchStatePayload | null
  ended: TurnMatchEndedPayload | null
  error: TurnMatchErrorPayload | null
  locked?: boolean
  onSendMove: (matchId: string, move: Record<string, unknown>) => void
  onResign: (matchId: string) => void
  onSync: (matchId: string) => void
}

export function TurnBasedPvpMatch(props: TurnBasedPvpMatchProps) {
  if (props.match.gameId === 'connect-4') return <ConnectLive key={props.match.matchId} {...props} />
  if (props.match.gameId === 'checkers') return <CheckersLive key={props.match.matchId} {...props} />
  if (props.match.gameId === 'blitz-chess') return <ChessLive key={props.match.matchId} {...props} />
  return <p role="alert">This game requires a newer client. Refresh to continue.</p>
}
