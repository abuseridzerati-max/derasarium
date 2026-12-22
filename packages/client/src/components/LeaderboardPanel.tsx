import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  GAME_MANIFESTS,
  getGameTitle,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type LeaderboardSort,
} from '@derasarium/shared'
import { apiFetch } from '../lib/api'
import { TrophyIcon } from './icons'
import { RatingBadge } from './RatingBadge'

type LeaderboardPanelProps = {
  initialGameId?: string
  lockedGameId?: string
  gameTitle?: string
  limit?: number
  tournamentsHref?: string
}

export default function LeaderboardPanel({
  initialGameId = 'all',
  lockedGameId,
  gameTitle,
  limit = 10,
  tournamentsHref,
}: LeaderboardPanelProps) {
  const { t } = useTranslation()
  const [selectedGame, setSelectedGame] = useState<string>(lockedGameId ?? initialGameId)
  const [sort, setSort] = useState<LeaderboardSort>(lockedGameId ? 'rating' : 'score')
  const [entries, setEntries] = useState<LeaderboardEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  const effectiveGame = lockedGameId ?? selectedGame

  useEffect(() => {
    if (lockedGameId) {
      setSelectedGame(lockedGameId)
      setSort('rating')
    }
  }, [lockedGameId])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(false)
    const params = new URLSearchParams({ limit: String(limit), sort })
    if (effectiveGame !== 'all') params.set('gameId', effectiveGame)

    apiFetch<LeaderboardResponse>(`/api/leaderboards?${params.toString()}`)
      .then((res) => {
        if (!active) return
        setEntries(Array.isArray(res.entries) ? res.entries : [])
      })
      .catch(() => {
        if (active) setError(true)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [effectiveGame, limit, sort])

  const locale = 'en'
  const heading = gameTitle
    ? `${gameTitle} ${t('leaderboards.topPlayers', { defaultValue: 'Top Players' })}`
    : t('leaderboards.title', { defaultValue: 'Top Players' })

  const subtitle =
    sort === 'rating'
      ? t('leaderboards.ratingSubtitle', { defaultValue: 'Top players ranked by per-game Glicko-1 skill rating.' })
      : t('leaderboards.subtitle', { defaultValue: 'Top players ranked by highest verified score and tournament wins.' })
  const isEmpty = !loading && !error && entries.length === 0
  const compactEmpty = isEmpty && Boolean(tournamentsHref)

  return (
    <section className={`ac-panel ac-leaderboard${compactEmpty ? ' ac-leaderboard--compact' : ''}`} aria-label={heading}>
      <div className="ac-leaderboard__head">
        <div className="ac-leaderboard__head-row">
          <div>
            <div className="ac-section-title-group">
              <TrophyIcon size={16} />
              <h2 className="ac-section-title">{heading}</h2>
            </div>
            {!compactEmpty && <p className="ac-section-sub">{subtitle}</p>}
          </div>

          <div
            className="ac-leaderboard__sort-tabs"
            role="group"
            aria-label={t('leaderboards.title', { defaultValue: 'Leaderboard ranking mode' })}
          >
            <button
              type="button"
              aria-pressed={sort === 'rating'}
              className={`ac-leaderboard__sort-btn${sort === 'rating' ? ' is-active' : ''}`}
              onClick={() => setSort('rating')}
            >
              {t('leaderboards.ratingLadderTab', { defaultValue: 'Rating Ladder' })}
            </button>
            <button
              type="button"
              aria-pressed={sort === 'score'}
              className={`ac-leaderboard__sort-btn${sort === 'score' ? ' is-active' : ''}`}
              onClick={() => setSort('score')}
            >
              {t('leaderboards.highScoresTab', { defaultValue: 'High Scores' })}
            </button>
          </div>
        </div>
      </div>

      {!lockedGameId && (
        <div className="competition-filters" role="group" aria-label={t('competition.filterGames')}>
          <button
            type="button"
            aria-pressed={selectedGame === 'all'}
            className={`ac-pill${selectedGame === 'all' ? ' ac-pill--active' : ''}`}
            onClick={() => setSelectedGame('all')}
          >
            {t('leaderboards.allCertified', { defaultValue: 'All Certified' })}
          </button>
          {GAME_MANIFESTS.map((manifest) => (
            <button
              key={manifest.id}
              type="button"
              aria-pressed={selectedGame === manifest.id}
              className={`ac-pill${selectedGame === manifest.id ? ' ac-pill--active' : ''}`}
              onClick={() => setSelectedGame(manifest.id)}
            >
              {manifest.title}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="ac-leaderboard__empty" role="status">
          {t('common.loading', { defaultValue: 'Loading…' })}
        </div>
      ) : error ? (
        <div className="ac-leaderboard__empty" role="alert">
          {t('leaderboards.loadError', { defaultValue: 'Could not load leaderboards. Please try again.' })}
        </div>
      ) : entries.length === 0 ? (
        tournamentsHref ? (
          <div className="ac-leaderboard__empty-inline">
            <p role="status">
              {sort === 'rating'
                ? t('leaderboards.emptyRatingHub', { defaultValue: 'No ratings yet. Play a tournament to get ranked.' })
                : t('leaderboards.emptyScoreHub', { defaultValue: 'No verified scores yet. Play a tournament to post a score.' })}
            </p>
            <a href={tournamentsHref}>{t('leaderboards.browseTournaments', { defaultValue: 'Browse tournaments' })}</a>
          </div>
        ) : (
          <div className="ac-leaderboard__empty">
            {sort === 'rating'
              ? t('leaderboards.emptyRatings', {
                  defaultValue: 'No rated matches recorded yet. Play a public 1v1 or tournament to claim #1!',
                })
              : t('leaderboards.empty', {
                  defaultValue: 'No verified scores recorded yet. Play a match or tournament to claim #1!',
                })}
          </div>
        )
      ) : (
        <div className="ac-leaderboard__table-wrap">
          <table className="ac-leaderboard__table">
            <thead>
              <tr>
                <th>{t('leaderboards.colRank', { defaultValue: 'Rank' })}</th>
                <th>{t('leaderboards.colPlayer', { defaultValue: 'Player' })}</th>
                {sort === 'rating' ? (
                  <>
                    <th className="is-num">{t('leaderboards.colRating', { defaultValue: 'Rating' })}</th>
                    <th className="is-num">{t('leaderboards.colWins', { defaultValue: 'Wins' })}</th>
                    <th className="is-num">{t('leaderboards.colBestScore', { defaultValue: 'Best Score' })}</th>
                  </>
                ) : (
                  <>
                    <th className="is-num">{t('leaderboards.colBestScore', { defaultValue: 'Best Score' })}</th>
                    {effectiveGame !== 'all' && (
                      <th className="is-num">{t('leaderboards.colRating', { defaultValue: 'Rating' })}</th>
                    )}
                    <th className="is-num">{t('leaderboards.colWins', { defaultValue: 'Wins' })}</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={`${entry.rank}-${entry.username}-${entry.gameId ?? effectiveGame}`}>
                  <td className="is-rank">
                    <span className={`ac-rank-pill${entry.rank <= 3 ? ` ac-rank-pill--top${entry.rank}` : ''}`}>
                      #{entry.rank}
                    </span>
                  </td>
                  <td className="is-player">
                    <span>{entry.username}</span>
                    {sort === 'rating' && effectiveGame === 'all' && entry.gameId && (
                      <span className="ac-leaderboard__player-sub">{getGameTitle(entry.gameId)}</span>
                    )}
                  </td>
                  {sort === 'rating' ? (
                    <>
                      <td className="is-num">
                        {typeof entry.rating === 'number' ? (
                          <RatingBadge
                            rating={entry.rating}
                            tier={entry.tier}
                            provisional={entry.provisional}
                            showTier
                          />
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="is-num">{entry.wins.toLocaleString(locale)}</td>
                      <td className="is-num is-score">
                        {entry.bestScore > 0 ? entry.bestScore.toLocaleString(locale) : '—'}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="is-num is-score">{entry.bestScore.toLocaleString(locale)}</td>
                      {effectiveGame !== 'all' && (
                        <td className="is-num">
                          {typeof entry.rating === 'number' ? (
                            <RatingBadge
                              rating={entry.rating}
                              tier={entry.tier}
                              provisional={entry.provisional}
                              compact
                            />
                          ) : (
                            '—'
                          )}
                        </td>
                      )}
                      <td className="is-num">{entry.wins.toLocaleString(locale)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
