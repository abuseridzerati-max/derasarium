import { GAME_MANIFEST_MAP } from '@derasarium/shared'

// Process-local totals only. Failed launches and abandoned searches are not samples.
const totals = new Map<string, { count: number; ms: number }>()

export function recordPairWait(gameId: string, pairedAt: number, ...starts: (number | undefined)[]) {
  if (!Object.hasOwn(GAME_MANIFEST_MAP, gameId)) return
  const total = totals.get(gameId) ?? { count: 0, ms: 0 }
  for (const start of starts) {
    if (!start || !Number.isSafeInteger(pairedAt - start) || start > pairedAt) continue
    total.ms += pairedAt - start
    total.count++
  }
  totals.set(gameId, total)
}

export function measuredWait(gameId: string) {
  const total = totals.get(gameId)
  return {
    waitSamples: total?.count ?? 0,
    averageWaitMs: total?.count ? Math.round(total.ms / total.count) : null,
  }
}
