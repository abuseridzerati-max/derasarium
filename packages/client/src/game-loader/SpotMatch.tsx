import { useEffect, useRef, useState } from 'react'
import {
  type MatchedPayload, type SpotEndedPayload, type SpotErrorPayload, type SpotForfeitPayload,
  type SpotReadyPayload, type SpotStatePayload, type SpotTapPayload,
} from '@derasarium/shared'
import { SpotBoard, SpotWaiting } from './SpotBoard'

type SpotMatchProps = {
  match: Pick<MatchedPayload, 'matchId'>
  state: SpotStatePayload | null
  ended: SpotEndedPayload | null
  error: SpotErrorPayload | null
  errorNonce: number
  connected: boolean
  locked?: boolean
  onTap: (payload: SpotTapPayload) => void
  onForfeit: (payload: SpotForfeitPayload) => void
  onSync: (matchId: string) => void
  onReady: (payload: SpotReadyPayload) => void
}

export function SpotMatch(props: SpotMatchProps) {
  return <LiveSpotMatch key={props.match.matchId} {...props} />
}

function LiveSpotMatch({
  match, state, ended, error, errorNonce, connected, locked = false, onTap, onForfeit, onSync, onReady,
}: SpotMatchProps) {
  const matchId = match.matchId
  const finalState = ended?.matchId === matchId ? ended.finalState : null
  const boardState = finalState ?? (state?.matchId === matchId ? state : null)
  const hasState = Boolean(boardState)
  const currentError = error?.matchId === matchId ? error.message : null
  const [errorVisible, setErrorVisible] = useState(false)
  const [confirmForfeit, setConfirmForfeit] = useState(false)
  const onSyncRef = useRef(onSync)

  useEffect(() => {
    onSyncRef.current = onSync
  }, [onSync])

  useEffect(() => {
    if (!connected || locked || finalState) return
    const sync = () => onSyncRef.current(matchId)
    sync()
    document.addEventListener('visibilitychange', syncWhenVisible)
    const timer = !hasState ? window.setInterval(sync, 2_000) : undefined
    function syncWhenVisible() {
      if (!document.hidden) sync()
    }
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', syncWhenVisible)
    }
  }, [connected, locked, matchId, hasState, finalState])

  useEffect(() => {
    setErrorVisible(Boolean(currentError))
    if (!currentError) return
    const timer = window.setTimeout(() => setErrorVisible(false), 3_000)
    return () => window.clearTimeout(timer)
  }, [currentError, errorNonce])

  useEffect(() => {
    if (!connected || locked || finalState) setConfirmForfeit(false)
  }, [connected, locked, finalState])

  useEffect(() => {
    if (!confirmForfeit) return
    const timer = window.setTimeout(() => setConfirmForfeit(false), 4_000)
    return () => window.clearTimeout(timer)
  }, [confirmForfeit])

  if (!boardState) {
    return <SpotWaiting message={connected ? currentError ?? 'Syncing the picture pair…' : 'Reconnecting to the match…'} />
  }

  const enabled = connected && !locked && !finalState
  const notice = !connected && !finalState ? 'Reconnecting to the match…' : errorVisible ? currentError : null

  return (
    <SpotBoard
      state={boardState}
      enabled={enabled}
      notice={notice}
      onTap={onTap}
      onReady={onReady}
      controls={enabled && boardState.phase !== 'ended' && (
        <button
          type="button"
          className="ac-btn ac-btn--ghost ac-btn--sm"
          onClick={() => {
            if (confirmForfeit) {
              setConfirmForfeit(false)
              onForfeit({ matchId })
            } else {
              setConfirmForfeit(true)
            }
          }}
        >
          {confirmForfeit ? 'Confirm forfeit' : 'Forfeit'}
        </button>
      )}
    />
  )
}
