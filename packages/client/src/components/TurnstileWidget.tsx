import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getTurnstileSiteKey, loadTurnstileApi } from '../lib/turnstile'

type TurnstileWidgetProps = {
  action: string
  onTokenChange: (token: string | null) => void
  resetSignal?: number
}

export default function TurnstileWidget({
  action,
  onTokenChange,
  resetSignal = 0,
}: TurnstileWidgetProps) {
  const { t } = useTranslation()
  const siteKey = getTurnstileSiteKey()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const widgetIdRef = useRef<string | null>(null)
  const onTokenChangeRef = useRef(onTokenChange)
  const [status, setStatus] = useState<'idle' | 'ready' | 'expired' | 'error'>('idle')
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    onTokenChangeRef.current = onTokenChange
  }, [onTokenChange])

  useEffect(() => {
    if (!siteKey) return
    let cancelled = false

    onTokenChangeRef.current(null)

    loadTurnstileApi()
      .then((api) => {
        if (cancelled || !containerRef.current) return
        widgetIdRef.current = api.render(containerRef.current, {
          sitekey: siteKey,
          theme: 'dark',
          action,
          callback: (token: string) => {
            if (cancelled) return
            setStatus('ready')
            onTokenChangeRef.current(token)
          },
          'expired-callback': () => {
            if (cancelled) return
            setStatus('expired')
            onTokenChangeRef.current(null)
          },
          'error-callback': () => {
            if (cancelled) return
            setStatus('error')
            onTokenChangeRef.current(null)
          },
          'timeout-callback': () => {
            if (cancelled) return
            setStatus('expired')
            onTokenChangeRef.current(null)
          },
        })
      })
      .catch(() => {
        if (cancelled) return
        setStatus('error')
        onTokenChangeRef.current(null)
      })

    return () => {
      cancelled = true
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current)
        } catch {
          // Ignore teardown errors if DOM node already detached
        }
        widgetIdRef.current = null
      }
      onTokenChangeRef.current(null)
    }
  }, [siteKey, action, retryCount])

  useEffect(() => {
    if (!siteKey || resetSignal <= 0) return
    setStatus('idle')
    onTokenChangeRef.current(null)
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current)
      } catch {
        setRetryCount((n) => n + 1)
      }
    }
  }, [siteKey, resetSignal])

  if (!siteKey) return null

  function handleRetry() {
    setStatus('idle')
    onTokenChangeRef.current(null)
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current)
        return
      } catch {
        // Fall through to full remount
      }
    }
    setRetryCount((n) => n + 1)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
      <div ref={containerRef} style={{ minHeight: 65 }} />
      {(status === 'expired' || status === 'error') && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-2)',
            fontSize: 'var(--font-size-xs)',
          }}
        >
          <span className="ac-field-error">
            {status === 'expired' ? t('auth.turnstileExpired') : t('auth.turnstileError')}
          </span>
          <button
            type="button"
            className="ac-btn ac-btn--ghost ac-btn--sm"
            onClick={handleRetry}
          >
            {t('auth.turnstileRetry')}
          </button>
        </div>
      )}
    </div>
  )
}
