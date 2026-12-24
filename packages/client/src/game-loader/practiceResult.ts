import type { GameOverPayload, NeonSnakeEndCause, PracticeOutcome } from '@derasarium/shared'

const snakeHeadlines: Record<NeonSnakeEndCause, string> = {
  wall: 'Hit the wall',
  body: 'Hit your own body',
  no_space: 'No room for another orb',
  time: 'Time up',
}

export function isPracticeAbandoned(reason: string) {
  return reason === 'quit' || reason === 'backgrounded'
}

type PracticeResultCopy = {
  headline: string
  summary?: string
  scoring?: string
}

function describeBoardGame(outcome: Extract<PracticeOutcome, { outcome: string }>): string {
  if (outcome.resigned) return 'You resigned'
  if (outcome.outcome === 'player_flag') return 'Your clock ran out'
  if (outcome.outcome === 'opponent_flag') return 'You won on time'
  if (outcome.outcome === 'in_progress') return 'Run ended'

  const won = outcome.outcome === 'player_win'
  if (outcome.game === 'blitz-chess') {
    if (outcome.outcome === 'draw') return 'Draw'
    return won ? 'Checkmate · White wins' : 'Checkmate · Black wins'
  }
  if (outcome.game === 'connect-4') {
    if (outcome.outcome === 'draw') return 'Draw · Board full'
    return won ? 'Four in a row · You win' : 'Four in a row · Gold wins'
  }
  if (outcome.outcome === 'draw') return 'Draw · Move limit reached'
  const winner = won ? 'You win' : 'Black wins'
  const losingSide = won ? 'Black' : 'Red'
  return outcome.allPiecesCaptured ? `${winner} · No ${losingSide.toLowerCase()} pieces left` : `${winner} · ${losingSide} has no legal move`
}

export function describePracticeResult(result: GameOverPayload): PracticeResultCopy {
  if (result.reason === 'quit') return { headline: 'You left the run' }
  if (result.reason === 'backgrounded') return { headline: 'Run ended when you left the tab' }

  const heist = result.practiceSummary
  if (heist) {
    return {
      headline: 'Heist complete',
      summary: `${heist.correct} of ${heist.total} correct`,
      scoring: 'Correct answers earn points, with a bonus for faster responses.',
    }
  }

  const outcome = result.practiceOutcome
  switch (outcome?.game) {
    case '2048-blitz':
      return {
        headline: outcome.cause === 'time' ? 'Time up' : 'No moves left',
        summary: `Highest tile ${outcome.bestTile.toLocaleString()}`,
        scoring: 'Each merge adds the value of the new tile.',
      }
    case 'brick-breaker':
      return {
        headline: outcome.cause === 'time' ? 'Time up' : 'Out of lives',
        summary: `${outcome.wavesCleared} ${outcome.wavesCleared === 1 ? 'wave' : 'waves'} cleared`,
        scoring: 'Brick hits, breaks and wave clears earn points. Combos increase the points per hit.',
      }
    case 'neon-snake':
      return {
        headline: snakeHeadlines[outcome.cause],
        summary: `${outcome.orbsEaten} red ${outcome.orbsEaten === 1 ? 'apple' : 'apples'} collected`,
        scoring: 'Red apples earn 100 points and golden apples earn 300.',
      }
    case 'prism-drop':
      return {
        headline: outcome.cause === 'time' ? 'Time up' : 'Stack reached the top',
        summary: `${outcome.linesCleared} ${outcome.linesCleared === 1 ? 'line' : 'lines'} cleared`,
        scoring: 'Line clears and drops earn points, with bonuses for combos and special clears.',
      }
    case 'stack-tower':
      return {
        headline: 'Block missed the stack',
        summary: `${outcome.blocksPlaced} ${outcome.blocksPlaced === 1 ? 'block' : 'blocks'} placed · Best perfect streak ${outcome.maxStreak}`,
        scoring: 'Each block placed earns points, with bonuses for perfect streaks.',
      }
    case 'blitz-chess':
      return {
        headline: describeBoardGame(outcome),
        scoring: 'Captures and checks earn points, with bonuses for wins and draws. A loss scores zero.',
      }
    case 'connect-4':
      return {
        headline: describeBoardGame(outcome),
        scoring: 'New three-in-a-row threats earn points, with bonuses for wins and draws. A loss scores zero.',
      }
    case 'checkers':
      return {
        headline: describeBoardGame(outcome),
        scoring: 'Captures and promotions earn points, with bonuses for wins and draws. A loss scores zero.',
      }
    case 'penalty-clash': {
      const finish = outcome.cause === 'early_clinch' ? 'Uncatchable lead'
        : outcome.cause === 'sudden_death_win' ? 'Sudden death' : 'Regulation'
      return {
        headline: `${outcome.won ? 'You won' : 'You lost'} ${outcome.goals}–${outcome.opponentGoals}`,
        summary: `${finish} · ${outcome.saves} ${outcome.saves === 1 ? 'save' : 'saves'}`,
        scoring: 'Goals and saves earn points, with bonuses for precise shots and wins.',
      }
    }
    default:
      return { headline: result.reason === 'completed' ? 'Run complete' : 'Run ended' }
  }
}
