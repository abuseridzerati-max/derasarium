import { searchConnect, type ConnectSide } from './connectSearch'

self.onmessage = (event: MessageEvent<{ board: number[]; side: ConnectSide; level: number }>) => {
  const { board, side, level } = event.data
  self.postMessage(searchConnect(board, side, level))
}
