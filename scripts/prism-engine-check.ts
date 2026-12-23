import { PrismDuel } from '../packages/server/src/matchmaking/prismDuel'
import { PRISM_DUEL_VERSION } from '@derasarium/shared'
import assert from 'node:assert/strict'
import { PrismDropEngine } from '../games/prism-drop/engine'
import { PIECE_SHAPES, type PieceType } from '../games/prism-drop/constants'
import { getServerGamePlugin } from '../packages/server/src/games/registry'
import type { AuthorityControls } from '@derasarium/shared'

let passed = 0
function check(condition: unknown, label: string) {
  assert.ok(condition, label)
  console.log('PASS ' + label)
  passed++
}
const plugin = getServerGamePlugin('prism-drop')!
const state = plugin.createState(7)
const times = new Map([[1, 100]])
const send = (seq: number, input: Partial<AuthorityControls>) =>
  plugin.applyInput(state, { seq, snapshot: 1, ...input } as AuthorityControls, 100, times)
const tick = (time = 101) => plugin.tick(state, 1 / 60, time)
send(1, { moveRight: true })
send(2, { moveRight: true })
tick()
tick()
check(state.engine.activePiece.x === 5, 'two received moves survive the same server tick')
send(3, { moveLeft: true })
send(4, { moveRight: true })
tick()
check(state.engine.activePiece.x === 4, 'opposite moves retain order')
plugin.resetControls(state)
tick()
check(state.engine.activePiece.x === 4, 'rebind flushes queue')
send(5, { hardDrop: true })
send(6, { softDrop: true })
tick(351)
check(state.engine.piecesPlaced === 0, 'stale controls expire')
const e = new PrismDropEngine(8)
for (const type of [1, 2, 3, 4, 5, 6, 7] as PieceType[]) {
  e.reset()
  e.activePiece = { type, rot: 0, x: 3, y: 4, ghostY: 16 }
  for (let i = 1; i <= 4; i++) {
    e.update(1 / 60, { rotateCw: true })
    check(e.activePiece.rot === (type === 2 ? 0 : i % 4), 'rotate ' + type)
  }
  e.update(1 / 60, { moveLeft: true })
  const ghost = e.activePiece.ghostY
  e.update(1 / 60, { hardDrop: true })
  check(
    PIECE_SHAPES[type][0].every(([x, y]) => e.board[(ghost + y) * 10 + x + 2] === type),
    'ghost landing ' + type,
  )
}
e.reset()
e.activePiece = { type: 3, rot: 1, x: -1, y: 5, ghostY: 17 }
e.update(1 / 60, { rotateCcw: true })
check(e.activePiece.x === 0, 'wall kick')
e.reset()
e.update(1 / 60, { holdPiece: true })
const held = e.holdPiece
e.update(1 / 60, { holdPiece: true })
check(e.holdPiece === held && e.holdLocked, 'hold only once')
function clear(n: number, empty = false) {
  e.board.fill(0)
  for (let row = 20 - n; row < 20; row++) {
    e.board.fill(2, row * 10, row * 10 + 10)
    e.board[row * 10 + 5] = 0
  }
  if (!empty) e.board[150] = 3
  e.activePiece = { type: 1, rot: 1, x: 3, y: 16, ghostY: 16 }
  e.update(1 / 60, { hardDrop: true })
}
for (let n = 1; n <= 4; n++) {
  e.reset()
  clear(n)
  check(e.score === [0, 100, 300, 500, 800][n] && e.linesCleared === n, 'clear ' + n)
}
clear(4)
check(e.score === 2050 && e.statistics().bestCombo === 2, 'back-to-back and combo')
clear(2)
check(e.level === 2 && e.score === 2850 && !e.backToBack, 'crossing level applies new multiplier')
e.update(1 / 60, { hardDrop: true })
check(e.combo === -1, 'break streak')
e.reset()
clear(4, true)
check(e.score === 2300 && e.statistics().perfectClears === 1, 'perfect clear')
e.reset()
e.board.fill(1, 180, 190)
e.board.fill(0, 183, 186)
e.board[173] = e.board[175] = e.board[193] = 1
e.activePiece = { type: 3, rot: 1, x: 3, y: 17, ghostY: 17 }
e.update(1 / 60, { rotateCcw: true, hardDrop: true })
check(e.statistics().twists === 1 && e.score === 300, 'three-corner twist bonus')
e.reset()
e.activePiece = { type: 2, rot: 0, x: 3, y: 18, ghostY: 18 }
for (let i = 0; i < 29; i++) e.update(1 / 60, {})
check(e.piecesPlaced === 0 && e.lockProgress > 0.9, 'lock warning')
e.update(1 / 60, {})
check(e.piecesPlaced === 1, 'lock on tick 30')
e.reset()
e.ticksRemaining = 1
e.update(1 / 60, { hardDrop: true })
check(e.gameOver && !e.score, 'timer precedes final input')
e.unlimited = true
e.reset()
e.ticksRemaining = 1
e.update(1 / 60, { hardDrop: true })
check(!e.gameOver && e.score > 0, 'unlimited practice survives timeout')
for (let i = 0; i < 40 && !e.gameOver; i++) e.update(1 / 60, { hardDrop: true })
check(e.gameOver, 'unlimited still tops out')

e.unlimited = false
e.reset()
e.activePiece = { type: 3, rot: 0, x: 3, y: 18, ghostY: 18 }
e.update(1 / 60, { rotateCw: true })
check(e.activePiece.rot === 1 && e.activePiece.y === 17, 'rotation kicks up from floor')
e.reset()
e.activePiece = { type: 2, rot: 0, x: 3, y: 18, ghostY: 18 }
for (let i = 0; i < 37; i++) e.update(1 / 60, { moveLeft: i % 2 === 0, moveRight: i % 2 === 1 })
check(e.piecesPlaced === 1, 'repeated movement cannot extend lock forever')
e.reset()
e.activePiece = { type: 2, rot: 0, x: 0, y: -1, ghostY: -1 }
e.board[11] = 1
e.update(1 / 60, { hardDrop: true })
check(
  e.board[1] === 2 && e.board[2] === 2 && e.board.length === 200,
  'partly above ceiling only locks visible cells',
)
function replay() {
  e.reset()
  for (let i = 0; i < 90; i++)
    e.update(1 / 60, { moveLeft: i % 20 === 0, hardDrop: i % 17 === 0, holdPiece: i === 14 })
  return JSON.stringify([e.board, e.score, e.statistics(), e.activePiece, e.nextQueue])
}
check(replay() === replay(), 'same seed and actions reproduce board and stats')
check(!plugin.createState(1).engine.twistBonus && e.twistBonus, 'certified points stay classic')
const duel = new PrismDuel('demo', 123, ['Blue', 'Green'], 0)
function frames(at: number) {
  const update = duel.advance(at)
  assert.ok(update?.frames)
  return update.frames
}
const ready = frames(0)
const packet = (seq: number, snapshot = 1, epoch = 1) =>
  ({ seq, version: PRISM_DUEL_VERSION, matchId: 'demo', epoch, snapshot }) as AuthorityControls
check(ready[0].state === 'READY' && ready[0].pdRival?.name === 'Green', 'rival scoped to match')
duel.accept(0, packet(1), 1)
check(frames(60)[0].startAt === null, 'both players must be ready')
duel.accept(1, packet(1), 61)
check(frames(120)[0].startAt !== null, 'countdown synchronized')
const live = frames(3120)
check(JSON.stringify(live[0].pdNext) === JSON.stringify(live[1].pdNext), 'shared seed')
duel.accept(0, { ...packet(2, live[0].seq), hardDrop: true }, 3121)
const after = frames(3180)
check(
  after[0].score > 0 && after[1].pdRival?.score === after[0].score && after[1].score === 0,
  'independent boards and live score',
)
duel.rebind(0)
const rebound = frames(3240)
duel.accept(0, { ...packet(3, rebound[0].seq), hardDrop: true }, 3241)
check(frames(3300)[0].score === after[0].score, 'stale controller rejected')
duel.accept(0, { ...packet(1, rebound[0].seq, 2), hardDrop: true }, 3301)
check(frames(3360)[0].pdPieces === 2, 'rebound controller resumes board')
const end = frames(123121)
check(
  end.every((f) => f.state === 'COMPLETED' && f.gameOver),
  'terminal results server-owned',
)
check(!duel.advance(124000), 'duel ends once')
check(new PrismDuel('timeout', 1, ['One', 'Two'], 0).advance(15001)?.timeout, 'missing peer cancels')

for (const grace of [60,120,180]) {
  const game = new PrismDuel('demo', 123, ['Blue', 'Green'], 0, grace)
  game.advance(0)
  game.accept(0,packet(1),1)
  game.accept(1,packet(1),1)
  game.advance(5)
  let now=3005
  let frame=game.advance(now)!.frames!
  for(let i=2; i<40 && !frame[0].gameOver; i++) {
    game.accept(0,{...packet(i,frame[0].seq),hardDrop:true},now+1)
    now+=50
    frame=game.advance(now)!.frames!
  }
  check(frame[0].gameOver && !frame[1].gameOver,'only one duel seat topped out')
  const remaining=frame[1].ticksRemaining!
  check(grace===60 ? remaining<=3600 && remaining>=3597 : remaining>7000,'finish window bounded by Blitz '+grace)
  check(frame[0].ticksRemaining===remaining && frame[1].deadline===frame[0].deadline,'spectator shares remaining clock')
  const score=frame[0].score
  game.rebind(0)
  const last=game.advance(now + Math.ceil(remaining*1000/60)+10)!
  check(last.done && last.frames![0].score===score && last.frames![1].gameOver && (grace===60 ? last.frames![1].ticksRemaining===0 : frame[1].deadline! - frame[1].startAt! ===120000),'finish window settles preserved scores')
}
const soft = new PrismDropEngine(7)
const startY=soft.activePiece!.y
soft.update(1/60,{softDropTap:true})
check(soft.activePiece!.y===startY+1 && soft.score===1,'quick soft drop descends immediately')
soft.update(1/60,{softDrop:true})
check(soft.score===1,'held continuation does not double-step')
const serverSoft=plugin.createState(7)
for (const [i,cmd] of [{softDropTap:true},{softDrop:false},{softDropTap:true}].entries()){
  plugin.applyInput(serverSoft,{...packet(i+1),...cmd},100,times)
}
for(let i=0;i<5;i++) plugin.tick(serverSoft,1/60,101+i)
check(serverSoft.engine.activePiece.y===startY+2 && serverSoft.engine.score===2,'two network taps survive queued release without sticking')
console.log(passed + ' Prism engine and authority assertions passed')
