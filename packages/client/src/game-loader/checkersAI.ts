import { searchCheckers, type CheckersSide } from './checkersSearch'

export async function analyzeCheckers(
  board: number[], active: CheckersSide, chain: number | null, level: number, signal: AbortSignal,
): Promise<number[]> {
  signal.throwIfAborted()
  if (typeof Worker === 'undefined') return searchCheckers(board, active, chain, level)
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(new URL('./checkers.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      resolve(searchCheckers(board, active, chain, level))
      return
    }
    const close = () => {
      worker.terminate()
      signal.removeEventListener('abort', abort)
    }
    const abort = () => {
      close()
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = (event: MessageEvent<number[]>) => {
      close()
      resolve(event.data)
    }
    worker.onerror = () => {
      close()
      resolve(searchCheckers(board, active, chain, level))
    }
    worker.postMessage({ board, active, chain, level })
  })
}
