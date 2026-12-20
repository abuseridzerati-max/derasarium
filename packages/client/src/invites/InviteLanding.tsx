import { formatFriendMatchRulesSummary, type FriendMatchRules } from '@derasarium/shared'
import { CoinIcon, LinkIcon } from '../components/icons'

export type InviteLandingProps = {
  status: 'looking-up' | 'ready' | 'joining' | 'error'
  code: string
  gameId?: string
  hostUsername?: string
  gameTitle?: string
  stake?: number
  rules?: FriendMatchRules
  isAuthenticated?: boolean
  availableCoins?: number
  message?: string
  onAccept?: () => void
  onOpenAuth?: (mode: 'login' | 'signup') => void
  onRetry?: () => void
  onHome: () => void
}

export default function InviteLanding({
  status,
  code,
  gameId,
  hostUsername,
  gameTitle,
  stake = 0,
  rules,
  isAuthenticated = false,
  availableCoins = 0,
  message,
  onAccept,
  onOpenAuth,
  onRetry,
  onHome,
}: InviteLandingProps) {
  const heading =
    status === 'error'
      ? 'Invite unavailable'
      : status === 'joining'
        ? 'Joining match'
        : status === 'ready'
          ? `${hostUsername ?? 'A friend'} invited you to play`
          : 'Opening invite'

  const ruleBadges = gameId && rules ? formatFriendMatchRulesSummary(gameId, rules) : []
  const needsAuth = stake > 0 && !isAuthenticated
  const insufficientCoins = stake > 0 && isAuthenticated && availableCoins < stake

  return (
    <div className="ac-fullscreen-center">
      <div
        className="ac-panel ac-invite-preview-card"
        style={{ textAlign: 'center', width: '100%', maxWidth: 460, padding: 'var(--space-6)' }}
        data-testid="invite-landing-card"
      >
        <h1 style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--font-size-xl)' }}>{heading}</h1>

        {status === 'ready' ? (
          <>
            {gameTitle && (
              <p style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--font-size-lg)', fontWeight: 700, color: 'var(--color-text)' }}>
                {gameTitle}
              </p>
            )}

            {ruleBadges.length > 0 && (
              <div className="ac-friend-rule-summary" style={{ justifyContent: 'center', marginBottom: 'var(--space-4)' }}>
                {ruleBadges.map((badge) => (
                  <span key={badge} className="ac-friend-rule-chip">
                    {badge}
                  </span>
                ))}
              </div>
            )}

            <div className="ac-invite-stake-box" data-testid="invite-stake-preview">
              {stake > 0 ? (
                <>
                  <div className="ac-invite-stake-box__main">
                    <CoinIcon size={15} />
                    <span>Entry: {stake.toLocaleString()} COINS</span>
                  </div>
                  <div className="ac-invite-stake-box__sub">
                    Winner takes {(stake * 2).toLocaleString()} COINS · 0% fee
                  </div>
                </>
              ) : (
                <div className="ac-invite-stake-box__main is-free">
                  <LinkIcon size={14} />
                  <span>Free Play (0 COINS)</span>
                </div>
              )}
            </div>

            {needsAuth && (
              <div className="ac-guest-coins-callout" role="note" style={{ marginBottom: 'var(--space-4)', textAlign: 'left' }}>
                <div className="ac-guest-coins-callout__text">
                  <CoinIcon size={15} />
                  <span>Sign up free — start with 1,000 COINS to join Coins friend matches.</span>
                </div>
              </div>
            )}

            {insufficientCoins && (
              <div className="ac-invite-insufficient" role="alert">
                You need {stake.toLocaleString()} COINS to join (available: {availableCoins.toLocaleString()} COINS).
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              {needsAuth ? (
                <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="ac-btn ac-btn--primary"
                    data-testid="invite-signup-btn"
                    onClick={() => onOpenAuth?.('signup')}
                  >
                    Sign up free
                  </button>
                  <button
                    type="button"
                    className="ac-btn ac-btn--secondary"
                    data-testid="invite-login-btn"
                    onClick={() => onOpenAuth?.('login')}
                  >
                    Log in
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="ac-btn ac-btn--primary"
                  data-testid="invite-accept-btn"
                  disabled={insufficientCoins || !onAccept}
                  onClick={onAccept}
                  style={{ width: '100%', minHeight: 44 }}
                >
                  {stake > 0
                    ? `Accept & Play (${stake.toLocaleString()} COINS)`
                    : 'Join Free Match'}
                </button>
              )}

              <button type="button" className="ac-btn ac-btn--ghost" onClick={onHome}>
                Back to Home
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="ac-text-muted" style={{ margin: '0 0 var(--space-4)', fontSize: 'var(--font-size-sm)' }}>
              {status === 'error'
                ? message || 'This invite expired or the host went offline.'
                : status === 'joining'
                  ? `${hostUsername ?? 'A friend'} is waiting to play${gameTitle ? ` ${gameTitle}` : ''}. Connecting…`
                  : 'Checking that this invite is still live…'}
            </p>
            <p
              className="ac-text-muted"
              style={{
                margin: '0 0 var(--space-5)',
                fontSize: 'var(--font-size-xs)',
                fontFamily: 'var(--font-mono)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              Invite code: {code}
            </p>
            <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'center' }}>
              {status === 'error' && onRetry && (
                <button type="button" className="ac-btn ac-btn--primary" onClick={onRetry}>
                  Try again
                </button>
              )}
              <button
                type="button"
                className={`ac-btn ${status === 'error' ? 'ac-btn--ghost' : 'ac-btn--primary'}`}
                onClick={onHome}
              >
                Back to Home
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
