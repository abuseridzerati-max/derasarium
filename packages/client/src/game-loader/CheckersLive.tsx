import { useEffect, useState } from 'react'
import type { TurnBasedPvpMatchProps } from './TurnBasedPvpMatch'
import { CheckersTable } from './CheckersTable'
import './chess-match.css'

export function CheckersLive({ match, state, ended, locked, onSync, onResign, onSendMove, error }: TurnBasedPvpMatchProps) {
  const id = match.matchId
  const result = ended?.matchId === id ? ended : null
  const frame = result?.finalState ?? (state?.matchId === id ? state : null)
  const [confirm, setConfirm] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const finished = Boolean(frame?.ended || result || locked)
  useEffect(() => {
    if (finished) return
    const sync = () => { if (!document.hidden) onSync(id) }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [id, onSync, finished])
  useEffect(() => {
    setElapsed(0)
    if (!frame || finished) return
    const start = performance.now() + (frame.checkers?.graceMs ?? 0)
    const tick = window.setInterval(() => setElapsed(Math.max(0, performance.now() - start)), 100)
    return () => window.clearInterval(tick)
  }, [frame, finished])
  const rules = frame?.checkers
  if (!frame || !rules) return <div className="ch-live" role="status">Connecting to the board…</div>
  const chain = frame.boardState.chainFromIdx as number | null
  const turn = frame.activeTurn === frame.yourSeat
  const draw = (action: string) => onSendMove(id, { ply: rules.revision, draw: action })
  return <div className="ch-live">
    <CheckersTable board={frame.boardState.board as number[]} paths={rules.paths}
      active={frame.activeTurn === 'p1' ? 1 : 2} chain={chain} side={frame.yourSeat === 'p1' ? 1 : 2}
      red={frame.p1Username} black={frame.p2Username}
      redMs={Math.max(0, frame.p1ClockMs - (frame.activeTurn === 'p1' ? elapsed : 0))}
      blackMs={Math.max(0, frame.p2ClockMs - (frame.activeTurn === 'p2' ? elapsed : 0))}
      timeControl={(rules.tournament ? 'Tournament · ' : '') + rules.initialMs / 60000 + '+' + rules.incrementMs / 1000}
      premoves finished={finished} disabled={finished}
      status={rules.detail || result?.reason || (turn && rules.drawOffer ? 'Draw offered' : undefined)}
      onMove={(from, to) => { if (turn && !finished) onSendMove(id, { from, to, ply: rules.revision }) }}>
      {!finished && <div className="ch-controls">
        {error?.matchId === id && <span role="alert">{error.message}</span>}
        {confirm ? <div>
          <button onClick={() => onResign(id)}>Confirm resignation</button>
          <button onClick={() => setConfirm(false)}>Cancel</button>
        </div> : <div>
          {rules.drawOffer && turn ? <>
            <button onClick={() => draw('accept')}>Accept draw</button>
            <button onClick={() => draw('decline')}>Decline</button>
          </> : rules.drawOffer ? <span>Draw offered</span> :
            !turn && chain === null && frame.turnNumber > 0 && !rules.offeredThisTurn && <button onClick={() => draw('offer')}>Offer draw</button>}
          <button onClick={() => setConfirm(true)}>Resign</button>
        </div>}
      </div>}
    </CheckersTable>
  </div>
}
