import assert from 'node:assert/strict'
import { generateMemoryHeistMatch, HEIST_LOCATIONS } from '../games/memory-heist/constants'
import { MemoryHeistEngine } from '../games/memory-heist/engine'

const requests: string[] = []
const remainingFailures = new Map<string, number>()

class StubImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null

  set src(url: string) {
    requests.push(url)
    const failures = remainingFailures.get(url) ?? 0
    if (failures > 0) remainingFailures.set(url, failures - 1)
    queueMicrotask(() => {
      if (failures > 0) this.onerror?.()
      else this.onload?.()
    })
  }

  decode(): Promise<void> {
    return Promise.resolve()
  }
}

Object.defineProperty(globalThis, 'Image', { value: StubImage, configurable: true })

function assertRequests(expected: string[]) {
  assert.deepEqual(requests.splice(0).sort(), expected.sort())
}

function backgroundFor(locale: string) {
  const location = HEIST_LOCATIONS.find(entry => entry.id === locale)
  assert.ok(location)
  return '/games/memory-heist/' + location.artwork + '.webp'
}

let passed = 0
let failed = 0
async function check(label: string, run: () => Promise<void>) {
  try {
    await run()
    console.log('PASS ' + label)
    passed++
  } catch (error) {
    console.error('FAIL ' + label, error)
    failed++
  }
}

async function main() {
  const photoRounds = generateMemoryHeistMatch(42, 10, 'photos')
  const photos = new MemoryHeistEngine(42, 10, 'photos')
  await check('Photo practice deduplicates overlapping loads and requests just the selected photo', async () => {
    assert.deepEqual(await Promise.all([photos.loadPracticeArtwork(0), photos.loadPracticeArtwork(0)]), [true, true])
    assertRequests(['/games/memory-heist/' + photoRounds[0].kind + '.jpg'])
  })

  await check('Photo practice can load the next round while retaining the first photo', async () => {
    assert.equal(await photos.loadPracticeArtwork(1), true)
    assert.equal(await photos.loadPracticeArtwork(0), true)
    assertRequests(['/games/memory-heist/' + photoRounds[1].kind + '.jpg'])
  })

  const illustratedRounds = generateMemoryHeistMatch(42, 10, 'academy')
  const illustrated = new MemoryHeistEngine(42, 10, 'academy')
  const firstBackground = backgroundFor(illustratedRounds[0].sceneBefore.locale)
  const secondBackground = backgroundFor(illustratedRounds[1].sceneBefore.locale)

  await check('Illustrated practice requests only the cast and round background and retries the failed asset', async () => {
    remainingFailures.set(firstBackground, 1)
    assert.deepEqual(await Promise.all([illustrated.loadPracticeArtwork(0), illustrated.loadPracticeArtwork(0)]), [true, true])
    assertRequests(['/games/memory-heist/cast.webp', firstBackground, firstBackground])
  })

  await check('Illustrated practice gives up after three attempts at an unavailable background', async () => {
    remainingFailures.set(secondBackground, 3)
    assert.equal(await illustrated.loadPracticeArtwork(1), false)
    assertRequests([secondBackground, secondBackground, secondBackground])
  })

  await check('Illustrated practice can recover on a later call and retains successful artwork', async () => {
    assert.equal(await illustrated.loadPracticeArtwork(1), true)
    assert.equal(await illustrated.loadPracticeArtwork(0), true)
    assertRequests([secondBackground])
  })

  console.log(`${passed} passed, ${failed} failed`)
  process.exitCode = Number(failed > 0)
}

void main()
