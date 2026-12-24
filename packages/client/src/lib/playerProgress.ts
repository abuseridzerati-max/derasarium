import {snakeBook,snakeBadges} from './snakeProgress'
import {blitzBook,blitzBadges} from './blitzProgress'
import {towerBook,towerBadges} from './towerProgress'
import {penaltyProgress} from './penaltyProgress'
import type { GameOverPayload } from '@derasarium/shared'
import { GAME_MANIFESTS, type GameManifest, type MatchResolvedPayload } from '@derasarium/shared'

export type PlayerProgressView = {
  game: GameManifest
  dailyDone: boolean
  streak: number
  bestStreak: number
  week: boolean[]
  weekday: number
  weeklyGoal: number
  achievements: { id: string; title: string; description: string; value: number; target: number }[]
  temporary: boolean
}

const games = GAME_MANIFESTS.filter(game => game.modes.includes('practice'))
const weeklyGoal = 3
const fallback = new Map<string, number[]>()

// Convert the local calendar date, not the current UTC instant. Adjacent
// dates remain one unit apart across both daylight saving transitions.
export function localDay(date = new Date()) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
}

export function dailyGame(day: number): GameManifest {
  return games[((day % games.length) + games.length) % games.length]
}

export function completedMatch(result: MatchResolvedPayload) {
  if (result.outcome === 'void' || result.you.status !== 'completed') return false
  if (['quit', 'backgrounded'].includes(result.you.reason)) return false
  // Turn-based games share the same terminal reason between both players.
  return result.outcome === 'win' || !['disconnect', 'forfeit', 'resignation'].includes(result.you.reason)
}

// Store only local day numbers, separated by identity and game. Concurrent
// finishes of two different games never overwrite each other's activity.
export function progressPrefix(identity: string) {
  return identity + ':progress:v1:'
}

function readDays(key: string) {
  let raw: string | null
  const memory = fallback.get(key)
  if (memory) return { days: memory, temporary: true }
  try {
    raw = localStorage.getItem(key)
  } catch {
    return { days: [], temporary: true }
  }
  try {
    const values: unknown = JSON.parse(raw ?? '[]')
    const days: number[] = Array.isArray(values)
      ? values.filter(day => Number.isInteger(day) && day > 0 && day < 1_000_000)
      : []
    return { days, temporary: false }
  } catch {
    return { days: [], temporary: false }
  }
}

const prismMemory = new Map<string,number>()
export function prismValue(identity:string|null, stat:string) {
  if(!identity) return 0
  const key = progressPrefix(identity)+'prism:'+stat
  if(prismMemory.has(key))return prismMemory.get(key)!
  try {
    const value=Number(localStorage.getItem(key))
    return Number.isSafeInteger(value)&&value>0 ? value : 0
  } catch { return 0 }
}
export function savePrism(identity:string, stat:string, value:number) {
  if(value<=prismValue(identity,stat))return
  const key = progressPrefix(identity)+'prism:'+stat
  try { localStorage.setItem(key,String(value)); prismMemory.delete(key) }
  catch { prismMemory.set(key,value) }
}
export function savePrismRun(identity:string, mode:string, result:GameOverPayload) {
  const s=result.practiceOutcome
  if(s?.game!=='prism-drop')return
  savePrism(identity,mode,result.score)
  savePrism(identity,'lines',s.linesCleared)
  savePrism(identity,'perfect',s.perfectClears??0)
  savePrism(identity,'chain',s.bestCombo??0)
  savePrism(identity,'quads',prismValue(identity,'quads')+(s.quads??0))
  if(s.cause==='time')savePrism(identity,'finish',1)
}

export function readProgress(identity: string, today = localDay()): PlayerProgressView {
  const active = new Set<number>()
  const challenges = new Set<number>()
  let variety = 0
  let temporary = false
  for (const game of games) {
    const record = readDays(progressPrefix(identity) + game.id)
    temporary ||= record.temporary
    const days = record.days.filter(day => day <= today)
    if (days.length) variety++
    for (const day of days) {
      active.add(day)
      if (dailyGame(day).id === game.id) challenges.add(day)
    }
  }
  const weekday = (today + 3) % 7 // Jan 1 1970 was Thursday.
  const week = Array.from({ length: 7 }, (_, i) => active.has(today - weekday + i))
  let bestStreak = 0
  let streak = 0
  let previous = -1
  for (const day of [...active].sort((a, b) => a - b)) {
    streak = previous === day - 1 ? streak + 1 : 1
    previous = day
    bestStreak = Math.max(streak, bestStreak)
  }
  if (previous < today - 1) streak = 0
  return {
    game: dailyGame(today), dailyDone: challenges.has(today), streak, bestStreak,
    week, weekday, weeklyGoal, temporary,
    achievements: [
      { id: 'start', title: 'First finish', description: 'Finish a game.', value: active.size, target: 1 },
      { id: 'explore', title: 'Explorer', description: 'Finish three different games.', value: variety, target: 3 },
      { id: 'streak', title: 'On a roll', description: 'Play on three consecutive days.', value: bestStreak, target: 3 },
      { id: 'daily', title: 'Five dailies', description: 'Complete five daily challenges.', value: challenges.size, target: 5 },
      { id: 'week', title: 'Perfect week', description: 'Play seven days in a row.', value: bestStreak, target: 7 },
      { id: 'regular', title: 'Regular', description: 'Play on 30 different days.', value: active.size, target: 30 },
      ...snakeBadges(snakeBook(progressPrefix(identity))),
      ...blitzBadges(blitzBook(progressPrefix(identity))),
      ...towerBadges(towerBook(progressPrefix(identity))).map(([title,value,target],i)=>({id:'stack-'+i,title,description:'Stack Tower · Endless, Blitz or duel',value,target})),
      ...penaltyProgress(progressPrefix(identity)),
      { id:'light',title:'First light',description:'Clear a line in Prism Drop practice.',value:prismValue(identity,'lines'),target:1 },
      { id:'refraction',title:'Perfect refraction',description:'Empty the Prism Drop board in practice.',value:prismValue(identity,'perfect'),target:1 },
      { id:'quad',title:'Quad master',description:'Clear ten Quads in practice.',value:prismValue(identity,'quads'),target:10 },
      { id:'chain',title:'Chain reaction',description:'Chain five clears in practice.',value:prismValue(identity,'chain'),target:5 },
      { id:'clock',title:'Against the clock',description:'Survive a full Prism Drop Blitz.',value:prismValue(identity,'finish'),target:1 },
      { id:'champion',title:'Crystal champion',description:'Win a casual Prism Drop duel.',value:prismValue(identity,'win'),target:1 },
    ].map(item => ({ ...item, value: Math.min(item.value, item.target) })),
  }
}

export function recordFinish(identity: string, gameId: string, day = localDay()) {
  if (!games.some(game => game.id === gameId)) return
  const key = progressPrefix(identity) + gameId
  const { days } = readDays(key)
  if (days.includes(day)) return
  const before = readProgress(identity, day)
  const next = [...days, day]
  try {
    localStorage.setItem(key, JSON.stringify(next))
    fallback.delete(key)
  } catch {
    fallback.set(key, next)
  }
  const after = readProgress(identity, day)
  const unlocked = after.achievements.filter((item, i) =>
    item.value === item.target && before.achievements[i].value < item.target)
  const messages = []
  if (!before.dailyDone && after.dailyDone) messages.push('Daily challenge complete')
  if (!before.week[after.weekday]) {
    const total = after.week.filter(Boolean).length
    if (total === weeklyGoal) messages.push('Weekly goal reached')
    else if (total < weeklyGoal) messages.push(total + ' of ' + weeklyGoal + ' days this week')
    else messages.push(after.streak + (after.streak === 1 ? ' active day' : '-day streak'))
  }
  if (unlocked.length) messages.push('Unlocked ' + unlocked.map(item => item.title).join(', '))
  if (messages.length && after.temporary) messages.push('This tab only')
  return messages.join(' · ')
}
