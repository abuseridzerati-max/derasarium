import {saveSnake,type RecordRun} from '../lib/snakeProgress'
import {saveBlitz,type BlitzResult} from '../lib/blitzProgress'
import {saveTower,type TowerResult} from '../lib/towerProgress'
import {savePenalty,type PenaltyRun} from '../lib/penaltyProgress'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { localDay, progressPrefix, readProgress, recordFinish, savePrism } from '../lib/playerProgress'
import PlayerProgress from './PlayerProgress'

type Finish = { snake?:RecordRun; blitz?:BlitzResult; tower?:TowerResult; penalty?:PenaltyRun; prismWin?:boolean; gameId: string; day: number; notify: (message: string) => void }
const Report = createContext<(finish: Finish) => void>(() => undefined)
const changed = 'derasarium:progress-changed'

// A game can finish before the initial session check. Keep the finish date
// and defer the write until we know which local player owns it.
export function ProgressProvider({ identity, children }: { identity: string | null; children: ReactNode }) {
  const pending = useRef<Finish[]>([])
  const report = useCallback((finish: Finish) => {
    if (!identity) {
      pending.current.push(finish)
      return
    }
    if(finish.snake)saveSnake(progressPrefix(identity),finish.snake)
    if(finish.blitz)saveBlitz(progressPrefix(identity),finish.blitz)
    if(finish.tower)saveTower(progressPrefix(identity),finish.tower)
    if(finish.penalty)savePenalty(progressPrefix(identity),finish.penalty)
    if(finish.prismWin)savePrism(identity, "win", 1)
    const message = recordFinish(identity, finish.gameId, finish.day)
    if (message !== undefined) window.dispatchEvent(new Event(changed))
    if (message) finish.notify(message)
  }, [identity])

  useEffect(() => {
    if (identity) pending.current.splice(0).forEach(report)
  }, [identity, report])

  return <Report.Provider value={report}>{children}</Report.Provider>
}

export function ProgressReceipt({ gameId }: { gameId: string }) {
  return useProgressReceipt(gameId, gameId)
}

// Capture completion on receipt of a result, even when presentation is
// delayed by a final reveal. Only display feedback for the current result.
export function useProgressReceipt(gameId: string, resultId?: string, prismWin=false, penalty?:PenaltyRun,tower?:TowerResult,blitz?:BlitzResult,snake?:RecordRun) {
  const report = useContext(Report)
  const reported = useRef<string | undefined>(undefined)
  const [receipt, setReceipt] = useState<{ id: string; text: string }>()
  useEffect(() => {
    if (!resultId || reported.current === resultId) return
    reported.current = resultId
    report({
      gameId, prismWin, penalty,tower,blitz,snake, day: localDay(),
      notify: text => {
        if (reported.current === resultId) setReceipt({ id: resultId, text })
      },
    })
  }, [report, gameId, resultId, prismWin, penalty,tower,blitz,snake])
  const text = receipt && receipt.id === resultId ? receipt.text : undefined
  return text ? (
    <p role="status" style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--font-size-sm)', color: 'var(--color-primary-hover)' }}>
      {text}
    </p>
  ) : null
}

export function HomeProgress({ identity, onPractice, disabled }: {
  identity: string
  onPractice: (id: string, title: string) => void
  disabled: boolean
}) {
  const [progress, setProgress] = useState(() => readProgress(identity))
  useEffect(() => {
    let timer: number
    function refresh() {
      const now = new Date()
      setProgress(readProgress(identity, localDay(now)))
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, midnight.getTime() - now.getTime() + 50)
    }
    function sync(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(progressPrefix(identity))) refresh()
    }
    refresh()
    window.addEventListener('storage', sync)
    window.addEventListener(changed, refresh)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('storage', sync)
      window.removeEventListener(changed, refresh)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [identity])
  return <PlayerProgress progress={progress} disabled={disabled}
    onPlay={() => onPractice(progress.game.id, progress.game.title)} />
}
