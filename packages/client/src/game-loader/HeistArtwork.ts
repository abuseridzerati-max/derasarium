import { useCallback, useEffect, useState } from 'react'
import type { MemoryHeistEngine } from '@derasarium/games/memory-heist/engine'

export function useHeistArtwork(engine: MemoryHeistEngine) {
  const [artwork, setArtwork] = useState(engine.artworkStatus)
  useEffect(() => {
    let current = true
    setArtwork('loading')
    void engine.loadArtwork().then(ready => {
      if (current) setArtwork(ready ? 'ready' : 'failed')
    })
    return () => { current = false }
  }, [engine])
  const retry = useCallback(() => {
    setArtwork('loading')
    void engine.retryArtwork().then(ready => setArtwork(ready ? 'ready' : 'failed'))
  }, [engine])
  return { artwork, retry }
}
