import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { getGameTitle, type CompetitionTemplate, type FriendMatchRules, type GameModuleFactory, type InviteReceivedPayload, type MatchedPayload } from '@derasarium/shared'
import { AuthProvider, useAuth } from './auth/AuthContext'
import AuthModal from './components/AuthModal'
import { getClientGamePlugin } from './games/registry'
import { InviteProvider } from './invites/InviteProvider'
import { SupportProvider } from './support/SupportContext'
import SupportChatDrawer from './support/SupportChatDrawer'
import {
  isCompetitionFullscreenOverlayActive,
  subscribeCompetitionFullscreenOverlay,
} from './support/supportEvents'
import type { MatchSocketMode, QueueEndedNotice } from './matchmaking/useMatchSocket'
import {
  buildGameMatchPath,
  clearActiveMatchMarker,
  parseGameMatchPath,
  readActiveMatchMarker,
  reduceQueueEvent,
  writeActiveMatchMarker,
  type StoredActiveMatch,
} from './matchmaking/matchRouteState'
import BrandLockup from './components/BrandLockup'
import { shelfKey, updateShelf } from './lib/arcadeShelf'
import { ProgressProvider } from './components/ProgressActivity'
import HomePage from './pages/HomePage'
import { apiFetch, ApiError } from './lib/api'
import { applyRouteSeoMetadata, resolveRouteSeoMetadata } from './lib/seo'
import { recordSignupGameIntent } from './lib/analyticsAttribution'
import { captureReferralFromSearch } from './lib/referralAttribution'
import { trackActivity } from './lib/activity'

const InviteLanding = lazy(() => import('./invites/InviteLanding'))
const LaunchModal = lazy(() => import('./components/LaunchModal'))
const GameLoader = lazy(() => import('./game-loader/GameLoader'))
const MatchLoader = lazy(() => import('./game-loader/MatchLoader'))
const MatchPage = lazy(() => import('./pages/MatchPage'))
const AdminConsolePage = lazy(() => import('./admin/AdminConsolePage'))
const CompetitionsPage = lazy(() => import('./pages/CompetitionsPage'))
const PrivateTournamentPage = lazy(() => import('./pages/PrivateTournamentPage'))
const HistoryPage = lazy(() => import('./pages/HistoryPage'))
const FriendsPage = lazy(() => import('./pages/FriendsPage'))
const HelpCenterPage = lazy(() => import('./pages/HelpCenterPage'))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'))
const PolicyPage = lazy(() => import('./pages/PolicyPage'))
const PartnerPortalPage = lazy(() => import('./pages/PartnerPortalPage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'))
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage'))
const WalletPage = lazy(() => import('./pages/WalletPage'))

type ActiveGame = {
  id: string
  title: string
  factory: GameModuleFactory
  mode: 'practice' | 'match'
  matchMode?: MatchSocketMode
}

const POLICY_SLUGS = [
  'terms',
  'privacy',
  'rules',
  'sandbox-notice',
  'fair-play',
  'about',
  'contact',
  'how-it-works',
  'competition-model',
  'entry-fees-prizes',
  'games-and-skill',
  'coins',
  'test-gel',
  'legal',
] as const

const POLICY_ALIASES: Record<string, string> = {
  cookies: 'privacy',
  withdrawals: 'sandbox-notice',
  refunds: 'rules',
  'responsible-play': 'fair-play',
  eligibility: 'terms',
  disputes: 'help',
  'data-rights': 'privacy',
  security: 'fair-play',
}

type PolicySlug = (typeof POLICY_SLUGS)[number]

type View =
  | 'home'
  | `game:${string}`
  | `game-competitions:${string}`
  | `private-tournament:${string}`
  | 'history'
  | 'profile'
  | 'partner'
  | 'friends'
  | 'wallet'
  | 'login'
  | 'signup'
  | 'admin'
  | 'verify-email'
  | 'reset-password'
  | 'invite'
  | 'help'
  | 'faq'
  | `policy:${PolicySlug}`
  | 'not-found'

function storeActiveMatch(match: StoredActiveMatch | null) {
  writeActiveMatchMarker(typeof sessionStorage !== 'undefined' ? sessionStorage : null, match)
}

function readStoredActiveMatch(): StoredActiveMatch | null {
  return readActiveMatchMarker(
    typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    (id) => Boolean(getClientGamePlugin(id)),
  )
}

function parseInviteCode(pathname: string): string | null {
  const match = pathname.match(/^\/(?:play\/)?invite\/([a-zA-Z0-9_-]+)/)
  return match?.[1] ?? null
}

function isLegacyGlobalCompetitionsPath(pathname: string): boolean {
  const cleanPath = pathname.replace(/\/+$/, '') || '/'
  if (cleanPath.startsWith('/tournaments/invite/')) return false
  return (
    cleanPath === '/competitions' ||
    cleanPath === '/tournaments' ||
    cleanPath.startsWith('/competitions/') ||
    cleanPath.startsWith('/tournaments/')
  )
}

function decodeGameSegment(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return ''
  }
}

function getViewFromPath(pathname: string, search = ''): View {
  const directMatchId = parseGameMatchPath(pathname)
  if (directMatchId) return `game:${directMatchId}`

  const cleanPath = pathname.replace(/\/+$/, '') || '/'
  if (cleanPath === '/' || cleanPath === '/home') return 'home'

  const gameCompMatch = cleanPath.match(/^\/games\/([^/]+)\/competitions$/)
  if (gameCompMatch) {
    const gameId = decodeGameSegment(gameCompMatch[1])
    return getClientGamePlugin(gameId) ? `game-competitions:${gameId}` : 'not-found'
  }

  const privateTournMatch = cleanPath.match(/^\/tournaments\/invite\/([A-Za-z0-9_-]+)$/)
  if (privateTournMatch) {
    return `private-tournament:${privateTournMatch[1]}`
  }

  const altGameCompMatch = cleanPath.match(/^\/(?:competitions|tournaments)\/([^/]+)$/)
  if (altGameCompMatch) {
    const gameId = decodeGameSegment(altGameCompMatch[1])
    return getClientGamePlugin(gameId) ? `game-competitions:${gameId}` : 'home'
  }

  if (cleanPath === '/competitions' || cleanPath === '/tournaments') {
    const queryGame = new URLSearchParams(search).get('game')?.trim()
    if (queryGame && getClientGamePlugin(queryGame)) {
      return `game-competitions:${queryGame}`
    }
    return 'home'
  }

  if (cleanPath === '/history') return 'history'
  if (cleanPath === '/leaderboards') return 'home'
  if (cleanPath === '/profile') return 'profile'
  if (cleanPath === '/partner') return 'partner'
  if (cleanPath === '/friends') return 'friends'
  if (cleanPath === '/wallet') return 'wallet'
  if (cleanPath === '/login') return 'login'
  if (cleanPath === '/signup') return 'signup'
  if (cleanPath === '/admin') return 'admin'
  if (cleanPath === '/verify-email') return 'verify-email'
  if (cleanPath === '/reset-password') return 'reset-password'
  if (cleanPath === '/help') return 'help'
  if (cleanPath === '/faq') return 'faq'
  if (cleanPath.startsWith('/invite/') || cleanPath.startsWith('/play/invite/')) return 'invite'

  const stripped = cleanPath.slice(1)
  const alias = Object.hasOwn(POLICY_ALIASES, stripped) ? POLICY_ALIASES[stripped] : undefined
  if (alias === 'help') return 'help'
  if (alias) return `policy:${alias as PolicySlug}`
  if (POLICY_SLUGS.includes(stripped as PolicySlug)) {
    return `policy:${stripped as PolicySlug}`
  }

  return 'not-found'
}

function getPathForView(view: View): string {
  if (view.startsWith('game:')) {
    return buildGameMatchPath(view.slice('game:'.length))
  }
  if (view.startsWith('game-competitions:')) {
    const gameId = view.slice('game-competitions:'.length)
    return `/games/${encodeURIComponent(gameId)}/competitions`
  }
  if (view.startsWith('private-tournament:')) {
    const code = view.slice('private-tournament:'.length)
    return `/tournaments/invite/${encodeURIComponent(code)}`
  }
  if (view.startsWith('policy:')) {
    return `/${view.slice(7)}`
  }
  switch (view) {
    case 'history':
      return '/history'
    case 'profile':
      return '/profile'
    case 'partner':
      return '/partner'
    case 'friends':
      return '/friends'
    case 'wallet':
      return '/wallet'
    case 'login':
      return '/login'
    case 'signup':
      return '/signup'
    case 'admin':
      return '/admin'
    case 'verify-email':
      return '/verify-email'
    case 'reset-password':
      return '/reset-password'
    case 'help':
      return '/help'
    case 'faq':
      return '/faq'
    case 'home':
      return '/'
    case 'invite':
    case 'not-found':
    default:
      return window.location.pathname
  }
}

function AppShell() {
  const { user, loading: sessionLoading } = useAuth()
  const currentShelf = sessionLoading ? null : shelfKey(user?.id)
  const [played, setPlayed] = useState<string | null>(null)
  const launch = useRef(0)

  // A direct match can load before the session check finishes.
  useEffect(() => {
    if (!currentShelf || !played) return
    updateShelf(currentShelf, 'played', played)
    setPlayed(null)
  }, [currentShelf, played])
  const [view, setViewState] = useState<View>(() => getViewFromPath(window.location.pathname, window.location.search))
  const [activeGame, setActiveGame] = useState<ActiveGame | null>(null)
  const [loadingGameId, setLoadingGameId] = useState<string | null>(null)
  const [queueNotice, setQueueNotice] = useState<string | null>(null)
  const [restoringActiveMatch, setRestoringActiveMatch] = useState(() => {
    const initialView = getViewFromPath(window.location.pathname, window.location.search)
    if (initialView.startsWith('game:')) return false
    return readStoredActiveMatch() !== null
  })
  const [pendingRedirectView, setPendingRedirectView] = useState<View | null>(null)
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup' | null>(null)
  const [friendSetupModal, setFriendSetupModal] = useState<{ id: string; title: string } | null>(null)
  const [competitionFullscreenActive, setCompetitionFullscreenActive] = useState(() =>
    isCompetitionFullscreenOverlayActive(),
  )

  useEffect(() => subscribeCompetitionFullscreenOverlay(setCompetitionFullscreenActive), [])
  const [inviteJoin, setInviteJoin] = useState<{
    status: 'looking-up' | 'ready' | 'joining' | 'error'
    code: string
    gameId?: string
    hostUsername?: string
    gameTitle?: string
    stake?: number
    rules?: FriendMatchRules
    message?: string
  } | null>(null)
  const inviteJoinAttemptRef = useRef<string | null>(null)

  useEffect(() => {
    if (view.startsWith('game:')) {
      setRestoringActiveMatch(false)
      return
    }
    const stored = readStoredActiveMatch()
    if (stored?.competitionTemplateId) {
      void loadGame(stored.id, stored.title, 'match', {
        kind: 'competition',
        templateId: stored.competitionTemplateId,
      }).finally(() => setRestoringActiveMatch(false))
    } else if (stored?.matchId) {
      const targetPath = buildGameMatchPath(stored.matchId)
      if (window.location.pathname !== targetPath) {
        window.history.replaceState(null, '', targetPath)
      }
      setViewState(`game:${stored.matchId}`)
      setRestoringActiveMatch(false)
    } else {
      setRestoringActiveMatch(false)
    }
    // Mount-only restore check
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Capture ?ref=<slug> on landing and persist in localStorage + cookie
  useEffect(() => {
    captureReferralFromSearch(window.location.search)
  }, [])

  // If unauthenticated and navigating to protected player views, show login modal and remember destination.
  // /admin owns its separate operator login and must never be obscured by the player AuthModal.
  useEffect(() => {
    const protectedViews: View[] = ['profile', 'friends', 'wallet', 'history', 'partner']
    if (!user && protectedViews.includes(view)) {
      setPendingRedirectView(view)
      setAuthModalMode('login')
    } else if (user && pendingRedirectView) {
      navigateTo(pendingRedirectView)
      setPendingRedirectView(null)
      setAuthModalMode(null)
    } else if (user && (view === 'login' || view === 'signup')) {
      navigateTo('home')
    }
  }, [user, view])

  useEffect(() => {
    const queryGame = new URLSearchParams(window.location.search).get('game')
    if (queryGame) {
      recordSignupGameIntent(queryGame)
    }
    if (view.startsWith('game-competitions:')) {
      recordSignupGameIntent(view.slice('game-competitions:'.length))
    }
    const path = getPathForView(view)
    applyRouteSeoMetadata(resolveRouteSeoMetadata(view))
    if (
      (path !== window.location.pathname && view.startsWith('policy:')) ||
      (view === 'home' && isLegacyGlobalCompetitionsPath(window.location.pathname)) ||
      (view.startsWith('game-competitions:') && (window.location.pathname !== path || window.location.search !== ''))
    ) {
      window.history.replaceState(null, '', path)
    }
  }, [view])

  useEffect(() => {
    const handlePopState = () => {
      const newView = getViewFromPath(window.location.pathname, window.location.search)
      setViewState(newView)
      if (!newView.startsWith('game:')) {
        setActiveGame((prev) =>
          prev && prev.mode === 'match' && prev.matchMode?.kind !== 'competition' ? null : prev,
        )
      }
      applyRouteSeoMetadata(resolveRouteSeoMetadata(newView))
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  function navigateTo(targetView: View, search?: string) {
    setViewState(targetView)
    const basePath = getPathForView(targetView)
    const targetUrl = search ? `${basePath}${search.startsWith('?') ? search : `?${search}`}` : basePath
    const currentUrl = `${window.location.pathname}${window.location.search}`
    if (currentUrl !== targetUrl) {
      window.history.pushState(null, '', targetUrl)
    }
    applyRouteSeoMetadata(resolveRouteSeoMetadata(targetView))
  }

  function navigateToGameCompetitions(gameId: string) {
    if (!getClientGamePlugin(gameId)) {
      navigateTo('home')
      return
    }
    navigateTo(`game-competitions:${gameId}`)
  }

  async function loadGame(
    id: string,
    title: string,
    mode: 'practice' | 'match',
    matchMode?: MatchSocketMode,
  ) {
    const plugin = getClientGamePlugin(id)
    if (!plugin) return
    recordSignupGameIntent(id)
    const request = ++launch.current
    setLoadingGameId(id)
    try {
      const mod = await plugin.loadModule()
      if (request !== launch.current) return
      if (matchMode?.kind === 'queue' && getViewFromPath(window.location.pathname) !== 'game-competitions:' + id) return
      if (mode === 'practice') setPlayed(id)
      setActiveGame({ id, title, factory: mod.default, mode, matchMode })
    } catch {
      if (request === launch.current) {
        trackActivity('load_failure', id)
        setQueueNotice('Could not load the game. Please try again.')
      }
    } finally {
      if (request === launch.current) setLoadingGameId(null)
    }
  }

  useEffect(() => {
    if (view !== 'invite') {
      inviteJoinAttemptRef.current = null
      if (inviteJoin) setInviteJoin(null)
      return
    }
    if (restoringActiveMatch || activeGame?.mode === 'match') return
    const code = parseInviteCode(window.location.pathname)
    if (!code) {
      setInviteJoin({ status: 'error', code: '', message: 'This invite link is missing a code.' })
      return
    }
    void joinInviteLink(code)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, restoringActiveMatch, activeGame?.mode])

  async function joinInviteLink(code: string) {
    if (inviteJoinAttemptRef.current === code) return
    inviteJoinAttemptRef.current = code
    setInviteJoin({ status: 'looking-up', code })
    try {
      const res = await apiFetch<{
        valid: boolean
        gameId: string
        hostUsername: string
        hostOnline?: boolean
        currency?: 'COINS'
        stake?: number
        rules?: FriendMatchRules
      }>(`/api/matches/guest-link/${code}`)
      if (!res.valid || !res.gameId || !getClientGamePlugin(res.gameId)) {
        setInviteJoin({
          status: 'error',
          code,
          message: 'This invite expired or the host went offline.',
        })
        return
      }
      const title = getGameTitle(res.gameId)
      recordSignupGameIntent(res.gameId)
      setInviteJoin({
        status: 'ready',
        code,
        gameId: res.gameId,
        hostUsername: res.hostUsername,
        gameTitle: title,
        stake: typeof res.stake === 'number' ? res.stake : 0,
        rules: res.rules,
      })
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : 'Could not reach the server. Check your connection and try again.'
      setInviteJoin({ status: 'error', code, message })
    }
  }

  async function handleAcceptInviteLink() {
    if (!inviteJoin || inviteJoin.status !== 'ready' || !inviteJoin.gameId || !inviteJoin.gameTitle) return
    const { code, gameId, gameTitle, hostUsername, stake = 0, rules } = inviteJoin
    setInviteJoin({ ...inviteJoin, status: 'joining' })
    // Normalize URL off /invite/:code only once the invitee explicitly confirms.
    window.history.replaceState(null, '', '/')
    await loadGame(gameId, gameTitle, 'match', {
      kind: 'joinGuest',
      code,
      expectedStake: stake,
      rules,
    })
    if (hostUsername) {
      setInviteJoin((prev) => (prev ? { ...prev, hostUsername } : null))
    }
  }

  function handlePlayGame(id: string, title: string) {
    setQueueNotice(null)
    return loadGame(id, title, 'practice')
  }

  function handleFindOpponent(id: string, title: string) {
    if (!getClientGamePlugin(id)?.manifest.modes.includes('casual')) return
    setQueueNotice(null)
    // Do NOT write derasarium_active_match while queued; persisted only on `matched`.
    return loadGame(id, title, 'match', { kind: 'queue', stake: 0, currency: 'COINS' })
  }

  function handleOpenFriendSetup(id: string, title: string) {
    setQueueNotice(null)
    setFriendSetupModal({ id, title })
  }

  function handleLaunchGuestInvite(id: string, title: string, config?: { stake: number; rules: FriendMatchRules }) {
    setQueueNotice(null)
    return loadGame(id, title, 'match', {
      kind: 'createGuest',
      stake: config?.stake ?? 0,
      rules: config?.rules,
    })
  }

  function handleInviteFriend(friendUserId: string, gameId: string, gameTitle: string) {
    trackActivity('selection', gameId)
    setQueueNotice(null)
    return loadGame(gameId, gameTitle, 'match', { kind: 'sendInvite', friendUserId })
  }

  function handleLaunchCompetition(gameId: string, template: CompetitionTemplate) {
    setQueueNotice(null)
    const title = getGameTitle(gameId)
    storeActiveMatch({ id: gameId, title: `${template.title} — ${title}`, competitionTemplateId:template.id })
    return loadGame(gameId, `${template.title} — ${title}`, 'match', {
      kind: 'competition',
      templateId: template.id,
      template,
    })
  }

  function handleAcceptInvite(invite: InviteReceivedPayload) {
    setQueueNotice(null)
    const title = getGameTitle(invite.gameId)
    void loadGame(invite.gameId, title, 'match', { kind: 'acceptInvite', inviteId: invite.inviteId })
  }

  const clearActiveMatch = useCallback(() => {
    clearActiveMatchMarker(typeof sessionStorage !== 'undefined' ? sessionStorage : null)
  }, [])

  const handleMatchStarted = useCallback((matched: MatchedPayload) => {
    setPlayed(matched.gameId)
    const title = getGameTitle(matched.gameId)
    storeActiveMatch({ id: matched.gameId, title, matchId: matched.matchId })
    const targetPath = buildGameMatchPath(matched.matchId)
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath)
    }
    setViewState(`game:${matched.matchId}`)
  }, [])

  const handleDirectMatchLoaded = useCallback((info: { gameId: string; title: string; matchId: string }) => {
    setPlayed(info.gameId)
    storeActiveMatch({ id: info.gameId, title: info.title, matchId: info.matchId })
  }, [])

  const handleQueueEnded = useCallback((event: QueueEndedNotice) => {
    if (event.type === 'restoreMatch') {
      setActiveGame(null)
      setQueueNotice(null)
      window.history.pushState(null, '', buildGameMatchPath(event.matchId))
      setViewState(`game:${event.matchId}`)
      return
    }
    const resolution = reduceQueueEvent(event, typeof sessionStorage !== 'undefined' ? sessionStorage : null)
    setActiveGame(null)
    setQueueNotice(resolution.message)
    setViewState((prev) => {
      if (prev.startsWith('game:') || prev === 'invite') {
        if (window.location.pathname !== '/') {
          window.history.replaceState(null, '', '/')
        }
        return 'home'
      }
      return prev
    })
  }, [])

  return (
    <InviteProvider
      gameSelected={!activeGame && view.startsWith('game-competitions:')}
      onAcceptInvite={handleAcceptInvite}
      enabled={!restoringActiveMatch && !view.startsWith('game:') && (!activeGame || activeGame.mode === 'practice')}
    >
      <ProgressProvider identity={currentShelf}>
      <Suspense fallback={<div className="ac-fullscreen-center ac-route-loading" role="status"><BrandLockup size="md" /><span>Loading…</span></div>}>
      {queueNotice && !activeGame && (
        <div
          role="status"
          style={{
            position: 'fixed',
            top: 'var(--space-4)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 90,
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
            padding: 'var(--space-3) var(--space-4)',
            borderRadius: 'var(--radius-md)',
            background: 'var(--color-surface-raised, #1e293b)',
            border: '1px solid var(--color-border)',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
            maxWidth: 'min(92vw, 480px)',
          }}
        >
          <span style={{ fontSize: 'var(--font-size-sm)' }}>{queueNotice}</span>
          <button
            type="button"
            className="ac-btn ac-btn--ghost"
            style={{ padding: '2px 8px', fontSize: 'var(--font-size-xs)' }}
            onClick={() => setQueueNotice(null)}
          >
            Dismiss
          </button>
        </div>
      )}
      {activeGame?.mode === 'practice' ? (
        <GameLoader
          identity={currentShelf}
          key={activeGame.id}
          createModule={activeGame.factory}
          gameTitle={activeGame.title}
          gameId={activeGame.id}
          onPlayWithFriend={() => {
            const game = { id: activeGame.id, title: activeGame.title }
            setActiveGame(null)
            handleOpenFriendSetup(game.id, game.title)
          }}
          onExit={() => setActiveGame(null)}
        />
      ) : activeGame?.mode === 'match' ? (
        <MatchLoader
          key={`${activeGame.id}-${activeGame.matchMode?.kind ?? 'queue'}-${activeGame.matchMode && 'stake' in activeGame.matchMode ? (activeGame.matchMode.stake ?? 0) : 'none'}`}
          createModule={activeGame.factory}
          gameTitle={activeGame.title}
          gameId={activeGame.id}
          matchMode={activeGame.matchMode}
          onMatched={activeGame.matchMode?.kind === 'competition' ? undefined : handleMatchStarted}
          onQueueEnded={activeGame.matchMode?.kind === 'queue' ? handleQueueEnded : undefined}
          onMatchResolved={clearActiveMatch}
          onSwitchLobby={(targetGameId, targetTitle) => {
            clearActiveMatch()
            setActiveGame(null)
            navigateToGameCompetitions(targetGameId)
            void handleFindOpponent(targetGameId, targetTitle)
          }}
          onCreateInviteLink={(targetGameId, targetTitle) => {
            clearActiveMatch()
            setActiveGame(null)
            window.setTimeout(() => {
              handleOpenFriendSetup(targetGameId, targetTitle)
            }, 80)
          }}
          onFindNewOpponent={() => {
            if (activeGame.matchMode?.kind === 'competition') {
              const tmpl = activeGame.matchMode.template
              clearActiveMatch()
              setActiveGame(null)
              if (tmpl) {
                setTimeout(() => {
                  void handleLaunchCompetition(activeGame.id, tmpl)
                }, 50)
              }
              return
            }
            const nextGame = { id: activeGame.id, title: activeGame.title }
            clearActiveMatch()
            setActiveGame(null)
            if (view.startsWith('game:')) navigateTo('home')
            setTimeout(() => {
              handleOpenFriendSetup(nextGame.id, nextGame.title)
            }, 50)
          }}
          onPlayPractice={() => {
            clearActiveMatch()
            setActiveGame(null)
            if (view.startsWith('game:')) navigateTo('home')
            setTimeout(() => {
              void handlePlayGame(activeGame.id, activeGame.title)
            }, 50)
          }}
          onExit={() => {
            const competitionGameId = activeGame.matchMode?.kind === 'competition' ? activeGame.id : null
            clearActiveMatch()
            setActiveGame(null)
            if (competitionGameId) {
              navigateToGameCompetitions(competitionGameId)
            } else if (view === 'invite' || view.startsWith('game:')) {
              navigateTo('home')
            }
          }}
        />
      ) : view.startsWith('game:') ? (
        <MatchPage
          matchId={view.slice('game:'.length)}
          onNavigateHome={() => navigateTo('home')}
          onActiveMatchLoaded={handleDirectMatchLoaded}
          onClearActiveMatch={clearActiveMatch}
          onInviteFriend={(gameId, title) => {
            navigateTo('home')
            handleOpenFriendSetup(gameId, title)
          }}
          onPlayPractice={(gameId, title) => {
            navigateTo('home')
            void handlePlayGame(gameId, title)
          }}
        />
      ) : view.startsWith('game-competitions:') ? (
        <CompetitionsPage
          onFindOpponent={handleFindOpponent}
          loadingGameId={loadingGameId}
          gameId={view.slice('game-competitions:'.length)}
          onPlayPractice={handlePlayGame}
          onLaunchGuestInvite={handleLaunchGuestInvite}
          onNavigateHome={() => navigateTo('home')}
          onNavigateProfile={() => navigateTo('profile')}
          onNavigateFriends={() => navigateTo('friends')}
          onNavigateWallet={() => navigateTo('wallet')}
          onNavigateHistory={() => navigateTo('history')}
          onNavigatePolicy={(path) => navigateTo(getViewFromPath(path))}
          onOpenPrivateTournament={(code) => navigateTo(`private-tournament:${code}`)}
        />
      ) : view.startsWith('private-tournament:') ? (
        <PrivateTournamentPage
          inviteCode={view.slice('private-tournament:'.length)}
          onNavigateHome={() => navigateTo('home')}
          onNavigateProfile={() => navigateTo('profile')}
          onNavigateFriends={() => navigateTo('friends')}
          onNavigateWallet={() => navigateTo('wallet')}
          onNavigateHistory={() => navigateTo('history')}
          onNavigateGameCompetitions={navigateToGameCompetitions}
          onNavigatePolicy={(path) => navigateTo(getViewFromPath(path))}
        />
      ) : view === 'history' ? (
        <HistoryPage
          onNavigateHome={() => navigateTo('home')}
          onNavigateProfile={() => navigateTo('profile')}
          onNavigateFriends={() => navigateTo('friends')}
          onNavigateWallet={() => navigateTo('wallet')}
          onNavigateHistory={() => navigateTo('history')}
          onLaunchCompetition={handleLaunchCompetition}
          onNavigatePolicy={(path) => navigateTo(getViewFromPath(path))}
          onOpenPrivateTournament={(code) => navigateTo(`private-tournament:${code}`)}
        />
      ) : view === 'profile' ? (
        <ProfilePage
          onNavigateHome={() => navigateTo('home')}
          onNavigateFriends={() => navigateTo('friends')}
          onNavigateWallet={() => navigateTo('wallet')}
          onNavigatePartner={() => navigateTo('partner')}
          onNavigatePolicy={(path) => navigateTo(getViewFromPath(path))}
          onLaunchCompetition={handleLaunchCompetition}
          onOpenPrivateTournament={(code) => navigateTo(`private-tournament:${code}`)}
        />
      ) : view === 'partner' ? (
        <PartnerPortalPage
          onNavigateHome={() => navigateTo('home')}
          onNavigateProfile={() => navigateTo('profile')}
          onNavigateFriends={() => navigateTo('friends')}
          onNavigateWallet={() => navigateTo('wallet')}
          onNavigatePolicy={(path) => navigateTo(getViewFromPath(path))}
        />
      ) : view === 'wallet' ? (
        <WalletPage
          onNavigateHome={() => navigateTo('home')}
          onNavigateProfile={() => navigateTo('profile')}
          onNavigateFriends={() => navigateTo('friends')}
          onNavigatePolicy={(path) => navigateTo(getViewFromPath(path))}
        />
      ) : view === 'admin' ? (
        <AdminConsolePage onNavigateHome={() => navigateTo('home')} />
      ) : view === 'friends' ? (
        <FriendsPage
          onNavigateHome={() => navigateTo('home')}
          onNavigateProfile={() => navigateTo('profile')}
          onNavigateWallet={() => navigateTo('wallet')}
          onNavigatePolicy={(path) => navigateTo(getViewFromPath(path))}
          onInviteFriend={handleInviteFriend}
        />
      ) : view === 'verify-email' ? (
        <VerifyEmailPage
          onNavigateHome={() => navigateTo('home')}
          onNavigateLogin={() => navigateTo('login')}
        />
      ) : view === 'reset-password' ? (
        <ResetPasswordPage
          onNavigateHome={() => navigateTo('home')}
          onNavigateLogin={() => navigateTo('login')}
        />
      ) : view === 'help' ? (
        <HelpCenterPage mode="help" onNavigate={(path) => navigateTo(getViewFromPath(path))} />
      ) : view === 'faq' ? (
        <HelpCenterPage mode="faq" onNavigate={(path) => navigateTo(getViewFromPath(path))} />
      ) : view.startsWith('policy:') ? (
        <PolicyPage
          policySlug={view.slice(7)}
          onNavigate={(path) => navigateTo(getViewFromPath(path))}
        />
      ) : view === 'invite' ? (
        <InviteLanding
          status={inviteJoin?.status ?? 'looking-up'}
          code={inviteJoin?.code ?? parseInviteCode(window.location.pathname) ?? ''}
          gameId={inviteJoin?.gameId}
          hostUsername={inviteJoin?.hostUsername}
          gameTitle={inviteJoin?.gameTitle}
          stake={inviteJoin?.stake}
          rules={inviteJoin?.rules}
          isAuthenticated={Boolean(user)}
          availableCoins={user?.balances.coins ?? 0}
          message={inviteJoin?.message}
          onAccept={() => void handleAcceptInviteLink()}
          onOpenAuth={(mode) => setAuthModalMode(mode)}
          onRetry={inviteJoin?.code ? () => {
            inviteJoinAttemptRef.current = null
            void joinInviteLink(inviteJoin.code)
          } : undefined}
          onHome={() => {
            inviteJoinAttemptRef.current = null
            setInviteJoin(null)
            navigateTo('home')
          }}
        />
      ) : view === 'not-found' ? (
        <NotFoundPage
          onNavigateHome={() => navigateTo('home')}
          onNavigateProfile={() => navigateTo('profile')}
          onNavigateFriends={() => navigateTo('friends')}
          onNavigateWallet={() => navigateTo('wallet')}
          onOpenGameCompetitions={navigateToGameCompetitions}
          onNavigatePolicy={(path) => navigateTo(getViewFromPath(path))}
          onPlayGame={handlePlayGame}
          onLaunchGuestInvite={handleLaunchGuestInvite}
        />
      ) : (
        <HomePage
          currentShelf={currentShelf}
          onPractice={(id, title) => {
            trackActivity('selection', id)
            void handlePlayGame(id, title)
          }}
          onChallenge={(id, title) => {
            trackActivity('selection', id)
            handleOpenFriendSetup(id, title)
          }}
          onOpenCompetitions={(id) => {
            trackActivity('selection', id)
            navigateToGameCompetitions(id)
          }}
          loadingGameId={loadingGameId}
          onNavigateProfile={() => navigateTo('profile')}
          onNavigateFriends={() => navigateTo('friends')}
          onNavigateWallet={() => navigateTo('wallet')}
          onNavigatePolicy={(path) => navigateTo(getViewFromPath(path))}
          initialAuthModalMode={view === 'login' ? 'login' : view === 'signup' ? 'signup' : undefined}
        />
      )}
      </Suspense>
      </ProgressProvider>

      {friendSetupModal && (
        <Suspense fallback={null}>
          <LaunchModal
            gameId={friendSetupModal.id}
            gameTitle={friendSetupModal.title}
            initialView="friend"
            onClose={() => setFriendSetupModal(null)}
            onLaunchPractice={() => {
              const target = friendSetupModal
              setFriendSetupModal(null)
              void handlePlayGame(target.id, target.title)
            }}
            onLaunchInviteLink={(config) => {
              const target = friendSetupModal
              setFriendSetupModal(null)
              void handleLaunchGuestInvite(target.id, target.title, config)
            }}
          />
        </Suspense>
      )}

      {authModalMode && (
        <AuthModal
          initialMode={authModalMode}
          onClose={() => {
            setAuthModalMode(null)
            if (!user && pendingRedirectView) {
              setPendingRedirectView(null)
              navigateTo('home')
            }
          }}
        />
      )}

      <SupportChatDrawer
        hidden={
          !user ||
          Boolean(activeGame) ||
          view.startsWith('game:') ||
          view === 'admin' ||
          view === 'login' ||
          view === 'signup' ||
          view === 'verify-email' ||
          view === 'reset-password' ||
          view === 'invite' ||
          competitionFullscreenActive
        }
      />
    </InviteProvider>
  )
}

function App() {
  return (
    <AuthProvider>
      <SupportProvider>
        <AppShell />
      </SupportProvider>
    </AuthProvider>
  )
}

export default App
