import { BrandMarkIcon } from './icons'

export type BrandLockupProps = {
  size?: 'sm' | 'md' | 'lg'
  subtitle?: string
  showWordmark?: boolean
  className?: string
}

const ICON_SIZES: Record<'sm' | 'md' | 'lg', number> = {
  sm: 28,
  md: 34,
  lg: 44,
}

export default function BrandLockup({
  size = 'sm',
  subtitle,
  showWordmark = true,
  className,
}: BrandLockupProps) {
  const classes = ['ac-brand-lockup', `ac-brand-lockup--${size}`, className]
    .filter(Boolean)
    .join(' ')

  return (
    <span className={classes}>
      <span className="ac-brand-lockup__mark" aria-hidden="true">
        <BrandMarkIcon size={ICON_SIZES[size]} />
      </span>
      {showWordmark && (
        <span className="ac-brand-lockup__text">
          <span className="ac-brand-lockup__wordmark">Derasarium</span>
          {subtitle && <span className="ac-brand-lockup__subtitle">{subtitle}</span>}
        </span>
      )}
    </span>
  )
}
