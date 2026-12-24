import { chessSounds } from '@derasarium/games/blitz-chess/engine'
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js'
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { ChessPiece, type PieceStyle } from './ChessPieces'
import './chess-table.css'

type ChessMove = { from: string; to: string; promotion?: string }
type ChessTableProps = {
  fen: string
  moves: string[]
  side: Color
  white: string
  black: string
  whiteMs: number | null
  blackMs: number | null
  timeControl: string
  onMove?: (move: ChessMove) => void
  premoves?: boolean
  disabled?: boolean
  finished?: boolean
  hint?: { from: string; to: string }
  status?: string
  actions?: ReactNode
  children?: ReactNode
}

const FILES = 'abcdefgh'
const RANKS = '12345678'
const PROMOTIONS = ['q', 'r', 'b', 'n'] as const
const PIECE_NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' }
const VALUES = { k: 0, q: 9, r: 5, b: 3, n: 3, p: 1 }
const CAPTURE_ORDER = ['q', 'r', 'b', 'n', 'p'] as const
const PALETTES = ['Walnut', 'Forest', 'Slate'] as const
const PREFERENCES_KEY = 'derasarium.chess.appearance.v1'
type Palette = typeof PALETTES[number]
type Preferences = { palette: Palette; pieces: PieceStyle; autoQueen: boolean }
type Queue = { move: ChessMove; fen: string; ply: number; side: Color }
type Promotion = { move: ChessMove; fen: string; waiting: boolean }
type Drag = {
  pointerId: number
  fen: string
  from: Square
  x: number
  y: number
  startX: number
  startY: number
  active: boolean
}

function readPreferences(): Preferences {
  const defaults: Preferences = { palette: 'Walnut', pieces: 'classic', autoQueen: false }
  try {
    const stored = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}') as Partial<Preferences> | null
    return {
      palette: stored?.palette && PALETTES.includes(stored.palette) ? stored.palette : defaults.palette,
      pieces: stored?.pieces === 'carved' ? 'carved' : defaults.pieces,
      autoQueen: stored?.autoQueen === true,
    }
  } catch {
    return defaults
  }
}

function readPosition(fen: string) {
  try {
    return new Chess(fen)
  } catch {
    return new Chess()
  }
}

function readHistory(moves: string[], initialFen?: string) {
  const game = new Chess(initialFen)
  const history: Move[] = []
  for (const san of moves) {
    try {
      history.push(game.move(san, { strict: true }))
    } catch {
      break
    }
  }
  return { history, fen: game.fen() }
}

function findTransition(before: string, after: string) {
  if (before === after) return undefined
  return readPosition(before).moves({ verbose: true }).find((move) => move.after === after)
}

function squareAt(file: number, rank: number): Square {
  return (FILES[file] + RANKS[rank]) as Square
}

function targetsForPremove(game: Chess, from: Square, side: Color): Square[] {
  const piece = game.get(from)
  if (piece?.color !== side) return []

  const file = FILES.indexOf(from[0])
  const rank = RANKS.indexOf(from[1])
  const targets: Square[] = []
  function add(x: number, y: number, emptyOnly = false) {
    if (x < 0 || x > 7 || y < 0 || y > 7) return false
    const square = squareAt(x, y)
    const occupant = game.get(square)
    if (occupant?.color !== side && (!emptyOnly || !occupant)) targets.push(square)
    return !occupant
  }

  if (piece.type === 'p') {
    const forward = side === 'w' ? 1 : -1
    if (add(file, rank + forward, true) && rank === (side === 'w' ? 1 : 6)) {
      add(file, rank + 2 * forward, true)
    }
    add(file - 1, rank + forward)
    add(file + 1, rank + forward)
    return targets
  }

  if (piece.type === 'n') {
    for (const [dx, dy] of [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]) {
      add(file + dx, rank + dy)
    }
    return targets
  }

  const orthogonal = [[1, 0], [-1, 0], [0, 1], [0, -1]]
  const diagonal = [[1, 1], [-1, -1], [1, -1], [-1, 1]]
  const directions = piece.type === 'b' ? diagonal : piece.type === 'r' ? orthogonal : [...orthogonal, ...diagonal]
  for (const [dx, dy] of directions) {
    for (let steps = 1; steps <= (piece.type === 'k' ? 1 : 7); steps++) {
      if (!add(file + steps * dx, rank + steps * dy)) break
    }
  }
  if (piece.type === 'k' && from === (side === 'w' ? 'e1' : 'e8')) {
    const rights = game.getCastlingRights(side)
    if (rights.k && !game.get(squareAt(5, rank)) && !game.get(squareAt(6, rank))) add(6, rank, true)
    if (rights.q && !game.get(squareAt(3, rank)) && !game.get(squareAt(2, rank)) && !game.get(squareAt(1, rank))) add(2, rank, true)
  }
  return targets
}

function material(game: Chess, history: Move[], hasFullHistory: boolean) {
  const points: Record<Color, number> = { w: 0, b: 0 }
  const counts: Record<Color, Record<PieceSymbol, number>> = {
    w: { k: 0, q: 0, r: 0, b: 0, n: 0, p: 0 },
    b: { k: 0, q: 0, r: 0, b: 0, n: 0, p: 0 },
  }
  const captured: Record<Color, PieceSymbol[]> = { w: [], b: [] }
  for (const row of game.board()) {
    for (const piece of row) {
      if (!piece) continue
      points[piece.color] += VALUES[piece.type]
      counts[piece.color][piece.type] += 1
    }
  }
  if (hasFullHistory) {
    for (const move of history) {
      if (move.captured) captured[move.color].push(move.captured)
    }
  } else {
    for (const color of ['w', 'b'] as const) {
      const opponent = color === 'w' ? 'b' : 'w'
      for (const type of CAPTURE_ORDER) {
        const difference = counts[color][type] - counts[opponent][type]
        for (let count = 0; count < difference; count++) captured[color].push(type)
      }
    }
  }
  return { points, captured }
}

function clockText(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  if (ms > 0 && ms <= 9900) return (Math.ceil(ms / 100) / 10).toFixed(1)
  return String(Math.floor(seconds / 60)) + ':' + String(seconds % 60).padStart(2, '0')
}

function PlayerBar({ color, name, ms, active, captures, advantage, pieces }: {
  color: Color
  name: string
  ms: number | null
  active: boolean
  captures: PieceSymbol[]
  advantage: number
  pieces: PieceStyle
}) {
  const opponent = color === 'w' ? 'b' : 'w'
  return <div className="chess-table__player" data-active={active}>
    <span className="chess-table__side" data-color={color} title={color === 'w' ? 'White' : 'Black'} />
    <div className="chess-table__identity">
      <span className="chess-table__name" title={name}>{name}</span>
      {(captures.length > 0 || advantage > 0) && <span className="chess-table__material">
        {captures.length > 0 && <span className="chess-table__captures" role="img" aria-label={'Pieces captured: ' + captures.map((piece) => PIECE_NAME[piece]).join(', ')}>
          {CAPTURE_ORDER.map((type) => captures.filter((piece) => piece === type).map((_, index) => (
            <ChessPiece key={type + index} color={opponent} type={type} style={pieces} />
          )))}
        </span>}
        {advantage > 0 && <span className="chess-table__advantage" title="Material advantage">+{advantage}</span>}
      </span>}
    </div>
    {ms !== null && <span className="chess-table__clock" aria-label={(color === 'w' ? 'White' : 'Black') + ' clock'}
      data-urgent={active && ms <= 10_000}>{clockText(ms)}</span>}
  </div>
}

function TableIcon({ name }: { name: 'flip' | 'full' | 'restore' | 'settings' }) {
  const strokes = {
    flip: 'M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4',
    full: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
    restore: 'M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5',
    settings: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  }
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={strokes[name]} /></svg>
}

export function ChessTable({
  fen, moves, side, white, black, whiteMs, blackMs, timeControl, onMove,
  premoves = false, disabled = false, finished = false, hint, status, actions, children,
}: ChessTableProps) {
  const [preferences, setPreferences] = useState(readPreferences)
  const [flipped, setFlipped] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [settings, setSettings] = useState(false)
  const [selection, setSelection] = useState<{ square: Square; fen: string } | null>(null)
  const [focusSquare, setFocusSquare] = useState<Square>(side === 'w' ? 'e2' : 'e7')
  const [promotion, setPromotion] = useState<Promotion | null>(null)
  const [queue, setQueue] = useState<Queue | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const queueRef = useRef<Queue | null>(null)
  const [muted, setMuted] = useState(() => chessSounds.isMuted())
  const previousPly = useRef(moves.length)
  const pendingFen = useRef<string | null>(null)
  const tableRef = useRef<HTMLElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const historyRef = useRef<HTMLDivElement>(null)
  const firstPromotionRef = useRef<HTMLButtonElement>(null)
  const settingsId = useId()
  const titleId = useId()

  const game = useMemo(() => readPosition(fen), [fen])
  const normalizedFen = game.fen()
  const [fallbackMove, setFallbackMove] = useState<{ fen: string; move?: Move }>({ fen: normalizedFen })
  const initialFen = useRef(moves.length === 0 ? normalizedFen : undefined)
  const { turn, isMate, isCheck, isDraw } = useMemo(() => ({
    turn: game.turn(),
    isMate: game.isCheckmate(),
    isCheck: game.isCheck(),
    isDraw: game.isDraw(),
  }), [game])
  const gameOver = isMate || isDraw
  const playable = Boolean(onMove) && !disabled && !finished && !gameOver
  const waiting = turn !== side
  const canSelect = playable && (!waiting || premoves)
  const orientation = flipped ? (side === 'w' ? 'b' : 'w') : side
  const visualFiles = orientation === 'w' ? [...FILES] : [...FILES].reverse()
  const visualRanks = orientation === 'w' ? [...RANKS].reverse() : [...RANKS]
  const selected = canSelect && selection?.fen === normalizedFen ? selection.square : null
  const activePromotion = playable && promotion?.fen === normalizedFen ? promotion : null
  const fullHistory = useMemo(() => readHistory(moves, initialFen.current), [moves])
  const hasFullHistory = fullHistory.history.length === moves.length && fullHistory.fen === normalizedFen
  const lastMove = hasFullHistory ? fullHistory.history.at(-1) : fallbackMove.fen === normalizedFen ? fallbackMove.move : undefined
  useEffect(() => {
    const advanced = moves.length === previousPly.current + 1
    previousPly.current = moves.length
    if (!advanced || !onMove || muted || !lastMove) return
    if (isCheck) chessSounds.playCheck()
    else if (lastMove.captured) chessSounds.playCapture()
    else chessSounds.playMove()
  }, [isCheck, lastMove, moves.length, muted, onMove])
  const capturedPiece = lastMove?.captured
    ? { type: lastMove.captured, square: lastMove.isEnPassant() ? lastMove.to[0] + lastMove.from[1] : lastMove.to }
    : null
  const materialState = useMemo(() => material(game, fullHistory.history, hasFullHistory), [game, fullHistory.history, hasFullHistory])
  const legalMoves = useMemo(() => playable && !waiting ? game.moves({ verbose: true }) : [], [game, playable, waiting])
  const selectedMoves = selected ? legalMoves.filter((move) => move.from === selected) : []
  const selectedTargets = selected
    ? waiting ? targetsForPremove(game, selected, side) : selectedMoves.map((move) => move.to)
    : []
  const turnName = turn === 'w' ? 'White' : 'Black'
  const boardStatus = status || (isMate ? 'Checkmate' : finished ? 'Game over' : !onMove ? turnName + ' to move' :
    isDraw ? 'Draw' : waiting ? 'Waiting for ' + turnName.toLowerCase() : 'Your turn')

  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences))
    } catch {
      // The controls still apply when local storage is unavailable.
    }
  }, [preferences])

  useEffect(() => {
    const trackFullscreen = () => setFullscreen(document.fullscreenElement === tableRef.current)
    document.addEventListener('fullscreenchange', trackFullscreen)
    return () => document.removeEventListener('fullscreenchange', trackFullscreen)
  }, [])

  useEffect(() => {
    if (historyRef.current) historyRef.current.scrollTop = historyRef.current.scrollHeight
  }, [moves.length])

  useEffect(() => {
    if (activePromotion) firstPromotionRef.current?.focus()
  }, [activePromotion])

  useEffect(() => {
    setFallbackMove((previous) => {
      if (previous.fen === normalizedFen) return previous
      return { fen: normalizedFen, move: hasFullHistory ? undefined : findTransition(previous.fen, normalizedFen) }
    })
  }, [normalizedFen, hasFullHistory])

  useEffect(() => {
    if (pendingFen.current !== normalizedFen) pendingFen.current = null
    const planned = queueRef.current
    if (!planned) return
    if (playable && premoves && planned.side === side && planned.fen === normalizedFen && planned.ply === moves.length) return

    queueRef.current = null
    setQueue(null)
    if (!onMove || !playable || !premoves || planned.side !== side || waiting || pendingFen.current === normalizedFen) return
    if (moves.length !== planned.ply + 1 && moves.length !== 0) return
    if (!findTransition(planned.fen, normalizedFen)) return
    if (legalMoves.some((move) => move.from === planned.move.from && move.to === planned.move.to && move.promotion === planned.move.promotion)) {
      pendingFen.current = normalizedFen
      onMove(planned.move)
    }
  }, [legalMoves, moves.length, normalizedFen, onMove, playable, premoves, side, waiting])

  function cancelQueue() {
    queueRef.current = null
    setQueue(null)
  }

  function focusBoardSquare(square: Square) {
    setFocusSquare(square)
    boardRef.current?.querySelector<HTMLButtonElement>('[data-square="' + square + '"]')?.focus({ preventScroll: true })
  }

  function submit(move: ChessMove, forPremove: boolean) {
    setSelection(null)
    setPromotion(null)
    if (!playable || !onMove) return
    if (forPremove && waiting && premoves) {
      const planned = { move, fen: normalizedFen, ply: moves.length, side }
      queueRef.current = planned
      setQueue(planned)
    } else if (!forPremove && !waiting) {
      cancelQueue()
      onMove(move)
    }
  }

  function chooseTarget(from: Square, to: Square) {
    if (!canSelect) return false
    const options = legalMoves.filter((move) => move.from === from && move.to === to)
    if (waiting ? !targetsForPremove(game, from, side).includes(to) : options.length === 0) return false
    const promotes = waiting
      ? game.get(from)?.type === 'p' && (to[1] === '8' || to[1] === '1')
      : options.some((move) => Boolean(move.promotion))
    if (promotes && !preferences.autoQueen) {
      setPromotion({ move: { from, to }, fen: normalizedFen, waiting })
    } else {
      submit(promotes ? { from, to, promotion: 'q' } : { from, to }, waiting)
    }
    return true
  }

  function activate(square: Square) {
    setFocusSquare(square)
    if (!canSelect || activePromotion) return
    if (selected && chooseTarget(selected, square)) return
    if (game.get(square)?.color === side && selected !== square) {
      cancelQueue()
      setSelection({ square, fen: normalizedFen })
    } else {
      setSelection(null)
      if (queue) cancelQueue()
    }
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>, square: Square, row: number, column: number) {
    const shifts: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    const shift = shifts[event.key]
    if (shift) {
      event.preventDefault()
      const rank = visualRanks[Math.min(7, Math.max(0, row + shift[0]))]
      const file = visualFiles[Math.min(7, Math.max(0, column + shift[1]))]
      focusBoardSquare((file + rank) as Square)
    }
    if (event.key === 'Escape') {
      setSelection(null)
      cancelQueue()
      focusBoardSquare(square)
    }
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, square: Square) {
    if (event.button !== 0 || !event.isPrimary || !canSelect || activePromotion || game.get(square)?.color !== side) return
    const next = { pointerId: event.pointerId, fen: normalizedFen, from: square, startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY, active: false }
    dragRef.current = next
  }

  function updateDrag(event: PointerEvent<HTMLDivElement>) {
    const current = dragRef.current
    if (!current || current.pointerId !== event.pointerId) return
    if (!current.active && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 7) return
    if (!current.active) {
      event.currentTarget.setPointerCapture(event.pointerId)
      cancelQueue()
      setSelection({ square: current.from, fen: normalizedFen })
    }
    const next = { ...current, x: event.clientX, y: event.clientY, active: true }
    dragRef.current = next
    setDrag(next)
  }

  function endDrag(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const current = dragRef.current
    if (!current || current.pointerId !== event.pointerId) return
    dragRef.current = null
    setDrag(null)
    if (!current.active || cancelled || current.fen !== normalizedFen) return
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('[data-square]')
    const square = target?.dataset.square as Square | undefined
    if (square && target && boardRef.current?.contains(target)) {
      focusBoardSquare(square)
      chooseTarget(current.from, square)
    }
  }

  async function toggleFullscreen() {
    if (expanded) {
      setExpanded(false)
      return
    }
    try {
      if (fullscreen) {
        await document.exitFullscreen()
      } else if (tableRef.current?.requestFullscreen) {
        await tableRef.current.requestFullscreen()
      } else {
        setExpanded(true)
      }
    } catch {
      setExpanded(!fullscreen)
    }
  }

  function renderPlayer(color: Color) {
    const opponent = color === 'w' ? 'b' : 'w'
    return <PlayerBar color={color} name={color === 'w' ? white : black} ms={color === 'w' ? whiteMs : blackMs}
      active={!finished && !gameOver && turn === color} captures={materialState.captured[color]}
      advantage={materialState.points[color] - materialState.points[opponent]} pieces={preferences.pieces} />
  }

  const queueActive = playable && premoves && queue?.fen === normalizedFen && queue.side === side
  const draggedPiece = drag && game.get(drag.from)
  const boardBounds = drag ? boardRef.current?.getBoundingClientRect() : undefined
  const startsWithBlack = (moves.length % 2 === 0 ? turn : turn === 'w' ? 'b' : 'w') === 'b'
  const whiteOffset = Number(startsWithBlack)
  const firstMoveNumber = Number(normalizedFen.split(' ')[5]) - Math.floor((moves.length + whiteOffset) / 2)
  const moveNumberCount = moves.length === 0 ? 0 : Math.ceil((moves.length + whiteOffset) / 2)
  const showPanel = !!(actions || children)

  return <section ref={tableRef} className="chess-table" data-palette={preferences.palette.toLowerCase()}
    data-expanded={expanded || fullscreen} aria-labelledby={titleId}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && !activePromotion) {
        setExpanded(false)
        setSettings(false)
      }
    }}>
    <div className="chess-table__main">
      {renderPlayer(orientation === 'w' ? 'b' : 'w')}
      <div className="chess-table__frame">
        <div ref={boardRef} className="chess-table__board" aria-label="Chessboard" role="group"
          onPointerMove={updateDrag} onPointerUp={endDrag} onPointerCancel={(event) => endDrag(event, true)}
          onPointerLeave={() => { if (!dragRef.current?.active) dragRef.current = null }}>
          {visualRanks.flatMap((rank, row) => visualFiles.map((file, column) => {
            const square = (file + rank) as Square
            const piece = game.get(square)
            const checked = piece?.type === 'k' && piece.color === turn && isCheck
            const target = selectedTargets.includes(square)
            const captureTarget = Boolean(piece) || selectedMoves.some((move) => move.to === square && move.isEnPassant())
            const onLastMove = lastMove?.from === square || lastMove?.to === square
            const queued = queueActive && (queue?.move.from === square || queue?.move.to === square)
            const hinted = hint?.from === square || hint?.to === square
            let slideFrom = lastMove?.to === square ? lastMove.from : undefined
            if (piece?.type === 'r' && (lastMove?.isKingsideCastle() || lastMove?.isQueensideCastle()) && rank === lastMove.to[1]) {
              if (lastMove.isKingsideCastle() && file === 'f') slideFrom = ('h' + rank) as Square
              if (lastMove.isQueensideCastle() && file === 'd') slideFrom = ('a' + rank) as Square
            }
            const slide = slideFrom && piece && drag?.from !== square
            const style = slide && slideFrom ? {
              '--chess-slide-x': (visualFiles.indexOf(slideFrom[0]) - column) * 100 + '%',
              '--chess-slide-y': (visualRanks.indexOf(slideFrom[1]) - row) * 100 + '%',
            } as CSSProperties : undefined
            const label = square + (piece ? ', ' + (piece.color === 'w' ? 'white ' : 'black ') + PIECE_NAME[piece.type] : ', empty') +
              (checked ? ', in check' : '') + (target ? ', available move' : '')
            return <button key={square} type="button" className="chess-table__square" data-square={square}
              data-dark={(row + column) % 2 === 1} data-last={onLastMove} data-selected={selected === square}
              data-hint={hinted} data-queued={queued} data-check={checked} data-mate={checked && isMate}
              data-playable={canSelect} data-draggable={canSelect && piece?.color === side}
              aria-label={label} aria-pressed={selected === square} tabIndex={!activePromotion && focusSquare === square ? 0 : -1}
              onFocus={() => setFocusSquare(square)} onClick={() => activate(square)}
              onKeyDown={(event) => handleKey(event, square, row, column)} onPointerDown={(event) => startDrag(event, square)}>
              {column === 0 && <span className="chess-table__rank" aria-hidden="true">{rank}</span>}
              {row === 7 && <span className="chess-table__file" aria-hidden="true">{file}</span>}
              {capturedPiece?.square === square && lastMove && <span key={'capture-' + lastMove.after} className="chess-table__captured">
                <ChessPiece color={lastMove.color === 'w' ? 'b' : 'w'} type={capturedPiece.type} style={preferences.pieces} />
              </span>}
              {piece && <span key={slide ? 'slide-' + lastMove.after : square}
                className="chess-table__piece" data-slide={Boolean(slide)} data-dragging={drag?.from === square} style={style}>
                <ChessPiece color={piece.color} type={piece.type} style={preferences.pieces} />
              </span>}
              {target && <span className="chess-table__target" data-capture={captureTarget} data-waiting={waiting} />}
            </button>
          }))}
          {drag && draggedPiece && boardBounds && <span className="chess-table__drag" style={{
            left: drag.x - boardBounds.left, top: drag.y - boardBounds.top,
          }}><ChessPiece color={draggedPiece.color} type={draggedPiece.type} style={preferences.pieces} /></span>}
          {activePromotion && <div className="chess-table__promotion" role="dialog" aria-label="Choose a promotion piece"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                setPromotion(null)
                focusBoardSquare(activePromotion.move.to as Square)
              }
              if (event.key === 'Tab') {
                const controls = Array.from(event.currentTarget.querySelectorAll('button'))
                const active = controls.indexOf(document.activeElement as HTMLButtonElement)
                if ((event.shiftKey && active === 0) || (!event.shiftKey && active === controls.length - 1)) {
                  event.preventDefault()
                  controls[event.shiftKey ? controls.length - 1 : 0]?.focus()
                }
              }
            }}>
            <div className="chess-table__promotion-card">
              <strong>Promote pawn</strong>
              <div className="chess-table__promotion-options">
                {PROMOTIONS.map((piece, index) => <button key={piece} type="button" ref={index === 0 ? firstPromotionRef : undefined}
                  onClick={() => {
                    submit({ ...activePromotion.move, promotion: piece }, activePromotion.waiting)
                    focusBoardSquare(activePromotion.move.to as Square)
                  }}>
                  <ChessPiece color={side} type={piece} style={preferences.pieces} />{PIECE_NAME[piece]}
                </button>)}
              </div>
              <button type="button" className="chess-table__text-button" onClick={() => {
                setPromotion(null)
                focusBoardSquare(activePromotion.move.from as Square)
              }}>Cancel</button>
            </div>
          </div>}
        </div>
      </div>
      {renderPlayer(orientation)}
    </div>
    <aside className="chess-table__panel">
      <header className="chess-table__header">
        <div className="chess-table__heading">
          {timeControl && <span className="chess-table__time-control">{timeControl}</span>}
          <h2 id={titleId} aria-live="polite">{boardStatus}</h2>
          {isCheck && !isMate && <span className="chess-table__check-note">Check</span>}
        </div>
        <div className="chess-table__tools">
          <button type="button" aria-label="Flip board" title="Flip board" onClick={() => setFlipped((value) => !value)}>
            <TableIcon name="flip" />
          </button>
          <button type="button" aria-label={expanded || fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            title={expanded || fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => void toggleFullscreen()}>
            <TableIcon name={expanded || fullscreen ? 'restore' : 'full'} />
          </button>
          <button type="button" aria-label="Board settings" title="Board settings" aria-expanded={settings} aria-controls={settingsId}
            onClick={() => setSettings((value) => !value)}><TableIcon name="settings" /></button>
        </div>
      </header>
      {settings && <div className="chess-table__settings" id={settingsId}>
        <label><input type="checkbox" checked={!muted} onChange={event => {
          chessSounds.setMuted(!event.target.checked)
          setMuted(!event.target.checked)
        }} />Move sounds</label>
        <label>Board<select value={preferences.palette} onChange={(event) => {
          const palette = event.target.value as Palette
          setPreferences((value) => ({ ...value, palette }))
        }}>{PALETTES.map((palette) => <option key={palette}>{palette}</option>)}</select></label>
        <label>Pieces<select value={preferences.pieces} onChange={(event) => {
          const pieces = event.target.value as PieceStyle
          setPreferences((value) => ({ ...value, pieces }))
        }}><option value="classic">Classic</option><option value="carved">Carved</option></select></label>
        <label className="chess-table__checkbox"><input type="checkbox" checked={preferences.autoQueen}
          onChange={(event) => {
            const autoQueen = event.target.checked
            setPreferences((value) => ({ ...value, autoQueen }))
          }} />Automatically promote to queen</label>
      </div>}
      {queueActive && <div className="chess-table__premove" role="status">
        <span>Premove · {queue.move.from} to {queue.move.to}</span>
        <button type="button" className="chess-table__text-button" onClick={cancelQueue}>Cancel</button>
      </div>}
      <div className="chess-table__notation">
        <h3>Moves</h3>
        <div className="chess-table__history" ref={historyRef} tabIndex={0} aria-label="Move history">
          {moves.length === 0 ? <p>No moves yet</p> : <table aria-label="Chess notation">
            <thead className="chess-table__sr-only"><tr><th scope="col">Turn</th><th scope="col">White</th><th scope="col">Black</th></tr></thead>
            <tbody>{Array.from({ length: moveNumberCount }, (_, index) => {
              const whiteIndex = index * 2 - whiteOffset
              const blackIndex = whiteIndex + 1
              return <tr key={index}><th scope="row">{firstMoveNumber + index}.</th>
                <td data-current={whiteIndex === moves.length - 1}>{moves[whiteIndex]}</td>
                <td data-current={blackIndex === moves.length - 1}>{moves[blackIndex]}</td>
              </tr>
            })}</tbody>
          </table>}
        </div>
      </div>
      {showPanel && <div className="chess-table__extras">{actions}{children}</div>}
    </aside>
  </section>
}
