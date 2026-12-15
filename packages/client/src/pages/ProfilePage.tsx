import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GAME_MANIFESTS, getGameTitle } from '@fugluck/shared'
import Avatar from '../components/Avatar'
import ChangePasswordModal from '../components/ChangePasswordModal'
import Footer from '../components/Footer'
import Navbar from '../components/Navbar'
import { useAuth } from '../auth/AuthContext'
import { useSupport } from '../support/SupportContext'
import { apiFetch, ApiError } from '../lib/api'
import { usePersonalBests } from '../lib/usePersonalBests'

type MatchHistoryItem = {
  id: string
  gameId: string
  opponentUsername: string
  outcome: string
  currency: string
  stake: number
  userScore: number
  opponentScore: number
  seed: number
  createdAt: string
}

type ProfilePageProps = {
  onNavigateHome: () => void
  onNavigateFriends?: () => void
  onNavigateWallet?: () => void
  onNavigatePolicy?: (path: string) => void
}

export default function ProfilePage({
  onNavigateHome,
  onNavigateFriends,
  onNavigateWallet,
  onNavigatePolicy,
}: ProfilePageProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { openDrawer, unreadCount } = useSupport()
  const { bests } = usePersonalBests()
  const [matches, setMatches] = useState<MatchHistoryItem[]>([])
  const [loadingMatches, setLoadingMatches] = useState(true)
  const [matchError, setMatchError] = useState<string | null>(null)
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false)

  const currentLang = 'en'

  function loadMatches() {
    if (!user) return
    setLoadingMatches(true)
    setMatchError(null)
    apiFetch<{ matches: MatchHistoryItem[] }>('/api/matches/history')
      .then((res) => {
        setMatches(res.matches)
      })
      .catch((err) => {
        const msg = err instanceof ApiError ? err.message : t('game.historyError', { defaultValue: 'Failed to load match history.' })
        setMatchError(msg)
      })
      .finally(() => setLoadingMatches(false))
  }

  useEffect(() => {
    loadMatches()
  }, [user])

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
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-5)', marginBottom: 'var(--space-8)' }}>
          <Avatar username={user.username} size={72} />
          <div>
            <h1 style={{ margin: 0, fontSize: 'var(--font-size-3xl)' }}>{user.username}</h1>
            <p className="ac-text-muted" style={{ margin: 'var(--space-1) 0 0' }}>
              {t('profileUi.joined', { date: new Date(user.createdAt).toLocaleDateString(currentLang) })}
            </p>
          </div>
        </div>

        <div
          className="ac-panel"
          style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-5)', marginBottom: 'var(--space-5)' }}
        >
          <div>
            <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)', marginBottom: 'var(--space-2)' }}>
              {t('wallet.coinsLabel')}
            </div>
            <div style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 'var(--font-weight-bold)', color: 'var(--color-secondary, #fbbf24)' }}>
              {user.balances.coins.toLocaleString(currentLang)}
            </div>
            <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', marginTop: '2px' }}>
              {t('profileUi.casualVirtualTokens')}
            </div>
          </div>
          <div>
            <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)', marginBottom: 'var(--space-2)' }}>
              SANDBOX TEST GEL
            </div>
            <div style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 'var(--font-weight-bold)', color: '#10b981' }}>
              TEST ₾{(((user.balances.sandboxGelMinor ?? 0)) / 100).toFixed(2)}
            </div>
            <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', marginTop: '2px' }}>
              {t('profileUi.simulatedTestFunds')}
            </div>
          </div>
          <div>
            <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)', marginBottom: 'var(--space-2)' }}>
              {t('wallet.gamesPlayed')}
            </div>
            <div style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 'var(--font-weight-bold)' }}>
              {user.gamesPlayed.toLocaleString(currentLang)}
            </div>
          </div>
          <div>
            <div className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)', marginBottom: 'var(--space-2)' }}>
              {t('wallet.winRate')}
            </div>
            <div style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 'var(--font-weight-bold)' }}>{winRate}</div>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', marginBottom: 'var(--space-6)' }}>
          {onNavigateWallet && (
            <button type="button" className="ac-btn ac-btn--ghost" onClick={onNavigateWallet} style={{ flex: '1 1 180px' }}>
              {t('profileUi.viewWallet')}
            </button>
          )}
          {onNavigateFriends && (
            <button type="button" className="ac-btn ac-btn--ghost" onClick={onNavigateFriends} style={{ flex: '1 1 180px' }}>
              {t('navigation.friends')}
            </button>
          )}
          <button
            type="button"
            className="ac-btn ac-btn--ghost"
            onClick={() => setIsChangePasswordOpen(true)}
            style={{ flex: '1 1 180px' }}
          >
            {t('auth.changePassword', { defaultValue: 'Change Password' })}
          </button>
          <button
            type="button"
            className="ac-btn ac-btn--ghost"
            onClick={() => openDrawer()}
            style={{ flex: '1 1 180px' }}
          >
            {unreadCount > 0
              ? `${t('support.openSupportChatBtn')} (${unreadCount})`
              : t('support.openSupportChatBtn')}
          </button>
        </div>

        <section style={{ marginBottom: 'var(--space-6)' }}>
          <h2 style={{ fontSize: 'var(--font-size-xl)', margin: '0 0 var(--space-3)' }}>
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

        <section>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-4)' }}>
            <h2 style={{ fontSize: 'var(--font-size-xl)', margin: 0 }}>
              {t('game.matchHistory', { defaultValue: 'Match History' })}
            </h2>
            <button
              type="button"
              className="ac-btn ac-btn--ghost"
              onClick={loadMatches}
              disabled={loadingMatches}
              style={{ fontSize: 'var(--font-size-xs)' }}
            >
              {t('common.refresh', { defaultValue: 'Refresh' })}
            </button>
          </div>

          {loadingMatches ? (
            <p className="ac-text-muted">{t('game.loadingHistory')}</p>
          ) : matchError ? (
            <div style={{ color: 'var(--color-danger)' }}>
              <p>{matchError}</p>
              <button type="button" className="ac-btn ac-btn--primary" onClick={loadMatches}>
                {t('common.retry', { defaultValue: 'Retry' })}
              </button>
            </div>
          ) : matches.length === 0 ? (
            <p className="ac-text-muted" style={{ padding: 'var(--space-6) 0', textAlign: 'center' }}>
              {t('game.noMatchesRecorded')}
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              {matches.map((m) => {
                const gameName = getGameTitle(m.gameId)
                const isWin = m.outcome === 'win'
                const isLoss = m.outcome === 'loss'
                const isVoid = m.outcome === 'void'
                const outcomeColor = isWin ? '#22c55e' : isLoss ? '#f87171' : isVoid ? '#94a3b8' : '#fbbf24'

                const stakeDisplay = m.currency === 'GEL'
                  ? `TEST ₾${(m.stake / 100).toFixed(2)} (SANDBOX)`
                  : m.stake > 0
                  ? `${m.stake} COINS`
                  : t('profileUi.freePlay')

                return (
                  <div
                    key={m.id}
                    className="ac-panel"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: 'var(--space-3) var(--space-4)',
                    }}
                  >
                    <div>
                      <div>
                        <strong style={{ color: outcomeColor }}>
                          {t(`game.${m.outcome}`, {
                            defaultValue: m.outcome === 'void' ? 'Cancelled' : m.outcome,
                          }).toUpperCase()}
                        </strong>{' '}
                        — <strong>{gameName}</strong> {t('profileUi.vs')} <strong>{m.opponentUsername}</strong>
                      </div>
                      <div className="ac-text-muted" style={{ fontSize: '11px', marginTop: '2px' }}>
                        {t('game.scoreLine', {
                          userScore: m.userScore,
                          opponentScore: m.opponentScore,
                          date: new Date(m.createdAt).toLocaleDateString(currentLang),
                        })}
                      </div>
                    </div>

                    <div style={{ textAlign: 'right', fontSize: 'var(--font-size-xs)' }}>
                      <span
                        className="ac-tag"
                        style={{
                          background: m.currency === 'GEL'
                            ? 'rgba(16, 185, 129, 0.15)'
                            : m.stake > 0
                            ? 'color-mix(in srgb, var(--color-primary) 15%, transparent)'
                            : 'var(--color-surface)',
                          borderColor: m.currency === 'GEL'
                            ? '#10b981'
                            : m.stake > 0
                            ? 'var(--color-primary)'
                            : 'var(--color-border)',
                          color: m.currency === 'GEL' ? '#10b981' : undefined,
                        }}
                      >
                        {stakeDisplay}
                      </span>
                    </div>
                  </div>
                )
              })}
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
