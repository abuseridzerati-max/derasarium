import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  LexiDuelGuessRow,
  LexiDuelOpponentRow,
  LexiDuelPlayerStatus,
  LexiDuelTileState,
} from '@derasarium/shared'
import { formatLexiClock, formatSolveSeconds } from './lexiduelFormat'
import './lexiduel.css'

const KEYBOARD_ROWS: readonly (readonly string[])[] = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACKSPACE'],
]

const STATUS_PRIORITY: Record<LexiDuelTileState, number> = {
  absent: 1,
  present: 2,
  correct: 3,
}

type LexiDuelBoardProps = {
  wordLength: number
  maxGuesses: number
  guesses: LexiDuelGuessRow[]
  status: LexiDuelPlayerStatus
  solveTimeMs: number | null
  remainingMs: number
  ended: boolean
  submitting?: boolean
  errorNotice?: string | null
  errorNonce?: number
  infoNotice?: string | null
  yourLabel: string
  opponent?: {
    username: string
    status: LexiDuelPlayerStatus
    rows: LexiDuelOpponentRow[]
    solveTimeMs: number | null
  }
  onSubmitGuess: (guess: string) => void
  footerRight?: React.ReactNode
}

export function LexiDuelBoard({
  wordLength,
  maxGuesses,
  guesses,
  status,
  solveTimeMs,
  remainingMs,
  ended,
  submitting = false,
  errorNotice,
  errorNonce = 0,
  infoNotice,
  yourLabel,
  opponent,
  onSubmitGuess,
  footerRight,
}: LexiDuelBoardProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')
  const [shaking, setShaking] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const prevGuessCountRef = useRef(guesses.length)
  const [lastRevealedRow, setLastRevealedRow] = useState<number | null>(null)

  const canType = !ended && status === 'playing' && guesses.length < maxGuesses && !submitting

  // Clear draft and trigger row flip animation when server accepts a new guess row
  useEffect(() => {
    if (guesses.length > prevGuessCountRef.current) {
      setDraft('')
      setLocalError(null)
      setLastRevealedRow(guesses.length - 1)
    } else if (guesses.length === 0) {
      setDraft('')
      setLastRevealedRow(null)
    }
    prevGuessCountRef.current = guesses.length
  }, [guesses.length])

  // Trigger shake animation when server rejects a guess
  useEffect(() => {
    if (!errorNotice) return
    setShaking(true)
    const timer = window.setTimeout(() => setShaking(false), 420)
    return () => window.clearTimeout(timer)
  }, [errorNotice, errorNonce])

  // Clear temporary local validation notice
  useEffect(() => {
    if (!localError) return
    const timer = window.setTimeout(() => setLocalError(null), 2000)
    return () => window.clearTimeout(timer)
  }, [localError])

  const keyStates = useMemo(() => {
    const map = new Map<string, LexiDuelTileState>()
    for (const row of guesses) {
      const chars = Array.from(row.guess)
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i]!
        const nextState = row.feedback[i]!
        const prev = map.get(ch)
        if (!prev || STATUS_PRIORITY[nextState] > STATUS_PRIORITY[prev]) {
          map.set(ch, nextState)
        }
      }
    }
    return map
  }, [guesses])

  const triggerShake = (msg: string) => {
    setLocalError(msg)
    setShaking(false)
    window.requestAnimationFrame(() => setShaking(true))
    window.setTimeout(() => setShaking(false), 420)
  }

  const handleVirtualKey = (key: string) => {
    if (!canType) return
    if (key === 'BACKSPACE') {
      setDraft((prev) => prev.slice(0, -1))
      setLocalError(null)
      return
    }
    if (key === 'ENTER') {
      if (draft.length < wordLength) {
        triggerShake(t('lexiduel.notEnoughLetters', { count: wordLength, defaultValue: `Enter ${wordLength} letters` }))
        return
      }
      onSubmitGuess(draft)
      return
    }
    if (/^[A-Z]$/.test(key)) {
      setDraft((prev) => (prev.length < wordLength ? prev + key : prev))
      setLocalError(null)
    }
  }

  // Physical keyboard support (A-Z, Backspace, Enter)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!canType) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select')) return

      if (e.key === 'Backspace') {
        e.preventDefault()
        setDraft((prev) => prev.slice(0, -1))
        setLocalError(null)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        if (draft.length < wordLength) {
          triggerShake(t('lexiduel.notEnoughLetters', { count: wordLength, defaultValue: `Enter ${wordLength} letters` }))
          return
        }
        onSubmitGuess(draft)
      } else if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault()
        const letter = e.key.toUpperCase()
        setDraft((prev) => (prev.length < wordLength ? prev + letter : prev))
        setLocalError(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canType, draft, wordLength, onSubmitGuess])

  const activeRowIndex = guesses.length
  const urgentClock = !ended && remainingMs <= 15_000
  const displayedError = localError ?? errorNotice ?? null

  const yourStatusText =
    status === 'solved'
      ? t('lexiduel.solvedTag', {
          guesses: guesses.length,
          time: formatSolveSeconds(solveTimeMs),
          defaultValue: `Solved ${guesses.length}/${maxGuesses} · ${formatSolveSeconds(solveTimeMs)}`,
        })
      : status === 'exhausted'
        ? t('lexiduel.outOfGuesses', { defaultValue: 'Out of guesses' })
        : status === 'timeout'
          ? t('lexiduel.timeUp', { defaultValue: 'Time up' })
          : t('lexiduel.guessesProgress', {
              used: guesses.length,
              max: maxGuesses,
              defaultValue: `${guesses.length}/${maxGuesses} guesses`,
            })

  const oppStatusText = opponent
    ? opponent.status === 'solved'
      ? t('lexiduel.opponentSolved', {
          guesses: opponent.rows.length,
          defaultValue: `Solved ${opponent.rows.length}/${maxGuesses}`,
        })
      : opponent.status === 'exhausted'
        ? t('lexiduel.opponentDone', { defaultValue: 'Finished' })
        : opponent.status === 'forfeited'
          ? t('lexiduel.opponentForfeited', { defaultValue: 'Forfeited' })
          : t('lexiduel.guessesProgress', {
              used: opponent.rows.length,
              max: maxGuesses,
              defaultValue: `${opponent.rows.length}/${maxGuesses} guesses`,
            })
    : null

  return (
    <div className="ld-root" data-testid="lexiduel-board">
      <div className="ld-shell">
        <div className={`ld-hud${opponent ? '' : ' ld-hud--solo'}`}>
          <div className="ld-player-pill">
            <span className="ld-player-name">{yourLabel}</span>
            <span className={`ld-player-meta${status === 'solved' ? ' ld-player-meta--solved' : ''}`}>
              {yourStatusText}
            </span>
          </div>

          <div
            className={`ld-timer${urgentClock ? ' ld-timer--urgent' : ''}`}
            role="timer"
            aria-live="off"
            data-testid="lexiduel-timer"
          >
            {formatLexiClock(remainingMs)}
          </div>

          {opponent ? (
            <div className="ld-player-pill ld-player-pill--right">
              <span className="ld-player-name">{opponent.username}</span>
              <span className={`ld-player-meta${opponent.status === 'solved' ? ' ld-player-meta--solved' : ''}`}>
                {oppStatusText}
              </span>
            </div>
          ) : (
            <div className="ld-player-pill ld-player-pill--right">
              <span className="ld-player-name">{t('lexiduel.soloBadge', { defaultValue: 'Practice' })}</span>
              <span className="ld-player-meta">{t('lexiduel.fiveLetters', { defaultValue: '5 Letters · 6 Tries' })}</span>
            </div>
          )}
        </div>

        {opponent && (
          <div className="ld-opp-mini" aria-label={t('lexiduel.opponentBoardAria', { defaultValue: 'Opponent progress' })}>
            <span className="ld-opp-mini__label">{opponent.username}</span>
            <div className="ld-opp-mini__rows">
              {Array.from({ length: maxGuesses }).map((_, rowIdx) => {
                const oppRow = opponent.rows[rowIdx]
                return (
                  <div key={rowIdx} className="ld-opp-mini__row">
                    {Array.from({ length: wordLength }).map((__, colIdx) => {
                      const tileState = oppRow?.feedback[colIdx]
                      const dotClass = tileState ? `ld-opp-dot ld-opp-dot--${tileState}` : 'ld-opp-dot'
                      return <span key={colIdx} className={dotClass} />
                    })}
                  </div>
                )
              })}
            </div>
          </div>
        )}

        <div className="ld-banner-slot" aria-live="polite">
          {displayedError ? (
            <div className="ld-toast ld-toast--error" role="alert" data-testid="lexiduel-error">
              {displayedError}
            </div>
          ) : infoNotice ? (
            <div className="ld-toast ld-toast--info" role="status" data-testid="lexiduel-status">
              {infoNotice}
            </div>
          ) : (
            <div className="ld-legend">
              <span className="ld-legend__item">
                <span className="ld-legend__swatch ld-legend__swatch--correct" />
                {t('lexiduel.legendExact', { defaultValue: 'Exact spot' })}
              </span>
              <span className="ld-legend__item">
                <span className="ld-legend__swatch ld-legend__swatch--present" />
                {t('lexiduel.legendMisplaced', { defaultValue: 'In word' })}
              </span>
              <span className="ld-legend__item">
                <span className="ld-legend__swatch ld-legend__swatch--absent" />
                {t('lexiduel.legendAbsent', { defaultValue: 'Not in word' })}
              </span>
            </div>
          )}
        </div>

        <div className="ld-board-wrap">
          <div
            className="ld-grid"
            role="grid"
            aria-label={t('lexiduel.gridAria', { defaultValue: 'LexiDuel guess board' })}
          >
            {Array.from({ length: maxGuesses }).map((_, rowIdx) => {
              const committed = guesses[rowIdx]
              const isCurrent = rowIdx === activeRowIndex && !ended && status === 'playing'
              const rowChars = committed ? Array.from(committed.guess) : isCurrent ? Array.from(draft) : []
              const isSolvedRow = Boolean(committed && committed.feedback.every((f) => f === 'correct'))
              const isFreshReveal = lastRevealedRow === rowIdx && Boolean(committed)

              return (
                <div
                  key={rowIdx}
                  role="row"
                  className={`ld-row${isCurrent && shaking ? ' ld-row--shake' : ''}`}
                  data-row-index={rowIdx}
                >
                  {Array.from({ length: wordLength }).map((__, colIdx) => {
                    const ch = rowChars[colIdx] ?? ''
                    const state = committed?.feedback[colIdx]
                    const isActiveCursor = isCurrent && colIdx === draft.length && colIdx < wordLength
                    const classes = ['ld-tile']
                    if (state) {
                      classes.push(`ld-tile--${state}`)
                      if (isSolvedRow) {
                        classes.push('ld-tile--win')
                      } else if (isFreshReveal) {
                        classes.push('ld-tile--reveal')
                      }
                    } else if (ch) {
                      classes.push('ld-tile--filled')
                    } else if (isActiveCursor) {
                      classes.push('ld-tile--active-cursor')
                    }

                    return (
                      <div
                        key={colIdx}
                        role="gridcell"
                        aria-label={
                          ch ? `${ch}${state ? ` ${state}` : ''}` : t('lexiduel.emptyTile', { defaultValue: 'empty' })
                        }
                        className={classes.join(' ')}
                        style={
                          state && (isFreshReveal || isSolvedRow)
                            ? { animationDelay: `${colIdx * 75}ms` }
                            : undefined
                        }
                      >
                        {ch}
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>

        <div
          className="ld-keyboard"
          role="group"
          aria-label={t('lexiduel.keyboardAria', { defaultValue: 'On-screen keyboard' })}
        >
          {KEYBOARD_ROWS.map((row, rIdx) => (
            <div key={rIdx} className={`ld-kb-row ld-kb-row--${rIdx}`}>
              {row.map((key) => {
                const isWide = key === 'ENTER' || key === 'BACKSPACE'
                const keyState = !isWide ? keyStates.get(key) : undefined
                const classes = ['ld-key']
                if (isWide) classes.push('ld-key--wide')
                if (key === 'ENTER') classes.push('ld-key--submit')
                if (keyState) classes.push(`ld-key--${keyState}`)

                const label =
                  key === 'ENTER'
                    ? t('lexiduel.enterKey', { defaultValue: 'ENTER' })
                    : key === 'BACKSPACE'
                      ? '⌫'
                      : key

                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!canType}
                    className={classes.join(' ')}
                    aria-label={key === 'BACKSPACE' ? 'Backspace' : key === 'ENTER' ? 'Submit guess' : key}
                    onClick={() => handleVirtualKey(key)}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        {footerRight && (
          <div className="ld-footer-actions">
            <span className="ld-footer-hint ac-text-muted">
              {t('lexiduel.typeHint', { defaultValue: 'Type on keyboard or tap letters' })}
            </span>
            <div className="ld-footer-controls">{footerRight}</div>
          </div>
        )}
      </div>
    </div>
  )
}
