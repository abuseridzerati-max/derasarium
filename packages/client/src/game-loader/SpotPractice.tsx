import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SPOT_GAME_ID,
  type SpotEndedPayload, type SpotReadyPayload, type SpotStatePayload, type SpotSyncPayload, type SpotTapPayload,
} from '@derasarium/shared'
import { useProgressReceipt } from '../components/ProgressActivity'
import { trackActivity } from '../lib/activity'
import { apiFetch, ApiError } from '../lib/api'
import { SpotBoard, SpotWaiting } from './SpotBoard'
import { SpotPracticeReport } from './SpotReport'
import { usePracticeActivity } from './usePracticeActivity'

type SpotPracticeProps = {
  onExit: () => void
  onPlayWithFriend?: () => void
}

type PracticeResponse = { state: SpotStatePayload; ended?: SpotEndedPayload; error?: string }
type PracticeInput =
  | { action: 'ready'; payload: SpotReadyPayload }
  | { action: 'tap'; payload: SpotTapPayload }
  | { action: 'sync'; payload: SpotSyncPayload }

function practiceRequest(action: 'start' | PracticeInput['action'], payload: object, signal: AbortSignal) {
  return apiFetch<PracticeResponse>(`/api/spot-the-difference/practice/${action}`, {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  })
}

export function SpotPractice({ onExit, onPlayWithFriend }: SpotPracticeProps) {
  const { t } = useTranslation()
  const { start, end } = usePracticeActivity(SPOT_GAME_ID)
  const [session, setSession] = useState<PracticeResponse | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string } | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const latestResponse = useRef({ serverTimeMs: 0, sequence: 0 })
  const requestSequence = useRef(0)
  const busy = useRef<{ ready?: string; sync?: string }>({})
  const state = session?.state
  const ended = session?.ended
  const progress = useProgressReceipt(SPOT_GAME_ID, ended?.matchId)

  const startSession = useCallback(async () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    latestResponse.current = { serverTimeMs: 0, sequence: 0 }
    requestSequence.current = 0
    busy.current = {}
    end(false)
    setSession(null)
    setLoadError(null)
    setNotice(null)
    try {
      const response = await practiceRequest('start', {}, controller.signal)
      if (controller.signal.aborted) return
      latestResponse.current.serverTimeMs = response.state.serverTimeMs
      setSession(response)
      start()
    } catch (error) {
      if (controller.signal.aborted) return
      trackActivity('load_failure', SPOT_GAME_ID)
      setLoadError(error instanceof ApiError ? error.message : 'Could not start practice.')
    }
  }, [end, start])

  const updateSession = useCallback(async ({ action, payload }: PracticeInput) => {
    const controller = controllerRef.current
    if (!controller || controller.signal.aborted) return
    const current = busy.current
    const key = 'roundId' in payload ? payload.roundId : payload.matchId
    if (action !== 'tap') {
      if (current[action] === key) return
      current[action] = key
    }
    const sequence = ++requestSequence.current
    try {
      const response = await practiceRequest(action, payload, controller.signal)
      if (controller.signal.aborted || response.state.matchId !== payload.matchId) return
      const prev = latestResponse.current
      const serverTimeMs = response.state.serverTimeMs
      if (serverTimeMs < prev.serverTimeMs || (serverTimeMs === prev.serverTimeMs && sequence < prev.sequence)) return
      latestResponse.current = { serverTimeMs, sequence }
      setSession(response)
      setNotice(response.error ? { text: response.error } : null)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof ApiError && error.status === 404) {
        controller.abort()
        end(false)
        setLoadError(error.message)
      } else if (sequence >= latestResponse.current.sequence) {
        setNotice({ text: 'Connection interrupted. Try again.' })
      }
    } finally {
      if (action !== 'tap' && current[action] === key) delete current[action]
    }
  }, [end])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void startSession()
    })
    return () => {
      cancelled = true
      controllerRef.current?.abort()
    }
  }, [startSession])

  useEffect(() => {
    if (ended) end(true)
  }, [ended, end])

  useEffect(() => {
    if (!state || ended || loadError) return
    const { matchId, phase, remainingMs } = state
    const sync = () => updateSession({ action: 'sync', payload: { matchId } })
    let timer: number | undefined
    let active = true
    const deadline = async () => {
      await sync()
      if (active) timer = window.setTimeout(() => void deadline(), 1_000)
    }
    const onVisible = () => {
      if (!document.hidden) void sync()
    }
    if (phase === 'playing' || phase === 'reveal') {
      timer = window.setTimeout(() => void deadline(), remainingMs + 80)
    }
    window.addEventListener('online', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.removeEventListener('online', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [state, ended, loadError, updateSession])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 3_000)
    return () => window.clearTimeout(timer)
  }, [notice])

  if (loadError || !state) {
    return (
      <SpotWaiting message={loadError ?? 'Preparing your practice run…'}>
        <div className="spot-actions">
          {loadError && <button type="button" className="ac-btn ac-btn--primary" onClick={() => void startSession()}>Retry</button>}
          <button type="button" className="ac-btn ac-btn--ghost" onClick={onExit}>Back</button>
        </div>
      </SpotWaiting>
    )
  }

  if (ended) {
    return (
      <div className="spot-shell">
        <div className="spot-result-content">
          {progress}
          <SpotPracticeReport ended={ended} />
          <div className="spot-actions">
            <button type="button" className="ac-btn ac-btn--primary" onClick={() => void startSession()}>Play again</button>
            {onPlayWithFriend && (
              <button type="button" className="ac-btn ac-btn--secondary" onClick={onPlayWithFriend}>
                {t('gameHub.playWithFriendCta', { defaultValue: 'Play with a Friend (Invite Link)' })}
              </button>
            )}
            <button type="button" className="ac-btn ac-btn--ghost" onClick={onExit}>Back</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <SpotBoard
      state={state}
      enabled
      practice
      notice={notice?.text}
      onReady={payload => void updateSession({ action: 'ready', payload })}
      onTap={payload => void updateSession({ action: 'tap', payload })}
    />
  )
}
