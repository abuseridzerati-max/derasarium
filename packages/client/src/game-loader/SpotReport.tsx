import { SPOT_TARGETS, type SpotEndedPayload, type SpotRoundStats, type SpotSummary } from '@derasarium/shared'
import { CheckIcon, TrophyIcon } from '../components/icons'
import './spot.css'

const scoreFormat = new Intl.NumberFormat('en')
const timeFormat = new Intl.NumberFormat('en', { minimumFractionDigits: 1, maximumFractionDigits: 3 })

function seconds(ms: number) {
  return `${timeFormat.format(ms / 1_000)} s`
}

function ScoreCard({ player, winner }: { player: SpotSummary; winner: boolean }) {
  return (
    <div className="spot-result-score" data-winner={winner}>
      <span className="spot-label" title={player.username}>{player.username}{winner ? ' · Winner' : ''}</span>
      <strong>{scoreFormat.format(player.totalScore)} pts</strong>
      <p>{player.found} found · {player.misses} wrong taps · {seconds(player.totalResponseMs)}</p>
    </div>
  )
}

function RoundScore({ result }: { result: SpotRoundStats }) {
  return (
    <td>
      <strong>{scoreFormat.format(result.score)} pts</strong>
      <span>{result.found}/{SPOT_TARGETS} found · {seconds(result.elapsedMs)}</span>
    </td>
  )
}

function ReportContent({ ended, practice = false }: { ended: SpotEndedPayload; practice?: boolean }) {
  const winner = ended.winnerSeat ? ended[ended.winnerSeat] : null
  const loser = ended.winnerSeat === 'p1' ? ended.p2 : ended.p1
  const result = ended.reason === 'forfeit' ? `${loser.username} forfeited.`
    : ended.reason === 'disconnect' ? `${loser.username} disconnected.`
      : !winner ? 'Draw on score and completion time.'
        : winner.totalScore === loser.totalScore ? `${winner.username} won the score tie with a faster total time.`
          : `${winner.username} finished with the higher score.`
  const rounds = ended.finalState.completedRounds

  return (
    <section className="spot-results" aria-label={practice ? 'Practice results' : 'Spot the Difference match results'} data-testid="spot-report">
      {practice ? (
        <div className="spot-heading">
          <span className="spot-insignia"><CheckIcon size={22} /></span>
          <h2>Practice complete</h2>
        </div>
      ) : (
        <p className="spot-result-message"><TrophyIcon /> {result}</p>
      )}
      <div className="spot-result-scores">
        <ScoreCard player={practice ? { ...ended.p1, username: 'Your score' } : ended.p1} winner={!practice && ended.winnerSeat === 'p1'} />
        {!practice && <ScoreCard player={ended.p2} winner={ended.winnerSeat === 'p2'} />}
      </div>
      {rounds.length > 0 && (
        <div className="spot-round-table-wrap">
          <table className="spot-round-table">
            <thead>
              <tr>
                <th scope="col">Round</th>
                <th scope="col">{practice ? 'Score' : ended.p1.username}</th>
                {!practice && <th scope="col">{ended.p2.username}</th>}
              </tr>
            </thead>
            <tbody>
              {rounds.map(round => (
                <tr key={round.roundIndex}>
                  <th scope="row">{round.roundIndex + 1}. {round.scene}</th>
                  <RoundScore result={round.p1} />
                  {!practice && <RoundScore result={round.p2} />}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function SpotReport({ ended }: { ended: SpotEndedPayload }) {
  return <ReportContent ended={ended} />
}

export function SpotPracticeReport({ ended }: { ended: SpotEndedPayload }) {
  return <ReportContent ended={ended} practice />
}
