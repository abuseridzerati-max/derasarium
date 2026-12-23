import { useCallback, useEffect, useRef, useState } from 'react'
import type { AdminAnalyticsResponse, AnalyticsTimeRange } from '@derasarium/shared'
import { apiFetch, ApiError } from '../lib/api'

export function useAnalyticsReport(enabled: boolean) {
  const [data, setData] = useState<AdminAnalyticsResponse | null>(null)
  const [range, setRange] = useState<AnalyticsTimeRange>('30d')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef<AbortController | null>(null)

  const refresh = useCallback(() => {
    if (!enabled || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setError(null)
    const { signal } = controller
    void apiFetch<AdminAnalyticsResponse>('/api/admin/analytics?range=' + range, { signal })
      .then(report => { if (!signal.aborted) setData(report) })
      .catch(reason => {
        if (!signal.aborted) {
          setData(null)
          setError(reason instanceof ApiError ? reason.message : 'Could not load analytics. Try refreshing.')
        }
      })
      .finally(() => {
        if (pending.current !== controller) return
        pending.current = null
        setLoading(false)
      })
  }, [enabled, range])

  useEffect(() => {
    if (enabled) refresh()
    else setData(null)
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [enabled, refresh])

  return { data: data?.range === range ? data : null, range, loading, error, refresh, setRange }
}
