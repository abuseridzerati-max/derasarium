import { searchCheckers, type CheckersSide } from './checkersSearch'

self.onmessage = (event: MessageEvent<{ board: number[]; active: CheckersSide; chain: number | null; level: number }>) => {
  const { board, active, chain, level } = event.data
  self.postMessage(searchCheckers(board, active, chain, level))
}
