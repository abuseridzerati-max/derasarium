import type { Color, PieceSymbol } from 'chess.js'
import type { ReactNode } from 'react'

export type PieceStyle = 'classic' | 'carved'

const classic: Record<PieceSymbol, ReactNode> = {
  p: <><path d="M17 46h30l-4-7-6-5 1-5h3v-4h-5a8 8 0 1 0-8 0h-5v4h3l1 5-6 5z" /><path d="M21 39h22M26 29h12" className="chess-piece-detail" /></>,
  r: <><path d="M15 13h8v7h5v-7h8v7h5v-7h8v14l-6 4v12l6 6H15l6-6V31l-6-4z" /><path d="M17 27h30M21 43h22M22 32h20" className="chess-piece-detail" /></>,
  n: <><path d="M16 49h34v-8c0-14-3-25-17-29l-3-5-4 8-7 3-9 13 5 5 7-2 8-7c0 9-11 10-14 18z" /><path d="M31 14c8 4 13 13 12 27M18 43h30M15 29l3 1M23 22h2" className="chess-piece-detail" /></>,
  b: <><path d="M13 49l4-6 8-3 2-6-5-4c-4-5-1-11 8-17a4 4 0 1 1 4 0c9 6 12 12 8 17l-5 4 2 6 8 3 4 6z" /><path d="M23 32h18M26 40h12M34 18l-7 9" className="chess-piece-detail" /></>,
  q: <><path d="M15 46l5-9-5-18 11 12 1-15 5 12 5-12 1 15 11-12-5 18 5 9z" /><circle cx="14" cy="15" r="3" /><circle cx="27" cy="12" r="3" /><circle cx="37" cy="12" r="3" /><circle cx="50" cy="15" r="3" /><path d="M21 36h22M18 42h28" className="chess-piece-detail" /></>,
  k: <><path d="M32 7v13m-6-8h12M17 47l4-10c-8-3-12-12-6-16 6-4 13 0 17 7 4-7 11-11 17-7 6 4 2 13-6 16l4 10z" /><path d="M22 37h20M19 43h26M32 28v8" className="chess-piece-detail" /></>,
}

const carved: Record<PieceSymbol, ReactNode> = {
  p: <><path d="m32 11 9 7-3 10-6 4-6-4-3-10zM28 33h8l5 8 5 5H18l5-5z" /><path d="M26 41h12" className="chess-piece-detail" /></>,
  r: <><path d="M15 16h9v6h4v-6h8v6h4v-6h9v12l-8 6v7l7 6H16l7-6v-7l-8-6z" /><path d="M24 34h16M24 41h16" className="chess-piece-detail" /></>,
  n: <><path d="m18 46 8-11-10 2-5-7 12-13 7-2 6-6 2 6 9 4 5 15-4 12z" /><path d="m29 23-3 2m12-7 7 16-3 7H24" className="chess-piece-detail" /></>,
  b: <><path d="m32 10 13 15-6 11 3 6 6 5H16l6-5 3-6-6-11z" /><path d="m35 19-7 9m-2 9h12m-13 5h14" className="chess-piece-detail" /></>,
  q: <><path d="m11 19 15 8 6-15 6 15 15-8-10 18 5 10H16l5-10z" /><path d="m32 5 3 3-3 4-3-4zM21 37h22m-21 5h20" className="chess-piece-detail" /></>,
  k: <><path d="M32 7v15m-7-10h14M14 23l9-4 9 8 9-8 9 4-7 14 5 10H16l5-10z" /><path d="M21 37h22m-21 5h20m-10-15v9" className="chess-piece-detail" /></>,
}

export function ChessPiece({ color, type, style }: { color: Color; type: PieceSymbol; style: PieceStyle }) {
  return <svg className={`chess-piece chess-piece--${color}`} viewBox="0 0 64 58" aria-hidden="true" focusable="false">
    {style === 'classic' ? classic[type] : carved[type]}
  </svg>
}
