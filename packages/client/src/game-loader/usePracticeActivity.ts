import { useCallback, useEffect, useRef } from 'react'
import { trackActivity } from '../lib/activity'

export function usePracticeActivity(gameId: string | undefined) {
  const active = useRef(false)
  const mounted = useRef(false)

  const start = useCallback(() => {
    if (!gameId || active.current) return
    active.current = true
    trackActivity('practice_start', gameId)
  }, [gameId])

  const end = useCallback((completed: boolean) => {
    if (!gameId || !active.current) return
    active.current = false
    trackActivity(completed ? 'practice_finish' : 'practice_abandon', gameId)
  }, [gameId])

  useEffect(() => {
    if (!gameId) return
    mounted.current = true
    function handlePageHide(event: PageTransitionEvent) {
      if (!event.persisted) end(false)
    }
    window.addEventListener('pagehide', handlePageHide)
    return () => {
      mounted.current = false
      window.removeEventListener('pagehide', handlePageHide)
      // StrictMode tears down and replays setup before this microtask runs.
      queueMicrotask(() => {
        if (!mounted.current) end(false)
      })
    }
  }, [end, gameId])

  return { start, end }
}
