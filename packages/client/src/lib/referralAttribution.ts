const REFERRAL_STORAGE_KEY = 'derasarium_referral_code'
const REFERRAL_COOKIE_NAME = 'derasarium_ref'
const REFERRAL_CODE_PATTERN = /^[A-Za-z0-9_-]{3,32}$/
const REFERRAL_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

function normalizeCapturedCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!REFERRAL_CODE_PATTERN.test(trimmed)) return null
  return trimmed
}

function readCookieValue(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null
  const pairs = document.cookie.split(';')
  for (const pair of pairs) {
    const idx = pair.indexOf('=')
    if (idx < 0) continue
    const key = pair.slice(0, idx).trim()
    if (key === name) {
      try {
        return decodeURIComponent(pair.slice(idx + 1).trim())
      } catch {
        return null
      }
    }
  }
  return null
}

function writeReferralCookie(code: string): void {
  if (typeof document === 'undefined') return
  const secureFlag =
    typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `${REFERRAL_COOKIE_NAME}=${encodeURIComponent(code)}; Path=/; Max-Age=${REFERRAL_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secureFlag}`
}

export function captureReferralFromSearch(search: string): string | null {
  try {
    const params = new URLSearchParams(search)
    const raw = params.get('ref')
    const valid = normalizeCapturedCode(raw)
    if (!valid) return null
    try {
      localStorage.setItem(REFERRAL_STORAGE_KEY, valid)
    } catch {
      // Ignore storage errors in restricted browsing contexts
    }
    writeReferralCookie(valid)
    return valid
  } catch {
    return null
  }
}

export function readCapturedReferralCode(): string | null {
  try {
    const fromStorage = normalizeCapturedCode(localStorage.getItem(REFERRAL_STORAGE_KEY))
    if (fromStorage) return fromStorage
  } catch {
    // Fall through to cookie
  }
  return normalizeCapturedCode(readCookieValue(REFERRAL_COOKIE_NAME))
}

export function clearCapturedReferralCode(): void {
  try {
    localStorage.removeItem(REFERRAL_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
  if (typeof document !== 'undefined') {
    document.cookie = `${REFERRAL_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`
  }
}
