import { useEffect, useState } from 'react'
import type { TurnBasedPvpMatchProps } from './TurnBasedPvpMatch'
import { ChessTable } from './ChessTable'
import './chess-match.css'

export function ChessLive({ match, state, ended, locked, onSync, onResign, onSendMove, error }: TurnBasedPvpMatchProps) {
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
    const start = performance.now() + (frame.chess?.graceMs ?? 0)
    const tick = window.setInterval(() => setElapsed(Math.max(0, performance.now() - start)), 100)
    return () => window.clearInterval(tick)
  }, [frame, finished])
  const rules = frame?.chess
  if (!frame || !rules) return <div className="ch-live" role="status">Connecting to the board…</div>
  const turn = frame.activeTurn === frame.yourSeat
  const draw = (action: string) => onSendMove(id, { ply: frame.turnNumber, draw: action })
  return <div className="ch-live">
    <ChessTable fen={String(frame.boardState.fen)} moves={rules.moves} side={frame.yourSeat === 'p1' ? 'w' : 'b'}
      white={frame.p1Username} black={frame.p2Username}
      whiteMs={Math.max(0, frame.p1ClockMs - (frame.activeTurn === 'p1' ? elapsed : 0))}
      blackMs={Math.max(0, frame.p2ClockMs - (frame.activeTurn === 'p2' ? elapsed : 0))}
      timeControl={(rules.tournament ? 'Tournament · ' : '') + rules.initialMs / 60000 + '+' + rules.incrementMs / 1000}
      premoves finished={finished} disabled={finished}
      status={result?.reason || (turn && rules.drawOffer ? 'Draw offered' : undefined)}
      onMove={move => { if (turn && !finished) onSendMove(id, { ...move, ply: frame.turnNumber }) }}>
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
            !turn && frame.turnNumber > 0 && !rules.offeredThisTurn && <button onClick={() => draw('offer')}>Offer draw</button>}
          <button onClick={() => setConfirm(true)}>Resign</button>
        </div>}
      </div>}
    </ChessTable>
  </div>
}
