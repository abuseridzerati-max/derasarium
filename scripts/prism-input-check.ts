import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const inputModule = '../games/prism-drop/input'
if (!existsSync(resolve('games/prism-drop/input.ts'))) {
  console.log('Prism input: 0 PASS, 1 FAIL (shared input controller missing)')
  process.exit(1)
}

async function main() {
  const { PrismDropControls, PRISM_DAS_TICKS, PRISM_ARR_TICKS, PRISM_QUEUE_LIMIT } =
    await import(inputModule) as typeof import('../games/prism-drop/input')
  let passed = 0
  let failed = 0
  function check(name: string, condition: boolean) {
    console.log(`${condition ? 'PASS' : 'FAIL'} ${name}`)
    if (condition) passed++
    else failed++
  }
  const controls = new PrismDropControls()
  controls.tap('rotateCw')
  controls.tap('rotateCcw')
  controls.tap('rotateCw')
  controls.tap('hardDrop')
  check('each activation stays in FIFO order including duplicate and opposite rotations',
    [controls.take(), controls.take(), controls.take(), controls.take()].join(',') ===
    'rotateCw,rotateCcw,rotateCw,hardDrop')
  controls.press('pointer:1', 'moveLeft')
  controls.press('key:KeyA', 'moveLeft')
  check('two sources for a direction generate one initial move',
    controls.take() === 'moveLeft' && !controls.take())
  for (let tick = 1; tick < PRISM_DAS_TICKS; tick++) controls.advance(tick)
  check('held movement waits for DAS', !controls.take())
  controls.release('pointer:1')
  controls.advance(PRISM_DAS_TICKS)
  check('releasing a pointer preserves the same direction held by a key',
    controls.take() === 'moveLeft')
  controls.advance(PRISM_DAS_TICKS + PRISM_ARR_TICKS)
  check('repeat uses the same tick interval after the initial delay',
    controls.take() === 'moveLeft')
  controls.press('pointer:2', 'moveRight')
  check('the newest opposing direction takes over', controls.take() === 'moveRight')
  controls.release('pointer:2')
  check('releasing the newer direction resumes the older held direction',
    controls.take() === 'moveLeft')
  controls.press('pointer:3', 'softDrop')
  controls.release('pointer:3')
  const quickTap = controls.frame()
  check('a quick soft-drop tap produces a discrete command without setting the held state',
    quickTap.softDropTap === true && quickTap.softDrop === false)
  check('the tap ends after one frame', !controls.frame().softDropTap)
  controls.press('pointer:4', 'softDrop')
  const firstHeldFrame = controls.frame()
  check('holding soft drop sends one initial tap and the real held state',
    firstHeldFrame.softDropTap === true && firstHeldFrame.softDrop === true)
  controls.press('pointer:5', 'softDrop')
  controls.release('pointer:4')
  const nextHeldFrame = controls.frame()
  check('a second soft-drop pointer maintains the held state without generating a second tap',
    !nextHeldFrame.softDropTap && nextHeldFrame.softDrop === true)
  controls.release('pointer:5')
  const released = controls.frame()
  check('the last release clears the held state without generating a tap',
    released.softDrop === false && !released.softDropTap)
  controls.tap('softDrop')
  controls.tap('rotateCcw')
  controls.tap('softDrop')
  check('separate soft-drop taps keep their order around other commands',
    controls.frame().softDropTap === true &&
    controls.frame().rotateCcw === true &&
    controls.frame().softDropTap === true)
  controls.clear()
  const cleared = controls.frame()
  check('clearing neutralizes both command queue and held state',
    !cleared.softDrop && !cleared.softDropTap && !controls.take())
  for (let i = 0; i < PRISM_QUEUE_LIMIT + 8; i++) controls.tap('rotateCw')
  let drained = 0
  while (controls.take()) drained++
  check('the queue has a fixed upper bound', drained === PRISM_QUEUE_LIMIT)
  console.log(`Prism input: ${passed} PASS, ${failed} FAIL`)
  if (failed) process.exitCode = 1
}

void main()

