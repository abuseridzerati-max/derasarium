const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

export type TurnstileRenderOptions = {
  sitekey: string
  theme?: 'light' | 'dark' | 'auto'
  action?: string
  callback?: (token: string) => void
  'expired-callback'?: () => void
  'error-callback'?: (errorCode?: string) => void
  'timeout-callback'?: () => void
}

export type TurnstileApi = {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string
  reset: (widgetId?: string) => void
  remove: (widgetId: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let apiPromise: Promise<TurnstileApi> | null = null

export function getTurnstileSiteKey(): string | null {
  const raw = import.meta.env.VITE_TURNSTILE_SITE_KEY
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function isTurnstileConfigured(): boolean {
  return Boolean(getTurnstileSiteKey())
}

export function loadTurnstileApi(): Promise<TurnstileApi> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Turnstile is only available in a browser environment.'))
  }
  if (!getTurnstileSiteKey()) {
    return Promise.reject(new Error('Turnstile site key is not configured.'))
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile)
  }
  if (apiPromise) {
    return apiPromise
  }

  apiPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-cf-turnstile-script="true"]',
    )
    if (existing && window.turnstile) {
      resolve(window.turnstile)
      return
    }

    let targetScript: HTMLScriptElement
    if (existing) {
      targetScript = existing
    } else {
      const script = document.createElement('script')
      script.src = TURNSTILE_SCRIPT_SRC
      script.async = true
      script.defer = true
      script.dataset.cfTurnstileScript = 'true'
      targetScript = script
    }

    const cleanupAndReject = (error: Error) => {
      targetScript.remove()
      apiPromise = null
      reject(error)
    }

    const onReady = () => {
      if (window.turnstile) {
        resolve(window.turnstile)
      } else {
        cleanupAndReject(new Error('Cloudflare Turnstile API failed to initialize.'))
      }
    }

    const onError = () => {
      cleanupAndReject(new Error('Failed to load Cloudflare Turnstile script.'))
    }

    targetScript.addEventListener('load', onReady, { once: true })
    targetScript.addEventListener('error', onError, { once: true })

    if (!existing) {
      document.head.appendChild(targetScript)
    }
  })

  return apiPromise
}
