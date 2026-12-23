import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MEMORY_HEIST_OBSERVE_MS,
  VIRTUAL_VIEWPORT,
  type MatchedPayload,
  type MemoryHeistAnswerChoice,
  type MemoryHeistEndedPayload,
  type MemoryHeistErrorPayload,
  type MemoryHeistStatePayload,
} from '@derasarium/shared'
import { clientPointToHeistCoords } from '@derasarium/games/memory-heist/constants'
import { MemoryHeistEngine } from '@derasarium/games/memory-heist/engine'

type MemoryHeistMatchProps = {
  match: Pick<MatchedPayload, 'matchId'>
  state: MemoryHeistStatePayload | null
  ended: MemoryHeistEndedPayload | null
  error: MemoryHeistErrorPayload | null
  locked?: boolean
  onSubmitAnswer: (matchId: string, roundIndex: number, answer: MemoryHeistAnswerChoice) => void
  onForfeit: (matchId: string) => void
  onSync: (matchId: string) => void
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function MemoryHeistMatch({
  match,
  state,
  ended,
  error,
  locked = false,
  onSubmitAnswer,
  onForfeit,
  onSync,
}: MemoryHeistMatchProps) {
  const { t } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rendererRef = useRef<MemoryHeistEngine | null>(null)
  const stateRef = useRef<MemoryHeistStatePayload | null>(state)
  const lockedRef = useRef(locked)
  const keysRef = useRef({ left: false, right: false, up: false, down: false })
  const anchorRef = useRef({ remainingMs: MEMORY_HEIST_OBSERVE_MS, localAtMs: performance.now() })
  const [confirmForfeit, setConfirmForfeit] = useState(false)

  stateRef.current = state
  lockedRef.current = locked

  useEffect(() => {
    if (!state) {
      onSync(match.matchId)
    }
  }, [match.matchId, state, onSync])

  useEffect(() => {
    setConfirmForfeit(false)
  }, [match.matchId])

  useEffect(() => {
    if (!confirmForfeit) return
    const id = window.setTimeout(() => setConfirmForfeit(false), 4_000)
    return () => window.clearTimeout(id)
  }, [confirmForfeit])

  useEffect(() => {
    if (!state) return
    anchorRef.current = { remainingMs: state.remainingMs, localAtMs: performance.now() }
    if (!rendererRef.current) {
      rendererRef.current = new MemoryHeistEngine(1, state.totalRounds)
    }
    rendererRef.current.applyPvpState(state, state.remainingMs)
  }, [state])

  // Render loop at 60Hz (respecting prefers-reduced-motion)
  useEffect(() => {
    if (!rendererRef.current) {
      rendererRef.current = new MemoryHeistEngine(1)
    }
    let rafId = 0
    let lastTs = performance.now()
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const frame = (now: number) => {
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now
      const eng = rendererRef.current
      const st = stateRef.current
      if (eng && st) {
        if (!reducedMotion) {
          eng.advanceVisual(dtSec)
        }
        const elapsed = now - anchorRef.current.localAtMs
        const liveRemaining = Math.max(0, anchorRef.current.remainingMs - elapsed)
        eng.remainingMs = lockedRef.current || st.ended ? 0 : liveRemaining

        if (
          !lockedRef.current &&
          st.phase === 'question' &&
          st.question?.kind === 'diamond_location' &&
          !st.yourSubmitted
        ) {
          const speed = 0.55 * dtSec
          if (keysRef.current.left) eng.reticleX = clamp(eng.reticleX - speed, 0.05, 0.95)
          if (keysRef.current.right) eng.reticleX = clamp(eng.reticleX + speed, 0.05, 0.95)
          if (keysRef.current.up) eng.reticleY = clamp(eng.reticleY - speed, 0.14, 0.9)
          if (keysRef.current.down) eng.reticleY = clamp(eng.reticleY + speed, 0.14, 0.9)
        }

        const ctx = canvasRef.current?.getContext('2d')
        if (ctx) {
          eng.render(ctx)
        }
      }
      rafId = requestAnimationFrame(frame)
    }

    rafId = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(rafId)
  }, [match.matchId])

  const submitMcq = useCallback(
    (choiceIndex: number) => {
      const st = stateRef.current
      if (!st || lockedRef.current || st.ended || st.phase !== 'question' || st.yourSubmitted) return
      if (!st.question || st.question.kind === 'diamond_location') return
      onSubmitAnswer(match.matchId, st.roundIndex, { kind: 'mcq', choiceIndex })
    },
    [match.matchId, onSubmitAnswer],
  )

  const submitDiamond = useCallback(
    (x: number, y: number) => {
      const st = stateRef.current
      if (!st || lockedRef.current || st.ended || st.phase !== 'question' || st.yourSubmitted) return
      if (!st.question || st.question.kind !== 'diamond_location') return
      const cx = clamp(x, 0, 1)
      const cy = clamp(y, 0, 1)
      if (rendererRef.current) {
        rendererRef.current.reticleX = cx
        rendererRef.current.reticleY = cy
      }
      onSubmitAnswer(match.matchId, st.roundIndex, { kind: 'diamond', x: cx, y: cy })
    },
    [match.matchId, onSubmitAnswer],
  )

  // Keyboard bindings (1-4 for MCQ, Arrows/WASD + Space/Enter for Diamond pinpoint)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('button,a,input,select,textarea')) return
      const st = stateRef.current
      if (!st || lockedRef.current || st.ended || st.phase !== 'question' || st.yourSubmitted) return

      if (st.question?.kind === 'diamond_location') {
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') { e.preventDefault(); keysRef.current.left = true }
        else if (e.code === 'ArrowRight' || e.code === 'KeyD') { e.preventDefault(); keysRef.current.right = true }
        else if (e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); keysRef.current.up = true }
        else if (e.code === 'ArrowDown' || e.code === 'KeyS') { e.preventDefault(); keysRef.current.down = true }
        else if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat && rendererRef.current) {
          e.preventDefault()
          submitDiamond(rendererRef.current.reticleX, rendererRef.current.reticleY)
        }
        return
      }

      if (e.repeat) return
      if (e.code === 'Digit1' || e.code === 'Numpad1') { e.preventDefault(); submitMcq(0) }
      else if (e.code === 'Digit2' || e.code === 'Numpad2') { e.preventDefault(); submitMcq(1) }
      else if (e.code === 'Digit3' || e.code === 'Numpad3') { e.preventDefault(); submitMcq(2) }
      else if (e.code === 'Digit4' || e.code === 'Numpad4') { e.preventDefault(); submitMcq(3) }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') keysRef.current.left = false
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') keysRef.current.right = false
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') keysRef.current.up = false
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') keysRef.current.down = false
    }

    const onBlur = () => {
      keysRef.current = { left: false, right: false, up: false, down: false }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [submitMcq, submitDiamond])

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = stateRef.current
    if (!st || lockedRef.current || st.ended || st.phase !== 'question' || st.yourSubmitted) return
    if (st.question?.kind !== 'diamond_location' || !canvasRef.current || !rendererRef.current) return
    const pt = clientPointToHeistCoords(canvasRef.current.getBoundingClientRect(), e.clientX, e.clientY)
    if (pt) {
      rendererRef.current.reticleX = pt.x
      rendererRef.current.reticleY = pt.y
    }
  }

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = stateRef.current
    if (!st || lockedRef.current || st.ended || st.phase !== 'question' || st.yourSubmitted) return
    if (st.question?.kind !== 'diamond_location' || !canvasRef.current) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    const pt = clientPointToHeistCoords(canvasRef.current.getBoundingClientRect(), e.clientX, e.clientY)
    if (pt) {
      submitDiamond(pt.x, pt.y)
    }
  }

  const isActive = Boolean(state && !ended && !state.ended && !locked)
  const isP1 = state?.yourSeat === 'p1'
  const yourName = state ? (isP1 ? state.p1Username : state.p2Username) : ''
  const oppName = state ? (isP1 ? state.p2Username : state.p1Username) : ''

  return (
    <div
      className="ac-game-surface"
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: '#070a10',
        minHeight: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '8px 14px',
          borderBottom: '1px solid #233047',
          background: '#0b1019',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {!state ? (
            <span style={{ fontSize: 13, fontWeight: 700, color: '#38bdf8' }}>
              {t('memoryHeist.syncingMatch', { defaultValue: 'Syncing heist briefing with server…' })}
            </span>
          ) : (
            <>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#34d399' }}>
                {yourName}: {state.yourCorrectCount}/{state.totalRounds} ({(state.yourCorrectAnswerMs / 1000).toFixed(1)}s)
              </span>
              <span style={{ fontSize: 13, color: '#cbd5e1' }}>vs</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#fbbf24' }}>
                {oppName}: {state.opponentCorrectCount}/{state.totalRounds}
              </span>
              {state.phase === 'question' && state.opponentSubmitted && (
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: '#070a10',
                    background: '#fbbf24',
                    padding: '2px 8px',
                    borderRadius: 999,
                  }}
                >
                  {t('memoryHeist.opponentLocked', { defaultValue: 'Opponent locked in' })}
                </span>
              )}
            </>
          )}
          {error && (
            <span role="alert" style={{ fontSize: 12, color: '#f59e0b', fontWeight: 600 }}>
              {error.message}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {isActive && (
            <button
              type="button"
              className={`ac-btn ac-turn-pvp__bar-btn ${confirmForfeit ? 'competition-play__forfeit-confirm' : 'ac-btn--ghost'}`}
              style={{ minHeight: 36, fontSize: 13 }}
              onClick={() => {
                if (!confirmForfeit) {
                  setConfirmForfeit(true)
                  return
                }
                setConfirmForfeit(false)
                onForfeit(match.matchId)
              }}
            >
              {t(confirmForfeit ? 'memoryHeist.confirmForfeit' : 'memoryHeist.forfeitBtn', {
                defaultValue: confirmForfeit ? 'Confirm Forfeit?' : 'Forfeit',
              })}
            </button>
          )}
        </div>
      </div>

      <div
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <canvas
          ref={canvasRef}
          width={VIRTUAL_VIEWPORT.width}
          height={VIRTUAL_VIEWPORT.height}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
            touchAction: 'none',
            cursor:
              isActive &&
              state?.phase === 'question' &&
              state.question?.kind === 'diamond_location' &&
              !state.yourSubmitted
                ? 'crosshair'
                : 'default',
          }}
          onPointerMove={handleCanvasPointerMove}
          onPointerDown={handleCanvasPointerDown}
        />
      </div>

      <div
        className="competition-play-controls"
        style={{
          padding: '10px 14px',
          borderTop: '1px solid #233047',
          background: '#0b1019',
          display: 'flex',
          gap: 10,
          justifyContent: 'center',
          alignItems: 'center',
          flexWrap: 'wrap',
          minHeight: 68,
        }}
      >
        {state?.phase === 'question' && state.question ? (
          state.question.kind === 'diamond_location' ? (
            <button
              type="button"
              className="ac-btn ac-btn--primary"
              disabled={!isActive || state.yourSubmitted}
              style={{ minHeight: 46, minWidth: 220, fontSize: 14, fontWeight: 700 }}
              onClick={() => {
                if (rendererRef.current) {
                  submitDiamond(rendererRef.current.reticleX, rendererRef.current.reticleY)
                }
              }}
            >
              {state.yourSubmitted
                ? t('memoryHeist.pinLocked', { defaultValue: 'Pin Locked — Waiting for Opponent' })
                : t('memoryHeist.dropPinBtn', { defaultValue: 'Tap Blueprint or Confirm Pin (Enter)' })}
            </button>
          ) : (
            (state.question.options ?? []).map((opt, idx) => {
              const selected =
                state.yourLockedAnswer?.kind === 'mcq' &&
                state.yourLockedAnswer.choiceIndex === idx
              return (
                <button
                  key={`${state.roundIndex}-${idx}`}
                  type="button"
                  className={`ac-btn ${selected ? 'ac-btn--primary' : 'ac-btn--secondary'}`}
                  disabled={!isActive || state.yourSubmitted}
                  style={{
                    minHeight: 48,
                    minWidth: 164,
                    padding: '10px 16px',
                    fontSize: 14,
                    fontWeight: 700,
                  }}
                  onClick={() => submitMcq(idx)}
                >
                  {idx + 1}. {opt}
                </button>
              )
            })
          )
        ) : state?.phase === 'observe' ? (
          <span style={{ fontSize: 14, color: '#cbd5e1', fontWeight: 600 }}>
            {state.sceneVariant === 'before'
              ? t('memoryHeist.observeBefore', { defaultValue: 'Image 1 of 2 (Before) — memorize the props before Image 2 appears.' })
              : state.sceneVariant === 'after'
                ? t('memoryHeist.observeAfter', { defaultValue: 'Image 2 of 2 (After) — spot which object vanished!' })
                : t('memoryHeist.observeHint', { defaultValue: 'Study every detail — the scene disappears in 8 seconds!' })}
          </span>
        ) : state?.phase === 'reveal' && state.lastReveal ? (
          <span style={{ fontSize: 14, color: '#34d399', fontWeight: 700 }}>
            {t('memoryHeist.revealAnswer', {
              answer: state.lastReveal.correctAnswerLabel,
              defaultValue: `Answer: ${state.lastReveal.correctAnswerLabel}`,
            })}
          </span>
        ) : (
          <span style={{ fontSize: 14, color: '#cbd5e1' }}>
            {t('memoryHeist.waitingNext', { defaultValue: 'Preparing next heist round…' })}
          </span>
        )}
      </div>
    </div>
  )
}
