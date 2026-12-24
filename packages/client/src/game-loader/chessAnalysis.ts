import { Chess } from 'chess.js'

type Choice = { from: string; to: string; promotion?: string; score?: number; engine: string }

// Only the training and finished-game views call this. Each search owns its worker.
export async function analyzeChess(fen: string, level: number, signal: AbortSignal): Promise<Choice> {
  signal.throwIfAborted()
  const game = new Chess(fen)
  const moves = game.moves({ verbose: true })
  if (!moves.length) throw new Error('No legal moves')
  const tier = Math.min(4, Math.max(0, level - 1))
  const random = () => moves[Math.floor(Math.random() * moves.length)]!
  const easy = Math.random() < [0.65, 0.25, 0.08, 0, 0][tier]!
  if (easy) return { ...random(), engine: 'Training' }
  try {
    return await new Promise<Choice>((resolve, reject) => {
      const worker = new Worker('/stockfish/stockfish-19-lite-single.js')
      const timer = window.setTimeout(stop, 8000)
      function dispose() {
        signal.removeEventListener('abort', stop)
        window.clearTimeout(timer)
        worker.terminate()
      }
      function stop() {
        dispose()
        reject(new Error('Search stopped'))
      }
      signal.addEventListener('abort', stop, { once: true })
      let score: number | undefined
      worker.onerror = stop
      worker.onmessageerror = stop
      worker.onmessage = ({ data }: MessageEvent<string>) => {
        if (data === 'uciok') {
          worker.postMessage('setoption name Skill Level value ' + [0, 3, 8, 14, 20][tier])
          worker.postMessage('isready')
        } else if (data === 'readyok') {
          worker.postMessage('position fen ' + fen)
          worker.postMessage('go movetime ' + [100, 160, 260, 420, 750][tier])
        } else if (data.startsWith('info ')) {
          const cp = data.match(/\bscore cp (-?\d+)/)
          if (!data.includes('multipv ') || data.includes('multipv 1 ')) {
            score = cp ? Number(cp[1]) * (game.turn() === 'w' ? 1 : -1) / 100 : undefined
          }
        } else if (data.startsWith('bestmove ')) {
          const move = moves.find(m => m.lan === data.split(' ')[1])
          if (!move) return stop()
          dispose()
          resolve({ from: move.from, to: move.to, promotion: move.promotion, score, engine: 'Stockfish 19' })
        }
      }
      worker.postMessage('uci')
    })
  } catch {
    signal.throwIfAborted()
    const weights = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
    const value = (m: typeof moves[number]) => m.san.includes('#') ? 100 :
      (m.captured ? weights[m.captured] : 0) + (m.promotion ? weights[m.promotion] : 0)
    const pick = moves.reduce((best, m) => value(m) > value(best) ? m : best, random())
    return { from: pick.from, to: pick.to, promotion: pick.promotion, engine: 'Basic fallback' }
  }
}
