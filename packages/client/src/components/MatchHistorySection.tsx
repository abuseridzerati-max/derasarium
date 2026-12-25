import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  getGameTitle,
  HISTORY_DEFAULT_PAGE_SIZE,
  type MatchHistoryItem,
  type MatchHistoryResponse,
} from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { apiFetch, ApiError } from '../lib/api'
import { RatingDeltaBadge } from './RatingBadge'

interface MatchHistorySectionProps {
  heading?: string
  showHeading?: boolean
}

export default function MatchHistorySection({
  heading,
  showHeading = true,
}: MatchHistorySectionProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const userId = user?.id

  const [matches, setMatches] = useState<MatchHistoryItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)

  const controllerRef = useRef<AbortController | null>(null)

  const fetchPage = useCallback(
    async (cursor: string | null, append: boolean) => {
      if (!userId) return
      controllerRef.current?.abort()
      const controller = new AbortController()
      controllerRef.current = controller
      const timeout = window.setTimeout(() => controller.abort(), 8000)

      if (append) {
        setLoadingMore(true)
        setLoadMoreError(null)
      } else {
        setLoading(true)
        setError(null)
        setLoadMoreError(null)
      }

      try {
        const params = new URLSearchParams({ limit: String(HISTORY_DEFAULT_PAGE_SIZE) })
        if (cursor) params.set('cursor', cursor)
        const res = await apiFetch<MatchHistoryResponse>(
          `/api/matches/history?${params.toString()}`,
          { signal: controller.signal },
        )
        if (controllerRef.current !== controller) return

        setMatches((prev) => {
          if (!append) return res.matches
          const seen = new Set(prev.map((item) => item.id))
          const merged = [...prev]
          for (const item of res.matches) {
            if (!seen.has(item.id)) {
              seen.add(item.id)
              merged.push(item)
            }
          }
          return merged
        })
        setHasMore(Boolean(res.pagination?.hasMore))
        setNextCursor(res.pagination?.nextCursor ?? null)
      } catch (err) {
        if (controllerRef.current !== controller) return
        const msg =
          err instanceof ApiError
            ? err.message
            : append
              ? t('historyPage.pagination.loadMoreError')
              : t('game.historyError', { defaultValue: 'Failed to load match history.' })
        if (append) setLoadMoreError(msg)
        else setError(msg)
      } finally {
        window.clearTimeout(timeout)
        if (controllerRef.current === controller) {
          controllerRef.current = null
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [t, userId],
  )

  useEffect(() => {
    controllerRef.current?.abort()
    controllerRef.current = null
    setMatches([])
    setNextCursor(null)
    setHasMore(false)
    setError(null)
    setLoadMoreError(null)
    if (userId) {
      void fetchPage(null, false)
    }
    return () => {
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [userId, fetchPage])

  const formatCoinsTag = (m: MatchHistoryItem): { label: string; tone: 'win' | 'loss' | 'gold' | 'neutral' } => {
    if (m.currency === 'GEL') {
      return { label: `TEST \u20BE${(m.stake / 100).toFixed(2)}`, tone: 'win' }
    }
    if (m.competitionInstanceId) {
      return { label: t('historyPage.coinsOutcome.tournamentRound'), tone: 'gold' }
    }
    if (typeof m.coinsOutcome === 'number') {
      if (m.coinsOutcome > 0) {
        return {
          label: t('historyPage.coinsOutcome.win', { amount: m.coinsOutcome.toLocaleString('en') }),
          tone: 'win',
        }
      }
      if (m.coinsOutcome < 0) {
        return {
          label: t('historyPage.coinsOutcome.loss', { amount: Math.abs(m.coinsOutcome).toLocaleString('en') }),
          tone: 'loss',
        }
      }
    }
    if (m.stake > 0) {
      return { label: t('historyPage.coinsOutcome.neutral'), tone: 'neutral' }
    }
    return { label: t('profileUi.freePlay'), tone: 'neutral' }
  }

  return (
    <section className="match-history-section">
      <div className="history-section-header">
        {showHeading ? (
          <h2>{heading ?? t('game.matchHistory', { defaultValue: 'Match History' })}</h2>
        ) : (
          <span className="history-count-label">
            {matches.length > 0 ? t('historyPage.pagination.showingCount', { count: matches.length }) : ''}
          </span>
        )}
        {user && (
          <button
            type="button"
            className="ac-btn ac-btn--ghost ac-btn--sm"
            onClick={() => void fetchPage(null, false)}
            disabled={loading || loadingMore}
          >
            {t('common.refresh', { defaultValue: 'Refresh' })}
          </button>
        )}
      </div>

      {!user ? (
        <p className="ac-text-muted">{t('competition.mySignIn')}</p>
      ) : loading && matches.length === 0 ? (
        <p role="status" className="ac-text-muted">
          {t('game.loadingHistory')}
        </p>
      ) : error && matches.length === 0 ? (
        <div role="alert" className="history-error-box">
          <p>{error}</p>
          <button type="button" className="ac-btn ac-btn--secondary" onClick={() => void fetchPage(null, false)}>
            {t('common.retry', { defaultValue: 'Retry' })}
          </button>
        </div>
      ) : matches.length === 0 ? (
        <p className="ac-text-muted history-empty">{t('game.noMatchesRecorded')}</p>
      ) : (
        <>
          <div className="match-history-list">
            {matches.map((m) => {
              const gameName = getGameTitle(m.gameId)
              const outcomeTone =
                m.outcome === 'win'
                  ? 'is-win'
                  : m.outcome === 'loss'
                    ? 'is-loss'
                    : m.outcome === 'void'
                      ? 'is-void'
                      : 'is-draw'
              const outcomeLabel = t(`game.${m.outcome}`, {
                defaultValue: m.outcome === 'void' ? 'Cancelled' : m.outcome,
              }).toUpperCase()
              const coinsBadge = formatCoinsTag(m)
              const formattedDate = new Date(m.createdAt).toLocaleString('en', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })

              return (
                <article key={m.id} className="match-history-row">
                  <div className="match-history-row__main">
                    <div className="match-history-row__title">
                      <span className={`match-history-outcome ${outcomeTone}`}>{outcomeLabel}</span>
                      <strong>{gameName}</strong>
                      <span className="ac-text-muted">{t('profileUi.vs')}</span>
                      <strong>{m.opponentUsername}</strong>
                    </div>
                    <div className="match-history-meta">
                      <span className="match-history-mono">
                        {m.userScore?.toLocaleString('en') ?? '—'} – {m.opponentScore?.toLocaleString('en') ?? '—'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <time dateTime={m.createdAt} className="match-history-mono">
                        {formattedDate}
                      </time>
                    </div>
                  </div>
                  <div className="match-history-row__right">
                    {m.ratingChange && <RatingDeltaBadge delta={m.ratingChange.delta} />}
                    <span className={`match-history-coins is-${coinsBadge.tone}`}>{coinsBadge.label}</span>
                  </div>
                </article>
              )
            })}
          </div>

          <div className="history-pagination">
            {loadMoreError && (
              <p role="alert" className="history-pagination__error">
                {loadMoreError}
              </p>
            )}
            {hasMore && nextCursor ? (
              <button
                type="button"
                className="ac-btn ac-btn--secondary"
                disabled={loadingMore || loading}
                onClick={() => void fetchPage(nextCursor, true)}
              >
                {loadingMore ? t('historyPage.pagination.loadingMore') : t('historyPage.pagination.loadMore')}
              </button>
            ) : (
              <span className="history-pagination__end">
                {t('historyPage.pagination.endOfHistory')} ({matches.length})
              </span>
            )}
          </div>
        </>
      )}
    </section>
  )
}
