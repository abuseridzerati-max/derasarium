import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  GAME_MANIFESTS,
  REFERRAL_POST_SIGNUP_WINDOW_MS,
  getGameTitle,
  type CompetitionTemplate,
  type PlayerGameRatingHistoryResponse,
} from '@derasarium/shared'
import Avatar from '../components/Avatar'
import ChangePasswordModal from '../components/ChangePasswordModal'
import Footer from '../components/Footer'
import MatchHistorySection from '../components/MatchHistorySection'
import MyCompetitions from '../components/MyCompetitions'
import Navbar from '../components/Navbar'
import { RatingBadge, RatingDeltaBadge, RatingSparkline } from '../components/RatingBadge'
import TurnstileWidget from '../components/TurnstileWidget'
import { useAuth } from '../auth/AuthContext'
import { useSupport } from '../support/SupportContext'
import { apiFetch, ApiError } from '../lib/api'
import { canViewSandboxGelUi } from '../lib/sandboxVisibility'
import { isTurnstileConfigured } from '../lib/turnstile'
import { usePersonalBests } from '../lib/usePersonalBests'
import { usePlayerRatings } from '../lib/usePlayerRatings'
import { CoinIcon, GamepadIcon, SupportIcon, TrendingIcon, UsersIcon, WalletIcon } from '../components/icons'
import '../components/competition.css'
import '../styles/player-account.css'

type ProfileHistoryTab = 'matches' | 'tournaments'

type ProfilePageProps = {
  onNavigateHome: () => void
  onNavigateFriends?: () => void
  onNavigateWallet?: () => void
  onNavigatePartner?: () => void
  onNavigatePolicy?: (path: string) => void
  onLaunchCompetition?: (gameId: string, template: CompetitionTemplate) => void
  onOpenPrivateTournament?: (inviteCode: string) => void
}

export default function ProfilePage({
  onNavigateHome,
  onNavigateFriends,
  onNavigateWallet,
  onNavigatePartner,
  onNavigatePolicy,
  onLaunchCompetition,
  onOpenPrivateTournament,
}: ProfilePageProps) {
  const { t } = useTranslation()
  const { user, refreshUser } = useAuth()
  const showSandboxGel = canViewSandboxGelUi(user)
  const { openDrawer, unreadCount } = useSupport()
  const { bests } = usePersonalBests()
  const { ratings, summary: ratingSummary } = usePlayerRatings()
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false)
  const [referralInput, setReferralInput] = useState('')
  const [referralSubmitting, setReferralSubmitting] = useState(false)
  const [referralFeedback, setReferralFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [referralTurnstileToken, setReferralTurnstileToken] = useState<string | null>(null)
  const [referralTurnstileReset, setReferralTurnstileReset] = useState(0)
  const referralTurnstileRequired = isTurnstileConfigured()
  const [historyTab, setHistoryTab] = useState<ProfileHistoryTab>('matches')
  const [selectedRatingGameId, setSelectedRatingGameId] = useState<string | null>(null)
  const [ratingHistory, setRatingHistory] = useState<PlayerGameRatingHistoryResponse | null>(null)
  const [ratingHistoryLoading, setRatingHistoryLoading] = useState(false)
  const [ratingHistoryError, setRatingHistoryError] = useState(false)

  useEffect(() => {
    if (!user || !selectedRatingGameId) {
      setRatingHistory(null)
      setRatingHistoryLoading(false)
      setRatingHistoryError(false)
      return
    }
    const controller = new AbortController()
    setRatingHistoryLoading(true)
    setRatingHistoryError(false)
    apiFetch<PlayerGameRatingHistoryResponse>(
      `/api/users/me/ratings/${encodeURIComponent(selectedRatingGameId)}/history?limit=30`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setRatingHistory(res)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRatingHistoryError(true)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setRatingHistoryLoading(false)
        }
      })

    return () => controller.abort()
  }, [user, selectedRatingGameId])

  const currentLang = 'en'

  if (!user) {
    return (
      <div className="ac-shell">
        <Navbar
          activePage="profile"
          onNavigateHome={onNavigateHome}
          onNavigateProfile={() => {}}
          onNavigateFriends={onNavigateFriends}
          onNavigateWallet={onNavigateWallet}
        />
        <main className="ac-main ac-main--narrow">
          <h1 style={{ margin: '0 0 var(--space-4)', fontSize: 'var(--font-size-2xl)' }}>
            {t('navigation.profile')}
          </h1>
          <div className="ac-panel">
            <p className="ac-text-muted" style={{ margin: 0 }}>{t('auth.notLoggedIn')}</p>
          </div>
        </main>
        <Footer onNavigate={onNavigatePolicy ?? onNavigateHome} />
      </div>
    )
  }

  const winRate = user.gamesPlayed > 0 ? `${Math.round((user.gamesWon / user.gamesPlayed) * 100)}%` : '—'
  const canAttachPostSignupReferral =
    !user.referredByPartnerAttached &&
    Date.now() - new Date(user.createdAt).getTime() < REFERRAL_POST_SIGNUP_WINDOW_MS

  async function handleAttachReferral(e: React.FormEvent) {
    e.preventDefault()
    const code = referralInput.trim()
    if (!code) return
    if (referralTurnstileRequired && !referralTurnstileToken) {
      setReferralFeedback({ kind: 'err', text: t('auth.turnstileRequired') })
      return
    }
    const activeToken = referralTurnstileToken ?? undefined
    setReferralSubmitting(true)
    setReferralFeedback(null)
    try {
      await apiFetch('/api/users/me/referral', {
        method: 'POST',
        body: JSON.stringify({
          referralCode: code,
          ...(activeToken ? { 'cf-turnstile-response': activeToken } : {}),
        }),
      })
      setReferralFeedback({ kind: 'ok', text: t('partner.referralAttachedSuccess') })
      setReferralInput('')
      await refreshUser()
    } catch (err) {
      setReferralFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : t('partner.referralAttachError'),
      })
    } finally {
      setReferralSubmitting(false)
      setReferralTurnstileToken(null)
      setReferralTurnstileReset((prev) => prev + 1)
    }
  }

  return (
    <div className="ac-shell">
      <Navbar
        activePage="profile"
        onNavigateHome={onNavigateHome}
        onNavigateProfile={() => {}}
        onNavigateFriends={onNavigateFriends}
        onNavigateWallet={onNavigateWallet}
      />
      <main className="ac-main player-account player-account--profile">
        <header className="player-account__heading player-account__identity">
          <div className="player-account__avatar"><Avatar username={user.username} size={64} /></div>
          <div>
            <h1>{user.username}</h1>
            <p>
              {t('profileUi.joined', { date: new Date(user.createdAt).toLocaleDateString(currentLang) })}
            </p>
          </div>
        </header>

        <dl className="player-account__metrics">
          <div>
            <dt>
              <CoinIcon size={16} className="profile-coins-icon" />
              {t('wallet.coinsLabel')}
            </dt>
            <dd className="player-account__metric-coins" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {user.balances.coins.toLocaleString(currentLang)} <span>COINS</span>
            </dd>
            <dd className="player-account__metric-note">
              {t('profileUi.casualVirtualTokens')}
            </dd>
          </div>
          {showSandboxGel && (
            <div>
              <dt>
                SANDBOX TEST GEL
              </dt>
              <dd>
                TEST ₾{(((user.balances.sandboxGelMinor ?? 0)) / 100).toFixed(2)}
              </dd>
              <dd className="player-account__metric-note">
                {t('profileUi.simulatedTestFunds')}
              </dd>
            </div>
          )}
          <div>
            <dt>
              <GamepadIcon size={16} />
              {t('wallet.gamesPlayed')}
            </dt>
            <dd>
              {user.gamesPlayed.toLocaleString(currentLang)}
            </dd>
          </div>
          <div>
            <dt>
              <TrendingIcon size={16} />
              {t('wallet.winRate')}
            </dt>
            <dd>{winRate}</dd>
          </div>
        </dl>

        <div className="player-account__profile-actions">
          {onNavigateWallet && (
            <button type="button" className="ac-btn ac-btn--ghost" onClick={onNavigateWallet}>
              <WalletIcon size={16} />
              {t('profileUi.viewWallet')}
            </button>
          )}
          {onNavigateFriends && (
            <button type="button" className="ac-btn ac-btn--ghost" onClick={onNavigateFriends}>
              <UsersIcon size={16} />
              {t('navigation.friends')}
            </button>
          )}
          <button
            type="button"
            className="ac-btn ac-btn--ghost"
            onClick={() => setIsChangePasswordOpen(true)}
          >
            {t('auth.changePassword', { defaultValue: 'Change Password' })}
          </button>
          {user.isActivePartner && onNavigatePartner && (
            <button
              type="button"
              className="ac-btn ac-btn--primary"
              onClick={onNavigatePartner}
            >
              {t('partner.portalBtn')}
            </button>
          )}
          <button
            type="button"
            className="ac-btn ac-btn--ghost"
            onClick={() => openDrawer()}
          >
            <SupportIcon size={16} />
            {unreadCount > 0
              ? `${t('support.openSupportChatBtn')} (${unreadCount})`
              : t('support.openSupportChatBtn')}
          </button>
        </div>

        {canAttachPostSignupReferral && (
          <form
            onSubmit={handleAttachReferral}
            className="ac-panel"
            style={{ marginBottom: 'var(--space-6)', display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: 'var(--font-size-md)' }}>{t('partner.attachCodeTitle')}</h2>
              <p className="ac-text-muted" style={{ margin: '4px 0 0', fontSize: 'var(--font-size-xs)' }}>
                {t('partner.attachCodeDesc')}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              <input
                type="text"
                value={referralInput}
                onChange={(e) => setReferralInput(e.target.value)}
                placeholder={t('auth.referralCodePlaceholder')}
                maxLength={32}
                className="ac-input"
                style={{ flex: '1 1 200px', fontFamily: 'var(--font-mono)' }}
              />
              <button
                type="submit"
                className="ac-btn ac-btn--primary ac-btn--sm"
                disabled={
                  referralSubmitting ||
                  referralInput.trim().length < 3 ||
                  (referralTurnstileRequired && !referralTurnstileToken)
                }
              >
                {referralSubmitting ? t('common.pleaseWait') : t('partner.attachCodeBtn')}
              </button>
            </div>
            <TurnstileWidget
              action="referral"
              onTokenChange={setReferralTurnstileToken}
              resetSignal={referralTurnstileReset}
            />
            {referralFeedback && (
              <p
                className={referralFeedback.kind === 'ok' ? 'ac-field-success' : 'ac-field-error'}
                role={referralFeedback.kind === 'err' ? 'alert' : 'status'}
                style={{ margin: 0, fontSize: 'var(--font-size-xs)' }}
              >
                {referralFeedback.text}
              </p>
            )}
          </form>
        )}

        <section className="player-account__section" aria-labelledby="profile-ratings-heading">
          <header className="player-account__section-heading">
            <h2 id="profile-ratings-heading">
              {t('ratings.sectionTitle', { defaultValue: 'Game Ratings' })}
            </h2>
            <p>
              {t('ratings.sectionSubtitle', {
                defaultValue: 'Independent Chess.com-style Glicko-1 ratings earned from public 1v1 matches and knockout tournaments.',
              })}
            </p>
          </header>

          {ratingSummary.ratedGamesCount > 0 && (
            <div className="ac-ratings-summary-bar">
              <div className="ac-ratings-summary-stat">
                <span className="ac-ratings-summary-stat__label">
                  {t('ratings.highestRating', { defaultValue: 'Highest Rating' })}
                </span>
                <div className="ac-ratings-summary-stat__val">
                  {ratingSummary.highestRating !== null && ratingSummary.highestTier ? (
                    <RatingBadge rating={ratingSummary.highestRating} tier={ratingSummary.highestTier} showTier />
                  ) : (
                    '—'
                  )}
                </div>
              </div>
              <div className="ac-ratings-summary-stat">
                <span className="ac-ratings-summary-stat__label">
                  {t('ratings.ratedGames', { defaultValue: 'Rated Games' })}
                </span>
                <div className="ac-ratings-summary-stat__val">
                  {ratingSummary.ratedGamesCount} / {GAME_MANIFESTS.length}
                </div>
              </div>
              <div className="ac-ratings-summary-stat">
                <span className="ac-ratings-summary-stat__label">
                  {t('ratings.ratedMatches', { defaultValue: 'Rated Matches' })}
                </span>
                <div className="ac-ratings-summary-stat__val">
                  {ratingSummary.totalRatedMatches.toLocaleString(currentLang)}
                </div>
              </div>
            </div>
          )}

          <div className="ac-ratings-grid">
            {GAME_MANIFESTS.map((manifest) => {
              const r = ratings[manifest.id]
              const isRated = Boolean(r && r.gamesPlayed > 0)
              const isSelected = selectedRatingGameId === manifest.id

              if (!isRated) {
                return (
                  <div key={manifest.id} className="ac-rating-card is-unrated">
                    <div className="ac-rating-card__head">
                      <span className="ac-rating-card__game">{manifest.title}</span>
                      <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)', fontFamily: 'var(--font-mono)' }}>
                        {t('ratings.unrated', { defaultValue: 'Unrated' })}
                      </span>
                    </div>
                    <div className="ac-rating-card__meta">
                      <span>{t('ratings.unratedHint', { defaultValue: 'Starts at 1200' })}</span>
                    </div>
                  </div>
                )
              }

              return (
                <button
                  key={manifest.id}
                  type="button"
                  aria-expanded={isSelected}
                  className={`ac-rating-card${isSelected ? ' is-selected' : ''}`}
                  onClick={() => setSelectedRatingGameId(isSelected ? null : manifest.id)}
                >
                  <div className="ac-rating-card__head">
                    <span className="ac-rating-card__game">{manifest.title}</span>
                    {r.currentStreak >= 2 && (
                      <span className="ac-rating-card__streak">
                        {t('ratings.streakLabel', { count: r.currentStreak, defaultValue: `${r.currentStreak}W Streak` })}
                      </span>
                    )}
                  </div>
                  <div>
                    <RatingBadge rating={r.rating} tier={r.tier} provisional={r.provisional} showTier />
                  </div>
                  <div className="ac-rating-card__meta">
                    <span>
                      {t('ratings.peakLabel', { defaultValue: 'Peak' })} {r.peakRating}
                    </span>
                    <span>
                      {t('ratings.recordShort', {
                        wins: r.wins,
                        losses: r.losses,
                        draws: r.draws,
                        defaultValue: `${r.wins}W · ${r.losses}L · ${r.draws}D`,
                      })}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>

          {selectedRatingGameId && ratings[selectedRatingGameId] && (
            <div className="ac-rating-detail" role="region" aria-label={getGameTitle(selectedRatingGameId)}>
              <div className="ac-rating-detail__head">
                <div className="ac-rating-detail__title">
                  <h3>{getGameTitle(selectedRatingGameId)}</h3>
                  <RatingBadge
                    rating={ratings[selectedRatingGameId].rating}
                    tier={ratings[selectedRatingGameId].tier}
                    provisional={ratings[selectedRatingGameId].provisional}
                    showTier
                  />
                </div>
                <button
                  type="button"
                  className="ac-btn ac-btn--ghost ac-btn--sm"
                  onClick={() => setSelectedRatingGameId(null)}
                >
                  {t('ratings.closeDetail', { defaultValue: 'Close' })}
                </button>
              </div>

              <div className="ac-rating-detail__stats">
                <span>
                  {t('ratings.peakLabel', { defaultValue: 'Peak' })}: <strong>{ratings[selectedRatingGameId].peakRating}</strong>
                </span>
                <span>
                  {t('ratings.rdLabel', { defaultValue: 'RD' })}: <strong>±{Math.round(ratings[selectedRatingGameId].ratingDeviation)}</strong>
                </span>
                <span>
                  {t('ratings.bestStreakLabel', { defaultValue: 'Best Streak' })}: <strong>{ratings[selectedRatingGameId].bestStreak}</strong>
                </span>
              </div>

              {ratingHistoryLoading ? (
                <p role="status" className="ac-text-muted" style={{ margin: 0, fontSize: 'var(--font-size-xs)' }}>
                  {t('ratings.loadingHistory', { defaultValue: 'Loading rating history...' })}
                </p>
              ) : ratingHistoryError ? (
                <p role="alert" style={{ margin: 0, fontSize: 'var(--font-size-xs)', color: '#fca5a5' }}>
                  {t('ratings.historyError', { defaultValue: 'Could not load rating history.' })}
                </p>
              ) : ratingHistory && ratingHistory.events.length > 0 ? (
                <>
                  <RatingSparkline
                    events={ratingHistory.events}
                    gameTitle={getGameTitle(selectedRatingGameId)}
                  />
                  <div>
                    <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' }}>
                      {t('ratings.recentHistoryTitle', { defaultValue: 'Recent Rated Matches' })}
                    </div>
                    <div className="ac-rating-events">
                      {ratingHistory.events.slice(0, 12).map((ev) => {
                        const outcomeTone = ev.outcome === 'win' ? 'is-win' : ev.outcome === 'loss' ? 'is-loss' : 'is-draw'
                        return (
                          <div key={ev.id} className="ac-rating-event-row">
                            <div className="ac-rating-event-row__left">
                              <span className={`match-history-outcome ${outcomeTone}`}>{ev.outcome.toUpperCase()}</span>
                              <span className="ac-text-muted">{t('profileUi.vs')}</span>
                              <strong>{ev.opponentUsername}</strong>
                              <span className="ac-text-muted" style={{ fontFamily: 'var(--font-mono)' }}>
                                ({ev.opponentRatingBefore})
                              </span>
                              <span className={`ac-rating-source-tag${ev.source === 'TOURNAMENT' ? ' is-tournament' : ''}`}>
                                {ev.source === 'TOURNAMENT'
                                  ? t('ratings.sourceTournament', { defaultValue: 'Tournament' })
                                  : t('ratings.sourcePvp', { defaultValue: '1v1 PvP' })}
                              </span>
                            </div>
                            <div className="ac-rating-event-row__right">
                              <span className="ac-text-muted">{ev.ratingBefore} →</span>
                              <strong>{ev.ratingAfter}</strong>
                              <RatingDeltaBadge delta={ev.ratingDelta} />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <p className="ac-text-muted" style={{ margin: 0, fontSize: 'var(--font-size-xs)' }}>
                  {t('ratings.noHistoryYet', { defaultValue: 'No rated matches recorded for this game yet.' })}
                </p>
              )}
            </div>
          )}
        </section>

        <section className="player-account__section">
          <h2 className="player-account__section-heading">
            {t('leaderboards.personalBestsTitle', { defaultValue: 'Personal Bests' })}
          </h2>
          <div className="ac-pb-grid">
            {GAME_MANIFESTS.map((manifest) => {
              const best = bests[manifest.id]
              return (
                <div key={manifest.id} className="ac-pb-card">
                  <span className="ac-pb-card__game">{manifest.title}</span>
                  <strong className="ac-pb-card__score">
                    {typeof best === 'number' && best > 0 ? best.toLocaleString(currentLang) : '—'}
                  </strong>
                </div>
              )
            })}
          </div>
        </section>

        <section className="player-account__section" aria-labelledby="profile-history-heading">
          <h2 className="player-account__section-heading" id="profile-history-heading">{t('historyPage.title')}</h2>
          <div className="history-tabs" role="tablist" aria-label={t('historyPage.tabs.label')}>
            <button
              type="button"
              role="tab"
              id="profile-tab-matches"
              aria-selected={historyTab === 'matches'}
              aria-controls="profile-panel-matches"
              className={`history-tab${historyTab === 'matches' ? ' is-active' : ''}`}
              onClick={() => setHistoryTab('matches')}
            >
              {t('historyPage.tabs.matches')}
            </button>
            <button
              type="button"
              role="tab"
              id="profile-tab-tournaments"
              aria-selected={historyTab === 'tournaments'}
              aria-controls="profile-panel-tournaments"
              className={`history-tab${historyTab === 'tournaments' ? ' is-active' : ''}`}
              onClick={() => setHistoryTab('tournaments')}
            >
              {t('historyPage.tabs.tournaments')}
            </button>
          </div>

          {historyTab === 'matches' ? (
            <div id="profile-panel-matches" role="tabpanel" aria-labelledby="profile-tab-matches">
              <MatchHistorySection />
            </div>
          ) : (
            <div id="profile-panel-tournaments" role="tabpanel" aria-labelledby="profile-tab-tournaments">
              <MyCompetitions
                onLaunch={(template) => onLaunchCompetition?.(template.gameId, template)}
                onOpenPrivateTournament={onOpenPrivateTournament}
              />
            </div>
          )}
        </section>

        <ChangePasswordModal
          isOpen={isChangePasswordOpen}
          onClose={() => setIsChangePasswordOpen(false)}
        />
      </main>
      <Footer onNavigate={onNavigatePolicy ?? onNavigateHome} />
    </div>
  )
}
