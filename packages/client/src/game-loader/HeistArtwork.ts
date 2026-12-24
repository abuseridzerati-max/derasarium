import { useEffect, useState } from 'react'
import type { MemoryHeistEngine } from '@derasarium/games/memory-heist/engine'

type Load = { engine: MemoryHeistEngine; index: number; status: 'ready' | 'failed' }

export function useHeistArtwork(engine: MemoryHeistEngine) {
  // Only practice can look ahead. The server supplies each competitive frame.
  const index = engine.pvpMode ? -1 : engine.roundIndex
  const [result, setResult] = useState<Load>()
  useEffect(() => {
    let active = true
    let loading = false
    let timer: number | undefined
    let delay = 2000
    const load = async () => {
      if (!active || loading) return
      window.clearTimeout(timer)
      loading = true
      const ready = index < 0 ? await engine.loadArtwork(true) : await engine.loadPracticeArtwork(index)
      if (!active) return
      setResult({ engine, index, status: ready ? 'ready' : 'failed' })
      if (ready || index < 0) return
      loading = false
      timer = window.setTimeout(load, delay)
      delay = Math.min(30000, delay * 2)
    }
    void load()
    window.addEventListener('online', load)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.removeEventListener('online', load)
    }
  }, [engine, index])
  const artwork = result?.engine === engine && result.index === index ? result.status : 'loading'
  return { artwork, index } as const
}
