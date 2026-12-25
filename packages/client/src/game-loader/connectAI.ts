import { quickConnectColumn } from './connectSearch'

export async function suggestColumn(board: number[], side: 1 | 2, level: number, signal: AbortSignal): Promise<number> {
  signal.throwIfAborted()
  if (typeof Worker === 'undefined') return quickConnectColumn(board, side)
  let worker: Worker
  try {
    worker = new Worker(new URL('./connect.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return quickConnectColumn(board, side)
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(fallback, 1500)
    function close() {
      clearTimeout(timer)
      worker.terminate()
      signal.removeEventListener('abort', abort)
    }
    function abort() {
      close()
      reject(signal.reason)
    }
    function fallback() {
      close()
      resolve(quickConnectColumn(board, side))
    }
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = (event: MessageEvent<number>) => {
      close()
      resolve(event.data)
    }
    worker.onerror = fallback
    worker.onmessageerror = fallback
    try {
      worker.postMessage({ board, side, level })
    } catch {
      fallback()
    }
  })
}
