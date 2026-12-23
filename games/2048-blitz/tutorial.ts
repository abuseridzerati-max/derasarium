import type { BlitzDir, BlitzState } from '@derasarium/shared'
import { preview } from './rules'
export const directions: BlitzDir[] = ['left', 'up', 'right', 'down']
export const drills = [
  { name: 'Pairs', board: [2, 2, 4, 4, 8, 8, 16, 16, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'Tight corner', board: [256, 128, 64, 32, 32, 16, 8, 4, 2, 4, 8, 16, 4, 4, 2, 0] },
  { name: 'One escape', board: [2, 4, 2, 4, 4, 2, 4, 2, 2, 4, 2, 4, 4, 2, 4, 4] },
]
export const lessons = [
  ['Movement', 'Slide in each of the four directions.'],
  ['First merge', 'Slide left to join two 2s into a 4.'],
  ['Multiple merges', 'Slide left. Both pairs merge in one move.'],
  ['New tiles', 'Slide right. A new tile appears only when the board changes.'],
  ['Scoring', 'Slide left to merge two 8s and earn 16 points.'],
  ['Corner strategy', 'Keep 128 at the top left. Slide up to build underneath it.'],
  ['Open space', 'Slide left to free space in two rows.'],
  ['Recovery', 'One pair left. Slide right to get the board moving again.'],
  ['Mini Blitz', 'Earn 20 points in 20 seconds. Try sliding left first.'],
]
export function lessonBoard(i: number) {
  const rows = [
    [0, 0, 0, 0, 0, 2],
    [2, 2],
    [2, 2, 4, 4],
    [4],
    [8, 8],
    [128, 0, 0, 0, 16, 0, 0, 0, 16],
    [8, 8, 4, 4, 2, 2, 16, 16],
    drills[2].board,
    drills[0].board,
  ]
  return [...rows[i], ...Array(16 - rows[i].length).fill(0)]
}
export function solved(i: number, s: BlitzState, used: Set<BlitzDir>, dir: BlitzDir) {
  return i === 0
    ? used.size === 4
    : i === 8
      ? s.score >= 20
      : dir === (i === 5 ? 'up' : i === 3 || i === 7 ? 'right' : 'left')
}
export function hint(board: number[]) {
  const rank = directions
    .map((dir) => {
      const next = preview(board, dir)
      const top = Math.max(...next.board)
      const corner = [0, 3, 12, 15].some((i) => next.board[i] === top)
      return { dir, next, value: next.points + next.board.filter((v) => !v).length * 8 + (corner ? 12 : 0) }
    })
    .filter((c) => c.next.board.some((v, i) => board[i] !== v))
    .sort((a, b) => b.value - a.value)[0]
  if (!rank) return { cells: [], message: 'No moves left. Undo or restart.' }
  const cells = rank.next.slides.filter((m) => m.merged).map((m) => m.from)
  return {
    cells,
    message:
      'Try ' +
      rank.dir +
      ' · ' +
      (rank.next.points ? 'merge for +' + rank.next.points : 'make space for your next pair'),
  }
}
