import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../lib/api'
import { featuredBracket, type HomeCatalog } from '../lib/featuredBracket'
import { getLibraryTitle } from '../lib/library'
import { ChevronRightIcon, TrophyIcon } from './icons'

export default function FeaturedBracket({ onOpen }: { onOpen: (id: string, title: string) => void }) {
  const marker = useRef<HTMLDivElement>(null)
  const [feature, setFeature] = useState<ReturnType<typeof featuredBracket>>()

  useEffect(() => {
    const target = marker.current
    if (!target || !('IntersectionObserver' in window)) return
    let nearby = false
    let request: AbortController | undefined
    let refresh: number | undefined
    function stop() {
      window.clearInterval(refresh)
      request?.abort()
    }
    function load() {
      request?.abort()
      const controller = new AbortController()
      request = controller
      const timeout = window.setTimeout(() => {
        controller.abort()
        setFeature(undefined)
      }, 6000)
      controller.signal.addEventListener('abort', () => window.clearTimeout(timeout))
      apiFetch<HomeCatalog>('/api/competitions/templates?currency=COINS', { signal: controller.signal })
        .then(data => { if (!controller.signal.aborted) setFeature(featuredBracket(data)) })
        .catch(() => { if (!controller.signal.aborted) setFeature(undefined) })
        .finally(() => window.clearTimeout(timeout))
    }
    function sync() {
      stop()
      if (!nearby || document.hidden) {
        setFeature(undefined)
        return
      }
      load()
      refresh = window.setInterval(load, 30_000)
    }
    const observer = new IntersectionObserver(([entry]) => {
      nearby = entry.isIntersecting
      sync()
    }, { rootMargin: '240px' })
    observer.observe(target)
    document.addEventListener('visibilitychange', sync)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
      stop()
    }
  }, [])

  return (
    <div ref={marker}>
      {feature && (
        <button className="arcade-bracket" onClick={() => onOpen(feature.game.id, feature.game.title)}>
          <TrophyIcon size={22} />
          <span>
            <strong>{getLibraryTitle(feature.game)} · Coins knockout</strong>
            <span>{feature.count} of {feature.capacity} seats filled</span>
          </span>
          <span>View tournaments <ChevronRightIcon size={16} /></span>
        </button>
      )}
    </div>
  )
}
