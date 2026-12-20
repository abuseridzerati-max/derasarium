import { useTranslation } from 'react-i18next'
import {
  formatRatingDisplay,
  getRatingTier,
  getRatingTierById,
  type RatingHistoryEvent,
  type RatingTierId,
} from '@derasarium/shared'

type RatingBadgeProps = {
  rating: number
  tier?: RatingTierId
  provisional?: boolean
  showTier?: boolean
  compact?: boolean
  className?: string
}

export function RatingBadge({
  rating,
  tier,
  provisional = false,
  showTier = false,
  compact = false,
  className = '',
}: RatingBadgeProps) {
  const { t } = useTranslation()
  const info = tier ? getRatingTierById(tier) : getRatingTier(rating)
  const tierLabel = t(`ratings.tiers.${info.id}`, { defaultValue: info.label })
  const display = formatRatingDisplay(rating, provisional)
  const tooltip = provisional
    ? `${tierLabel} · ${display} (${t('ratings.provisional', { defaultValue: 'Provisional' })})`
    : `${tierLabel} · ${display}`

  return (
    <span
      className={`ac-rating-badge${compact ? ' ac-rating-badge--compact' : ''}${className ? ` ${className}` : ''}`}
      style={{
        ['--rating-tier-color' as string]: info.color,
        ['--rating-tier-bg' as string]: info.bg,
        ['--rating-tier-border' as string]: info.border,
      }}
      title={tooltip}
    >
      <span className="ac-rating-badge__dot" aria-hidden="true" />
      <span className="ac-rating-badge__value">{display}</span>
      {showTier && <span className="ac-rating-badge__tier">{tierLabel}</span>}
    </span>
  )
}

type RatingDeltaBadgeProps = {
  delta: number
  className?: string
}

export function RatingDeltaBadge({ delta, className = '' }: RatingDeltaBadgeProps) {
  const tone = delta > 0 ? 'is-up' : delta < 0 ? 'is-down' : 'is-flat'
  const text = delta > 0 ? `+${delta}` : String(delta)
  return (
    <span className={`ac-rating-delta ${tone}${className ? ` ${className}` : ''}`}>
      {text}
    </span>
  )
}

type RatingSparklineProps = {
  events: RatingHistoryEvent[]
  gameTitle: string
}

export function RatingSparkline({ events, gameTitle }: RatingSparklineProps) {
  const { t } = useTranslation()
  if (events.length === 0) return null

  // Chronological order (oldest -> newest): start from initial pre-match rating, then each post-match rating.
  const chronological = [...events].reverse()
  const points = [chronological[0].ratingBefore, ...chronological.map((e) => e.ratingAfter)]

  const width = 320
  const height = 88
  const padX = 12
  const padY = 12
  const plotW = width - padX * 2
  const plotH = height - padY * 2

  const minVal = Math.min(...points)
  const maxVal = Math.max(...points)
  const span = Math.max(20, maxVal - minVal)
  const minY = minVal - span * 0.1
  const maxY = maxVal + span * 0.1
  const rangeY = Math.max(1, maxY - minY)

  const coords = points.map((val, idx) => {
    const x = points.length === 1 ? padX + plotW / 2 : padX + (idx / (points.length - 1)) * plotW
    const y = padY + plotH - ((val - minY) / rangeY) * plotH
    return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)), val }
  })

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ')
  const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${height - padY} L ${coords[0].x} ${height - padY} Z`
  const last = coords[coords.length - 1]
  const trendingUp = points[points.length - 1] >= points[0]
  const strokeColor = trendingUp ? '#10b981' : '#f59e0b'

  const ariaLabel = t('ratings.sparklineAria', {
    game: gameTitle,
    start: points[0],
    end: points[points.length - 1],
    count: events.length,
    defaultValue: `${gameTitle} rating progression from ${points[0]} to ${points[points.length - 1]} over ${events.length} rated matches`,
  })

  return (
    <div className="ac-rating-sparkline">
      <div className="ac-rating-sparkline__bounds" aria-hidden="true">
        <span>{maxVal}</span>
        <span>{minVal}</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="ac-rating-sparkline__svg"
        role="img"
        aria-label={ariaLabel}
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="acRatingSparkFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line x1={padX} y1={padY} x2={width - padX} y2={padY} className="ac-rating-sparkline__grid" />
        <line x1={padX} y1={height / 2} x2={width - padX} y2={height / 2} className="ac-rating-sparkline__grid" />
        <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} className="ac-rating-sparkline__grid" />
        <path d={areaPath} fill="url(#acRatingSparkFill)" />
        <path d={linePath} fill="none" stroke={strokeColor} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={last.x} cy={last.y} r="3.8" fill={strokeColor} stroke="#070a10" strokeWidth="1.5" />
      </svg>
    </div>
  )
}
