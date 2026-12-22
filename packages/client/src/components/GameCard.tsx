import { useTranslation } from 'react-i18next'
import { getGameManifest, type GameGenre, type PlayerGameRatingSummary } from '@derasarium/shared'
import { engineLabel } from '../lib/format'
import GameArtwork from './GameArtwork'
import { PlayIcon } from './icons'
import { RatingBadge } from './RatingBadge'

type GameCardProps = {
  gameId: string
  title: string
  engine: GameGenre
  tagline?: string
  thumbnailKey?: string
  certified?: boolean
  personalBest?: number
  playerRating?: PlayerGameRatingSummary
  waitingCount?: number
  onOpenCompetitions?: () => void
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
  loading,
}: GameCardProps) {
  const { t } = useTranslation()
  const manifest = getGameManifest(gameId)
  const isCertified = certified ?? manifest?.certified ?? false
  const seconds = manifest?.matchConfig.defaultDurationSec
  const duration = seconds && (seconds % 60 ? `${seconds} s` : `${seconds / 60} min`)
  const competitionsHref = `/games/${encodeURIComponent(gameId)}/competitions`

  return (
    <a
      href={competitionsHref}
      className={`ac-game-card ac-game-card--link${isCertified ? ' ac-game-card--certified' : ''}`}
      aria-label={`${title} — ${t('competition.title')}`}
      aria-busy={loading || undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        onOpenCompetitions?.()
      }}
    >
      <div className="ac-game-card__media">
        <GameArtwork gameId={gameId} thumbnailKey={thumbnailKey ?? manifest?.thumbnail} />
        {waitingCount > 0 && (
          <span className="ac-waiting-pill ac-game-card__live-badge">
            <span className="ac-live-dot ac-live-dot--pulse" aria-hidden="true" />
            <span>{t('lobby.liveShort', { count: waitingCount, defaultValue: `${waitingCount} live` })}</span>
          </span>
        )}
      </div>

      <div className="ac-game-card__body">
        <div style={{ minWidth: 0 }}>
          <div className="ac-game-card__title-row">
            <h3 className="ac-game-card__title" title={title}>{title}</h3>
            {((playerRating && playerRating.gamesPlayed > 0) || (typeof personalBest === 'number' && personalBest > 0)) && (
              <div className="ac-game-card__meta-badges">
                {playerRating && playerRating.gamesPlayed > 0 && (
                  <RatingBadge
                    rating={playerRating.rating}
                    tier={playerRating.tier}
                    provisional={playerRating.provisional}
                    compact
                  />
                )}
                {typeof personalBest === 'number' && personalBest > 0 && (
                  <span className="ac-pb-badge" title={t('leaderboards.personalBest', { defaultValue: 'Personal Best' })}>
                    {t('leaderboards.pbShort', { defaultValue: 'PB' })} {personalBest.toLocaleString()}
                  </span>
                )}
              </div>
            )}
          </div>
          <p className="arcade-caption">
            <span>{t(`home.filters.${engine}`, { defaultValue: engineLabel(engine) })}</span>
            {duration && <span>{duration}</span>}
          </p>
        </div>
        <span className="arcade-play" aria-hidden="true"><PlayIcon size={14} /></span>
      </div>
    </a>
  )
}
