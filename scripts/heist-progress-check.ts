import assert from 'node:assert/strict'
import { generateMemoryHeistMatch } from '../games/memory-heist/constants'
import {
  claimHeistDaily,
  heistBadges,
  heistDailySeed,
  heistDay,
  readHeistProgress,
  saveHeistRun,
  type HeistRun,
} from '../packages/client/src/lib/heistProgress'

const day = heistDay(new Date('2026-12-24T23:59:59Z'))
const player = 'heist-check:player:'
const guest = 'heist-check:guest:'
const run: HeistRun = {
  id: 'first', seed: 12, mode: 'daily', day, rounds: 10, correct: 10, correctMs: 4200,
  bestStreak: 10, categories: { hat_count: { correct: 2, total: 2 } }, combinations: ['station-hats'],
}
const checks = [
  () => assert.equal(heistDay(new Date('2026-12-25T00:00:00Z')), day + 1),
  () => assert.notEqual(heistDailySeed(day), heistDailySeed(day + 1)),
  () => assert.equal(claimHeistDaily(player, day, 'first'), true),
  () => assert.equal(claimHeistDaily(player, day, 'retry'), false),
  () => assert.equal(claimHeistDaily(guest, day, 'guest'), true),
  () => assert.equal(saveHeistRun(player, { ...run, id: 'retry' }).history.length, 0),
  () => assert.equal(saveHeistRun(player, run).daily[day].correct, 10),
  () => assert.equal(saveHeistRun(player, run).categories.hat_count?.total, 2),
  () => assert.equal(readHeistProgress(guest).history.length, 0),
  () => assert.equal(readHeistProgress(player).best.daily?.fastestPerfectMs, 4200),
  () => assert.equal(readHeistProgress(player).bestStreak, 10),
  () => assert.equal(heistBadges(readHeistProgress(player)).filter(badge => badge.earned).length, 4),
  () => assert.equal(saveHeistRun(player, { ...run, id: 'second', mode: 'classic', correct: 8 }).best.classic?.correct, 8),
  () => assert.equal(saveHeistRun(player, { ...run, id: 'third', mode: 'academy', lesson: 'colors', correct: 1, rounds: 1 }).lessons.colors, true),
  () => assert.equal(readHeistProgress(player).best.academy?.fastestPerfectMs, undefined),
  () => assert.equal(claimHeistDaily(player, day + 1, 'tomorrow'), true),
  () => assert.equal(saveHeistRun(player, { ...run, id: 'tomorrow', day: day + 1 }).dailyStreak, 2),
  () => assert.equal(claimHeistDaily(player, day + 3, 'later'), true),
  () => assert.equal(saveHeistRun(player, { ...run, id: 'later', day: day + 3 }).dailyStreak, 1),
]
for (const kind of ['car_color', 'hat_count', 'missing_object', 'diamond_location'] as const) {
  checks.push(() => {
    const [clue] = generateMemoryHeistMatch(42, 1, 'academy', kind)
    assert.equal(clue.kind, kind)
    assert.equal(clue.difficulty, 1)
  })
}
checks.forEach((check, index) => { check(); console.log("PASS Heist progress and Academy assertion", index + 1) })
console.log('Memory Heist progress: ' + checks.length + ' passed, 0 failed')
