import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  getGameManifest,
  getGameTitle,
  type CompetitionTemplate,
  type PrivateTournamentView,
} from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import AuthModal from '../components/AuthModal'
import Avatar from '../components/Avatar'
import Footer from '../components/Footer'
import GameArtwork from '../components/GameArtwork'
import Navbar from '../components/Navbar'
import {
  CompetitionBracket,
  CompetitionPlayerSlots,
  CompetitionResult,
} from '../components/CompetitionUI'
import { ChevronRightIcon, LinkIcon, TrophyIcon, UserIcon } from '../components/icons'
import { AuthorityCompetition } from '../game-loader/AuthorityCompetition'
import { apiFetch, ApiError } from '../lib/api'
import { canNativeShare, copyTextToClipboard } from '../lib/clipboard'
import type { PlayerCompetition } from '../lib/competitionPresentation'
import '../components/competition.css'

type PrivateTournamentPageProps = {
  inviteCode: string
  onNavigateHome: () => void
  onNavigateProfile: () => void
  onNavigateFriends: () => void
  onNavigateWallet: () => void
  onNavigateHistory?: () => void
  onNavigateGameCompetitions: (gameId: string) => void
  onNavigatePolicy?: (path: string) => void
}

function formatCountdown(msRemaining: number): string {
  const clamped = Math.max(0, Math.floor(msRemaining / 1000))
  const mins = Math.floor(clamped / 60)
  const secs = clamped % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export default function PrivateTournamentPage({
  inviteCode,
  onNavigateHome,
  onNavigateProfile,
  onNavigateFriends,
  onNavigateWallet,
  onNavigateHistory,
  onNavigateGameCompetitions,
  onNavigatePolicy,
}: PrivateTournamentPageProps) {
  const { t, i18n } = useTranslation()
  const { user, refreshUser } = useAuth()

  const [tournament, setTournament] = useState<PrivateTournamentView | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [copied, setCopied] = useState(false)
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup' | null>(null)
  const [liveSessionActive, setLiveSessionActive] = useState(false)
  const [playedBoard, setPlayedBoard] = useState<{ instanceId: string; userId: string } | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [terminalInstance, setTerminalInstance] = useState<PlayerCompetition | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const urlInputRef = useRef<HTMLInputElement | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  const inviteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/tournaments/invite/${encodeURIComponent(inviteCode)}`
      : `/tournaments/invite/${encodeURIComponent(inviteCode)}`

  const loadTournament = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true)
      try {
        const res = await apiFetch<{ tournament: PrivateTournamentView }>(
          `/api/competitions/private/${encodeURIComponent(inviteCode)}`,
        )
        setTournament(res.tournament)
        setNotFound(false)
        setError(null)
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true)
          setTournament(null)
        } else if (!quiet) {
          setError(err instanceof ApiError ? err.message : t('competition.errors.unavailable'))
        }
      } finally {
        if (!quiet) setLoading(false)
      }
    },
    [inviteCode, t],
  )

  useEffect(() => {
    setLiveSessionActive(false)
    setPlayedBoard(null)
    setTerminalInstance(null)
    void loadTournament(false)
  }, [loadTournament, user?.id])

  // Poll lobby every 5s while waiting/active & tab visible
  useEffect(() => {
    if (!tournament || ['SETTLED', 'VOIDED', 'CANCELLED'].includes(tournament.status)) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void loadTournament(true)
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [tournament, loadTournament])

  // 1s live expiry countdown while waiting
  useEffect(() => {
    if (!tournament || tournament.status !== 'PENDING_ENTRANTS') return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [tournament])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  // Fetch player instance details when tournament reaches terminal state and viewer participated
  useEffect(() => {
    if (!tournament || !user || !tournament.viewerJoined) return
    if (!['SETTLED', 'VOIDED', 'CANCELLED'].includes(tournament.status)) return
    let cancelled = false
    apiFetch<{ instance: PlayerCompetition }>(
      `/api/competitions/instances/${encodeURIComponent(tournament.instanceId)}`,
    )
      .then((r) => {
        if (!cancelled) setTerminalInstance(r.instance)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [tournament, user])

  const templateObj = useMemo<CompetitionTemplate | undefined>(() => {
    if (!tournament) return undefined
    return {
      id: tournament.templateId,
      gameId: tournament.gameId,
      title: tournament.title,
      format: 'TOURNAMENT_BRACKET',
      participantCapacity: tournament.participantCapacity,
      currency: 'COINS',
      entryFeeMinor: tournament.entryFeeCoins,
      rulesVersion: '1.0',
      skillAssessmentVersion: 'knockout-coins-private-v1',
      jurisdiction: 'GLOBAL',
      enabled: true,
      createdAt: tournament.createdAt,
      updatedAt: tournament.createdAt,
      prizes: [
        {
          id: `priv_prize_${tournament.templateId}`,
          templateId: tournament.templateId,
          placement: 1,
          amountMinor: tournament.prizePoolCoins,
          currency: 'COINS',
        },
      ],
    }
  }, [tournament])

  const handleCopyLink = async () => {
    const ok = await copyTextToClipboard(inviteUrl, urlInputRef.current)
    if (ok) {
      setCopied(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2_200)
    }
  }

  const handleNativeShare = async () => {
    if (!canNativeShare() || !tournament) return
    try {
      await navigator.share({
        title: tournament.title,
        text: `Join my private ${getGameTitle(tournament.gameId)} tournament on Derasarium!`,
        url: inviteUrl,
      })
    } catch {
      // User dismissed share sheet
    }
  }

  const handleCancelTournament = async () => {
    if (!tournament || cancelling) return
    setCancelling(true)
    setError(null)
    try {
      await apiFetch(`/api/competitions/private/${encodeURIComponent(tournament.inviteCode)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      sessionStorage.removeItem(`authority:${tournament.templateId}`)
      setLiveSessionActive(false)
      await Promise.all([refreshUser(), loadTournament(true)])
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('competition.errors.cannotLeave'))
    } finally {
      setCancelling(false)
    }
  }

  const isTerminal = Boolean(tournament && ['SETTLED', 'VOIDED', 'CANCELLED'].includes(tournament.status))
  const isNonTerminal = Boolean(tournament && !isTerminal)
  // A settlement refresh must keep the mounted player's move history until exit.
  // A fresh visit to a settled invitation must never start a socket session.
  const keepBoardResult = (tournament?.gameId === 'checkers' || tournament?.gameId === 'connect-4' || tournament?.gameId === 'lexiduel' || tournament?.gameId === 'spot-the-difference') && tournament.status === 'SETTLED' &&
    playedBoard?.instanceId === tournament.instanceId && playedBoard.userId === user?.id
  const shouldConnectAuthority = Boolean(
    user && tournament && (keepBoardResult || (isNonTerminal && (tournament.viewerJoined || liveSessionActive))),
  )

  const manifest = tournament ? getGameManifest(tournament.gameId) : undefined
  const gameTitle = tournament ? (manifest?.title ?? getGameTitle(tournament.gameId)) : ''
  const expiresRemainingMs = tournament ? new Date(tournament.expiresAt).getTime() - nowMs : 0
  const isExpired = Boolean(tournament && tournament.status === 'PENDING_ENTRANTS' && expiresRemainingMs <= 0)
  const isFull = Boolean(tournament && tournament.currentParticipants >= tournament.participantCapacity)
  const availableCoins = user?.balances.coins ?? 0
  const insufficientCoins = Boolean(
    user && tournament && !tournament.viewerJoined && tournament.entryFeeCoins > availableCoins,
  )

  const renderInviteCard = (lobbyStatus?: string) => {
    if (!tournament) return null
    const emptySeatsCount = Math.max(0, tournament.participantCapacity - tournament.participants.length)

    return (
      <section className="private-tourn-lobby" aria-labelledby="private-tourn-title">
        <div className="private-tourn-hero">
          <div className="private-tourn-hero__art">
            <GameArtwork gameId={tournament.gameId} thumbnailKey={manifest?.thumbnail} />
          </div>
          <div className="private-tourn-hero__info">
            <div className="private-tourn-badges">
              <span className="private-tourn-badge is-private">
                <TrophyIcon size={12} />
                <span>{t('competition.private.badge')}</span>
              </span>
              <span className="competition-badge">{gameTitle}</span>
              <span className="competition-badge private-tourn-mono">
                {tournament.participantCapacity}P
              </span>
            </div>
            <h1 id="private-tourn-title">{tournament.title}</h1>
            {tournament.gameId === 'connect-4' && <p>{t('games.connect4.rules')}</p>}
            {tournament.gameId === 'lexiduel' && <p>{t('games.lexiduel.rules')}</p>}
            {tournament.gameId === 'spot-the-difference' && <p>{t('games.spot.rules')}</p>}
            <p className="private-tourn-host">
              {t('competition.private.hostedBy', { username: tournament.hostUsername })}
            </p>
            {tournament.status === 'PENDING_ENTRANTS' && (
              <p className="private-tourn-timer private-tourn-mono">
                {isExpired
                  ? t('competition.private.expired')
                  : t('competition.private.expiresIn', { time: formatCountdown(expiresRemainingMs) })}
              </p>
            )}
          </div>
        </div>

        <dl className="competition-terms private-tourn-terms">
          <div>
            <dt>{t('competition.entry')}</dt>
            <dd>
              {tournament.entryFeeCoins === 0
                ? t('competition.free')
                : `${tournament.entryFeeCoins.toLocaleString()} COINS`}
            </dd>
          </div>
          <div>
            <dt>{t('competition.prize')}</dt>
            <dd>{`${tournament.prizePoolCoins.toLocaleString()} COINS`}</dd>
          </div>
        </dl>
        <p className="private-tourn-fee-note">{t('competition.private.summaryFee')}</p>

        {tournament.status === 'PENDING_ENTRANTS' && (
          <div className="private-tourn-share-box">
            <label htmlFor="private-invite-url" className="private-tourn-share-box__label">
              {t('competition.private.inviteLinkLabel')}
            </label>
            <div className="private-tourn-share-box__row">
              <input
                ref={urlInputRef}
                id="private-invite-url"
                type="text"
                readOnly
                value={inviteUrl}
                className="private-tourn-input private-tourn-mono"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button type="button" className="ac-btn ac-btn--primary" onClick={() => void handleCopyLink()}>
                <LinkIcon size={16} />
                {copied ? t('competition.private.copied') : t('competition.private.copyLink')}
              </button>
              {canNativeShare() && (
                <button type="button" className="ac-btn ac-btn--secondary" onClick={() => void handleNativeShare()}>
                  {t('competition.private.shareLink')}
                </button>
              )}
            </div>
          </div>
        )}

        <CompetitionPlayerSlots
          joined={tournament.currentParticipants}
          capacity={tournament.participantCapacity}
        />

        <div className="private-tourn-roster">
          <h2>
            {t('competition.private.seatsHeading', {
              joined: tournament.currentParticipants,
              capacity: tournament.participantCapacity,
            })}
          </h2>
          <ul className="private-tourn-roster__list">
            {tournament.participants.map((p) => (
              <li key={`${p.seatIndex}-${p.username}`} className={`private-tourn-seat is-filled${p.isViewer ? ' is-you' : ''}`}>
                <Avatar username={p.username} size={28} />
                <span className="private-tourn-seat__name">{p.username}</span>
                <div className="private-tourn-seat__tags">
                  {p.isHost && <span className="private-tourn-tag is-host">{t('competition.private.hostTag')}</span>}
                  {p.isViewer && <span className="private-tourn-tag is-you">{t('competition.private.youTag')}</span>}
                </div>
              </li>
            ))}
            {Array.from({ length: emptySeatsCount }).map((_, idx) => (
              <li key={`open-${idx}`} className="private-tourn-seat is-open">
                <span className="private-tourn-seat__placeholder"><UserIcon size={14} /></span>
                <span className="private-tourn-seat__name">{t('competition.private.openSeat')}</span>
              </li>
            ))}
          </ul>
        </div>

        {error && (
          <p role="alert" className="competition-feedback">
            {error}
          </p>
        )}

        {isTerminal ? (
          <div className="private-tourn-terminal">
            <p className="private-tourn-status-banner">
              {tournament.status === 'CANCELLED'
                ? t('competition.private.cancelledNotice')
                : tournament.status === 'VOIDED'
                  ? t('competition.private.voidedNotice')
                  : t('competition.private.settledNotice')}
            </p>
            {terminalInstance && (
              <>
                <CompetitionResult instance={terminalInstance} userId={user?.id} />
                <CompetitionBracket instance={terminalInstance} userId={user?.id} defaultOpen />
              </>
            )}
          </div>
        ) : !user ? (
          <div className="private-tourn-guest-cta">
            <p>{t('competition.private.signInPrompt')}</p>
            <div className="private-tourn-guest-cta__btns">
              <button type="button" className="ac-btn ac-btn--primary" onClick={() => setAuthModalMode('login')}>
                {t('competition.private.signInBtn')}
              </button>
              <button type="button" className="ac-btn ac-btn--secondary" onClick={() => setAuthModalMode('signup')}>
                {t('competition.private.signUpBtn')}
              </button>
            </div>
          </div>
        ) : tournament.viewerJoined || liveSessionActive ? (
          <div className="private-tourn-waiting-footer">
            {lobbyStatus && lobbyStatus.startsWith('errors.') && !tournament.viewerJoined ? (
              <>
                <p role="alert" className="competition-feedback">
                  {t(`competition.${lobbyStatus}`)}
                </p>
                <button
                  type="button"
                  className="ac-btn ac-btn--ghost"
                  onClick={() => {
                    setLiveSessionActive(false)
                    void loadTournament()
                  }}
                >
                  {t('competition.private.backToLobby')}
                </button>
              </>
            ) : (
              <>
                <div className="private-tourn-live-bar">
                  <span className="ac-live-dot ac-live-dot--pulse" aria-hidden="true" />
                  <span className="competition-spinner competition-spinner--sm" aria-hidden="true" />
                  <span>
                    {lobbyStatus && lobbyStatus.startsWith('errors.')
                      ? t(`competition.${lobbyStatus}`)
                      : t('competition.private.waitingHint')}
                  </span>
                </div>
                {tournament.viewerJoined && tournament.status === 'PENDING_ENTRANTS' && (
                  <button
                    type="button"
                    className="ac-btn ac-btn--ghost"
                    disabled={cancelling}
                    onClick={() => void handleCancelTournament()}
                  >
                    {cancelling ? t('competition.private.cancelling') : t('competition.private.cancelBtn')}
                  </button>
                )}
              </>
            )}
          </div>
        ) : isFull || tournament.status !== 'PENDING_ENTRANTS' ? (
          <p className="private-tourn-status-banner">{t('competition.private.fullNotice')}</p>
        ) : isExpired ? (
          <p className="private-tourn-status-banner">{t('competition.private.voidedNotice')}</p>
        ) : (
          <div className="private-tourn-join-box">
            {insufficientCoins && (
              <p role="alert" className="competition-feedback">
                {t('competition.private.insufficientCoins', {
                  required: tournament.entryFeeCoins.toLocaleString(),
                  available: availableCoins.toLocaleString(),
                })}
              </p>
            )}
            <button
              type="button"
              className="ac-btn ac-btn--primary private-tourn-join-btn"
              disabled={insufficientCoins}
              onClick={() => {
                setError(null)
                setLiveSessionActive(true)
              }}
            >
              {tournament.entryFeeCoins === 0
                ? t('competition.private.joinFreeBtn')
                : t('competition.private.joinBtn', {
                    entry: `${tournament.entryFeeCoins.toLocaleString()} COINS`,
                  })}
            </button>
          </div>
        )}
      </section>
    )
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

      <main className="competition-page ac-main private-tourn-page">
        <div className="competition-back-row">
          <button
            type="button"
            className="ac-btn ac-btn--ghost ac-btn--sm competition-back-link"
            onClick={() =>
              tournament ? onNavigateGameCompetitions(tournament.gameId) : onNavigateHome()
            }
          >
            <ChevronRightIcon size={14} />
            {t('competition.private.backToGames')}
          </button>
        </div>

        {loading && !tournament ? (
          <div className="competition-empty private-tourn-page__state" role="status">
            {t('competition.loading')}
          </div>
        ) : notFound ? (
          <section className="competition-empty private-tourn-page__state">
            <span className="player-account__heading-icon"><TrophyIcon size={24} /></span>
            <h1>{t('competition.private.notFoundTitle')}</h1>
            <p>{t('competition.private.notFoundBody')}</p>
            <button type="button" className="ac-btn ac-btn--primary" onClick={onNavigateHome}>
              {t('competition.private.backToGames')}
            </button>
          </section>
        ) : tournament && shouldConnectAuthority ? (
          <AuthorityCompetition
            key={tournament.instanceId + ':' + user?.id}
            onBoardMatched={(instanceId) => {
              if (user && instanceId === tournament.instanceId) setPlayedBoard({ instanceId, userId: user.id })
            }}
            gameId={tournament.gameId}
            templateId={tournament.templateId}
            template={templateObj}
            inviteCode={tournament.inviteCode}
            onExit={() => {
              setPlayedBoard(null)
              setLiveSessionActive(false)
              void loadTournament(true)
            }}
            onComplete={() => {
              void Promise.all([refreshUser(), loadTournament(true)])
            }}
            onCancelled={() => {
              setPlayedBoard(null)
              setLiveSessionActive(false)
              void Promise.all([refreshUser(), loadTournament(true)])
            }}
            renderLobby={(lobbyState) => renderInviteCard(lobbyState.status)}
          />
        ) : (
          renderInviteCard()
        )}
      </main>

      <Footer onNavigate={onNavigatePolicy ?? onNavigateHome} />

      {authModalMode && (
        <AuthModal
          initialMode={authModalMode}
          onClose={() => setAuthModalMode(null)}
        />
      )}
    </div>
  )
}
