import type { LexiDuelEndedPayload, LexiDuelPlayerSummary, LexiDuelOpponentRow } from '@derasarium/shared'
import './lexiduelReport.css'

function decision({ p1, p2, reason, winnerSeat }: LexiDuelEndedPayload) {
  if (!winnerSeat) return p1.solved ? 'Identical attempts and solve time' : 'Equal letter scores'
  if (reason === 'disconnect') return 'Disconnect after the reconnect window'
  if (reason === 'forfeit') return 'Resignation'
  if (!p1.solved && !p2.solved) return 'Higher letter score'
  if (p1.solved && p2.solved) return p1.guessesUsed === p2.guessesUsed ? 'Faster solve' : 'Fewer attempts'
  if (p1.status === 'playing' || p2.status === 'playing') return 'No better solve was possible'
  return 'Only one player solved the word'
}

function ScoreBoard({ player, rows, limit, mine }: {
  player: LexiDuelPlayerSummary
  rows: LexiDuelOpponentRow[]
  limit: number
  mine?: boolean
}) {
  return <div className="lex-report__player">
    <strong>{mine ? 'You' : player.username}</strong>
    <span>{player.guessesUsed}/{limit} tries · {player.letterScore} pts</span>
    <span>{player.solveTimeMs !== null ? (player.solveTimeMs / 1000).toFixed(3) + 's' :
      player.status === 'playing' ? 'Unsolved' : player.status === 'timeout' ? 'Time up' :
      player.status === 'exhausted' ? 'Out of tries' : 'Forfeited'}</span>
    <div className="lex-report__tiles">
      {rows.map((row, index) => <div key={index} role="img" aria-label={'Attempt ' + (index + 1) + ', ' + row.feedback.join(', ')}>
        {row.feedback.map((tile, i) => <i key={i} data-mark={tile}>{tile === 'correct' ? '✓' : tile === 'present' ? '•' : '–'}</i>)}
      </div>)}
    </div>
  </div>
}

export function LexiDuelReport({ ended, replay = false }: { ended: LexiDuelEndedPayload, replay?: boolean }) {
  const state = ended.finalState
  const result = !ended.winnerSeat ? 'Draw' : ended.winnerSeat === state.yourSeat ? 'Victory' : 'Defeat'
  return <section className="lex-report" aria-label="LexiDuel result">
    <h3>{result} · {ended.reason === 'timeout' && 'Time up · '}{decision(ended)}</h3>
    {replay && !ended.winnerSeat && <p>Knockout draws replay with a fresh word.</p>}
    <strong data-testid="lexiduel-match-solution">{ended.solutionWord}</strong>
    <p>{ended.solutionDefinition}</p>
    <div className="lex-report__scores">
      <ScoreBoard mine player={ended[state.yourSeat]} rows={state.yourGuesses} limit={state.maxGuesses}/>
      <ScoreBoard player={state.yourSeat === 'p1' ? ended.p2 : ended.p1} rows={state.opponentRows} limit={state.maxGuesses}/>
    </div>
    {!ended.p1.solved && !ended.p2.solved && <p>Each distinct letter counts once. Correct position earns 2 points, misplaced earns 1.</p>}
  </section>
}
