import { useEffect, useRef, useState } from 'react'
import { SnakeAudio } from '@derasarium/games/neon-snake'
export const seconds = (ticks: number) =>
  Math.floor(ticks / 3600) + ':' + String(Math.floor(ticks / 60) % 60).padStart(2, '0')
const defaults = {
  music: false,
  effects: true,
  haptic: true,
  reduced: false,
  scheme: 'Both',
  left: false,
  threshold: 18,
}
function settings() {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem('temple-controls') ?? '{}') } as typeof defaults
  } catch {
    return defaults
  }
}
export function useTemple() {
  const [prefs, change] = useState(settings)
  const mounted = useRef(false)
  const [audio] = useState(() => {
    const a = new SnakeAudio()
    a.pause(true)
    return a
  })
  useEffect(() => {
    audio.set(prefs.music, prefs.effects, prefs.haptic)
    try {
      localStorage.setItem('temple-controls', JSON.stringify(prefs))
    } catch {
      /* private browsing */
    }
  }, [prefs, audio])
  useEffect(() => {
    const wake = () => audio.unlock()
    mounted.current = true
    window.addEventListener('pointerdown', wake)
    window.addEventListener('keydown', wake)
    return () => {
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('keydown', wake)
      mounted.current = false
      queueMicrotask(() => {
        if (!mounted.current) audio.destroy()
      })
    }
  }, [audio])
  return { prefs, change, audio }
}
