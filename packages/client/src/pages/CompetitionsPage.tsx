import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGameManifest, getGameTitle } from '@fugluck/shared'
import { categoryColors } from '@fugluck/theme'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import CompetitionCatalog from '../components/CompetitionCatalog'
import CreatePrivateTournamentModal from '../components/CreatePrivateTournamentModal'
import AuthModal from '../components/AuthModal'
import GameArtwork from '../components/GameArtwork'
import LaunchModal from '../components/LaunchModal'
import LeaderboardPanel from '../components/LeaderboardPanel'
import { RatingBadge } from '../components/RatingBadge'
import RecentWinnersFeed from '../components/RecentWinnersFeed'
import { CoinIcon, GamepadIcon, LinkIcon, TrophyIcon } from '../components/icons'
import { useAuth } from '../auth/AuthContext'
import { apiFetch } from '../lib/api'
import { engineLabel } from '../lib/format'
import { canViewSandboxGelUi } from '../lib/sandboxVisibility'
import { usePersonalBests } from '../lib/usePersonalBests'
import { usePlayerRatings } from '../lib/usePlayerRatings'
import { pickSwitchLobbyStake, selectPopulatedAlternatives } from '../matchmaking/lobbyState'
import { useLobbyCounts } from '../matchmaking/useLobbyCounts'
import '../components/competition.css'

export default function CompetitionsPage({
  gameId,
  onPlayPractice,
  onFindOpponent,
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
  onPlayPractice: (id: string, title: string) => void
  onFindOpponent: (id: string, title: string, stake?: number, currency?: 'COINS') => void
  onLaunchGuestInvite: (id: string, title: string) => void
  onNavigateHome: () => void
  onNavigateProfile: () => void
  onNavigateFriends: () => void
  onNavigateWallet: () => void
  onNavigateHistory?: () => void
  onNavigatePolicy?: (path: string) => void
  onOpenPrivateTournament?: (inviteCode: string) => void
}) {
  const { t, i18n } = useTranslation()
  const { user, refreshUser } = useAuth()
  const { bests } = usePersonalBests()
  const { ratings } = usePlayerRatings()
  const { counts: lobbyCounts, entries: queueEntries } = useLobbyCounts()
  const showSandboxGel = canViewSandboxGelUi(user)
  const [mode, setMode] = useState<'COINS' | 'GEL'>('COINS')
  const activeMode: 'COINS' | 'GEL' = showSandboxGel ? mode : 'COINS'
  const [showPvpModal, setShowPvpModal] = useState(false)
  const [showCreatePrivateModal, setShowCreatePrivateModal] = useState(false)
  const [privateAuthPrompt, setPrivateAuthPrompt] = useState(false)
  const [funding, setFunding] = useState(false)
  const [fundingError, setFundingError] = useState(false)

  useEffect(() => {
    setShowPvpModal(false)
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
  const tagColor = manifest ? categoryColors[manifest.genre] : undefined
  const personalBest = bests[gameId]
  const gameRating = ratings[gameId]
  const currentWaiting = lobbyCounts[gameId] ?? 0
  const otherPopulated = selectPopulatedAlternatives(lobbyCounts, gameId, 4)
  const isTurnBasedBoard = manifest?.genre === 'turn-based-board'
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
      <main className="competition-page ac-main">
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
            ← {t('gameHub.backToGames', { defaultValue: 'Back to Games' })}
          </a>
        </div>

        <section className="competition-game-hero" aria-label={gameTitle}>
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
              <span
                className={`ac-waiting-pill${currentWaiting === 0 ? ' is-idle' : ''}`}
                data-testid="game-hub-waiting-badge"
              >
                <span className="ac-waiting-pill__dot" aria-hidden="true" />
                <span>
                  {currentWaiting > 0
                    ? t('gameHub.waitingBadge', { count: currentWaiting, defaultValue: `${currentWaiting} waiting now` })
                    : t('gameHub.noWaitingBadge', { defaultValue: '0 waiting' })}
                </span>
              </span>
              {gameRating && gameRating.gamesPlayed > 0 && (
                <RatingBadge
                  rating={gameRating.rating}
                  tier={gameRating.tier}
                  provisional={gameRating.provisional}
                  showTier
                />
              )}
              {typeof personalBest === 'number' && personalBest > 0 && (
                <span className="ac-pb-badge" title={t('leaderboards.personalBest', { defaultValue: 'Personal Best' })}>
                  {t('leaderboards.pbShort', { defaultValue: 'PB' })} {personalBest.toLocaleString()}
                </span>
              )}
            </div>

            <h1>{gameTitle}</h1>
            {manifest?.tagline && <p className="competition-game-hero__tagline">{manifest.tagline}</p>}
            {controlsHint && (
              <p className="competition-game-hero__controls">
                <strong>{t('launch.howToPlayLabel', { defaultValue: 'Controls:' })}</strong>{' '}
                <span>{controlsHint}</span>
              </p>
            )}

            <div className="competition-game-hero__actions" role="group" aria-label={t('gameHub.quickPlayHeading', { defaultValue: 'Quick Play' })}>
              <div className="competition-game-hero__primary-pair">
                <button
                  type="button"
                  className="ac-btn ac-btn--primary competition-game-hero__primary-btn"
                  data-testid="game-hub-invite-cta"
                  onClick={() => onLaunchGuestInvite(gameId, gameTitle)}
                >
                  <LinkIcon size={15} />
                  <span>{t('gameHub.playWithFriendCta', { defaultValue: 'Play with a Friend (Invite Link)' })}</span>
                </button>

                <button
                  type="button"
                  className="ac-btn ac-btn--secondary competition-game-hero__primary-btn"
                  data-testid="game-hub-find-match-cta"
                  onClick={() => setShowPvpModal(true)}
                >
                  <CoinIcon size={15} />
                  <span>
                    {currentWaiting > 0
                      ? `${t('gameHub.findMatchCta', { defaultValue: 'Find Match' })} (${currentWaiting})`
                      : t('gameHub.findMatchCta', { defaultValue: 'Find Match' })}
                  </span>
                </button>
              </div>

              <div className="competition-game-hero__secondary-row">
                <button
                  type="button"
                  className="ac-btn ac-btn--ghost ac-btn--sm"
                  onClick={() => onPlayPractice(gameId, gameTitle)}
                >
                  <GamepadIcon size={14} />
                  <span>
                    {isTurnBasedBoard
                      ? t('gameHub.practiceAi', { defaultValue: 'Practice AI' })
                      : t('gameHub.practiceSolo', { defaultValue: 'Solo Practice' })}
                  </span>
                </button>
              </div>

              {otherPopulated.length > 0 && (
                <div className="competition-game-hero__alt-lobbies" role="group" aria-label={t('lobby.otherActiveLobbies', { defaultValue: 'Active lobbies right now:' })}>
                  <span className="competition-game-hero__alt-label">
                    {t('lobby.otherActiveLobbies', { defaultValue: 'Active lobbies right now:' })}
                  </span>
                  {otherPopulated.map((alt) => (
                    <button
                      key={alt.gameId}
                      type="button"
                      className="ac-lobby-count-chip is-active"
                      onClick={() => {
                        const stake = pickSwitchLobbyStake(queueEntries, alt.gameId, {
                          isGuest: !user,
                          availableCoins: user?.balances.coins ?? 0,
                        })
                        onFindOpponent(alt.gameId, alt.title, stake, 'COINS')
                      }}
                    >
                      <span className="ac-lobby-count-chip__dot" aria-hidden="true" />
                      <span className="ac-lobby-count-chip__num">{alt.waitingCount}</span>
                      <span>{alt.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        <header className="competition-heading">
          <div>
            <h2>{t('gameHub.tournamentsHeading', { game: gameTitle, defaultValue: `${gameTitle} Tournaments` })}</h2>
            <p>{t('gameHub.tournamentsSub', { game: gameTitle, defaultValue: `Server-verified knockout brackets exclusively for ${gameTitle}.` })}</p>
          </div>
          <div className="competition-heading__right">
            {activeMode === 'COINS' && (
              <button
                type="button"
                className="ac-btn ac-btn--primary"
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

        <RecentWinnersFeed limit={6} gameId={gameId} hideWhenEmpty />

        {activeMode === 'COINS' ? (
          <aside className="competition-notice is-coins">
            <div>
              <strong>{t('competition.coinsLabel')}</strong>
              <p>{t('competition.coinsNotice')}</p>
            </div>
            {user && <span className="competition-coins-balance">{user.balances.coins.toLocaleString()} COINS</span>}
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

        {activeMode === 'GEL' && fundingError && <p role="alert">{t('competition.fundsError')}</p>}

        <CompetitionCatalog currency={activeMode} gameId={gameId} hideGameHeader />

        <div style={{ marginTop: 'var(--space-6)' }}>
          <LeaderboardPanel initialGameId={gameId} lockedGameId={gameId} gameTitle={gameTitle} limit={10} />
        </div>
      </main>
      <Footer onNavigate={onNavigatePolicy ?? onNavigateHome} />

      {showPvpModal && (
        <LaunchModal
          gameId={gameId}
          gameTitle={gameTitle}
          initialView="coins"
          onClose={() => setShowPvpModal(false)}
          onLaunchPractice={() => onPlayPractice(gameId, gameTitle)}
          onLaunchInviteLink={() => onLaunchGuestInvite(gameId, gameTitle)}
          onLaunchCoinsMatch={(stake) => onFindOpponent(gameId, gameTitle, stake, 'COINS')}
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
