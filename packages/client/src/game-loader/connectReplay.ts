import type { ConnectGame, TurnMatchSeat } from '@derasarium/shared'
import { findDropRow, findWinningCells } from '@derasarium/games/connect-4/engine'

export function replayPosition(moves: number[]) {
  const board = Array<number>(42).fill(0)
  let last: number | null = null
  moves.forEach((col,i) => {
    const row = findDropRow(board,col)
    if (row < 0) return
    last = row * 7 + col
    board[last] = i%2 + 1
  })
  const active: 1 | 2 = moves.length%2 ? 2 : 1
  return { board, last, active, winning: findWinningCells(board, active === 1 ? 2 : 1) ?? [] }
}

export function gamePoints(games: ConnectGame[], seat: TurnMatchSeat) {
  return games.reduce((sum,g)=>sum+(g.winner===seat?1:g.winner===null?0.5:0),0)
}
