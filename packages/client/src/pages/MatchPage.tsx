import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGameTitle, type GameModuleFactory, type MatchLookupResponse } from '@derasarium/shared'
import MatchLoader from '../game-loader/MatchLoader'
import { getClientGamePlugin } from '../games/registry'
import { API_URL } from '../lib/api'
import { trackActivity } from '../lib/activity'
import { getCachedGuestProof } from '../lib/guestId'
import {
  buildGameMatchPath,
  selectFinishedMatchCopy,
  selectMatchPageState,
  type MatchPageViewState,
} from '../matchmaking/matchRouteState'

type MatchPageProps = {
  matchId: string
  onNavigateHome: () => void
  onActiveMatchLoaded: (info: { gameId: string; title: string; matchId: string }) => void
  onClearActiveMatch: () => void
  onInviteFriend: (gameId: string, title: string) => void
  onPlayPractice: (gameId: string, title: string) => void
}

export default function MatchPage({
  matchId,
  onNavigateHome,
  onActiveMatchLoaded,
  onClearActiveMatch,
  onInviteFriend,
  onPlayPractice,
}: MatchPageProps) {
  const { t } = useTranslation()
  const [viewState, setViewState] = useState<MatchPageViewState>({ kind: 'loading' })
  const [factory, setFactory] = useState<GameModuleFactory | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  const loadMatch = useCallback(
    async (signal: AbortSignal) => {
      setViewState({ kind: 'loading' })
      setFactory(null)

      const url = `${API_URL}/api/matches/${encodeURIComponent(matchId)}`
      try {
        let res = await fetch(url, { credentials: 'include', signal })
        if (res.status === 401) {
          const guestTicket = getCachedGuestProof()
          if (guestTicket) {
            res = await fetch(url, {
              credentials: 'include',
              headers: { Authorization: `Guest ${guestTicket}` },
              signal,
            })
          }
        }
        if (signal.aborted) return

        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          const next = selectMatchPageState({
            kind: 'http-error',
            status: res.status,
            message: typeof body?.error === 'string' ? body.error : undefined,
          })
          if (next.kind === 'not-found') {
            onClearActiveMatch()
          }
          setViewState(next)
          return
        }

        const data = (await res.json()) as { match?: MatchLookupResponse }
        if (!data?.match) {
          onClearActiveMatch()
          setViewState(selectMatchPageState({ kind: 'http-error', status: 404 }))
          return
        }

        const next = selectMatchPageState({ kind: 'loaded', match: data.match })
        if (next.kind === 'finished') {
          onClearActiveMatch()
          setViewState(next)
          return
        }

        if (next.kind === 'active') {
          const plugin = getClientGamePlugin(next.match.gameId)
          if (!plugin) {
            onClearActiveMatch()
            setViewState({
              kind: 'not-found',
              message: 'This match could not be found or is not available to your account.',
            })
            return
          }
          const mod = await plugin.loadModule().catch((error: unknown) => {
            if (!signal.aborted) trackActivity('load_failure', next.match.gameId)
            throw error
          })
          if (signal.aborted) return
          const title = getGameTitle(next.match.gameId)
          onActiveMatchLoaded({ gameId: next.match.gameId, title, matchId: next.match.matchId })
          setFactory(() => mod.default)
          setViewState(next)
          return
        }

        setViewState(next)
      } catch (err) {
        if (signal.aborted) return
        setViewState(
          selectMatchPageState({
            kind: 'network-error',
            message: err instanceof Error ? err.message : undefined,
          }),
        )
      }
    },
    [matchId, onActiveMatchLoaded, onClearActiveMatch],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadMatch(controller.signal)
    return () => controller.abort()
  }, [loadMatch, reloadNonce])

  const handleDirectMatched = useCallback(
    (matched: { gameId: string; matchId: string }) => {
      const nextTitle = getGameTitle(matched.gameId)
      onActiveMatchLoaded({ gameId: matched.gameId, title: nextTitle, matchId: matched.matchId })
      const targetPath = buildGameMatchPath(matched.matchId)
      if (window.location.pathname !== targetPath) {
        window.history.replaceState(null, '', targetPath)
      }
    },
    [onActiveMatchLoaded],
  )

  if (viewState.kind === 'active' && factory) {
    const match = viewState.match
    const title = getGameTitle(match.gameId)
    return (
      <MatchLoader
        key={`direct-${match.matchId}`}
        createModule={factory}
        gameTitle={title}
        gameId={match.gameId}
        matchMode={{
          kind: 'match',
          matchId: match.matchId,
          stake: match.stake,
          initialTurnState: match.turnMatchState,
        }}
        onMatched={handleDirectMatched}
        onMatchResolved={onClearActiveMatch}
        onFindNewOpponent={() => {
          onClearActiveMatch()
          onInviteFriend(match.gameId, title)
        }}
        onPlayPractice={() => {
          onClearActiveMatch()
          onPlayPractice(match.gameId, title)
        }}
        onExit={() => {
          onClearActiveMatch()
          onNavigateHome()
        }}
      />
    )
  }

  if (viewState.kind === 'loading') {
    return (
      <main className="ac-fullscreen-center" style={{ textAlign: 'center', padding: 'var(--space-6)' }}>
        <div className="ac-panel" style={{ maxWidth: 420, width: '100%', padding: 'var(--space-6)' }}>
          <h2 style={{ margin: '0 0 var(--space-2)' }}>Loading match…</h2>
          <p className="ac-text-muted" style={{ margin: 0 }}>
            Checking live match status with the server.
          </p>
        </div>
      </main>
    )
  }

  if (viewState.kind === 'not-found') {
    return (
      <main className="ac-fullscreen-center" style={{ textAlign: 'center', padding: 'var(--space-6)' }}>
        <div className="ac-panel" style={{ maxWidth: 440, width: '100%', padding: 'var(--space-6)' }}>
          <h2 style={{ margin: '0 0 var(--space-2)' }}>Match not found</h2>
          <p className="ac-text-muted" style={{ margin: '0 0 var(--space-5)' }}>
            {viewState.message}
          </p>
          <button type="button" className="ac-btn ac-btn--primary" onClick={onNavigateHome}>
            Back to Lobby
          </button>
        </div>
      </main>
    )
  }

  if (viewState.kind === 'connection-error') {
    return (
      <main className="ac-fullscreen-center" style={{ textAlign: 'center', padding: 'var(--space-6)' }}>
        <div className="ac-panel" style={{ maxWidth: 440, width: '100%', padding: 'var(--space-6)' }}>
          <h2 style={{ margin: '0 0 var(--space-2)' }}>Could not load match</h2>
          <p className="ac-text-muted" style={{ margin: '0 0 var(--space-5)' }}>
            {viewState.message}
          </p>
          <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="ac-btn ac-btn--primary"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Retry
            </button>
            <button type="button" className="ac-btn ac-btn--ghost" onClick={onNavigateHome}>
              Back to Lobby
            </button>
          </div>
        </div>
      </main>
    )
  }

  // Finished match — display stored result without starting the game.
  if (viewState.kind !== 'finished') return null
  const match = viewState.match
  const title = getGameTitle(match.gameId)
  const modes = getClientGamePlugin(match.gameId)?.manifest.modes
  const { headline, headlineColor, note } = selectFinishedMatchCopy(match, t)

  return (
    <main className="ac-fullscreen-center" style={{ textAlign: 'center', padding: 'var(--space-6)' }}>
      <div className="ac-panel" style={{ maxWidth: 460, width: '100%', padding: 'var(--space-6)' }}>
        <p className="ac-text-muted" style={{ margin: '0 0 var(--space-1)', fontSize: 'var(--font-size-xs)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
          {title} · {match.status}
        </p>
        <h1 style={{ margin: '0 0 var(--space-2)', color: headlineColor }}>{headline}</h1>
        {note && (
          <p className="ac-text-muted" style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--font-size-sm)' }}>
            {note}
          </p>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 'var(--space-3)',
            margin: 'var(--space-4) 0',
            padding: 'var(--space-4)',
            background: 'var(--color-surface-raised, rgba(255,255,255,0.04))',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <div>
            <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
              {match.yourUsername} (You)
            </div>
            <div style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 'bold' }}>
              {match.result?.yourScore ?? '—'}
            </div>
          </div>
          <div>
            <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
              {match.opponentUsername}
            </div>
            <div style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 'bold' }}>
              {match.result?.opponentScore ?? '—'}
            </div>
          </div>
        </div>

        {match.stake > 0 && (
          <p className="ac-text-muted" style={{ margin: '0 0 var(--space-4)', fontSize: 'var(--font-size-sm)' }}>
            Stake: {match.stake} {match.currency}
          </p>
        )}

        <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'center', flexWrap: 'wrap' }}>
          {modes?.includes('casual') && (
            <button
              type="button"
              className="ac-btn ac-btn--primary"
              onClick={() => onInviteFriend(match.gameId, title)}
            >
              {t('friendMatch.playWithFriendShort', { defaultValue: 'Play with a Friend' })}
            </button>
          )}
          {modes?.includes('practice') && (
            <button
              type="button"
              className="ac-btn ac-btn--secondary"
              onClick={() => onPlayPractice(match.gameId, title)}
            >
              {t('gameHub.practiceMatchCta', { defaultValue: 'Practice Match' })}
            </button>
          )}
          <button type="button" className="ac-btn ac-btn--ghost" onClick={onNavigateHome}>
            Back to Lobby
          </button>
        </div>
      </div>
    </main>
  )
}
