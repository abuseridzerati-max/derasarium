import { useEffect, useRef } from 'react'
import { trackActivity } from '../lib/activity'
import { useTranslation } from 'react-i18next'
import { getGameManifest, type GameGenre, type PlayerGameRatingSummary } from '@derasarium/shared'
import { engineLabel } from '../lib/format'
import { formatGameDuration, getLibraryCategoryLabel } from '../lib/library'
import GameArtwork from './GameArtwork'
import { ChevronRightIcon, PlayIcon } from './icons'
import { RatingBadge } from './RatingBadge'

type GameCardProps = {
  gameId: string
  title: string
  engine: GameGenre
  thumbnailKey?: string
  certified?: boolean
  personalBest?: number | string
  playerRating?: PlayerGameRatingSummary
  waitingCount?: number
  onOpenCompetitions?: () => void
  onPractice?: () => void
  practiceDisabled?: boolean
  favorite?: boolean
  onToggleFavorite?: () => void
  loading?: boolean
}

export default function GameCard({
  gameId,
  title,
  engine,
  thumbnailKey,
  certified,
  personalBest,
  playerRating,
  waitingCount = 0,
  onOpenCompetitions,
  onPractice,
  practiceDisabled,
  favorite = false,
  onToggleFavorite,
  loading,
}: GameCardProps) {
  const { t } = useTranslation()
  const tile = useRef<HTMLElement>(null)
  const seen = useRef(false)
  useEffect(() => {
    const element = tile.current
    if (!element || !('IntersectionObserver' in window) || location.pathname !== '/') return
    const observer = new IntersectionObserver(entries => {
      if (!seen.current && entries.some(e => e.intersectionRatio >= 0.5)) {
        seen.current = true
        trackActivity('home_impression', gameId)
        observer.disconnect()
      }
    }, {threshold: 0.5})
    observer.observe(element)
    return () => observer.disconnect()
  }, [gameId])
  const manifest = getGameManifest(gameId)
  const isCertified = certified ?? manifest?.certified ?? false
  const category = (manifest && getLibraryCategoryLabel(manifest)) ?? engineLabel(engine)
  const seconds = manifest?.matchConfig.defaultDurationSec
  const competitionsHref = `/games/${encodeURIComponent(gameId)}/competitions`
  const hasRating = playerRating && playerRating.gamesPlayed > 0
  const hasBest = personalBest !== undefined
  const favoriteAction = favorite ? 'Remove from favorites' : 'Add to favorites'

  return (
    <article ref={tile} className="arcade-library-tile">
      <a
        href={competitionsHref}
        className={`ac-game-card ac-game-card--link${isCertified ? ' ac-game-card--certified' : ''}`}
        aria-label={`${title} game hub`}
        aria-busy={loading || undefined}
        onClick={(event) => {
          if (!onOpenCompetitions || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
          if (seen.current) trackActivity('home_open', gameId)
          event.preventDefault()
          onOpenCompetitions()
        }}
      >
        <div className="ac-game-card__media">
          <GameArtwork
            gameId={gameId}
            thumbnailKey={thumbnailKey ?? manifest?.thumbnail}
            loading="lazy"
            sizes="auto, (max-width: 690px) 45vw, (max-width: 1020px) 30vw, (max-width: 1280px) 23vw, 289px"
          />
          {waitingCount > 0 && (
            <span className="ac-waiting-pill ac-game-card__live-badge">
              <span className="ac-live-dot ac-live-dot--pulse" aria-hidden="true" />
              <span>{waitingCount} waiting</span>
            </span>
          )}
        </div>

        <div className={`ac-game-card__body${onPractice ? ' arcade-library-tile__body--solo' : ''}`}>
          <div>
            <h3 className="ac-game-card__title">{title} <ChevronRightIcon size={13} /></h3>
            <p className="arcade-caption">
              <span>{category}</span>
              {seconds !== undefined && seconds > 0 && (
                <time dateTime={`PT${seconds}S`}>{formatGameDuration(seconds)}</time>
              )}
            </p>
            {(hasRating || hasBest) && (
              <div className="ac-game-card__meta-badges">
                {hasRating && (
                  <RatingBadge
                    rating={playerRating.rating}
                    tier={playerRating.tier}
                    provisional={playerRating.provisional}
                    compact
                  />
                )}
                {hasBest && (
                  <span className="ac-pb-badge" title={t('leaderboards.personalBest', { defaultValue: 'Personal Best' })}>
                    {t('leaderboards.pbShort', { defaultValue: 'PB' })} {personalBest.toLocaleString()}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </a>

      {onToggleFavorite && (
        <button
          type="button"
          className="arcade-library-tile__favorite"
          aria-label={`Favorite ${title}`}
          aria-pressed={favorite}
          title={favoriteAction}
          onClick={onToggleFavorite}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill={favorite ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true">
            <path d="m12 2.8 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.5 6.3-.9L12 2.8Z" />
          </svg>
        </button>
      )}

      {onPractice && (
        <button
          type="button"
          className="arcade-library-tile__solo"
          aria-label={`Play ${title} solo`}
          title="Play solo"
          disabled={loading || practiceDisabled}
          onClick={onPractice}
        >
          <PlayIcon size={13} />
          <span>Solo</span>
        </button>
      )}
    </article>
  )
}
