import { useEffect, useRef, useState } from 'react'
import type {
  PenaltyClashStatePayload,
  PenaltyClashEndedPayload,
  PenaltyClashErrorPayload,
} from '@derasarium/shared'
import './penalty.css'
type Props = {
  match: { matchId: string }
  state: PenaltyClashStatePayload | null
  ended: PenaltyClashEndedPayload | null
  error: PenaltyClashErrorPayload | null
  locked?: boolean
  onStance: (id: string, i: number, x: number) => void
  onShoot: (id: string, i: number, x: number, y: number, action: 'charge' | 'release' | 'strike') => void
  onDive: (id: string, i: number, x: number, y: number) => void
  onSkipReplay: (id: string, i: number) => void
  onForfeit: (id: string) => void
  onSync: (id: string) => void
}
export function PenaltyClashMatch(props: Props) {
  const host = useRef<HTMLDivElement>(null),
    latest = useRef(props)
  latest.current = props
  const id = props.match.matchId
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let stop = false,
      frame = 0,
      dispose: (() => void) | undefined
    latest.current.onSync(id)
    void import('@derasarium/games/penalty-clash')
      .then(async (mod) => {
        const arena = await mod.loadArena()
        if (stop || !host.current) return
        let shown: PenaltyClashStatePayload | undefined
        const view = arena(
          host.current,
          (action, x, y) => {
            const p = latest.current,
              s = p.state
            if (!s || p.locked || p.ended || s.matchId !== id || shown?.kickIndex !== s.kickIndex) return
            if (action === 'stance') p.onStance(id, s.kickIndex, x)
            else if (action === 'dive') p.onDive(id, s.kickIndex, x, y)
            else if (action === 'skip') p.onSkipReplay(id, s.kickIndex)
            else p.onShoot(id, s.kickIndex, x, y, action)
          },
          undefined,
          undefined,
          () => latest.current.onForfeit(id),
        )
        dispose = view.destroy
        function render() {
          if (stop) return
          const p = latest.current
          if (p.state?.matchId === id) {
            shown = p.state
            view.draw(shown, !!p.locked || !!p.ended)
          }
          frame = requestAnimationFrame(render)
        }
        render()
      })
      .catch(() => {
        if (!stop) setFailed(true)
      })
    return () => {
      stop = true
      cancelAnimationFrame(frame)
      dispose?.()
    }
  }, [id])
  return (
    <div
      className="ac-game-surface"
      style={{ position: 'relative', height: '100%', width: '100%', minHeight: 0 }}
      ref={host}
    >
      {failed ? (
        <p role="alert">Stadium unavailable. Refresh to reconnect.</p>
      ) : !props.state ? (
        <p>Connecting to the stadium…</p>
      ) : null}
      {props.error && (
        <div className="pc-error" role="alert">
          {props.error.message}
        </div>
      )}
    </div>
  )
}
