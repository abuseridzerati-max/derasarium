import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGameManifest, getGameTitle, type FriendMatchRules } from '@derasarium/shared'
import { categoryColors } from '@derasarium/theme'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import CompetitionCatalog from '../components/CompetitionCatalog'
import { moneyLabelForDisplay } from '../lib/competitionPresentation'
import CreatePrivateTournamentModal from '../components/CreatePrivateTournamentModal'
import AuthModal from '../components/AuthModal'
import GameArtwork from '../components/GameArtwork'
import LaunchModal from '../components/LaunchModal'
import LeaderboardPanel from '../components/LeaderboardPanel'
import { RatingBadge } from '../components/RatingBadge'
import RecentWinnersFeed from '../components/RecentWinnersFeed'
import { ChevronRightIcon, CoinIcon, GamepadIcon, LinkIcon, SearchIcon, TrophyIcon } from '../components/icons'
import { useAuth } from '../auth/AuthContext'
import { apiFetch } from '../lib/api'
import { trackActivity } from '../lib/activity'
import { engineLabel } from '../lib/format'
import { canViewSandboxGelUi } from '../lib/sandboxVisibility'
import { usePersonalBests } from '../lib/usePersonalBests'
import { usePlayerRatings } from '../lib/usePlayerRatings'
import { freeWaitingCount } from '../matchmaking/lobbyState'
import { useLobbyCounts } from '../matchmaking/useLobbyCounts'
import '../components/competition.css'
import '../components/game-hub.css'

export default function CompetitionsPage({
  gameId,
  onFindOpponent,
  loadingGameId,
  onPlayPractice,
  onLaunchGuestInvite,
  onNavigateHome,
  onNavigateProfile,
  onNavigateFriends,
  onNavigateWallet,
  onNavigateHistory,
  onNavigatePolicy,
  onOpenPrivateTournament,
}: {
  gameId: string
  onFindOpponent: (id: string, title: string) => void
  loadingGameId: string | null
  onPlayPractice: (id: string, title: string) => void
  onLaunchGuestInvite: (id: string, title: string, config?: { stake: number; rules: FriendMatchRules }) => void
  onNavigateHome: () => void
  onNavigateProfile: () => void
  onNavigateFriends: () => void
  onNavigateWallet: () => void
  onNavigateHistory?: () => void
  onNavigatePolicy?: (path: string) => void
  onOpenPrivateTournament?: (inviteCode: string) => void
}) {
  const { t, i18n } = useTranslation()
  const { user, loading: authLoading, refreshUser } = useAuth()
  const { entries, loaded, viewerQueued, viewerId } = useLobbyCounts()
  const { bests } = usePersonalBests()
  const { ratings } = usePlayerRatings()
  const showSandboxGel = canViewSandboxGelUi(user)
  const [mode, setMode] = useState<'COINS' | 'GEL'>('COINS')
  const activeMode: 'COINS' | 'GEL' = showSandboxGel ? mode : 'COINS'
  const [showFriendModal, setShowFriendModal] = useState(false)
  const [showCreatePrivateModal, setShowCreatePrivateModal] = useState(false)
  const [privateAuthPrompt, setPrivateAuthPrompt] = useState(false)
  const [funding, setFunding] = useState(false)
  const [fundingError, setFundingError] = useState(false)
  const discoveredGame = useRef<string | null>(null)

  useEffect(() => {
    if (discoveredGame.current === gameId) return
    discoveredGame.current = gameId
    trackActivity('discovery', gameId)
  }, [gameId])

  useEffect(() => {
    setShowFriendModal(false)
    setShowCreatePrivateModal(false)
  }, [gameId])

  useEffect(() => {
    if (user && privateAuthPrompt) {
      setPrivateAuthPrompt(false)
      setShowCreatePrivateModal(true)
    }
  }, [user, privateAuthPrompt])

  const manifest = getGameManifest(gameId)
  const gameTitle = manifest?.title ?? getGameTitle(gameId)
  const hasPublicQueue = manifest?.modes.includes('casual')
  const queueReady = loaded && !authLoading
  const waitingCount = hasPublicQueue && queueReady && !viewerQueued ? freeWaitingCount(entries, gameId, viewerId) : null
  const waitingStatus = waitingCount === null
    ? t('gameHub.waitingStatusUnavailable', { defaultValue: 'Waiting status unavailable' })
    : t('lobby.playersWaiting', { count: waitingCount })
  const launchDisabled = loadingGameId !== null
  const tagColor = manifest ? categoryColors[manifest.genre] : undefined
  const personalBest = bests[gameId]
  const gameRating = ratings[gameId]
  const controlsHint = t(`launch.controls.${gameId}`, { defaultValue: '' })

  async function addTestFunds() {
    setFunding(true)
    setFundingError(false)
    try {
      await apiFetch('/api/competitions/sandbox-faucet', { method: 'POST', body: JSON.stringify({ amountMinor: 10000 }) })
      await refreshUser()
    } catch {
      setFundingError(true)
    } finally {
      setFunding(false)
    }
  }

  return (
    <div className="competition-ux ac-shell" lang={i18n.resolvedLanguage}>
      <Navbar
        activePage="competitions"
        onNavigateHome={onNavigateHome}
        onNavigateProfile={onNavigateProfile}
        onNavigateFriends={onNavigateFriends}
        onNavigateWallet={onNavigateWallet}
        onNavigateHistory={onNavigateHistory}
      />
      <main className="competition-page ac-main game-hub">
        <div className="competition-back-row">
          <a
            href="/"
            className="ac-btn ac-btn--ghost ac-btn--sm competition-back-link"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
              e.preventDefault()
              onNavigateHome()
            }}
          >
            <ChevronRightIcon size={14} />
            {t('gameHub.backToGames', { defaultValue: 'Back to games' })}
          </a>
        </div>

        <section className="competition-game-hero" aria-labelledby="game-hub-title">
          <div className="competition-game-hero__media">
            <GameArtwork gameId={gameId} thumbnailKey={manifest?.thumbnail} />
          </div>

          <div className="competition-game-hero__info">
            <div className="competition-game-hero__badges">
              {manifest && (
                <span
                  className="ac-tag"
                  style={{ ['--tag-color' as string]: tagColor }}
                >
                  {t(`home.filters.${manifest.genre}`, { defaultValue: engineLabel(manifest.genre) })}
                </span>
              )}
              {manifest?.certified && (
                <span className="ac-certified-badge" title={t('home.tournamentCertified')}>
                  <TrophyIcon size={11} />
                  <span>{t('home.certifiedBadge')}</span>
                </span>
              )}
              {gameRating && gameRating.gamesPlayed > 0 && (
                <RatingBadge
                  rating={gameRating.rating}
                  tier={gameRating.tier}
                  provisional={gameRating.provisional}
                  showTier
                />
              )}
              {personalBest !== undefined && (
                <span className="ac-pb-badge" title={t('leaderboards.personalBest', { defaultValue: 'Personal Best' })}>
                  {t('leaderboards.pbShort', { defaultValue: 'PB' })} {personalBest.toLocaleString()}
                </span>
              )}
            </div>

            <h1 id="game-hub-title">{gameTitle}</h1>
            {manifest?.tagline && <p className="competition-game-hero__tagline">{t(`${manifest.i18nKeyPrefix}.description`, { defaultValue: manifest.tagline })}</p>}

            <div className="competition-game-hero__actions" role="group" aria-label={t('gameHub.quickPlayHeading', { defaultValue: 'Quick Play' })} aria-busy={launchDisabled}>
              {hasPublicQueue && (
                <div className="competition-game-hero__public-queue">
                  <div className="competition-game-hero__queue-info">
                    <strong id="game-hub-public-queue-label">
                      {t('gameHub.publicQueueLabel', { defaultValue: 'Free public 1v1' })}
                    </strong>
                    <p
                      id="game-hub-public-queue-status"
                      className={`competition-game-hero__queue-status${waitingCount !== null && waitingCount > 0 ? ' is-active' : ''}`}
                      data-testid="game-hub-waiting-badge"
                      role="status"
                    >
                      {viewerQueued
                        ? t('gameHub.searchAlreadyOpen', { defaultValue: 'You already have a search open in another tab.' })
                        : waitingStatus}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="ac-btn ac-btn--neutral competition-game-hero__find-btn"
                    data-testid="game-hub-find-match-cta"
                    aria-describedby="game-hub-public-queue-label game-hub-public-queue-status"
                    disabled={launchDisabled || !queueReady || viewerQueued}
                    onClick={() => onFindOpponent(gameId, gameTitle)}
                  >
                    <SearchIcon size={16} />
                    <span>{t('gameHub.findOpponentCta', { defaultValue: 'Find opponent' })}</span>
                  </button>
                </div>
              )}
              <button
                type="button"
                className="ac-btn ac-btn--primary competition-game-hero__primary-btn"
                data-testid="game-hub-invite-cta"
                disabled={launchDisabled}
                onClick={() => setShowFriendModal(true)}
              >
                <LinkIcon size={15} />
                <span>{t('gameHub.playWithFriendCta', { defaultValue: 'Challenge a friend' })}</span>
              </button>

              <button
                type="button"
                className="ac-btn ac-btn--neutral competition-game-hero__primary-btn"
                data-testid="game-hub-practice-cta"
                disabled={launchDisabled}
                onClick={() => onPlayPractice(gameId, gameTitle)}
              >
                <GamepadIcon size={15} />
                <span>{t('gameHub.practiceMatchCta', { defaultValue: 'Practice' })}</span>
              </button>
            </div>
            {controlsHint && (
              <p className="competition-game-hero__controls">
                <strong>{t('launch.howToPlayLabel', { defaultValue: 'Controls:' })}</strong>{' '}
                <span>{controlsHint}</span>
              </p>
            )}
          </div>
        </section>

        {manifest?.modes.includes('tournament') && (
        <section className="game-hub__tournaments" aria-labelledby="game-hub-tournaments">
          <header className="competition-heading">
            <div>
              <h2 id="game-hub-tournaments" tabIndex={-1}>{t('gameHub.tournamentsHeading', { defaultValue: 'Tournaments' })}</h2>
              <p>{t('gameHub.tournamentsSub', { defaultValue: 'Join a server-verified knockout bracket.' })}</p>
            </div>
            <div className="competition-heading__right">
              {activeMode === 'COINS' && (
                <button
                  type="button"
                  className="ac-btn ac-btn--neutral"
                  onClick={() => {
                    if (!user) {
                      setPrivateAuthPrompt(true)
                      return
                    }
                    setShowCreatePrivateModal(true)
                  }}
                >
                  <TrophyIcon size={14} />
                  <span>{t('competition.private.createBtn')}</span>
                </button>
              )}
              {showSandboxGel && (
                <div className="competition-filters" role="group" aria-label={t('competition.title')}>
                  {(['COINS', 'GEL'] as const).map((next) => (
                    <button
                      key={next}
                      type="button"
                      aria-pressed={activeMode === next}
                      className={`ac-pill${activeMode === next ? ' ac-pill--active' : ''}`}
                      onClick={() => setMode(next)}
                    >
                      {t(`competition.modes.${next}`)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </header>

          {activeMode === 'COINS' ? (
            <aside className="competition-notice is-coins">
              <CoinIcon size={16} />
              <div>
                <strong>{t('competition.coinsLabel')}</strong>
                <p>{t('competition.coinsNotice')}</p>
              </div>
              {user && <span className="competition-coins-balance">{moneyLabelForDisplay(user.balances.coins, 'COINS')}</span>}
            </aside>
          ) : (
            <aside className="competition-notice">
              <div>
                <strong>{t('competition.testLabel')}</strong>
                <p>{t('competition.testNotice')}</p>
              </div>
              {user && (
                <button type="button" className="ac-btn ac-btn--secondary" disabled={funding} onClick={addTestFunds}>
                  {t(funding ? 'competition.addingTestFunds' : 'competition.addTestFunds')}
                </button>
              )}
            </aside>
          )}

          {activeMode === 'GEL' && fundingError && <p className="game-hub__funding-error ac-field-error" role="alert">{t('competition.fundsError')}</p>}

          <CompetitionCatalog currency={activeMode} gameId={gameId} hideGameHeader />
        </section>
        )}

        <LeaderboardPanel
          initialGameId={gameId}
          lockedGameId={gameId}
          gameTitle={gameTitle}
          limit={10}
          tournamentsHref={manifest?.modes.includes('tournament') ? '#game-hub-tournaments' : undefined}
        />
        <RecentWinnersFeed limit={6} gameId={gameId} hideWhenEmpty />
      </main>
      <Footer onNavigate={onNavigatePolicy ?? onNavigateHome} />

      {showFriendModal && (
        <LaunchModal
          gameId={gameId}
          gameTitle={gameTitle}
          initialView="friend"
          onClose={() => setShowFriendModal(false)}
          onLaunchPractice={() => onPlayPractice(gameId, gameTitle)}
          onLaunchInviteLink={(config) => onLaunchGuestInvite(gameId, gameTitle, config)}
        />
      )}

      {showCreatePrivateModal && (
        <CreatePrivateTournamentModal
          defaultGameId={gameId}
          onClose={() => setShowCreatePrivateModal(false)}
          onCreated={(inviteCode) => {
            setShowCreatePrivateModal(false)
            onOpenPrivateTournament?.(inviteCode)
          }}
        />
      )}

      {privateAuthPrompt && !user && (
        <AuthModal
          initialMode="login"
          onClose={() => setPrivateAuthPrompt(false)}
        />
      )}
    </div>
  )
}
