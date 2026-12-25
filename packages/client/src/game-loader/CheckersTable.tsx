import {
  applyCheckersMovePure, checkersSounds, getCaptureMovesForPiece, getLegalCheckersMoves, getSimpleMovesForPiece,
  isKingPiece, ownerOfPiece, type CheckersMove,
} from '@derasarium/games/checkers/engine'
import { indexToAlgebraic } from '@derasarium/games/checkers/constants'
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import './checkers-table.css'

type Side = 1 | 2
type CheckersTableProps = {
  board: number[]
  active: Side
  chain: number | null
  paths: number[][]
  side: Side
  red: string
  black: string
  redMs: number | null
  blackMs: number | null
  timeControl: string
  onMove?: (from: number, to: number) => void
  premoves?: boolean
  disabled?: boolean
  finished?: boolean
  hint?: number[]
  status?: string
  actions?: ReactNode
  children?: ReactNode
}

const THEMES = ['Royal Walnut', 'Emerald Club', 'Midnight Slate', 'Classic'] as const
const PREFERENCES = 'derasarium.checkers.appearance.v1'
const CELLS = Array.from({ length: 64 }, (_, index) => index)
const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
}
type Theme = typeof THEMES[number]
type Move = { from: number; to: number }
type Position = { board: number[]; active: Side; chain: number | null }
type Queue = Position & {
  move: Move
  side: Side
  prefix: string
  turnIndex: number
  playedSteps: number
}
type Transition = Move & { key: string; captured: number; crowned: boolean }
type Drag = {
  position: string
  from: number
  pointer: number
  startX: number
  startY: number
  x: number
  y: number
  dragging: boolean
}

function readPreferences(): { theme: Theme; coordinates: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFERENCES) ?? '{}')
    return { theme: THEMES.find((theme) => theme === saved?.theme) ?? THEMES[0], coordinates: saved?.coordinates === true }
  } catch {
    return { theme: THEMES[0], coordinates: false }
  }
}

function opposite(side: Side): Side {
  return side === 1 ? 2 : 1
}

function sideName(side: Side) {
  return side === 1 ? 'Red' : 'Black'
}

function isDark(index: number) {
  return (Math.floor(index / 8) + index % 8) % 2 === 1
}

function squareNumber(index: number) {
  return 32 - Math.floor(index / 2)
}

function isJump(from: number, to: number) {
  return Math.abs(Math.floor(from / 8) - Math.floor(to / 8)) === 2
}

function notation(path: number[]) {
  return path.map(squareNumber).join(path.length > 1 && isJump(path[0], path[1]) ? 'x' : '-')
}

function clockText(ms: number) {
  if (ms > 0 && ms < 10_000) return (Math.ceil(ms / 100) / 10).toFixed(1)
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return String(Math.floor(seconds / 60)) + ':' + String(seconds % 60).padStart(2, '0')
}

function confirmedOpponentTurn(queue: Queue, paths: number[][], position: Position) {
  if (position.chain !== null || paths.length !== queue.turnIndex + 1) return false
  const path = paths[queue.turnIndex]
  if (!path || path.length <= queue.playedSteps + 1) return false
  const board = [...queue.board]
  let active = queue.active
  let chain = queue.chain
  for (let index = queue.playedSteps + 1; index < path.length; index++) {
    if (active !== queue.active) return false
    const result = applyCheckersMovePure(board, active, chain, path[index - 1], path[index])
    if (!result.ok) return false
    active = result.nextPlayer
    chain = result.nextChainFromIdx
  }
  return active === position.active && chain === position.chain && board.every((piece, index) => piece === position.board[index])
}

function Stone({ piece }: { piece: number }) {
  return <span className="checkers-table__stone" data-side={ownerOfPiece(piece)} data-king={isKingPiece(piece)} aria-hidden="true">
    <span className="checkers-table__stone-face">
      {isKingPiece(piece) && <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <path d="m5 10 6 5 5-8 5 8 6-5-3.5 13h-15L5 10Z" fill="currentColor" stroke="#754111" strokeWidth="1.25" strokeLinejoin="round" />
        <path d="M10 25h12M11 20h10" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        <path d="m15 16 1-1.5 1 1.5-1 1.5-1-1.5Z" fill="#754111" />
      </svg>}
    </span>
  </span>
}

function PlayerBar({ side, name, ms, active, captures }: {
  side: Side; name: string; ms: number | null; active: boolean; captures: number
}) {
  return <div className="checkers-table__player" data-active={active}>
    <span className="checkers-table__avatar"><Stone piece={side === 1 ? 1 : 3} /></span>
    <div className="checkers-table__identity">
      <strong title={name}>{name}</strong>
      <span>{sideName(side)}</span>
    </div>
    {captures > 0 && <span className="checkers-table__captures" role="img" aria-label={String(captures) + ' pieces captured'}>
      {Array.from({ length: Math.min(captures, 4) }, (_, index) => <Stone key={index} piece={side === 1 ? 3 : 1} />)}
      {captures > 4 && <span>+{captures - 4}</span>}
    </span>}
    {ms !== null && <span className="checkers-table__clock" aria-label={sideName(side) + ' clock, ' + clockText(ms)}
      data-urgent={active && ms <= 10_000}>{clockText(ms)}</span>}
  </div>
}

function Icon({ name }: { name: 'flip' | 'full' | 'restore' | 'settings' | 'sound' | 'mute' }) {
  const paths = {
    flip: 'M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4',
    full: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
    restore: 'M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5',
    settings: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
    sound: 'M11 5 6 9H3v6h3l5 4V5Zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12',
    mute: 'M11 5 6 9H3v6h3l5 4V5Zm5 5 4 4m0-4-4 4',
  }
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}

export function CheckersTable({
  board, active, chain, paths, side, red, black, redMs, blackMs, timeControl, onMove,
  premoves = false, disabled = false, finished = false, hint, status, actions, children,
}: CheckersTableProps) {
  const [preferences, setPreferences] = useState(readPreferences)
  const [flipped, setFlipped] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [settings, setSettings] = useState(false)
  const [muted, setMuted] = useState(() => checkersSounds.isMuted())
  const [selection, setSelection] = useState<{ square: number; position: string } | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; position: string } | null>(null)
  const [focus, setFocus] = useState(side === 1 ? 42 : 21)
  const [queue, setQueue] = useState<Queue | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [transition, setTransition] = useState<Transition | null>(null)
  const queueRef = useRef<Queue | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const historyRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const settingsId = useId()
  const helpId = useId()

  const waiting = side !== active
  const playable = Boolean(onMove) && !disabled && !finished
  const canSelect = playable && (!waiting || premoves)
  const orientation = flipped ? opposite(side) : side
  const visual = (index: number) => orientation === 1 ? index : 63 - index
  const ledger = paths.map((path) => '|' + path.join(',') + ',').join('')
  const position = board.join('') + ':' + active + ':' + (chain ?? '') + ':' + ledger
  const lastPath = paths.at(-1)
  const lastFrom = lastPath?.at(-2)
  const lastTo = lastPath?.at(-1)
  const legal = useMemo(() => playable && !waiting ? getLegalCheckersMoves(board, side, chain) : [],
    [board, chain, playable, side, waiting])
  const mandatory = !waiting && legal.some((move) => move.capturedIdx !== null)
  const selected = canSelect ? !waiting && chain !== null ? chain : selection?.position === position ? selection.square : null : null
  const liveDrag = drag?.position === position && canSelect ? drag : null
  const queued = playable && waiting && premoves && queue?.side === side && ledger.startsWith(queue.prefix) ? queue : null
  const previous = useRef({ key: position, ledger, board: [...board], finished })

  function options(from: number): CheckersMove[] {
    if (!waiting) return legal.filter((move) => move.from === from)
    if (ownerOfPiece(board[from]) !== side) return []
    return [...getSimpleMovesForPiece(board, from), ...getCaptureMovesForPiece(board, from)]
  }

  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCES, JSON.stringify(preferences))
    } catch {
      // The controls still apply when local storage is unavailable.
    }
  }, [preferences])

  useEffect(() => {
    const track = () => setFullscreen(document.fullscreenElement === sectionRef.current)
    document.addEventListener('fullscreenchange', track)
    return () => document.removeEventListener('fullscreenchange', track)
  }, [])

  useEffect(() => {
    if (historyRef.current) historyRef.current.scrollTop = historyRef.current.scrollHeight
  }, [ledger])

  useEffect(() => {
    const before = previous.current
    if (before.key === position && before.finished === finished) return
    previous.current = { key: position, ledger, board: [...board], finished }
    const ended = finished && !before.finished
    if (ended && !muted) checkersSounds.playGameOver()
    if (before.key === position) return

    setTransition(null)
    if (lastFrom === undefined || lastTo === undefined || ledger === before.ledger || !ledger.startsWith(before.ledger)) return
    const moved = before.board[lastFrom]
    if (!moved || ownerOfPiece(moved) !== ownerOfPiece(board[lastTo]) || board[lastFrom] || before.board[lastTo]) return
    const captured = isJump(lastFrom, lastTo) ? before.board[(lastFrom + lastTo) / 2] : 0
    const crowned = !isKingPiece(moved) && isKingPiece(board[lastTo])
    setTransition({ key: position, from: lastFrom, to: lastTo, captured, crowned })
    if (ended || muted) return
    if (crowned) checkersSounds.playKing()
    else if (captured) checkersSounds.playCapture()
    else checkersSounds.playMove()
  }, [board, finished, lastFrom, lastTo, ledger, muted, position])

  useEffect(() => {
    const planned = queueRef.current
    if (!planned) return
    const valid = playable && premoves && planned.side === side && ledger.startsWith(planned.prefix)
    if (valid && waiting) return
    queueRef.current = null
    setQueue(null)
    if (!valid || !onMove || !confirmedOpponentTurn(planned, paths, { board, active, chain })) return
    const { from, to } = planned.move
    if (legal.some((move) => move.from === from && move.to === to)) onMove(from, to)
    else setFeedback({ position, text: 'Premove cleared. That move is no longer available.' })
  }, [active, board, chain, ledger, legal, onMove, paths, playable, position, premoves, side, waiting])

  function clearQueue() {
    queueRef.current = null
    setQueue(null)
  }

  function explain(text: string) {
    setFeedback({ text, position })
  }

  function unavailable() {
    if (!waiting && chain !== null) return 'Continue jumping with the highlighted piece.'
    if (mandatory) return 'A capture is required. Choose a highlighted piece or landing square.'
    return waiting ? 'Choose an available premove landing square.' : 'Choose a highlighted landing square.'
  }

  function focusSquare(square: number) {
    setFocus(square)
    boardRef.current?.querySelector<HTMLButtonElement>('[data-square="' + square + '"]')?.focus({ preventScroll: true })
  }

  function chooseTarget(from: number, to: number) {
    if (!canSelect || !onMove || !options(from).some((move) => move.to === to)) return false
    setSelection(null)
    setFeedback(null)
    if (!waiting) {
      clearQueue()
      onMove(from, to)
      return true
    }
    const next = {
      move: { from, to }, side, prefix: ledger, board: [...board], active, chain,
      turnIndex: paths.length - Number(chain !== null && paths.length > 0),
      playedSteps: chain !== null ? Math.max(0, (lastPath?.length ?? 0) - 1) : 0,
    }
    queueRef.current = next
    setQueue(next)
    return true
  }

  function activate(square: number) {
    setFocus(square)
    if (!canSelect) return
    if (selected !== null && chooseTarget(selected, square)) return
    if (selected === square && (waiting || chain === null)) {
      setSelection(null)
      setFeedback(null)
      return
    }
    if (ownerOfPiece(board[square]) === side) {
      if (!options(square).length) {
        explain(mandatory || (!waiting && chain !== null) ? unavailable() : 'That piece has no available moves.')
        return
      }
      clearQueue()
      setSelection({ square, position })
      setFeedback(null)
    } else if (selected !== null) {
      explain(unavailable())
    } else if (queued) {
      clearQueue()
    } else {
      explain(mandatory ? unavailable() : 'Select one of your pieces first.')
    }
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>, square: number) {
    const shift = ARROWS[event.key]
    if (shift) {
      event.preventDefault()
      const index = visual(square)
      const nextRow = Math.min(7, Math.max(0, Math.floor(index / 8) + shift[0]))
      const nextColumn = Math.min(7, Math.max(0, index % 8 + shift[1]))
      focusSquare(visual(nextRow * 8 + nextColumn))
    }
    if (event.key === 'Escape') {
      setSelection(null)
      setFeedback(null)
      clearQueue()
    }
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, from: number) {
    if (!event.isPrimary || event.button !== 0 || !canSelect || !options(from).length) return
    dragRef.current = { position, from, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, x: 0, y: 0, dragging: false }
  }

  function updateDrag(event: PointerEvent<HTMLDivElement>) {
    const current = dragRef.current
    if (!current || current.pointer !== event.pointerId || current.position !== position || !canSelect) return
    if (!current.dragging && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 7) return
    if (!current.dragging) {
      event.currentTarget.setPointerCapture(event.pointerId)
      clearQueue()
      setSelection({ square: current.from, position })
      setFeedback(null)
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const next = { ...current, dragging: true, x: event.clientX - rect.left, y: event.clientY - rect.top }
    dragRef.current = next
    setDrag(next)
  }

  function endDrag(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const current = dragRef.current
    if (!current || current.pointer !== event.pointerId) return
    dragRef.current = null
    setDrag(null)
    if (!current.dragging || cancelled || current.position !== position) return
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('[data-square]')
    if (target && boardRef.current?.contains(target)) {
      const square = Number(target.dataset.square)
      focusSquare(square)
      if (!chooseTarget(current.from, square) && square !== current.from) explain(unavailable())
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
      setExpanded(!fullscreen)
    }
  }

  const first = (paths.length - Number(chain !== null && paths.length > 0)) % 2 === 0 ? active : opposite(active)
  const offset = Number(first === 2)
  const counts = [0, 0, 0]
  paths.forEach((path, index) => {
    const mover = (index + offset) % 2 === 0 ? 1 : 2
    counts[mover] += path.slice(1).filter((to, step) => isJump(path[step], to)).length
  })
  const renderedTransition = transition?.key === position ? transition : null
  const targets = selected === null ? [] : options(selected)
  const top = opposite(orientation)
  const turn = sideName(active)
  const boardStatus = status || (finished ? 'Game over' : onMove && !waiting ? 'Your turn' : turn + ' to move')
  const guidance = finished ? null : feedback?.position === position ? feedback.text : chain !== null
    ? waiting || !onMove ? turn + ' must finish the jump sequence.' : 'Keep jumping with the selected piece.'
    : mandatory ? 'Capture required. Jump with a marked piece.' : null

  function renderPlayer(player: Side) {
    return <PlayerBar side={player} name={player === 1 ? red : black} ms={player === 1 ? redMs : blackMs}
      active={!finished && active === player} captures={counts[player]} />
  }

  return <section className="checkers-table" ref={sectionRef} aria-labelledby={titleId} data-theme={preferences.theme}
    data-expanded={expanded || fullscreen} onKeyDown={(event) => {
      if (event.key === 'Escape') {
        setExpanded(false)
        setSettings(false)
      }
    }}>
    <div className="checkers-table__main">
      <header className="checkers-table__state" aria-live="polite" data-forced={Boolean(guidance && (chain !== null || mandatory))}>
        <h2 id={titleId}>{boardStatus}</h2>
        {guidance && <p>{guidance}</p>}
      </header>
      {renderPlayer(top)}
      <div className="checkers-table__frame">
        <p className="checkers-table__sr-only" id={helpId}>Use arrow keys to navigate the board and Enter or Space to select a piece or landing square.</p>
        <div ref={boardRef} className="checkers-table__board" role="group" aria-label="Checkers board" aria-describedby={helpId}
          onPointerMove={updateDrag} onPointerUp={endDrag} onPointerCancel={(event) => endDrag(event, true)}
          onLostPointerCapture={(event) => endDrag(event, true)}
          onPointerLeave={() => { if (!dragRef.current?.dragging) dragRef.current = null }}>
          {CELLS.map((cell) => {
            const index = visual(cell)
            const piece = board[index]
            const target = targets.find((move) => move.to === index)
            const origin = (mandatory || (!waiting && chain !== null)) && legal.some((move) => move.from === index)
            const selectedCell = selected === index
            const accessible = ownerOfPiece(piece) === side && canSelect && options(index).length > 0
            const arrived = renderedTransition?.to === index ? renderedTransition : null
            const capture = renderedTransition?.captured && (renderedTransition.from + renderedTransition.to) / 2 === index ? renderedTransition : null
            const from = arrived ? visual(arrived.from) : cell
            const style = arrived ? {
              '--checkers-shift-x': (from % 8 - cell % 8) * 100 + '%',
              '--checkers-shift-y': (Math.floor(from / 8) - Math.floor(cell / 8)) * 100 + '%',
            } as CSSProperties : undefined
            const label = isDark(index) ? 'Square ' + squareNumber(index) : indexToAlgebraic(index) + ', light square'
            const occupied = piece ? ', ' + sideName(ownerOfPiece(piece) === 1 ? 1 : 2) + (isKingPiece(piece) ? ' king' : ' piece') : ', empty'
            return <button type="button" key={index} className="checkers-table__square" data-square={index}
              data-dark={isDark(index)} data-last={lastFrom === index || lastTo === index} data-forced={origin}
              data-selected={selectedCell} data-hint={Boolean(hint?.includes(index))}
              data-queued={queued?.move.from === index || queued?.move.to === index}
              data-draggable={accessible} data-arriving={Boolean(arrived)}
              aria-label={label + occupied + (origin ? ', capture required' : '') + (target ? ', available landing' : '')}
              aria-pressed={selectedCell} tabIndex={focus === index ? 0 : -1}
              onFocus={() => setFocus(index)} onClick={() => activate(index)}
              onPointerDown={(event) => startDrag(event, index)} onKeyDown={(event) => handleKey(event, index)}>
              {preferences.coordinates && isDark(index) && <span className="checkers-table__coordinate" aria-hidden="true">{squareNumber(index)}</span>}
              {capture && <span key={'capture-' + capture.key} className="checkers-table__removed"><Stone piece={capture.captured} /></span>}
              {piece > 0 && <span key={arrived?.key ?? index} className="checkers-table__piece" style={style}
                data-move={arrived ? arrived.captured ? 'jump' : 'slide' : undefined} data-crowned={Boolean(arrived?.crowned)}
                data-dragged={liveDrag?.from === index}><Stone piece={piece} /></span>}
              {target && <span className="checkers-table__target" data-capture={target.capturedIdx !== null} data-premove={waiting} aria-hidden="true" />}
            </button>
          })}
          {liveDrag && board[liveDrag.from] > 0 && <span className="checkers-table__drag" style={{ left: liveDrag.x, top: liveDrag.y }}>
            <Stone piece={board[liveDrag.from]} />
          </span>}
        </div>
      </div>
      {renderPlayer(orientation)}
    </div>

    <aside className="checkers-table__panel" aria-label="Checkers controls and moves">
      <div className="checkers-table__toolbar">
        {timeControl && <span className="checkers-table__time">{timeControl}</span>}
        <div className="checkers-table__tools">
          <button type="button" title="Flip board" aria-label="Flip board" onClick={() => setFlipped(!flipped)}><Icon name="flip" /></button>
          <button type="button" title={expanded || fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            aria-label={expanded || fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => void toggleFullscreen()}>
            <Icon name={expanded || fullscreen ? 'restore' : 'full'} />
          </button>
          <button type="button" title={muted ? 'Unmute sounds' : 'Mute sounds'} aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
            onClick={() => setMuted(checkersSounds.toggleMute())}><Icon name={muted ? 'mute' : 'sound'} /></button>
          <button type="button" title="Board settings" aria-label="Board settings" aria-expanded={settings} aria-controls={settingsId}
            onClick={() => setSettings(!settings)}><Icon name="settings" /></button>
        </div>
      </div>
      {settings && <div className="checkers-table__settings" id={settingsId}>
        <label>Board theme<select value={preferences.theme} onChange={(event) => setPreferences({ ...preferences, theme: event.target.value as Theme })}>
          {THEMES.map((theme) => <option key={theme}>{theme}</option>)}
        </select></label>
        <label><input type="checkbox" checked={preferences.coordinates}
          onChange={(event) => setPreferences({ ...preferences, coordinates: event.target.checked })} />Square numbers</label>
      </div>}
      {queued && <div className="checkers-table__queue">
        <span role="status">Premove {notation([queued.move.from, queued.move.to])}</span>
        <button type="button" onClick={clearQueue}>Cancel</button>
      </div>}
      <div className="checkers-table__notation">
        <h3>Move history</h3>
        <div className="checkers-table__history" ref={historyRef} tabIndex={0} aria-label="Move history">
          {paths.length === 0 ? <p>No moves yet</p> : <table aria-label="Portable Draughts Notation">
            <thead><tr><th scope="col">Turn</th><th scope="col">Red</th><th scope="col">Black</th></tr></thead>
            <tbody>{Array.from({ length: Math.ceil((paths.length + offset) / 2) }, (_, turnIndex) => {
              const redIndex = turnIndex * 2 - offset
              return <tr key={turnIndex}>
                <th scope="row">{turnIndex + 1}</th>
                {[redIndex, redIndex + 1].map((index) => <td key={index} data-current={index === paths.length - 1}>
                  {paths[index] && notation(paths[index])}
                </td>)}
              </tr>
            })}</tbody>
          </table>}
        </div>
      </div>
      {(actions || children) && <div className="checkers-table__extras">{actions}{children}</div>}
    </aside>
  </section>
}
