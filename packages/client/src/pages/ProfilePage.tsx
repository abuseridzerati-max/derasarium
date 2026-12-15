import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GAME_MANIFESTS, type CompetitionTemplate } from '@fugluck/shared'
import Avatar from '../components/Avatar'
import ChangePasswordModal from '../components/ChangePasswordModal'
import Footer from '../components/Footer'
import MatchHistorySection from '../components/MatchHistorySection'
import MyCompetitions from '../components/MyCompetitions'
import Navbar from '../components/Navbar'
import { useAuth } from '../auth/AuthContext'
import { useSupport } from '../support/SupportContext'
import { usePersonalBests } from '../lib/usePersonalBests'
import '../components/competition.css'

type ProfileHistoryTab = 'matches' | 'tournaments'

type ProfilePageProps = {
  onNavigateHome: () => void
  onNavigateFriends?: () => void
  onNavigateWallet?: () => void
  onNavigatePolicy?: (path: string) => void
  onLaunchCompetition?: (gameId: string, template: CompetitionTemplate) => void
  onOpenPrivateTournament?: (inviteCode: string) => void
}

export default function ProfilePage({
  onNavigateHome,
  onNavigateFriends,
  onNavigateWallet,
  onNavigatePolicy,
  onLaunchCompetition,
  onOpenPrivateTournament,
}: ProfilePageProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { openDrawer, unreadCount } = useSupport()
  const { bests } = usePersonalBests()
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false)
  const [historyTab, setHistoryTab] = useState<ProfileHistoryTab>('matches')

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

        <section aria-label={t('game.matchHistory', { defaultValue: 'History' })}>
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
