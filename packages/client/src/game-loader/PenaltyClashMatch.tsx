import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PENALTY_CLASH_KEEPER_STANCE_MAX,
  VIRTUAL_VIEWPORT,
  type MatchedPayload,
  type PenaltyClashEndedPayload,
  type PenaltyClashErrorPayload,
  type PenaltyClashStatePayload,
} from '@derasarium/shared'
import { PenaltyClashEngine } from '@derasarium/games/penalty-clash/engine'
import { clamp, clientPointToGoalNormalized } from '@derasarium/games/penalty-clash/constants'

type PenaltyClashMatchProps = {
  match: Pick<MatchedPayload, 'matchId'>
  state: PenaltyClashStatePayload | null
  ended: PenaltyClashEndedPayload | null
  error: PenaltyClashErrorPayload | null
  locked?: boolean
  onStance: (matchId: string, kickIndex: number, keeperX: number) => void
  onShoot: (matchId: string, kickIndex: number, aimX: number, aimY: number, power: number, timingOffset: number) => void
  onDive: (matchId: string, kickIndex: number, diveX: number, diveY: number) => void
  onSkipReplay: (matchId: string, kickIndex: number) => void
  onForfeit: (matchId: string) => void
  onSync: (matchId: string) => void
}

const DIVE_KEY_PRESETS: Readonly<Record<string, { x: number; y: number }>> = {
  KeyQ: { x: -0.82, y: 0.82 },
  KeyE: { x: 0.82, y: 0.82 },
  KeyA: { x: -0.82, y: 0.45 },
  KeyD: { x: 0.82, y: 0.45 },
  KeyZ: { x: -0.82, y: 0.14 },
  KeyC: { x: 0.82, y: 0.14 },
  KeyW: { x: 0, y: 0.82 },
  KeyS: { x: 0, y: 0.2 },
}

export function PenaltyClashMatch({
  match,
  state,
  ended,
  error,
  locked = false,
  onStance,
  onShoot,
  onDive,
  onSkipReplay,
  onForfeit,
  onSync,
}: PenaltyClashMatchProps) {
  const { t } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<PenaltyClashEngine | null>(null)
  const stateRef = useRef<PenaltyClashStatePayload | null>(state)
  stateRef.current = state
  const lockedRef = useRef(locked)
  lockedRef.current = locked

  const [confirmForfeit, setConfirmForfeit] = useState(false)
  const [localReplayActive, setLocalReplayActive] = useState(false)
  const localReplayTimerRef = useRef<number | null>(null)

  // Local shooter aim/power/timing state for active aiming phase
  const aimRef = useRef({
    kickIndex: -1,
    aimX: 0,
    aimY: 0.48,
    power: 0,
    charging: false,
    subStage: 'aim_power' as 'aim_power' | 'timing_bar',
    timingPos: -1,
    timingDir: 1 as 1 | -1,
    submitted: false,
  })
  const keysRef = useRef({ left: false, right: false, up: false, down: false })
  const lastStanceSentRef = useRef({ at: 0, val: 0 })
  const keeperLocalXRef = useRef(0)

  const cbRef = useRef({ onStance, onShoot, onDive, onSkipReplay })
  cbRef.current = { onStance, onShoot, onDive, onSkipReplay }

  useEffect(() => {
    if (!state) {
      onSync(match.matchId)
    }
  }, [match.matchId, state, onSync])

  useEffect(() => {
    if (!confirmForfeit) return
    const timer = window.setTimeout(() => setConfirmForfeit(false), 4000)
    return () => window.clearTimeout(timer)
  }, [confirmForfeit])

  // Sync incoming authoritative server snapshot into render-only PenaltyClashEngine
  useEffect(() => {
    if (!rendererRef.current) {
      rendererRef.current = new PenaltyClashEngine(state?.seed ?? 1)
      rendererRef.current.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height)
    }
    if (!state) return

    rendererRef.current.applyPvpState(state)
    if (aimRef.current.kickIndex !== state.kickIndex) {
      aimRef.current = {
        kickIndex: state.kickIndex,
        aimX: 0,
        aimY: 0.48,
        power: 0,
        charging: false,
        subStage: 'aim_power',
        timingPos: -1,
        timingDir: 1,
        submitted: false,
      }
      keeperLocalXRef.current = state.keeperStanceX
      setLocalReplayActive(false)
    }
  }, [state])

  // 60 FPS animation + shooter power/timing bar + keeper stance loop
  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()

    const syncCanvas = () => {
      const el = canvasRef.current
      if (!el) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.round(VIRTUAL_VIEWPORT.width * dpr)
      const h = Math.round(VIRTUAL_VIEWPORT.height * dpr)
      if (el.width !== w || el.height !== h) {
        el.width = w
        el.height = h
      }
    }
    syncCanvas()
    window.addEventListener('resize', syncCanvas)

    const frame = (now: number) => {
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now
      const eng = rendererRef.current
      const st = stateRef.current

      if (eng && st) {
        eng.advancePvpVisual(dtSec)
        const isShooter = st.shooterSeat === st.yourSeat
        const isKeeper = st.keeperSeat === st.yourSeat
        const isLive = !lockedRef.current && st.phase !== 'ended'

        if (isLive && st.phase === 'aiming' && isShooter && !aimRef.current.submitted) {
          const a = aimRef.current
          if (a.subStage === 'aim_power') {
            const speed = 1.45 * dtSec
            if (keysRef.current.left) a.aimX = clamp(a.aimX - speed, -1, 1)
            if (keysRef.current.right) a.aimX = clamp(a.aimX + speed, -1, 1)
            if (keysRef.current.up) a.aimY = clamp(a.aimY + speed * 0.85, 0, 1)
            if (keysRef.current.down) a.aimY = clamp(a.aimY - speed * 0.85, 0, 1)

            if (a.charging) {
              a.power = clamp(a.power + 0.92 * dtSec, 0.08, 1)
              if (a.power >= 1) {
                a.charging = false
                a.subStage = 'timing_bar'
                a.timingPos = -1
                a.timingDir = 1
              }
            }
          } else {
            a.timingPos += a.timingDir * 2.65 * dtSec
            if (a.timingPos >= 1) {
              a.timingPos = 1
              a.timingDir = -1
            } else if (a.timingPos <= -1) {
              a.timingPos = -1
              a.timingDir = 1
            }
          }

          eng.aimX = a.aimX
          eng.aimY = a.aimY
          eng.power = a.power
          eng.powerCharging = a.charging
          eng.shootSubStage = a.subStage
          eng.timingPos = a.timingPos
        } else if (isLive && st.phase === 'aiming' && isKeeper && !st.yourDiveLocked) {
          const dir = (keysRef.current.right ? 1 : 0) - (keysRef.current.left ? 1 : 0)
          if (dir !== 0) {
            keeperLocalXRef.current = clamp(
              keeperLocalXRef.current + dir * 1.35 * dtSec,
              -PENALTY_CLASH_KEEPER_STANCE_MAX,
              PENALTY_CLASH_KEEPER_STANCE_MAX,
            )
            eng.keeperStanceX = keeperLocalXRef.current
            if (now - lastStanceSentRef.current.at > 85 && Math.abs(keeperLocalXRef.current - lastStanceSentRef.current.val) > 0.03) {
              lastStanceSentRef.current = { at: now, val: keeperLocalXRef.current }
              cbRef.current.onStance(match.matchId, st.kickIndex, keeperLocalXRef.current)
            }
          }
        }

        const ctx = canvasRef.current?.getContext('2d')
        if (ctx) {
          eng.render(ctx)
        }
      }
      rafId = requestAnimationFrame(frame)
    }

    rafId = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', syncCanvas)
      if (localReplayTimerRef.current !== null) {
        window.clearTimeout(localReplayTimerRef.current)
      }
    }
  }, [match.matchId])

  const commitShot = useCallback(() => {
    const st = stateRef.current
    if (!st || lockedRef.current || st.phase !== 'aiming' || st.shooterSeat !== st.yourSeat) return
    const a = aimRef.current
    if (a.submitted) return
    a.submitted = true
    a.charging = false
    cbRef.current.onShoot(match.matchId, st.kickIndex, a.aimX, a.aimY, Math.max(0.15, a.power), a.timingPos)
  }, [match.matchId])

  const triggerDive = useCallback((dx: number, dy: number) => {
    const st = stateRef.current
    if (!st || lockedRef.current || st.keeperSeat !== st.yourSeat || st.yourDiveLocked) return
    if (st.phase !== 'aiming' && st.phase !== 'flight') return
    if (rendererRef.current) {
      rendererRef.current.playerDiveLocked = true
      rendererRef.current.playerDiveX = dx
      rendererRef.current.playerDiveY = dy
    }
    cbRef.current.onDive(match.matchId, st.kickIndex, dx, dy)
  }, [match.matchId])

  // Keyboard bindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('button,a,input,select,textarea')) return
      const st = stateRef.current
      if (!st || lockedRef.current || st.phase === 'ended') return

      if (st.phase === 'replay' && (e.code === 'Space' || e.code === 'Enter')) {
        e.preventDefault()
        cbRef.current.onSkipReplay(match.matchId, st.kickIndex)
        return
      }

      if (st.keeperSeat === st.yourSeat && st.phase === 'flight' && !st.yourDiveLocked) {
        const preset = DIVE_KEY_PRESETS[e.code]
        if (preset) {
          e.preventDefault()
          triggerDive(preset.x, preset.y)
          return
        }
        if (e.code === 'ArrowLeft') { e.preventDefault(); triggerDive(-0.82, 0.5); return }
        if (e.code === 'ArrowRight') { e.preventDefault(); triggerDive(0.82, 0.5); return }
        if (e.code === 'ArrowUp') { e.preventDefault(); triggerDive(keeperLocalXRef.current, 0.84); return }
        if (e.code === 'ArrowDown') { e.preventDefault(); triggerDive(keeperLocalXRef.current, 0.14); return }
      }

      if (e.code === 'ArrowLeft' || e.code === 'KeyA') { e.preventDefault(); keysRef.current.left = true }
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') { e.preventDefault(); keysRef.current.right = true }
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); keysRef.current.up = true }
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') { e.preventDefault(); keysRef.current.down = true }
      else if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault()
        if (st.phase === 'aiming' && st.shooterSeat === st.yourSeat && !aimRef.current.submitted) {
          if (aimRef.current.subStage === 'timing_bar') {
            if (!e.repeat) commitShot()
          } else {
            aimRef.current.charging = true
          }
        }
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') keysRef.current.left = false
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') keysRef.current.right = false
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') keysRef.current.up = false
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') keysRef.current.down = false
      else if (e.code === 'Space' || e.code === 'Enter') {
        if (aimRef.current.charging) {
          aimRef.current.charging = false
          aimRef.current.subStage = 'timing_bar'
          aimRef.current.timingPos = -1
          aimRef.current.timingDir = 1
        }
      }
    }

    const onBlur = () => {
      keysRef.current = { left: false, right: false, up: false, down: false }
      aimRef.current.charging = false
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [match.matchId, commitShot, triggerDive])

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = stateRef.current
    if (!st || lockedRef.current || !canvasRef.current) return
    const pt = clientPointToGoalNormalized(canvasRef.current.getBoundingClientRect(), e.clientX, e.clientY)
    if (!pt) return

    if (st.phase === 'aiming' && st.shooterSeat === st.yourSeat && aimRef.current.subStage === 'aim_power' && !aimRef.current.submitted) {
      aimRef.current.aimX = pt.nx
      aimRef.current.aimY = pt.ny
    } else if (st.phase === 'aiming' && st.keeperSeat === st.yourSeat && !st.yourDiveLocked) {
      const clampedX = clamp(pt.nx, -PENALTY_CLASH_KEEPER_STANCE_MAX, PENALTY_CLASH_KEEPER_STANCE_MAX)
      keeperLocalXRef.current = clampedX
      if (rendererRef.current) rendererRef.current.keeperStanceX = clampedX
      const now = performance.now()
      if (now - lastStanceSentRef.current.at > 90 && Math.abs(clampedX - lastStanceSentRef.current.val) > 0.04) {
        lastStanceSentRef.current = { at: now, val: clampedX }
        onStance(match.matchId, st.kickIndex, clampedX)
      }
    }
  }

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = stateRef.current
    if (!st || lockedRef.current || !canvasRef.current) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()

    if (st.phase === 'replay') {
      onSkipReplay(match.matchId, st.kickIndex)
      return
    }

    const pt = clientPointToGoalNormalized(canvasRef.current.getBoundingClientRect(), e.clientX, e.clientY)
    if (st.phase === 'aiming' && st.shooterSeat === st.yourSeat && !aimRef.current.submitted) {
      if (aimRef.current.subStage === 'timing_bar') {
        commitShot()
      } else {
        if (pt) {
          aimRef.current.aimX = pt.nx
          aimRef.current.aimY = pt.ny
        }
        try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
        aimRef.current.charging = true
      }
    } else if (st.keeperSeat === st.yourSeat && (st.phase === 'flight' || st.phase === 'aiming') && !st.yourDiveLocked && pt) {
      triggerDive(pt.nx, pt.ny)
    }
  }

  const releaseCharge = () => {
    if (aimRef.current.charging) {
      aimRef.current.charging = false
      aimRef.current.subStage = 'timing_bar'
      aimRef.current.timingPos = -1
      aimRef.current.timingDir = 1
    }
  }

  const handleReplayLastLocal = () => {
    const eng = rendererRef.current
    if (!eng || !state?.lastKick || state.phase === 'flight') return
    eng.triggerReplayLast()
    setLocalReplayActive(true)
    if (localReplayTimerRef.current !== null) window.clearTimeout(localReplayTimerRef.current)
    localReplayTimerRef.current = window.setTimeout(() => {
      setLocalReplayActive(false)
      if (stateRef.current && rendererRef.current) {
        rendererRef.current.applyPvpState(stateRef.current)
      }
    }, 2400)
  }

  const isShooter = Boolean(state && state.shooterSeat === state.yourSeat)
  const isKeeper = Boolean(state && state.keeperSeat === state.yourSeat)
  const isActive = Boolean(state && !ended && state.phase !== 'ended' && !locked)

  return (
    <div className="ac-game-surface" style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: '#070a10', minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '8px 14px', borderBottom: '1px solid #222d42', background: '#0b1019', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: isShooter ? '#34d399' : '#38bdf8' }}>
            {!state
              ? t('penaltyClash.syncingMatch')
              : state.phase === 'replay'
                ? t('penaltyClash.replayBadge')
                : isShooter
                  ? t('penaltyClash.yourKick')
                  : t('penaltyClash.yourKeep')}
          </span>
          {error && (
            <span role="alert" style={{ fontSize: 12, color: '#f59e0b', fontWeight: 600 }}>
              {error.message}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {state?.phase === 'replay' && !state.replaySkippedByYou && (
            <button
              type="button"
              className="ac-btn ac-btn--ghost"
              style={{ minHeight: 36, fontSize: 13 }}
              onClick={() => onSkipReplay(match.matchId, state.kickIndex)}
            >
              {t('penaltyClash.skipReplay')}
            </button>
          )}
          {state?.lastKick && state.phase !== 'flight' && state.phase !== 'replay' && !localReplayActive && (
            <button
              type="button"
              className="ac-btn ac-btn--ghost"
              style={{ minHeight: 36, fontSize: 13 }}
              onClick={handleReplayLastLocal}
            >
              {t('penaltyClash.replayLast')}
            </button>
          )}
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
              {t(confirmForfeit ? 'penaltyClash.confirmForfeit' : 'penaltyClash.forfeitBtn')}
            </button>
          )}
        </div>
      </div>

      <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        <canvas
          ref={canvasRef}
          width={VIRTUAL_VIEWPORT.width}
          height={VIRTUAL_VIEWPORT.height}
          style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', touchAction: 'none', cursor: isActive ? 'crosshair' : 'default' }}
          onPointerMove={handleCanvasPointerMove}
          onPointerDown={handleCanvasPointerDown}
          onPointerUp={releaseCharge}
          onPointerCancel={releaseCharge}
          onLostPointerCapture={releaseCharge}
        />
      </div>

      {isActive && (
        <div className="competition-play-controls" style={{ padding: '8px 12px', borderTop: '1px solid #222d42', background: '#0b1019', display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
          {isShooter && state?.phase === 'aiming' ? (
            <>
              <button type="button" className="ac-btn ac-btn--ghost" style={{ minWidth: 56, minHeight: 44 }}
                onPointerDown={(e) => {
                  e.preventDefault()
                  try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
                  keysRef.current.left = true
                }}
                onPointerUp={() => { keysRef.current.left = false }}
                onPointerCancel={() => { keysRef.current.left = false }}
                onLostPointerCapture={() => { keysRef.current.left = false }}
                onBlur={() => { keysRef.current.left = false }}>◀</button>
              <button type="button" className="ac-btn ac-btn--ghost" style={{ minWidth: 56, minHeight: 44 }}
                onPointerDown={(e) => {
                  e.preventDefault()
                  try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
                  keysRef.current.right = true
                }}
                onPointerUp={() => { keysRef.current.right = false }}
                onPointerCancel={() => { keysRef.current.right = false }}
                onLostPointerCapture={() => { keysRef.current.right = false }}
                onBlur={() => { keysRef.current.right = false }}>▶</button>
              <button type="button" className="ac-btn ac-btn--primary" style={{ minWidth: 140, minHeight: 44, fontWeight: 700 }}
                onPointerDown={(e) => {
                  e.preventDefault()
                  if (aimRef.current.subStage === 'timing_bar') commitShot()
                  else {
                    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
                    aimRef.current.charging = true
                  }
                }}
                onPointerUp={releaseCharge}
                onPointerCancel={releaseCharge}
                onLostPointerCapture={releaseCharge}
                onBlur={releaseCharge}>
                {t('penaltyClash.shootAction')}
              </button>
            </>
          ) : isKeeper && (state?.phase === 'aiming' || state?.phase === 'flight') ? (
            <>
              <button type="button" className="ac-btn ac-btn--ghost" style={{ minWidth: 88, minHeight: 44 }} onPointerDown={(e) => { e.preventDefault(); triggerDive(-0.82, 0.82) }}>↖ {t('penaltyClash.topLeft')}</button>
              <button type="button" className="ac-btn ac-btn--ghost" style={{ minWidth: 88, minHeight: 44 }} onPointerDown={(e) => { e.preventDefault(); triggerDive(-0.82, 0.16) }}>↙ {t('penaltyClash.lowLeft')}</button>
              <button type="button" className="ac-btn ac-btn--ghost" style={{ minWidth: 74, minHeight: 44 }} onPointerDown={(e) => { e.preventDefault(); triggerDive(0, 0.55) }}>● {t('penaltyClash.center')}</button>
              <button type="button" className="ac-btn ac-btn--ghost" style={{ minWidth: 88, minHeight: 44 }} onPointerDown={(e) => { e.preventDefault(); triggerDive(0.82, 0.16) }}>↘ {t('penaltyClash.lowRight')}</button>
              <button type="button" className="ac-btn ac-btn--ghost" style={{ minWidth: 88, minHeight: 44 }} onPointerDown={(e) => { e.preventDefault(); triggerDive(0.82, 0.82) }}>↗ {t('penaltyClash.topRight')}</button>
            </>
          ) : null}
        </div>
      )}
    </div>
  )
}
