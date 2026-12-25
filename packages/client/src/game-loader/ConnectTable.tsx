import { COLS, ROWS } from '@derasarium/games/connect-4/constants'
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import './connect-table.css'

type Side = 1 | 2
type Result = 'win' | 'loss' | 'draw'

type ConnectTableProps = {
  board: readonly number[]
  active: Side
  red: string
  gold: string
  redMs: number | null
  goldMs: number | null
  status: string
  last?: number | null
  winning?: readonly number[]
  hint?: number | null
  onDrop?: (col: number) => void
  children?: ReactNode
  bottom?: Side
  result?: Result
  timeControl?: string
  animate?: boolean
}

const THEMES = {
  cobalt: 'Royal Cobalt',
  midnight: 'Midnight Graphite',
  emerald: 'Emerald',
  walnut: 'Walnut',
} as const

type Theme = keyof typeof THEMES
type Preferences = {
  theme: Theme
  symbols: boolean
  numbers: boolean
  sound: boolean
  haptics: boolean
}

const STORAGE_KEY = 'derasarium.connect4.table.v1'
const COLUMNS = Array.from({ length: COLS }, (_, index) => index)
const BOARD_ROWS = Array.from({ length: ROWS }, (_, index) => index)
const NO_WIN: readonly number[] = []
const SIDE_NAME = { 1: 'Red', 2: 'Gold' } as const
const RESULT_LABEL = { win: 'Victory', loss: 'Defeat', draw: 'Draw' } as const

function readPreferences(): Preferences {
  const defaults: Preferences = { theme: 'cobalt', symbols: false, numbers: true, sound: true, haptics: false }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (!saved) return defaults
    return {
      theme: Object.hasOwn(THEMES, saved.theme) ? saved.theme : defaults.theme,
      symbols: saved.symbols === true,
      numbers: saved.numbers !== false,
      sound: saved.sound !== false,
      haptics: saved.haptics === true,
    }
  } catch {
    return defaults
  }
}

function landingCell(board: readonly number[], column: number) {
  if (board[column] !== 0) return -1
  for (let row = ROWS - 1; row >= 0; row--) {
    const cell = row * COLS + column
    if (board[cell] === 0) return cell
  }
  return -1
}

function clockText(ms: number) {
  if (ms > 0 && ms < 10_000) return (Math.ceil(ms / 100) / 10).toFixed(1)
  const seconds = Math.max(0, Math.ceil(ms / 1_000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

function dropDuration(row: number) {
  return 180 + row * 43
}

function playImpact(context: AudioContext | null, floor: number, result: Result | 'line' | undefined, delay: number) {
  if (!context || context.state !== 'running') return
  const time = context.currentTime + delay
  const pitch = 390 - Math.max(floor, 0) * 36
  const taps: [number, number, number, number][] = floor < 0 ? [] : [
    [0, pitch, .12 + floor * .012, .052], [.046, pitch * .79, .06, .04],
  ]
  if (result === 'win' || result === 'line') taps.push([.12, 780, .14, .15], [.22, 1_100, .10, .2])
  if (result === 'loss') taps.push([.12, 180, .14, .2], [.25, 105, .09, .14])
  if (result === 'draw') taps.push([.12, 430, .09, .08], [.22, 430, .09, .08])
  for (const [offset, frequency, volume, duration] of taps) {
    const start = time + offset
    const tone = context.createOscillator()
    const gain = context.createGain()
    tone.type = 'triangle'
    tone.frequency.setValueAtTime(frequency, start)
    tone.frequency.exponentialRampToValueAtTime(frequency * .49, start + duration)
    gain.gain.setValueAtTime(volume, start)
    gain.gain.exponentialRampToValueAtTime(.001, start + duration)
    tone.connect(gain).connect(context.destination)
    tone.start(start)
    tone.stop(start + duration)
    tone.onended = () => {
      tone.disconnect()
      gain.disconnect()
    }
  }
}

function Disc({ side, symbols }: { side: Side; symbols: boolean }) {
  return <span className="connect-table__disc" data-side={side} aria-hidden="true">
    {symbols && <span className="connect-table__disc-mark" />}
  </span>
}

function Player({ side, name, active, ms, symbols }: {
  side: Side; name: string; active: boolean; ms: number | null; symbols: boolean
}) {
  return <div className="connect-table__player" data-active={active}>
    <span className="connect-table__avatar"><Disc side={side} symbols={symbols} /></span>
    <div className="connect-table__identity">
      <strong title={name}>{name}</strong>
      <span>{SIDE_NAME[side]}{active ? ' · To move' : ''}</span>
    </div>
    {ms !== null && <span className="connect-table__clock" aria-label={SIDE_NAME[side] + ' time remaining'}
      data-urgent={active && ms <= 10_000}>{clockText(ms)}</span>}
  </div>
}

const ICON_PATHS = {
  full: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  restore: 'M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5',
  settings: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  sound: 'M11 5 6 9H3v6h3l5 4V5Zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12',
  mute: 'M11 5 6 9H3v6h3l5 4V5Zm5 5 4 4m0-4-4 4',
}

function Icon({ name }: { name: keyof typeof ICON_PATHS }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON_PATHS[name]} /></svg>
}

export function ConnectTable({
  board, active, red, gold, redMs, goldMs, status, last = null, winning = NO_WIN, hint, onDrop,
  children, bottom = 1, result, timeControl, animate = true,
}: ConnectTableProps) {
  const [preferences, setPreferences] = useState(readPreferences)
  const [settings, setSettings] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [focusColumn, setFocusColumn] = useState(3)
  const [keyboardPreview, setKeyboardPreview] = useState<number | null>(null)
  const [pointerPreview, setPointerPreview] = useState<number | null>(null)
  const [transition, setTransition] = useState<{ position: string; cell: number } | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
  const audioRef = useRef<AudioContext | null>(null)
  const titleId = useId()
  const settingsId = useId()
  const helpId = useId()
  const position = board.join('')
  const finished = winning.length > 0 || Boolean(result) || board.every((cell) => cell !== 0)
  const playable = Boolean(onDrop) && !finished
  const landings = COLUMNS.map((column) => landingCell(board, column))
  const preview = pointerPreview ?? keyboardPreview
  const ghost = playable && preview !== null ? landings[preview] : -1
  const before = useRef({ position, board: [...board], result, line: winning.length > 0 })

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
    } catch {
      // Settings remain usable when storage is unavailable.
    }
  }, [preferences])

  useEffect(() => {
    const track = () => setFullscreen(document.fullscreenElement === sectionRef.current)
    document.addEventListener('fullscreenchange', track)
    return () => document.removeEventListener('fullscreenchange', track)
  }, [])

  useEffect(() => () => {
    void audioRef.current?.close().catch(() => undefined)
    audioRef.current = null
  }, [])

  useLayoutEffect(() => {
    const previous = before.current
    const line = winning.length > 0
    const changed = position !== previous.position
    const added = changed && last !== null && previous.board[last] === 0
      && (board[last] === 1 || board[last] === 2)
      && board.every((cell, index) => index === last || previous.board[index] === cell)
    const outcome = result && result !== previous.result ? result : line && !previous.line && !result ? 'line' : undefined
    before.current = { position, board: [...board], result, line }
    if (changed) setTransition(added && animate ? { position, cell: last } : null)
    if (!animate || (!added && !outcome)) return
    const row = added ? Math.floor(last / COLS) : -1
    if (preferences.sound) {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const delay = reducedMotion || row < 0 ? 0 : dropDuration(row) * .00072
      playImpact(audioRef.current, row, outcome, delay)
    }
    if (preferences.haptics) navigator.vibrate?.(outcome ? [18, 45, 24] : 12)
  }, [animate, board, last, position, preferences.haptics, preferences.sound, result, winning.length])

  function prepareAudio(enabled = preferences.sound) {
    if (!enabled || !window.AudioContext) return
    try {
      audioRef.current ??= new AudioContext()
      if (audioRef.current.state === 'suspended') void audioRef.current.resume().catch(() => undefined)
    } catch {
      // The board stays playable without audio.
    }
  }

  function drop(column: number) {
    if (!playable || landings[column] < 0) return
    prepareAudio()
    onDrop?.(column)
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, column: number) {
    if (!playable || event.altKey || event.ctrlKey || event.metaKey) return
    if (/^[1-7]$/.test(event.key)) {
      event.preventDefault()
      if (!event.repeat) {
        const target = Number(event.key) - 1
        buttonRefs.current[target]?.focus({ preventScroll: true })
        drop(target)
      }
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      setPointerPreview(null)
      const target = (column + (event.key === 'ArrowLeft' ? COLS - 1 : 1)) % COLS
      buttonRefs.current[target]?.focus({ preventScroll: true })
    } else if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
    }
  }

  async function toggleFullscreen() {
    if (expanded) {
      setExpanded(false)
      return
    }
    try {
      if (fullscreen) await document.exitFullscreen()
      else if (sectionRef.current?.requestFullscreen) await sectionRef.current.requestFullscreen()
      else setExpanded(true)
    } catch {
      if (!fullscreen) setExpanded(true)
    }
  }

  function renderPlayer(side: Side) {
    return <Player side={side} name={side === 1 ? red : gold} ms={side === 1 ? redMs : goldMs}
      active={!finished && side === active} symbols={preferences.symbols} />
  }

  const top = bottom === 1 ? 2 : 1
  const fullView = expanded || fullscreen
  const dropCell = animate && transition?.position === position ? transition.cell : null

  return <section ref={sectionRef} className="connect-table" aria-labelledby={titleId} data-theme={preferences.theme}
    data-expanded={fullView} data-animate={animate} onKeyDown={(event) => {
      if (event.key === 'Escape') {
        setExpanded(false)
        setSettings(false)
      }
    }}>
    <div className="connect-table__layout" data-side-panel={Boolean(children) || settings}>
      <div className="connect-table__main">
        <header className="connect-table__heading">
          <div className="connect-table__status" aria-live="polite" aria-atomic="true">
            {result && <span className="connect-table__result" data-result={result}>{RESULT_LABEL[result]}</span>}
            <h2 id={titleId}>{status || "Connect 4"}</h2>
          </div>
          <div className="connect-table__tools">
            {timeControl && <span className="connect-table__time">{timeControl}</span>}
            <button type="button" title={preferences.sound ? 'Mute sounds' : 'Unmute sounds'}
              aria-label={preferences.sound ? 'Mute sounds' : 'Unmute sounds'} onClick={() => {
                const sound = !preferences.sound
                setPreferences({ ...preferences, sound })
                prepareAudio(sound)
              }}><Icon name={preferences.sound ? 'sound' : 'mute'} /></button>
            <button type="button" title={fullView ? 'Exit fullscreen' : 'Fullscreen'}
              aria-label={fullView ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => void toggleFullscreen()}>
              <Icon name={fullView ? 'restore' : 'full'} />
            </button>
            <button type="button" title="Board settings" aria-label="Board settings" aria-expanded={settings}
              aria-controls={settings ? settingsId : undefined} onClick={() => setSettings(!settings)}>
              <Icon name="settings" />
            </button>
          </div>
        </header>
        {renderPlayer(top)}
        <div className="connect-table__assembly" data-numbered={preferences.numbers} data-playable={playable}>
          <div className="connect-table__column-strip" aria-hidden="true">
            {COLUMNS.map((column) => <span key={column} data-full={landings[column] < 0}
              data-preview={playable && preview === column} data-hint={hint === column}>
              {preferences.numbers ? column + 1 : <span className="connect-table__chevron" />}
            </span>)}
          </div>
          <div className="connect-table__frame">
            <div className="connect-table__grid" role="table" aria-label="Connect 4 position">
              {BOARD_ROWS.map((row) => <div key={row} className="connect-table__row" role="row">
                {COLUMNS.map((column) => {
                  const cell = row * COLS + column
                  const side = board[cell]
                  const winStep = winning.indexOf(cell)
                  return <div key={column} className="connect-table__well" role="cell" data-winning={winStep >= 0}>
                    <span className="connect-table__sr-only">
                      {'Row ' + (row + 1) + ', column ' + (column + 1) + ', '
                        + (side === 1 || side === 2 ? SIDE_NAME[side] : 'empty')
                        + (last === cell ? ', last move' : '') + (winStep >= 0 ? ', winning disc' : '')}
                    </span>
                  </div>
                })}
              </div>)}
            </div>
            <div className="connect-table__pieces" aria-hidden="true" data-line={winning.length > 0}>
              {board.map((side, cell) => {
                const row = Math.floor(cell / COLS)
                const winStep = winning.indexOf(cell)
                const falling = dropCell === cell
                return <div key={cell} className="connect-table__piece" data-ghost={ghost === cell}
                  data-last={last === cell} data-winning={winStep >= 0}
                  style={{ '--connect-win-delay': (winStep * 100 + (dropCell === null ? 0 : dropDuration(Math.floor(dropCell / COLS)))) + 'ms' } as CSSProperties}>
                  {(side === 1 || side === 2 || ghost === cell) && <span className="connect-table__drop" data-falling={falling}
                    style={falling ? {
                      '--connect-from': -(row + 1) * 100 + '%',
                      '--connect-drop-time': dropDuration(row) + 'ms',
                    } as CSSProperties : undefined}><Disc side={side === 1 || side === 2 ? side : active} symbols={preferences.symbols} /></span>}
                </div>
              })}
            </div>
          </div>
          <div className="connect-table__base" aria-hidden="true" />
          <p id={helpId} className="connect-table__sr-only">Focus the board and use 1 to 7 to drop a disc, or select a column with the left and right arrows and press Enter or Space.</p>
          <div className="connect-table__columns" role="group" aria-label="Drop discs" aria-describedby={playable ? helpId : undefined}>
            {COLUMNS.map((column) => <button key={column} ref={(element) => { buttonRefs.current[column] = element }}
              className="connect-table__column" type="button" data-column={column} data-full={landings[column] < 0}
              aria-label={'Column ' + (column + 1) + (landings[column] < 0 ? ', full' : hint === column ? ', marked' : '')}
              aria-disabled={!playable || landings[column] < 0} tabIndex={playable && focusColumn === column ? 0 : -1}
              onClick={() => drop(column)} onKeyDown={(event) => navigate(event, column)}
              onFocus={(event) => {
                setFocusColumn(column)
                setKeyboardPreview(event.currentTarget.matches(':focus-visible') ? column : null)
              }} onBlur={() => setKeyboardPreview(null)}
              onPointerEnter={(event) => { if (event.pointerType !== 'touch') setPointerPreview(column) }}
              onPointerDown={(event) => { if (event.isPrimary && event.button === 0) setPointerPreview(column) }}
              onPointerUp={(event) => { if (event.pointerType === 'touch') setPointerPreview(null) }}
              onPointerLeave={() => setPointerPreview(null)} onPointerCancel={() => setPointerPreview(null)} />)}
          </div>
        </div>
        {renderPlayer(bottom)}
      </div>

      {(settings || children) && <aside className="connect-table__panel" aria-label="Connect 4 controls">
        {settings && <div className="connect-table__settings" id={settingsId}>
          <label className="connect-table__theme">Board theme
            <select value={preferences.theme} onChange={(event) => setPreferences({ ...preferences, theme: event.target.value as Theme })}>
              {Object.entries(THEMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label><input type="checkbox" checked={preferences.symbols}
            onChange={(event) => setPreferences({ ...preferences, symbols: event.target.checked })} />Disc symbols</label>
          <label><input type="checkbox" checked={preferences.numbers}
            onChange={(event) => setPreferences({ ...preferences, numbers: event.target.checked })} />Column numbers</label>
          {typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && <label><input type="checkbox" checked={preferences.haptics}
            onChange={(event) => setPreferences({ ...preferences, haptics: event.target.checked })} />Vibration</label>}
        </div>}
        {children && <div className="connect-table__extras">{children}</div>}
      </aside>}
    </div>
  </section>
}
