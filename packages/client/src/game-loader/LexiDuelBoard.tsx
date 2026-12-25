import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type {
  LexiDuelGuessRow,
  LexiDuelOpponentRow,
  LexiDuelPlayerStatus,
  LexiDuelTileState,
} from '@derasarium/shared'
import { formatLexiClock, formatSolveSeconds } from './lexiduelFormat'
import './lexiduel.css'

const KEYBOARD_ROWS = ['QWERTYUIOP'.split(''), 'ASDFGHJKL'.split(''), ['ENTER', ...'ZXCVBNM', 'BACKSPACE']]

const CLUES: Record<LexiDuelTileState, { strength: number; label: string; mark: string }> = {
  correct: { strength: 3, label: 'Exact spot', mark: '✓' },
  present: { strength: 2, label: 'Elsewhere', mark: '●' },
  absent: { strength: 1, label: 'No match', mark: '−' },
}

const PREFERENCES_KEY = 'derasarium.lexiduel.feedback'

type FeedbackPreferences = { marks: boolean; sound: boolean; haptics: boolean }

function readPreferences(): FeedbackPreferences {
  const defaults = { marks: true, sound: false, haptics: false }
  try {
    const saved: Partial<FeedbackPreferences> | null = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? 'null')
    return {
      marks: saved?.marks !== false,
      sound: saved?.sound === true,
      haptics: saved?.haptics === true,
    }
  } catch {
    return defaults
  }
}

function playFeedback(context: AudioContext | null, solved: boolean) {
  if (!context || context.state !== 'running') return
  const tone = context.createOscillator()
  const gain = context.createGain()
  const start = context.currentTime
  const end = start + (solved ? 0.21 : 0.11)
  tone.frequency.setValueAtTime(solved ? 640 : 440, start)
  tone.frequency.exponentialRampToValueAtTime(solved ? 980 : 330, end)
  gain.gain.setValueAtTime(0.001, start)
  gain.gain.exponentialRampToValueAtTime(0.07, start + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.001, end)
  tone.connect(gain).connect(context.destination)
  tone.start(start)
  tone.stop(end)
}

type Player = {
  username: string
  status: LexiDuelPlayerStatus
  solveTimeMs: number | null
  letterScore?: number
}

type LexiDuelBoardProps = {
  wordLength: number
  maxGuesses: number
  guesses: LexiDuelGuessRow[]
  status: LexiDuelPlayerStatus
  solveTimeMs: number | null
  remainingMs?: number
  startsInMs?: number
  ended: boolean
  submitting?: boolean
  inputLocked?: boolean
  errorNotice?: string | null
  errorNonce?: number
  infoNotice?: string | null
  yourLabel: string
  yourLetterScore?: number
  opponent?: Player & { rows: LexiDuelOpponentRow[] }
  modeLabel?: string
  solutionWord?: string
  solutionDefinition?: string
  onSubmitGuess: (guess: string) => void
  footerRight?: ReactNode
}

function describePlayer(status: LexiDuelPlayerStatus, count: number, maxGuesses: number) {
  switch (status) {
    case 'solved': return `Solved in ${count}`
    case 'exhausted': return 'Out of guesses'
    case 'timeout': return 'Time up'
    case 'forfeited': return 'Forfeited'
    default: return `${count}/${maxGuesses} guesses`
  }
}

function initials(name: string) {
  const parts = name.trim().split(/[\s_.-]+/u)
  return parts.slice(0, 2).map((part) => Array.from(part)[0] ?? '').join('').toUpperCase() || '?'
}

function PlayerPanel({
  player,
  rows,
  wordLength,
  maxGuesses,
  opponent = false,
}: {
  player: Player
  rows: LexiDuelOpponentRow[]
  wordLength: number
  maxGuesses: number
  opponent?: boolean
}) {
  const progress = describePlayer(player.status, rows.length, maxGuesses)
  const metric = player.status === 'solved' && player.solveTimeMs != null
    ? formatSolveSeconds(player.solveTimeMs)
    : player.letterScore == null ? null : `${player.letterScore} pts`

  return (
    <section className={`ld-player${opponent ? ' ld-player--opponent' : ''}`} aria-label={opponent ? 'Opponent' : 'Your progress'}>
      <div className="ld-player__identity">
        <span className="ld-avatar" aria-hidden="true">{initials(player.username)}</span>
        <div className="ld-player__name">
          <span className="ld-player__tag">{opponent ? 'Opponent' : 'You'}</span>
          <strong title={player.username}>{!opponent && player.username === 'You' ? 'Your board' : player.username}</strong>
        </div>
      </div>
      <div className="ld-player__stats" aria-live={opponent ? 'off' : 'polite'}>
        <span className={player.status === 'solved' ? 'ld-player__solved' : undefined}>{progress}</span>
        {metric && <span className="ld-player__metric">{metric}</span>}
      </div>
      {opponent ? (
        <div className="ld-opp-mini" aria-label="Opponent progress">
          {Array.from({ length: maxGuesses }, (_, rowIndex) => {
            const row = rows[rowIndex]
            const feedback = row?.feedback.map((clue) => CLUES[clue].label).join(', ')
            return (
              <div className="ld-opp-mini__row" key={rowIndex} role="img" aria-label={`Guess ${rowIndex + 1}: ${feedback ?? 'unused'}`}>
                {Array.from({ length: wordLength }, (__, colIndex) => {
                  const clue = row?.feedback[colIndex]
                  return <span key={colIndex} className={`ld-opp-dot${clue ? ` ld-clue--${clue}` : ''}`} aria-hidden="true" />
                })}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="ld-attempts" aria-hidden="true">
          {Array.from({ length: maxGuesses }, (_, rowIndex) => (
            <span className={rowIndex < rows.length ? 'ld-attempts__used' : undefined} key={rowIndex} />
          ))}
        </div>
      )}
    </section>
  )
}

export function LexiDuelBoard({
  wordLength,
  maxGuesses,
  guesses,
  status,
  solveTimeMs,
  remainingMs,
  startsInMs = 0,
  ended,
  submitting = false,
  inputLocked = false,
  errorNotice,
  errorNonce = 0,
  infoNotice,
  yourLabel,
  yourLetterScore,
  opponent,
  modeLabel = opponent ? 'Classic duel' : 'Practice',
  solutionWord,
  solutionDefinition,
  onSubmitGuess,
  footerRight,
}: LexiDuelBoardProps) {
  const [draft, setDraft] = useState('')
  const [touched, setTouched] = useState(false)
  const [localError, setLocalError] = useState<{ message: string } | null>(null)
  const [preferences, setPreferences] = useState(readPreferences)
  const audioRef = useRef<AudioContext | null>(null)
  const previousGuessCount = useRef(guesses.length)
  const [lastRevealedRow, setLastRevealedRow] = useState(-1)
  const [showShake, setShowShake] = useState(false)
  const canType = !ended && !inputLocked && !submitting && status === 'playing'
    && startsInMs <= 0 && (remainingMs == null || remainingMs > 0) && guesses.length < maxGuesses

  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences))
    } catch {
      // Feedback settings still work when browser storage is unavailable.
    }
  }, [preferences])

  useEffect(() => () => {
    void audioRef.current?.close().catch(() => undefined)
    audioRef.current = null
  }, [])

  useLayoutEffect(() => {
    const previous = previousGuessCount.current
    previousGuessCount.current = guesses.length
    if (previous === guesses.length) return
    setDraft('')
    setLocalError(null)
    setTouched(false)
    setLastRevealedRow(guesses.length > previous ? guesses.length - 1 : -1)
    if (guesses.length > previous) {
      if (preferences.sound) playFeedback(audioRef.current, status === 'solved')
      if (preferences.haptics) navigator.vibrate?.(status === 'solved' ? [16, 45, 22] : 12)
    }
  }, [guesses.length, preferences.haptics, preferences.sound, status])

  useEffect(() => {
    if (!errorNotice) return
    setTouched(false)
  }, [errorNotice, errorNonce])

  useEffect(() => {
    if (!localError) return
    const timeout = window.setTimeout(() => setLocalError(null), 2200)
    return () => window.clearTimeout(timeout)
  }, [localError])

  const displayedError = ended ? null : localError?.message ?? (touched ? null : errorNotice)
  useEffect(() => {
    if (!displayedError) return
    let timer = 0
    const frame = requestAnimationFrame(() => {
      setShowShake(true)
      timer = window.setTimeout(() => setShowShake(false), 320)
    })
    setShowShake(false)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [displayedError, errorNonce, localError])

  const keyStates = useMemo(() => {
    const byLetter = new Map<string, LexiDuelTileState>()
    for (const row of guesses) {
      Array.from(row.guess).forEach((letter, column) => {
        const clue = row.feedback[column]
        const previous = byLetter.get(letter)
        if (clue && (!previous || CLUES[clue].strength > CLUES[previous].strength)) byLetter.set(letter, clue)
      })
    }
    return byLetter
  }, [guesses])

  const handleKey = useCallback((key: string) => {
    if (!canType) return
    if (key === 'ENTER') {
      if (draft.length < wordLength) {
        setLocalError({ message: `Enter ${wordLength} letters` })
        return
      }
      setLocalError(null)
      setTouched(true)
      if (preferences.sound && window.AudioContext) {
        try {
          audioRef.current ??= new AudioContext()
          if (audioRef.current.state === 'suspended') void audioRef.current.resume().catch(() => undefined)
        } catch {
          // Audio feedback is optional.
        }
      }
      onSubmitGuess(draft)
      return
    }
    setLocalError(null)
    setTouched(true)
    setDraft((value) => key === 'BACKSPACE' ? value.slice(0, -1) : (value + key).slice(0, wordLength))
  }, [canType, draft, onSubmitGuess, preferences.sound, wordLength])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!canType || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.target instanceof HTMLElement) {
        if (event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return
        if (event.key === 'Enter' && event.target.closest('button, summary, a, [role="button"]')) return
      }

      if (event.key === 'Enter' || event.key === 'Backspace' || /^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault()
        if (!event.repeat || event.key === 'Backspace') handleKey(event.key.toUpperCase())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canType, handleKey])

  const waitingToStart = !ended && startsInMs > 0
  const timerUrgent = !ended && !waitingToStart && remainingMs != null && remainingMs <= 15_000
  const notice = waitingToStart ? 'Guesses open when the countdown ends.' : infoNotice
  const title = 'LexiDuel'

  return (
    <div className="ld-root" data-testid="lexiduel-board">
      <div className={`ld-shell${opponent ? ' ld-shell--duel' : ''}${preferences.marks ? ' ld-shell--marks' : ''}`}>
        <div className="ld-heading">
          <div className="ld-title">
            <h2>{title}</h2>
            <span>{modeLabel}</span>
          </div>
          {(waitingToStart || remainingMs != null) && (
            <div className={`ld-timer${timerUrgent ? ' ld-timer--urgent' : ''}`} role="timer" data-testid="lexiduel-timer">
              <span>{waitingToStart ? 'Starts in' : 'Time left'}</span>
              <strong>{waitingToStart ? Math.ceil(startsInMs / 1000) : formatLexiClock(remainingMs ?? 0)}</strong>
            </div>
          )}
        </div>

        <div className="ld-players">
          <PlayerPanel
            player={{ username: yourLabel, status, solveTimeMs, letterScore: yourLetterScore }}
            rows={guesses}
            wordLength={wordLength}
            maxGuesses={maxGuesses}
          />
          {opponent && <PlayerPanel player={opponent} rows={opponent.rows} wordLength={wordLength} maxGuesses={maxGuesses} opponent />}
        </div>

        <div className="ld-board-wrap">
          <div
            className="ld-grid"
            role="grid"
            aria-label="LexiDuel guess board"
            style={{ '--ld-cols': wordLength, '--ld-rows': maxGuesses } as CSSProperties}
          >
            {Array.from({ length: maxGuesses }, (_, rowIndex) => {
              const committed = guesses[rowIndex]
              const current = rowIndex === guesses.length && !ended && status === 'playing' && !waitingToStart
              const letters = committed ? Array.from(committed.guess) : current ? Array.from(draft) : []
              const reveal = lastRevealedRow === rowIndex && Boolean(committed)
              const win = reveal && status === 'solved'
              return (
                <div key={rowIndex} role="row" className={`ld-row${current && showShake && displayedError ? ' ld-row--shake' : ''}`} data-row-index={rowIndex}>
                  {Array.from({ length: wordLength }, (__, column) => {
                    const letter = letters[column]
                    const clue = committed?.feedback[column]
                    const cursor = current && column === draft.length
                    const variant = clue ? ` ld-clue--${clue}` : letter ? ' ld-tile--filled' : cursor ? ' ld-tile--cursor' : ''
                    return (
                      <div
                        key={column}
                        className={`ld-tile${variant}${reveal ? win ? ' ld-tile--win' : ' ld-tile--reveal' : ''}`}
                        role="gridcell"
                        aria-label={letter ? `${letter}${clue ? `, ${CLUES[clue].label}` : ''}` : 'Empty'}
                        style={reveal ? { animationDelay: `${column * 45}ms` } : undefined}
                      >
                        {letter}
                        {clue && <span className="ld-clue-mark" aria-hidden="true">{CLUES[clue].mark}</span>}
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>

        <div className="ld-feedback">
          {solutionWord ? (
            <div className="ld-reveal" role="status" data-testid="lexiduel-status">
              <span>Word</span> <strong>{solutionWord}</strong>
              {solutionDefinition && <small>{solutionDefinition}</small>}
            </div>
          ) : displayedError ? (
            <div key={errorNonce} className="ld-toast ld-toast--error" role="alert" data-testid="lexiduel-error">{displayedError}</div>
          ) : notice ? (
            <div className="ld-toast" role="status" data-testid="lexiduel-status">{notice}</div>
          ) : null}
          {!solutionWord && !displayedError && (
            <div className="ld-legend" aria-label="Letter clues">
              {Object.entries(CLUES).map(([clue, { label, mark }]) => (
                <span key={clue}><i className={`ld-clue--${clue}`} aria-hidden="true">{mark}</i>{label}</span>
              ))}
            </div>
          )}
        </div>

        <div className="ld-keyboard" role="group" aria-label="On-screen keyboard" aria-busy={submitting}>
          {KEYBOARD_ROWS.map((row, index) => (
            <div className={`ld-kb-row ld-kb-row--${index}`} key={index}>
              {row.map((key) => {
                const submit = key === 'ENTER'
                const erase = key === 'BACKSPACE'
                const clue = keyStates.get(key)
                return (
                  <button
                    className={`ld-key${submit ? ' ld-key--submit' : ''}${erase ? ' ld-key--erase' : ''}${clue ? ` ld-clue--${clue}` : ''}`}
                    key={key}
                    type="button"
                    aria-disabled={!canType}
                    aria-label={erase ? 'Backspace' : submit ? 'Submit guess' : clue ? `${key}, ${CLUES[clue].label}` : key}
                    onPointerDown={(event) => { if (event.pointerType === 'mouse') event.preventDefault() }}
                    onClick={() => handleKey(key)}
                  >
                    {erase ? '⌫' : submit ? 'Enter' : key}
                    {clue && <span className="ld-clue-mark" aria-hidden="true">{CLUES[clue].mark}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        <div className="ld-footer">
          <details className="ld-settings">
            <summary>Feedback</summary>
            <div className="ld-settings__panel">
              <label><input type="checkbox" checked={preferences.marks} onChange={(event) => setPreferences({ ...preferences, marks: event.target.checked })} /> Clue symbols</label>
              <label><input type="checkbox" checked={preferences.sound} onChange={(event) => setPreferences({ ...preferences, sound: event.target.checked })} /> Sound</label>
              {typeof navigator.vibrate === 'function' && (
                <label><input type="checkbox" checked={preferences.haptics} onChange={(event) => setPreferences({ ...preferences, haptics: event.target.checked })} /> Vibration</label>
              )}
            </div>
          </details>
          <details className="ld-settings ld-rules">
            <summary>Rules</summary>
            <div className="ld-settings__panel">
              <p>Find the {wordLength}-letter word in {maxGuesses} guesses.</p>
              {opponent && <p>A solve beats any unsolved board. Fewer guesses win when both solve. Equal attempts go to the faster solve. Exact ties are draws.</p>}
              <p>{opponent ? 'If neither solves, the higher letter score wins. ' : ''}Each unique letter earns 2 points in the exact spot or 1 elsewhere, using its best clue.</p>
            </div>
          </details>
          {footerRight && <div className="ld-footer__actions">{footerRight}</div>}
        </div>
      </div>
    </div>
  )
}
