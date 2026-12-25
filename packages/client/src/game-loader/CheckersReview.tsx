import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TurnMatchEndedPayload } from '@derasarium/shared'
import { countCheckersPieces, newCheckersPosition, stepCheckers } from '@derasarium/games/checkers/engine'
import { CheckersTable } from './CheckersTable'
import './chess-match.css'
import './checkers-review.css'

type Review = {
  paths: number[][]; red: string; black: string; winner: 1 | 2 | null; reason: string
  timeControl: string; redMs?: number | null; blackMs?: number | null; actions?: ReactNode
}

function notation(path: number[]) {
  return path.map(i => 32 - Math.floor(i / 2)).join(Math.abs(path[0] - path[1]) > 9 ? 'x' : '-')
}

function replay(paths: number[][]) {
  const p = newCheckersPosition()
  const stats = [0, 1].map(() => ({ captures: 0, crowns: 0, longest: 0, moves: 0 }))
  const snapshot = (turn: number, hop: number) => ({
    board: p.board.slice(), active: p.active, chain: p.chain, turn, hop,
  })
  const frames = [snapshot(0, 0)]
  const stops: number[] = []
  for (const [turn, path] of paths.entries()) {
    const side = stats[p.active - 1]
    for (let i = 1; i < path.length; i++) {
      const move = stepCheckers(p, path[i - 1], path[i])
      if (!move.ok) throw new Error('Invalid checkers record')
      if (move.captured) {
        side.captures++
        side.longest = Math.max(side.longest, i)
      }
      if (move.crowned) side.crowns++
      if (p.chain === null) side.moves++
      frames.push(snapshot(turn, i))
    }
    stops.push(frames.length - 1)
  }
  return { frames, stops, stats, remaining: countCheckersPieces(p.board), incomplete: p.chain !== null }
}

function pdn({ red, black, winner, paths }: Review, incomplete: boolean) {
  const safe = (name: string) => name.replace(/["\\\r\n]/g, ' ')
  const score = winner === 1 ? '1-0' : winner === 2 ? '0-1' : '1/2-1/2'
  // In English PDN the starting side is called Black. Red starts on 1–12.
  const headers = ['[Event "Derasarium Checkers"]', '[GameType "21,B,8,8,N1,0"]',
    '[Black "' + safe(red) + '"]', '[White "' + safe(black) + '"]', '[Result "' + score + '"]']
  const moves = paths.map((path, index) => {
    if (incomplete && index === paths.length - 1) return '{Interrupted jump ' + notation(path) + '}'
    return (index % 2 === 0 ? (index / 2 + 1) + '. ' : '') + notation(path)
  })
  return headers.join('\n') + '\n\n' + [...moves, score].join(' ') + '\n'
}

function analysisLabel(actual: number[], best: number[]) {
  if (!best.length) return 'No legal moves'
  if (notation(actual) === notation(best)) return 'Matches the suggested line'
  const extra = best.length - actual.length
  return 'Try ' + notation(best) + (extra > 0 ? ' · ' + extra + ' more captured' : '')
}

export function CheckersReview(props: Review) {
  const { paths, red, black, reason, timeControl, winner, redMs, blackMs, actions } = props
  const { frames, stops, stats, remaining, incomplete } = useMemo(() => replay(paths), [paths])
  const end = frames.length - 1
  const [at, seek] = useState(end)
  const [playing, play] = useState(false)
  const [search, request] = useState(false)
  const [suggestion, show] = useState<number[]>()
  const frame = frames[at]
  const visible = useMemo(() => at === 0 ? [] :
    [...paths.slice(0, frame.turn), paths[frame.turn].slice(0, frame.hop + 1)], [at, paths, frame])
  const next = frame.chain !== null ? paths[frame.turn].slice(frame.hop) : paths[visible.length]
  const result = winner === 1 ? 'Red wins' : winner === 2 ? 'Black wins' : 'Draw'
  useEffect(() => {
    if (!playing) return
    const timer = window.setTimeout(() => {
      seek(at + 1)
      if (at + 1 >= end) play(false)
    }, frame.chain !== null ? 550 : 900)
    return () => window.clearTimeout(timer)
  }, [at, end, frame.chain, playing])
  useEffect(() => {
    if (!search) return
    const controller = new AbortController()
    void import('./checkersAI').then(({ analyzeCheckers }) =>
      analyzeCheckers(frame.board, frame.active, frame.chain, 5, controller.signal)
    ).then(path => { if (!controller.signal.aborted) show(path) })
      .catch(() => { if (!controller.signal.aborted) request(false) })
    return () => controller.abort()
  }, [frame, search])
  function go(index: number) {
    play(false)
    request(false)
    show(undefined)
    seek(index)
  }
  return <div className="ch-review ck-review">
    <CheckersTable board={frame.board} active={frame.active} chain={frame.chain} paths={visible}
      side={1} red={red} black={black} redMs={at === end ? redMs ?? null : null}
      blackMs={at === end ? blackMs ?? null : null} finished timeControl={timeControl} hint={suggestion}
      status={at === end ? result + ' · ' + reason : (frame.active === 1 ? 'Red' : 'Black') + ' to move'}>
      <div className="ch-controls">
        <label>Jump to move <select value={at} onChange={event => go(Number(event.target.value))}>
          <option value={0}>Opening</option>
          {paths.map((path, i) => <option key={i} value={stops[i]}>{i + 1} · {notation(path)}</option>)}
          {at > 0 && !stops.includes(at) && <option value={at}>Jump {frame.hop}</option>}
        </select></label>
        <div>
          <button disabled={!at} onClick={() => go(at - 1)}>Back</button>
          <button disabled={!end} onClick={() => { go(at === end ? 0 : at); play(!playing) }}>{playing ? 'Pause' : 'Replay'}</button>
          <button disabled={at === end} onClick={() => go(at + 1)}>Next</button>
        </div>
        {at < end && !playing && next && <p aria-live="polite">Played {notation(next)} · {suggestion ?
          analysisLabel(next, suggestion) : search ? 'Thinking…' : <button onClick={() => request(true)}>Analyze position</button>}</p>}
        <strong>{result} · {reason}</strong>
        <table aria-label="Game statistics">
          <thead><tr><th>Final totals</th><th>Red</th><th>Black</th></tr></thead>
          <tbody>
            <tr><th>Moves</th>{stats.map((s,i) => <td key={i}>{s.moves}</td>)}</tr>
            <tr><th>Captured</th>{stats.map((s,i) => <td key={i}>{s.captures}</td>)}</tr>
            <tr><th>Kings crowned</th>{stats.map((s,i) => <td key={i}>{s.crowns}</td>)}</tr>
            <tr><th>Longest chain</th>{stats.map((s,i) => <td key={i}>{s.longest}</td>)}</tr>
            <tr><th>Pieces left</th><td>{remaining.p1}</td><td>{remaining.p2}</td></tr>
          </tbody>
        </table>
        <a download="derasarium-checkers.pdn" href={'data:text/plain;charset=utf-8,' + encodeURIComponent(pdn(props, incomplete))}>Download PDN</a>
      </div>
      {actions}
    </CheckersTable>
  </div>
}

export function CheckersReport({ ended }: { ended: TurnMatchEndedPayload }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const { p1Username, p2Username, p1ClockMs, p2ClockMs, checkers, turnNumber } = ended.finalState
  if (!checkers) return null
  const winner = ended.winnerSeat === 'p1' ? 1 : ended.winnerSeat ? 2 : null
  const reason = checkers.detail ?? (ended.reason === 'draw' ? 'agreement' : ended.reason)
  return <div className="ch-controls">
    <strong>{winner === 1 ? 'Red wins' : winner === 2 ? 'Black wins' : 'Draw'} · {reason}</strong>
    <span>{turnNumber} moves · {checkers.tournament && !winner ? 'Replay with colors reversed' : checkers.initialMs / 60000 + '+' + checkers.incrementMs / 1000}</span>
    <button onClick={() => { setOpen(true); dialog.current?.showModal() }}>Review game</button>
    <dialog ref={dialog} className="ch-dialog" aria-label="Game review" onKeyDown={e => e.stopPropagation()} onClose={() => setOpen(false)}>
      <button onClick={() => dialog.current?.close()}>Close review</button>
      {open && <CheckersReview red={p1Username} black={p2Username} winner={winner} reason={reason}
        paths={checkers.paths} redMs={p1ClockMs} blackMs={p2ClockMs}
        timeControl={checkers.initialMs / 60000 + '+' + checkers.incrementMs / 1000} />}
    </dialog>
  </div>
}
