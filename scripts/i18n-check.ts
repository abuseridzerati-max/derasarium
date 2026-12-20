import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import i18n from 'i18next'
import en from '../packages/client/src/locales/en.json'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`  FAIL  ${message}`)
    process.exit(1)
  }
  console.log(`  PASS  ${message}`)
}

function walkClientFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist') {
        out.push(...walkClientFiles(full))
      }
    } else if (/\.(ts|tsx|css|json|html)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

async function runI18nAudit() {
  console.log('\n--- Derasarium English-Only i18n Verification ---\n')

  // Test 1: English Resource Integrity & Absence of Removed KA/RU Artifacts
  console.log('Test 1: English-Only Resources & Removed Locale Artifacts')
  assert(typeof en === 'object' && en !== null, 'English translation resource loaded')

  const enBaseKeys = getBaseKeys(en)
  assert(enBaseKeys.length > 50, `English contains ${enBaseKeys.length} base translation keys`)

  const forbiddenFiles = [
    'packages/client/src/locales/ka.json',
    'packages/client/src/locales/ru.json',
    'packages/client/src/legal/policyData.ka.ts',
    'packages/client/src/legal/policyData.ru.ts',
    'packages/client/src/components/LanguageSwitcher.tsx',
    'packages/client/src/components/FlagIcons.tsx',
  ]
  for (const rel of forbiddenFiles) {
    assert(!existsSync(path.join(root, rel)), `Removed non-English/switcher file does not exist: ${rel}`)
  }

  const localeFiles = readdirSync(path.join(root, 'packages/client/src/locales')).sort()
  assert(
    localeFiles.length === 1 && localeFiles[0] === 'en.json',
    `packages/client/src/locales contains only en.json (found: ${localeFiles.join(', ')})`,
  )

  const i18nConfigSrc = readFileSync(path.join(root, 'packages/client/src/i18n.ts'), 'utf8')
  assert(
    i18nConfigSrc.includes("supportedLngs: ['en']") &&
      !i18nConfigSrc.includes('i18next-browser-languagedetector') &&
      !i18nConfigSrc.includes("'ka'") &&
      !i18nConfigSrc.includes("'ru'"),
    'packages/client/src/i18n.ts is locked strictly to English (en) with no language detector',
  )

  const clientFiles = walkClientFiles(path.join(root, 'packages/client/src'))
  const switcherHits = clientFiles.filter((file) =>
    /LanguageSwitcher|i18next-browser-languagedetector|policyData\.(ka|ru)/.test(readFileSync(file, 'utf8')),
  )
  assert(switcherHits.length === 0, 'Client source contains zero LanguageSwitcher or KA/RU module references')

  const nonLatinScriptHits = clientFiles.filter((file) =>
    /[\u10A0-\u10FF\u0400-\u04FF]/.test(readFileSync(file, 'utf8')),
  )
  assert(nonLatinScriptHits.length === 0, 'Client source contains zero Georgian or Cyrillic script characters')

  // Test 2: i18next Initialization (English-only)
  console.log('\nTest 2: i18next Engine Initialization (English-only)')
  await i18n.init({
    resources: {
      en: { translation: en },
    },
    lng: 'en',
    fallbackLng: 'en',
    supportedLngs: ['en'],
    interpolation: { escapeValue: false },
  })

  assert(i18n.isInitialized, 'i18next engine successfully initialized')
  assert(i18n.language === 'en', 'Active language is English (en)')
  assert(i18n.t('navigation.profile') === 'Profile', 'English nav profile: Profile')

  // Test 3: Dynamic Variable Interpolation
  console.log('\nTest 3: Dynamic Variable Interpolation')
  assert(
    i18n.t('game.wonCoins', { count: 100 }) === 'You won 100 coins.',
    'English interpolation: "You won 100 coins."',
  )

  // Test 4: Pluralization Rules (English)
  console.log('\nTest 4: English Pluralization Rules')
  assert(i18n.t('wallet.coins', { count: 1 }) === '1 coin', 'English singular: 1 coin')
  assert(i18n.t('wallet.coins', { count: 5 }) === '5 coins', 'English plural: 5 coins')

  // Test 5: Safe Fallback for Missing Keys
  console.log('\nTest 5: Safe Fallback Behavior for Missing Keys')
  const missingKeyResult = i18n.t('nonexistent.key.test', { defaultValue: 'Fallback Text' })
  assert(missingKeyResult === 'Fallback Text', 'Missing key uses controlled default fallback without crashing')

  // Test 6: Canonical Game Terminology
  console.log('\nTest 6: Canonical Game Terminology Consistency')
  const canonicalTerms = [
    'match',
    'opponent',
    'score',
    'win',
    'loss',
    'draw',
    'forfeit',
    'reconnect',
    'stake',
    'coins',
    'matchmaking',
  ]

  canonicalTerms.forEach((term) => {
    assert(typeof (en as any).game[term] === 'string', `Game term "${term}" exists in en.json`)
  })

  // Test 7: Matchmaking Lobby Copy & Dynamic Interpolation
  console.log('\nTest 7: Matchmaking Lobby Copy')
  const lobbyKeys = [
    'title',
    'subtitle',
    'noPlayersWaiting',
    'emptyTitle',
    'emptyMessage',
    'searching',
    'you',
    'freePlay',
    'matchBtn',
    'waitingOpponent',
    'guestWagerError',
    'insufficientBalance',
  ]

  lobbyKeys.forEach((key) => {
    assert(typeof (en as any).lobby[key] === 'string', `Lobby key "${key}" exists in en.json`)
  })

  assert(i18n.t('lobby.title') === 'Live Matchmaking Lobby', 'EN lobby title: Live Matchmaking Lobby')
  assert(i18n.t('lobby.playersWaiting', { count: 1 }) === '1 player waiting', 'EN lobby 1 player waiting')
  assert(i18n.t('lobby.playersWaiting', { count: 3 }) === '3 players waiting', 'EN lobby 3 players waiting')

  console.log('\nAll English-only i18n checks passed 100% successfully!\n')
}

function getBaseKeys(obj: any, prefix = ''): string[] {
  let keys: string[] = []
  for (const key of Object.keys(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key
    if (typeof obj[key] === 'object' && obj[key] !== null) {
      keys = keys.concat(getBaseKeys(obj[key], fullKey))
    } else {
      const baseKey = fullKey.replace(/_(one|few|many|other)$/, '')
      if (!keys.includes(baseKey)) {
        keys.push(baseKey)
      }
    }
  }
  return keys
}

runI18nAudit().catch((err) => {
  console.error('i18n check failed:', err)
  process.exit(1)
})
