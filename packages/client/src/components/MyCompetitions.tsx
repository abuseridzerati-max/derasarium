import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  getGameTitle,
  HISTORY_DEFAULT_PAGE_SIZE,
  type CompetitionTemplate,
  type MyCompetitionsResponse,
} from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { apiFetch } from '../lib/api'
import {
  competitionAction,
  publicCompetitionStatus,
  templateForInstance,
  type PlayerCompetition,
} from '../lib/competitionPresentation'
import { CompetitionDialog, CompetitionResult, CompetitionRules, CompetitionBracket } from './CompetitionUI'

const NON_TERMINAL_STATUSES = new Set(['PENDING_ENTRANTS', 'LOCKED', 'ACTIVE', 'VERIFYING'])

export default function MyCompetitions({
  onLaunch,
  onOpenPrivateTournament,
}: {
  onLaunch: (template: CompetitionTemplate) => void
  onOpenPrivateTournament?: (inviteCode: string) => void
}) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const userId = user?.id
  const [instances, setInstances] = useState<PlayerCompetition[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [pageCount, setPageCount] = useState(1)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState(false)
  const [selected, setSelected] = useState<PlayerCompetition | null>(null)
  const request = useRef<AbortController | null>(null)
  const resultRequest = useRef<AbortController | null>(null)
  const [resultError, setResultError] = useState(false)

  const loadPage = useCallback(
    (cursor: string | null, append: boolean, quiet = false) => {
      if (!userId) return
      request.current?.abort()
      const controller = new AbortController()
      request.current = controller
      const timer = window.setTimeout(() => controller.abort(), 8000)

      if (append) {
        setLoadingMore(true)
        setLoadMoreError(false)
      } else {
        if (!quiet) setLoading(true)
        setError(false)
        setLoadMoreError(false)
      }

      const params = new URLSearchParams({ limit: String(HISTORY_DEFAULT_PAGE_SIZE) })
      if (cursor) params.set('cursor', cursor)

      apiFetch<MyCompetitionsResponse<PlayerCompetition>>(
        `/api/competitions/mine?${params.toString()}`,
        { signal: controller.signal },
      )
        .then((r) => {
          if (request.current !== controller) return
          setInstances((prev) => {
            if (!append) return r.instances
            const seen = new Set(prev.map((item) => item.id))
            const merged = [...prev]
            for (const item of r.instances) {
              if (!seen.has(item.id)) {
                seen.add(item.id)
                merged.push(item)
              }
            }
            return merged
          })
          setHasMore(Boolean(r.pagination?.hasMore))
          setNextCursor(r.pagination?.nextCursor ?? null)
          setPageCount((prev) => (append ? prev + 1 : 1))
        })
        .catch(() => {
          if (request.current !== controller) return
          if (append) setLoadMoreError(true)
          else if (!quiet) setError(true)
        })
        .finally(() => {
          window.clearTimeout(timer)
          if (request.current === controller) {
            request.current = null
            setLoading(false)
            setLoadingMore(false)
          }
        })
    },
    [userId],
  )

  useEffect(() => {
    setInstances([])
    setNextCursor(null)
    setHasMore(false)
    setPageCount(1)
    setSelected(null)
    setError(false)
    setLoadMoreError(false)
    if (userId) loadPage(null, false)
    return () => {
      request.current?.abort()
      request.current = null
      resultRequest.current?.abort()
      resultRequest.current = null
    }
  }, [userId, loadPage])

  // Smart idle-free polling: only refresh page 1 every 15s while at least one
  // listed competition is still active/waiting and the tab is visible.
  const hasActiveCompetition = instances.some((inst) => NON_TERMINAL_STATUSES.has(inst.status))
  useEffect(() => {
    if (!userId || pageCount !== 1 || !hasActiveCompetition) return
    const timer = window.setInterval(() => {
      if (!request.current && !document.hidden) {
        loadPage(null, false, true)
      }
    }, 15000)
    return () => window.clearInterval(timer)
  }, [userId, pageCount, hasActiveCompetition, loadPage])

  function resume(instance: PlayerCompetition) {
    if (instance.privateTournament?.inviteCode && onOpenPrivateTournament) {
      sessionStorage.setItem(`authority:${instance.templateId}`, instance.id)
      onOpenPrivateTournament(instance.privateTournament.inviteCode)
      return
    }
    sessionStorage.setItem(`authority:${instance.templateId}`, instance.id)
    onLaunch(templateForInstance(instance))
  }

  async function refreshResult() {
    if (!selected) return
    resultRequest.current?.abort()
    const controller = new AbortController()
    resultRequest.current = controller
    const timer = window.setTimeout(() => controller.abort(), 6000)
    try {
      const r = await apiFetch<{ instance: PlayerCompetition }>(
        `/api/competitions/instances/${encodeURIComponent(selected.id)}`,
        { signal: controller.signal },
      )
      if (resultRequest.current === controller) {
        setSelected(r.instance)
        setResultError(false)
      }
    } catch {
      if (resultRequest.current === controller) setResultError(true)
    } finally {
      window.clearTimeout(timer)
      if (resultRequest.current === controller) resultRequest.current = null
    }
  }

  return (
    <section className="competition-my">
      <div className="history-section-header">
        <h2>{t('competition.myTitle')}</h2>
        {user && (
          <button
            type="button"
            className="ac-btn ac-btn--ghost ac-btn--sm"
            disabled={loading || loadingMore}
            onClick={() => loadPage(null, false)}
          >
            {t('common.refresh', { defaultValue: 'Refresh' })}
          </button>
        )}
      </div>

      {!user ? (
        <p className="ac-text-muted">{t('competition.mySignIn')}</p>
      ) : error && !instances.length ? (
        <div role="alert" className="history-error-box">
          <p>{t('competition.myError')}</p>
          <button type="button" className="ac-btn ac-btn--secondary" onClick={() => loadPage(null, false)}>
            {t('competition.retry')}
          </button>
        </div>
      ) : loading && !instances.length ? (
        <p role="status">{t('competition.loading')}</p>
      ) : !instances.length ? (
        <p className="ac-text-muted">{t('competition.myEmpty')}</p>
      ) : (
        <>
          <div className="competition-my-list">
            {instances.map((instance) => {
              const action =
                instance.tournament?.playerState === 'ELIMINATED'
                  ? 'viewResult'
                  : competitionAction(
                      instance.status,
                      true,
                      instance.currentParticipants,
                      instance.participantCapacity,
                    )
              return (
                <article key={instance.id} className="competition-my-row">
                  <div>
                    <h3>
                      {instance.privateTournament?.title ?? getGameTitle(instance.gameId)}{' '}
                      {instance.privateTournament && (
                        <span className="private-tourn-badge is-private">{t('competition.private.badge')}</span>
                      )}{' '}
                      <span className="competition-badge">{instance.currency}</span>
                    </h3>
                    <p>
                      {instance.privateTournament ? `${getGameTitle(instance.gameId)} · ` : ''}
                      {t(
                        `competition.status.${instance.status === 'PENDING_ENTRANTS' ? 'waiting' : publicCompetitionStatus(instance.status)}`,
                      )}{' '}
                      · {instance.currentParticipants} / {instance.participantCapacity}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="ac-btn ac-btn--secondary"
                    onClick={() => (action === 'viewResult' ? setSelected(instance) : resume(instance))}
                  >
                    {t(`competition.actions.${action}`)}
                  </button>
                </article>
              )
            })}
          </div>

          <div className="history-pagination">
            {loadMoreError && (
              <p role="alert" className="history-pagination__error">
                {t('historyPage.pagination.loadMoreError')}
              </p>
            )}
            {hasMore && nextCursor ? (
              <button
                type="button"
                className="ac-btn ac-btn--secondary"
                disabled={loadingMore || loading}
                onClick={() => loadPage(nextCursor, true)}
              >
                {loadingMore ? t('historyPage.pagination.loadingMore') : t('historyPage.pagination.loadMore')}
              </button>
            ) : (
              <span className="history-pagination__end">
                {t('historyPage.pagination.endOfHistory')} ({instances.length})
              </span>
            )}
          </div>
        </>
      )}

      {selected && (
        <CompetitionDialog
          title={selected.privateTournament?.title ?? getGameTitle(selected.gameId)}
          onClose={() => {
            resultRequest.current?.abort()
            resultRequest.current = null
            setSelected(null)
            setResultError(false)
          }}
        >
          <CompetitionResult instance={resultError ? null : selected} userId={user?.id} onRetry={refreshResult} />
          <CompetitionBracket instance={selected} userId={user?.id} />
          <CompetitionRules template={templateForInstance(selected)} defaultOpen />
        </CompetitionDialog>
      )}
    </section>
  )
}
