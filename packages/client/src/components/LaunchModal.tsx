import './competition.css'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  COIN_STAKE_PRESETS,
  MAX_FRIEND_COIN_STAKE,
  formatFriendMatchRulesSummary,
  getDefaultFriendMatchRules,
  getFriendMatchRuleConfig,
  getGameManifest,
  type FriendMatchRules,
} from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import AuthModal from './AuthModal'
import { CloseIcon, CoinIcon, GamepadIcon, LinkIcon, TrophyIcon } from './icons'

export type FriendMatchLaunchConfig = {
  stake: number
  rules: FriendMatchRules
}

type LaunchModalProps = {
  gameId: string
  gameTitle: string
  initialView?: 'menu' | 'friend'
  onClose: () => void
  onLaunchPractice: () => void
  onLaunchInviteLink: (config: FriendMatchLaunchConfig) => void
  onOpenCompetitions?: () => void
}

const COIN_STAKE_OPTIONS = [...COIN_STAKE_PRESETS]

const DEFAULT_CONTROLS_HINT: Record<string, string> = {
  'prism-drop': 'Move with arrows or A / D · Z / X rotate · Space drops · C holds · Touch controls available',
  'penalty-clash': 'Aim + Hold Power + Tap Timing to shoot · Arrows to position & tap or swipe to dive · 5 kicks + sudden death',
  'stack-tower': 'Tap, Space, Enter or ↓ to drop · Alternate X and Z · Perfect drops build a streak',
  '2048-blitz': 'Arrows / WASD or Swipe to merge tiles · 120s seeded blitz · Highest score wins',
  'neon-snake': 'Arrows / WASD or Swipe to steer · Eat orbs to grow & grab timed bonus orbs',
  'memory-heist': 'Study each illustrated scene for 8s · Answer 1–4 or tap the blueprint for the hidden diamond · Accuracy first, speed breaks ties',
  'brick-breaker': 'Left / Right Arrows, A / D, or drag paddle · Chain brick combos & clear waves',
  'blitz-chess': 'Click / Tap a piece, then a highlighted square · Customizable clock & increment',
  'connect-4': 'Click / Tap a column, keys 1–7, or Arrows + Space · Connect 4 in a row to win',
  'checkers': 'Click / Drag a piece to move or jump · Mandatory captures & multi-jumps',
  'lexiduel': 'Type or tap letters · Server-seeded word duel · Fewest guesses (then fastest solve) wins',
  'peakguess': 'Slide, step, or type your numeric estimate · Closest accuracy climbs to the summit',
}

export default function LaunchModal({
  gameId,
  gameTitle,
  initialView = 'menu',
  onClose,
  onLaunchPractice,
  onLaunchInviteLink,
  onOpenCompetitions,
}: LaunchModalProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [showFriendSetup, setShowFriendSetup] = useState(initialView === 'friend')
  const [showSignUpModal, setShowSignUpModal] = useState(false)
  const [selectedCoinStake, setSelectedCoinStake] = useState<number>(0)
  const [customInput, setCustomInput] = useState<string>('')
  const [rules, setRules] = useState<FriendMatchRules>(() => getDefaultFriendMatchRules(gameId))

  useEffect(() => {
    setRules(getDefaultFriendMatchRules(gameId))
  }, [gameId])

  useEffect(() => {
    if (!user && selectedCoinStake > 0) {
      setSelectedCoinStake(0)
      setCustomInput('')
    }
  }, [user, selectedCoinStake])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !showSignUpModal) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, showSignUpModal])

  const manifest = getGameManifest(gameId)
  const isEligibleForSandboxCompetitions = Boolean(manifest?.certified && manifest.modes.includes('tournament'))
  const ruleConfig = getFriendMatchRuleConfig(gameId)
  const ruleBadges = formatFriendMatchRulesSummary(gameId, rules)

  const currentCoinBalance = user?.balances.coins ?? 0
  const maxAllowedStake = user ? Math.min(currentCoinBalance, MAX_FRIEND_COIN_STAKE) : 0
  const controlsHint = t(`launch.controls.${gameId}`, {
    defaultValue: DEFAULT_CONTROLS_HINT[gameId] ?? '',
  })

  const parsedCustom = customInput.trim() ? Number.parseInt(customInput, 10) : Number.NaN
  const isCustomOutOfRange =
    !Number.isNaN(parsedCustom) && (parsedCustom < 0 || parsedCustom > maxAllowedStake)
  const isStakeExceeding = selectedCoinStake > maxAllowedStake
  const canSubmit =
    Number.isInteger(selectedCoinStake) &&
    selectedCoinStake >= 0 &&
    !isStakeExceeding &&
    !isCustomOutOfRange &&
    (selectedCoinStake === 0 || Boolean(user))

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${gameTitle} Launch Options`}
        className="ac-modal-backdrop"
        onClick={onClose}
      >
        <div
          className="ac-panel ac-modal-panel"
          style={{
            maxWidth: 540,
            padding: 'var(--space-5)',
            border: '1px solid var(--color-border-strong)',
            borderRadius: 'var(--radius-lg)',
            boxShadow: 'var(--shadow-elevate-hover)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)', marginBottom: 'var(--space-3)' }}>
            <h2 style={{ margin: 0, fontSize: 'var(--font-size-xl)', minWidth: 0, overflowWrap: 'anywhere' }}>
              {showFriendSetup
                ? `${t('friendMatch.setupTitle', { defaultValue: 'Play with a Friend' })} — ${gameTitle}`
                : gameTitle}
            </h2>
            <button
              type="button"
              className="ac-btn ac-btn--ghost ac-btn--sm"
              onClick={onClose}
              style={{ minWidth: 44, minHeight: 44, padding: 0, flexShrink: 0 }}
              aria-label={t('common.close', { defaultValue: 'Close' })}
            >
              <CloseIcon size={16} />
            </button>
          </div>

          {controlsHint && (
            <div className="ac-launch-controls">
              <strong>{t('launch.howToPlayLabel', { defaultValue: 'Controls:' })}</strong>{' '}
              <span>{controlsHint}</span>
            </div>
          )}

          {showFriendSetup ? (
            <div data-testid="friend-match-setup-view">
              <p className="ac-text-muted" style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--font-size-sm)' }}>
                {t('friendMatch.setupDesc', {
                  defaultValue: 'Pick your custom match rules and optional Coins stake, then share your private invite link.',
                })}
              </p>

              {/* Custom Rules Presets */}
              <div className="ac-friend-rules-box" data-testid="friend-rules-section">
                <div className="ac-friend-rules-box__head">
                  <span className="ac-friend-rules-box__title">
                    {t('friendMatch.customRulesHeading', { defaultValue: 'Custom Rules' })}
                  </span>
                  <div className="ac-friend-rule-summary">
                    {ruleBadges.map((badge) => (
                      <span key={badge} className="ac-friend-rule-chip">
                        {badge}
                      </span>
                    ))}
                  </div>
                </div>

                {ruleConfig.fields.map((field) => (
                  <div key={field.key} className="ac-friend-rule-group">
                    <span className="ac-friend-rule-group__label">{field.label}</span>
                    <div className="ac-friend-rule-pills" role="group" aria-label={field.label}>
                      {field.options.map((opt) => {
                        const isActive = rules[field.key] === opt.value
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={isActive}
                            className={`ac-friend-rule-pill${isActive ? ' is-active' : ''}`}
                            onClick={() =>
                              setRules((prev) => ({
                                ...prev,
                                [field.key]: opt.value,
                              }))
                            }
                          >
                            {opt.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}

                <div className="ac-friend-rule-group">
                  <span className="ac-friend-rule-group__label">
                    {t('friendMatch.rematchRuleLabel', { defaultValue: 'Post-Match Rematch' })}
                  </span>
                  <div className="ac-friend-rule-pills" role="group" aria-label="Post-Match Rematch">
                    <button
                      type="button"
                      aria-pressed={rules.allowRematch}
                      className={`ac-friend-rule-pill${rules.allowRematch ? ' is-active' : ''}`}
                      onClick={() => setRules((prev) => ({ ...prev, allowRematch: true }))}
                    >
                      {t('friendMatch.rematchOn', { defaultValue: 'Rematch On' })}
                    </button>
                    <button
                      type="button"
                      aria-pressed={!rules.allowRematch}
                      className={`ac-friend-rule-pill${!rules.allowRematch ? ' is-active' : ''}`}
                      onClick={() => setRules((prev) => ({ ...prev, allowRematch: false }))}
                    >
                      {t('friendMatch.singleMatch', { defaultValue: 'Single Match' })}
                    </button>
                  </div>
                </div>
              </div>

              {/* Coins Stake Section */}
              {!user && (
                <div className="ac-guest-coins-callout" role="note">
                  <div className="ac-guest-coins-callout__text">
                    <CoinIcon size={15} />
                    <span>{t('onboarding.guestCoinsCallout', { defaultValue: 'Sign up free — start with 1,000 COINS' })}</span>
                  </div>
                  <button
                    type="button"
                    className="ac-btn ac-btn--primary ac-btn--sm"
                    onClick={() => setShowSignUpModal(true)}
                  >
                    {t('navigation.signup', { defaultValue: 'Sign up' })}
                  </button>
                </div>
              )}

              {user && (
                <>
                  <div
                    style={{
                      background: 'var(--color-surface-raised)',
                      border: '1px solid var(--color-border)',
                      padding: 'var(--space-3) var(--space-4)',
                      borderRadius: 'var(--radius-sm)',
                      marginBottom: 'var(--space-3)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 'var(--space-2)',
                    }}
                  >
                    <span style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}>
                      {t('launch.availableCoins', { defaultValue: 'Available COINS Balance:' })}
                    </span>
                    <strong
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        color: 'var(--color-secondary-hover)',
                        fontFamily: 'var(--font-mono)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      <CoinIcon size={15} />
                      {currentCoinBalance.toLocaleString()} COINS
                    </strong>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 'var(--space-2)', marginBottom: 'var(--space-3)' }}>
                    {COIN_STAKE_OPTIONS.map((amount) => {
                      const canAfford = amount === 0 || (Boolean(user) && currentCoinBalance >= amount)
                      const isSelected = selectedCoinStake === amount && !customInput

                      return (
                        <button
                          key={amount}
                          type="button"
                          disabled={!canAfford}
                          onClick={() => {
                            setCustomInput('')
                            setSelectedCoinStake(amount)
                          }}
                          className={`ac-btn ${isSelected ? 'ac-btn--primary' : 'ac-btn--ghost'}`}
                          style={{
                            flexDirection: 'column',
                            gap: 2,
                            padding: 'var(--space-2)',
                            minHeight: 44,
                            minWidth: 0,
                            whiteSpace: 'normal',
                            textAlign: 'center',
                            fontFamily: 'var(--font-mono)',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <span>{amount === 0 ? 'Free (0)' : `${amount.toLocaleString()}`}</span>
                          {!canAfford && (
                            <span style={{ fontSize: 'var(--font-size-xs)', lineHeight: 1.15, overflowWrap: 'anywhere', color: 'var(--color-danger)' }}>
                              {user ? t('game.tooLow', { defaultValue: 'Too low' }) : t('launch.signUpRequired', { defaultValue: 'Sign up' })}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>

                  <div style={{ marginBottom: 'var(--space-3)' }}>
                    <label
                      htmlFor="custom-coins-input"
                      style={{ fontSize: 'var(--font-size-xs)', display: 'block', color: 'var(--color-text-muted)', marginBottom: 6 }}
                    >
                      {t('launch.customCoins', { defaultValue: 'Custom COINS Amount' })}
                    </label>
                    <input
                      id="custom-coins-input"
                      type="number"
                      min={0}
                      max={maxAllowedStake}
                      placeholder={`0 – ${maxAllowedStake.toLocaleString()} COINS`}
                      value={customInput}
                      onChange={(e) => {
                        const val = e.target.value
                        setCustomInput(val)
                        if (!val.trim()) {
                          setSelectedCoinStake(0)
                          return
                        }
                        const num = Number.parseInt(val, 10)
                        if (!Number.isNaN(num) && num >= 0) {
                          setSelectedCoinStake(num)
                        }
                      }}
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        padding: '0.625rem 0.85rem',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--color-bg)',
                        border: isCustomOutOfRange || isStakeExceeding ? '1px solid var(--color-danger)' : '1px solid var(--color-border)',
                        color: 'var(--color-text)',
                        fontSize: 'var(--font-size-sm)',
                        fontFamily: 'var(--font-mono)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    />
                    {(isCustomOutOfRange || isStakeExceeding) && (
                      <span style={{ fontSize: '12px', color: 'var(--color-danger)', display: 'block', marginTop: 6 }}>
                        Enter a whole number between 0 and {maxAllowedStake.toLocaleString()} COINS.
                      </span>
                    )}
                  </div>
                </>
              )}

              {selectedCoinStake > 0 && canSubmit && (
                <div className="ac-friend-pot-summary" role="status">
                  <CoinIcon size={14} />
                  <span>
                    {t('friendMatch.zeroFeePot', {
                      pot: (selectedCoinStake * 2).toLocaleString(),
                      defaultValue: `0% fee · Winner takes ${(selectedCoinStake * 2).toLocaleString()} COINS`,
                    })}
                  </span>
                </div>
              )}

              <div className="ac-modal-footer">
                <button
                  type="button"
                  className="ac-btn ac-btn--ghost"
                  onClick={() => {
                    if (initialView === 'friend') {
                      onClose()
                      return
                    }
                    setShowFriendSetup(false)
                    setCustomInput('')
                  }}
                  style={{ flex: '1 1 110px', minHeight: 44 }}
                >
                  ← {t('common.back', { defaultValue: 'Back' })}
                </button>
                <button
                  type="button"
                  className="ac-btn ac-btn--primary"
                  data-testid="friend-match-create-link-btn"
                  disabled={!canSubmit}
                  onClick={() => {
                    if (!canSubmit) return
                    onLaunchInviteLink({ stake: selectedCoinStake, rules })
                    onClose()
                  }}
                  style={{ flex: '2 1 200px', minHeight: 44 }}
                >
                  <LinkIcon size={15} />
                  <span>
                    {selectedCoinStake === 0
                      ? t('friendMatch.createFreeLink', { defaultValue: 'Create Free Invite Link' })
                      : t('friendMatch.createCoinsLink', {
                          amount: selectedCoinStake.toLocaleString(),
                          defaultValue: `Create Invite Link (${selectedCoinStake.toLocaleString()} COINS)`,
                        })}
                  </span>
                </button>
              </div>

              <button
                type="button"
                className="ac-btn ac-btn--ghost"
                data-testid="friend-modal-practice-cta"
                onClick={() => {
                  onLaunchPractice()
                  onClose()
                }}
                style={{
                  width: '100%',
                  marginTop: 'var(--space-3)',
                  minHeight: 40,
                  fontSize: 'var(--font-size-xs)',
                  justifyContent: 'center',
                }}
              >
                <GamepadIcon size={14} />
                <span>{t('gameHub.practiceMatchCta', { defaultValue: 'Practice Match' })}</span>
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              {/* Co-Primary Entry Pair: Play with a Friend (Invite Link) + Practice Match */}
              <div className="ac-launch-coprimary">
                <button
                  type="button"
                  className="ac-btn ac-btn--primary ac-launch-coprimary__btn"
                  data-testid="launch-modal-invite-cta"
                  onClick={() => setShowFriendSetup(true)}
                >
                  <span className="ac-launch-coprimary__title">
                    <LinkIcon size={15} />
                    <span>{t('launch.playWithFriendPrimary', { defaultValue: 'Play with a Friend (Invite Link)' })}</span>
                  </span>
                  <span className="ac-launch-coprimary__sub">
                    {t('friendMatch.menuInviteSub', {
                      defaultValue: 'Custom rules & optional Coins stakes — share a private link.',
                    })}
                  </span>
                </button>

                <button
                  type="button"
                  className="ac-btn ac-btn--neutral ac-launch-coprimary__btn"
                  data-testid="launch-modal-practice-cta"
                  onClick={() => {
                    onLaunchPractice()
                    onClose()
                  }}
                >
                  <span className="ac-launch-coprimary__title">
                    <GamepadIcon size={15} />
                    <span>{t('gameHub.practiceMatchCta', { defaultValue: 'Practice Match' })}</span>
                  </span>
                  <span className="ac-launch-coprimary__sub">
                    {t('launch.practiceDesc', { defaultValue: 'Play solo or vs AI right away. No opponent or Coins needed.' })}
                  </span>
                </button>
              </div>

              {/* COMPETITIONS (Level 3 Certified Games Only) */}
              {isEligibleForSandboxCompetitions && (
                <div className="ac-launch-row ac-launch-row--certified">
                  <div className="ac-launch-row__copy">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                      <span className="ac-certified-badge">
                        <TrophyIcon size={11} />
                        <span>{t('launch.competitionsBadge', { defaultValue: 'COINS KNOCKOUT' })}</span>
                      </span>
                      <strong style={{ fontSize: 'var(--font-size-base)' }}>
                        {t('launch.competitionsTitle', { defaultValue: 'COMPETITIONS' })}
                      </strong>
                    </div>
                    <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)', display: 'block', lineHeight: 1.45 }}>
                      {t('launch.competitionsDesc', { defaultValue: 'Coins Knockout Tournaments with server-authoritative brackets & predetermined prizes. No real money.' })}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ac-btn ac-btn--secondary ac-launch-row__cta"
                    onClick={() => {
                      onOpenCompetitions?.()
                      onClose()
                    }}
                  >
                    {t('launch.viewCompetitionsBtn', { defaultValue: 'VIEW COMPETITIONS' })}
                  </button>
                </div>
              )}

              {!user && (
                <div className="ac-guest-coins-callout" role="note">
                  <div className="ac-guest-coins-callout__text">
                    <CoinIcon size={15} />
                    <span>{t('onboarding.guestCoinsCallout', { defaultValue: 'Sign up free — start with 1,000 COINS' })}</span>
                  </div>
                  <button
                    type="button"
                    className="ac-btn ac-btn--primary ac-btn--sm"
                    onClick={() => setShowSignUpModal(true)}
                  >
                    {t('navigation.signup', { defaultValue: 'Sign up' })}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {showSignUpModal && (
        <AuthModal initialMode="signup" onClose={() => setShowSignUpModal(false)} />
      )}
    </>
  )
}
