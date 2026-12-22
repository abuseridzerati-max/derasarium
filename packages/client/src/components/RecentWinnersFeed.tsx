import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGameTitle, type RecentTournamentWinner, type RecentWinnersResponse } from '@derasarium/shared'
import { apiFetch } from '../lib/api'
import { formatRelativeTime } from '../lib/format'
import { CoinIcon, TrophyIcon } from './icons'

type RecentWinnersFeedProps = {
  limit?: number
  gameId?: string
  hideWhenEmpty?: boolean
}

const WINNERS_REFRESH_INTERVAL_MS = 45_000
const RELATIVE_TIME_TICK_MS = 30_000

export default function RecentWinnersFeed({ limit = 8, gameId, hideWhenEmpty = false }: RecentWinnersFeedProps) {
  const { t, i18n } = useTranslation()
  const [winners, setWinners] = useState<RecentTournamentWinner[]>([])
  const [loaded, setLoaded] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    let active = true
    let inflight: AbortController | null = null
    const fetchLimit = gameId ? Math.max(limit, 25) : limit

    function loadWinners(isBackgroundRefresh: boolean) {
      inflight?.abort()
      const controller = new AbortController()
      inflight = controller
      apiFetch<RecentWinnersResponse>(`/api/competitions/recent-winners?limit=${fetchLimit}`, {
        signal: controller.signal,
      })
        .then((res) => {
          if (!active || inflight !== controller) return
          const list = Array.isArray(res.winners) ? res.winners : []
          const scoped = gameId ? list.filter((w) => w.gameId === gameId).slice(0, limit) : list
          setWinners(scoped)
          setNowMs(Date.now())
        })
        .catch(() => {
          if (!active || inflight !== controller) return
          if (!isBackgroundRefresh) setWinners([])
        })
        .finally(() => {
          if (inflight === controller) inflight = null
          if (active && !isBackgroundRefresh) setLoaded(true)
        })
    }

    loadWinners(false)

    const refreshInterval = window.setInterval(() => {
      if (document.hidden || inflight) return
      loadWinners(true)
    }, WINNERS_REFRESH_INTERVAL_MS)

    return () => {
      active = false
      window.clearInterval(refreshInterval)
      inflight?.abort()
      inflight = null
    }
  }, [limit, gameId])

  useEffect(() => {
    if (winners.length === 0) return
    const tick = window.setInterval(() => {
      setNowMs(Date.now())
    }, RELATIVE_TIME_TICK_MS)
    return () => window.clearInterval(tick)
  }, [winners.length])

  // Completed brackets are history. Keep one recent result per winner.
  const seen = new Set<string>()
  const recent = winners.filter((winner) => {
    const age = nowMs - Date.parse(winner.completedAt)
    if (!Number.isFinite(age) || age > 86_400_000 || seen.has(winner.username)) return false
    seen.add(winner.username)
    return true
  })
  if (hideWhenEmpty && (!loaded || recent.length === 0)) {
    return null
  }

  const locale = i18n.resolvedLanguage || 'en'

  return (
    <section
      className="ac-winners-feed"
      aria-label={t('leaderboards.recentWinnersTitle', { defaultValue: 'Recent Tournament Winners' })}
    >
      <div className="ac-winners-feed__head">
        <div className="ac-section-title-group">
          <TrophyIcon size={15} />
          <h2 className="ac-winners-feed__title">
            {t('leaderboards.recentWinnersTitle', { defaultValue: 'Recent Tournament Winners' })}
          </h2>
        </div>

      </div>

      {!loaded ? (
        <p className="ac-text-muted" style={{ margin: 0, fontSize: 'var(--font-size-xs)' }}>
          {t('common.loading', { defaultValue: 'Loading…' })}
        </p>
      ) : recent.length === 0 ? (
        <p className="ac-text-muted" style={{ margin: 0, fontSize: 'var(--font-size-xs)' }}>
          {t('leaderboards.recentWinnersEmpty', { defaultValue: 'No completed Coins tournaments yet — join a bracket to be the first champion!' })}
        </p>
      ) : (
        <div className="ac-winners-feed__strip">
          {recent.map((winner, idx) => {
            const relativeAge = formatRelativeTime(winner.completedAt, nowMs)
            return (
              <div key={`${winner.username}-${winner.completedAt}-${idx}`} className="ac-winner-chip">
                <div className="ac-winner-chip__top">
                  <strong className="ac-winner-chip__name">{winner.username}</strong>
                  <span className="ac-winner-chip__prize">
                    <CoinIcon size={12} />+{winner.prizeCoins.toLocaleString(locale)}
                  </span>
                </div>
                <div className="ac-winner-chip__meta">
                  <span>{getGameTitle(winner.gameId)}</span>
                  <span>·</span>
                  <span>{t('leaderboards.bracketSizeLabel', { count: winner.bracketSize, defaultValue: `${winner.bracketSize}-Player` })}</span>
                  {relativeAge && <span className="ac-winner-chip__time">{relativeAge}</span>}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
