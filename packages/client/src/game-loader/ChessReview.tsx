import { Chess } from 'chess.js'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TurnMatchEndedPayload } from '@derasarium/shared'
import { ChessTable } from './ChessTable'
import { analyzeChess } from './chessAnalysis'
import './chess-match.css'

type Review = { moves: string[]; white: string; black: string; result: string; reason: string; timeControl: string; actions?: ReactNode }

export function ChessCredit() {
  return <small>Stockfish 19 · <a href="/stockfish/NOTICE.txt" target="_blank" rel="noreferrer">Source & credits</a> · <a href="/stockfish/Copying.txt" target="_blank" rel="noreferrer">GPLv3</a></small>
}

export function ChessReview({ moves, white, black, result, reason, timeControl, actions }: Review) {
  const [index, seek] = useState(moves.length)
  const record = useMemo(() => {
    const game = new Chess()
    const positions = [game.fen()]
    for (const move of moves) positions.push(game.move(move).after)
    const safe = (name: string) => name.replace(/["\\\r\n]/g, ' ')
    game.setHeader('White', safe(white))
    game.setHeader('Black', safe(black))
    game.setHeader('Result', result)
    game.setHeader('Event', 'Derasarium Blitz Chess')
    const clock = /^(\d+)\+(\d+)$/.exec(timeControl)
    if (clock) game.setHeader('TimeControl', Number(clock[1]) * 60 + '+' + clock[2])
    return { positions, pgn: game.pgn() }
  }, [moves, white, black, result, timeControl])
  const fen = record.positions[index]!
  const [search, request] = useState(false)
  const [answer, show] = useState<{ text: string; from: string; to: string }>()
  useEffect(() => {
    if (!search) return
    const controller = new AbortController()
    void analyzeChess(fen, 5, controller.signal).then(move => {
      if (controller.signal.aborted) return
      const san = new Chess(fen).move(move).san
      const score = move.score == null ? '' : ' · White ' + (move.score > 0 ? '+' : '') + move.score.toFixed(2)
      show({ ...move, text: move.engine + ' suggests ' + san + score })
    }).catch(() => { if (!controller.signal.aborted) request(false) })
    return () => controller.abort()
  }, [fen, search])
  function go(next: number) {
    request(false)
    show(undefined)
    seek(next)
  }
  return <div className="ch-review">
    <ChessTable fen={fen} moves={moves.slice(0, index)} side="w" white={white} black={black}
      whiteMs={null} blackMs={null} timeControl={timeControl} finished hint={answer}
      status={result + ' · ' + reason}>
      <div className="ch-controls">
        <strong>Review · {index} / {moves.length}</strong>
        <div>
          <button disabled={!index} onClick={() => go(0)}>Start</button>
          <button disabled={!index} onClick={() => go(index - 1)}>Back</button>
          <button disabled={index === moves.length} onClick={() => go(index + 1)}>Next</button>
          <button disabled={index === moves.length} onClick={() => go(moves.length)}>End</button>
        </div>
        {index < moves.length && <p aria-live="polite">Played {moves[index]} · {answer?.text ?? (search ? 'Analyzing…' :
          <button onClick={() => request(true)}>Analyze position</button>)}</p>}
        <a download="derasarium-chess.pgn" href={'data:application/x-chess-pgn;charset=utf-8,' + encodeURIComponent(record.pgn)}>Download PGN</a>
        <ChessCredit />
      </div>
      {actions}
    </ChessTable>
  </div>
}

export function ChessReport({ ended }: { ended: TurnMatchEndedPayload }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const { p1Username, p2Username, chess } = ended.finalState
  if (!chess) return null
  const result = ended.winnerSeat === 'p1' ? '1-0' : ended.winnerSeat ? '0-1' : '1/2-1/2'
  return <div className="ch-controls">
    <strong>{p1Username} {result} {p2Username}</strong>
    <span>{ended.reason} · {chess.moves.length} half-moves</span>
    <button onClick={() => { setOpen(true); dialog.current?.showModal() }}>Review game</button>
    <dialog ref={dialog} className="ch-dialog" aria-label="Game review" onKeyDown={e => e.stopPropagation()} onClose={() => setOpen(false)}>
      <button onClick={() => dialog.current?.close()}>Close review</button>
      {open && <ChessReview white={p1Username} black={p2Username} result={result} reason={ended.reason}
        moves={chess.moves} timeControl={chess.initialMs / 60000 + '+' + chess.incrementMs / 1000} />}
    </dialog>
  </div>
}
