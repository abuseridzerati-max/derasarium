import type { PenaltyClashKickRecord as Kick, PenaltyClashSeat as Seat } from '@derasarium/shared'
export type PenaltyRun = { history: Kick[]; seat: Seat; won: boolean; full: boolean; id: string }
const milestones = [
  ['strike', 'First Strike', 'Score a goal.', 1],
  ['hands', 'Safe Hands', 'Make a save.', 1],
  ['bins', 'Top Bins', 'Score in a top corner.', 1],
  ['ice', 'Ice Cold', 'Score the winning penalty.', 1],
  ['wall', 'The Wall', 'Save three penalties in a shootout.', 3],
  ['clean', 'Flawless', 'Convert all five regulation penalties.', 1],
  ['tip', 'Fingertips', 'Make a fingertip save.', 1],
  ['sudden', 'Sudden Hero', 'Win in sudden death.', 1],
  ['perfect', 'Perfect Technique', 'Time five shots perfectly.', 5],
  ['wins', 'Shootout Specialist', 'Win ten shootouts.', 10],
] as const
const memory = new Map<string, Record<string, number>>()
function read(key: string): Record<string, number> {
  const cached = memory.get(key)
  if (cached) return cached
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '{}')
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  } catch {
    return {}
  }
}
export function penaltyProgress(prefix: string) {
  const r = read(prefix + 'penalty')
  return milestones.map(([id, title, description, target]) => ({
    id: 'penalty-' + id,
    title,
    description,
    target,
    value: Number.isSafeInteger(r[id]) ? Math.max(0, r[id]) : 0,
  }))
}
export function savePenalty(prefix: string, run: PenaltyRun) {
  const key = prefix + 'penalty',
    r = read(key),
    { seat, history, full, won, id } = run
  if (!history.length || r['done-' + id]) return
  const shots = history.filter((k) => k.shooter === seat),
    saves = history.filter((k) => k.keeper === seat && k.outcome.includes('save'))
  const last = history[history.length - 1]
  const best = (name: string, n: number) => {
    r[name] = Math.max(r[name] || 0, n)
  }
  best('strike', shots.filter((k) => k.scored).length)
  best('hands', saves.length)
  best(
    'bins',
    +shots.some((k) => k.scored && Math.abs(k.trajectory.targetX) >= 0.64 && k.trajectory.targetY >= 0.66),
  )
  best('tip', +saves.some((k) => k.outcome === 'fingertip_save'))
  r.perfect =
    (r.perfect || 0) + shots.filter((k) => !k.timedOut && k.trajectory.timingGrade === 'perfect').length
  if (full) {
    best('wall', saves.length)
    best('clean', +(shots.length >= 5 && shots.slice(0, 5).every((k) => k.scored && !k.suddenDeath)))
    best('ice', +(won && last.scored && last.shooter === seat))
    best('sudden', +(won && last.suddenDeath))
    if (won) r.wins = (r.wins || 0) + 1
  }
  r['done-' + id] = 1
  for (const old of Object.keys(r)
    .filter((k) => k.startsWith('done-'))
    .slice(0, -24))
    delete r[old]
  try {
    localStorage.setItem(key, JSON.stringify(r))
    memory.delete(key)
  } catch {
    memory.set(key, r)
  }
}
