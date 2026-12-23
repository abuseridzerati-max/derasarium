import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGameManifest, getGameTitle, type RecentTournamentWinner, type RecentWinnersResponse } from '@derasarium/shared'
import { apiFetch } from '../lib/api'
import { formatRelativeTime } from '../lib/format'
import { ChevronRightIcon, CoinIcon, TrophyIcon } from './icons'

type RecentWinnersFeedProps = {
  limit?: number
  gameId?: string
  hideWhenEmpty?: boolean
  onOpenCompetitions?: (gameId: string, title: string) => void
}

const WINNERS_REFRESH_INTERVAL_MS = 45_000
const RELATIVE_TIME_TICK_MS = 30_000
const RECENT_WINNER_MAX_AGE_MS = 86_400_000

export default function RecentWinnersFeed({ limit = 8, gameId, hideWhenEmpty = false, onOpenCompetitions }: RecentWinnersFeedProps) {
  const { t, i18n } = useTranslation()
  const headingId = useId()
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

    let lastRequested = 0
    function refresh() {
      if (document.hidden || inflight || Date.now() - lastRequested < WINNERS_REFRESH_INTERVAL_MS) return
      loadWinners(lastRequested !== 0)
      lastRequested = Date.now()
    }
    refresh()
    const refreshInterval = window.setInterval(refresh, WINNERS_REFRESH_INTERVAL_MS)
    document.addEventListener('visibilitychange', refresh)

    return () => {
      active = false
      document.removeEventListener('visibilitychange', refresh)
      window.clearInterval(refreshInterval)
      inflight?.abort()
      inflight = null
    }
  }, [limit, gameId])

  useEffect(() => {
    if (winners.length === 0) return
    const tick = window.setInterval(() => {
      if (!document.hidden) setNowMs(Date.now())
    }, RELATIVE_TIME_TICK_MS)
    return () => window.clearInterval(tick)
  }, [winners.length])

  // Completed brackets are history. Keep one recent result per winner.
  const seen = new Set<string>()
  const recent = winners.filter((winner) => {
    const age = nowMs - Date.parse(winner.completedAt)
    if (!Number.isFinite(age) || age > RECENT_WINNER_MAX_AGE_MS || seen.has(winner.username)) return false
    if (!gameId && !getGameManifest(winner.gameId)) return false
    seen.add(winner.username)
    return true
  })
  if (hideWhenEmpty && (!loaded || recent.length === 0)) {
    return null
  }

  const locale = i18n.resolvedLanguage || 'en'
  const timestamp = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })

  return (
    <section className="arcade-winners" aria-labelledby={headingId}>
      <h2 className="arcade-winners__title" id={headingId}>
        <TrophyIcon size={20} />
        {t('leaderboards.recentWinnersTitle', { defaultValue: 'Recent Tournament Winners' })}
      </h2>

      {!loaded ? (
        <p className="arcade-winners__message" role="status">
          {t('common.loading', { defaultValue: 'Loading…' })}
        </p>
      ) : recent.length === 0 ? (
        <p className="arcade-winners__message">
          {t('leaderboards.recentWinnersEmpty', { defaultValue: 'No completed Coins tournaments yet — join a bracket to be the first champion!' })}
        </p>
      ) : (
        <ul className="arcade-winners__list" role="list">
          {recent.map((winner) => {
            const title = getGameTitle(winner.gameId)
            const relativeAge = formatRelativeTime(winner.completedAt, nowMs)
            const completedAt = timestamp.format(new Date(winner.completedAt))
            return (
              <li key={winner.username} className="arcade-winners__result">
                <div className="arcade-winners__details">
                  <strong>{winner.username}</strong>
                  <span>
                    {gameId ? `${title} · ` : ''}
                    {t('leaderboards.bracketSizeLabel', { count: winner.bracketSize, defaultValue: `${winner.bracketSize}-Player` })}
                    {' · '}
                    <time dateTime={winner.completedAt} title={completedAt} aria-label={`${relativeAge} (${completedAt})`}>
                      {relativeAge}
                    </time>
                  </span>
                </div>
                <span className="arcade-winners__prize">
                  <CoinIcon size={16} />
                  {t('leaderboards.recentWinnerPrize', { amount: winner.prizeCoins.toLocaleString(locale), defaultValue: '+{{amount}} Coins' })}
                </span>
                {!gameId && (
                  <a
                    className="arcade-winners__game"
                    href={`/games/${encodeURIComponent(winner.gameId)}/competitions`}
                    onClick={(event) => {
                      if (!onOpenCompetitions || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
                      event.preventDefault()
                      onOpenCompetitions(winner.gameId, title)
                    }}
                  >
                    {t('leaderboards.recentWinnerGameAction', { game: title, defaultValue: '{{game}} hub' })}
                    <ChevronRightIcon />
                  </a>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
