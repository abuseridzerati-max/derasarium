import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CompetitionTemplate } from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import MyCompetitions from '../components/MyCompetitions'
import MatchHistorySection from '../components/MatchHistorySection'
import CreatePrivateTournamentModal from '../components/CreatePrivateTournamentModal'
import { HistoryIcon, TrophyIcon } from '../components/icons'
import '../components/competition.css'
import '../styles/player-account.css'

type HistoryTab = 'tournaments' | 'matches'

export default function HistoryPage({
  onNavigateHome,
  onNavigateProfile,
  onNavigateFriends,
  onNavigateWallet,
  onNavigateHistory,
  onLaunchCompetition,
  onNavigatePolicy,
  onOpenPrivateTournament,
}: {
  onNavigateHome: () => void
  onNavigateProfile: () => void
  onNavigateFriends: () => void
  onNavigateWallet: () => void
  onNavigateHistory?: () => void
  onLaunchCompetition: (gameId: string, template: CompetitionTemplate) => void
  onNavigatePolicy?: (path: string) => void
  onOpenPrivateTournament?: (inviteCode: string) => void
}) {
  const { t, i18n } = useTranslation()
  const { user } = useAuth()
  const [activeTab, setActiveTab] = useState<HistoryTab>('tournaments')
  const [showCreateModal, setShowCreateModal] = useState(false)

  return (
    <div className="competition-ux ac-shell" lang={i18n.resolvedLanguage}>
      <Navbar
        activePage="history"
        onNavigateHome={onNavigateHome}
        onNavigateProfile={onNavigateProfile}
        onNavigateFriends={onNavigateFriends}
        onNavigateWallet={onNavigateWallet}
        onNavigateHistory={onNavigateHistory}
      />
      <main className="ac-main player-account player-account--history">
        <header className="player-account__heading">
          <div className="player-account__heading-copy">
            <span className="player-account__heading-icon"><HistoryIcon size={24} /></span>
            <div>
              <h1>{t('historyPage.title')}</h1>
              <p>{t('historyPage.subtitle')}</p>
            </div>
          </div>
          {user && (
            <button
              type="button"
              className="ac-btn ac-btn--primary"
              onClick={() => setShowCreateModal(true)}
            >
              <TrophyIcon size={14} />
              <span>{t('competition.private.createBtn')}</span>
            </button>
          )}
        </header>

        <div className="history-tabs" role="tablist" aria-label={t('historyPage.tabs.label')}>
          <button
            type="button"
            role="tab"
            id="history-tab-tournaments"
            aria-selected={activeTab === 'tournaments'}
            aria-controls="history-panel-tournaments"
            className={`history-tab${activeTab === 'tournaments' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('tournaments')}
          >
            {t('historyPage.tabs.tournaments')}
          </button>
          <button
            type="button"
            role="tab"
            id="history-tab-matches"
            aria-selected={activeTab === 'matches'}
            aria-controls="history-panel-matches"
            className={`history-tab${activeTab === 'matches' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('matches')}
          >
            {t('historyPage.tabs.matches')}
          </button>
        </div>

        {activeTab === 'tournaments' ? (
          <div id="history-panel-tournaments" role="tabpanel" aria-labelledby="history-tab-tournaments">
            <MyCompetitions
              onLaunch={(template) => onLaunchCompetition(template.gameId, template)}
              onOpenPrivateTournament={onOpenPrivateTournament}
            />
          </div>
        ) : (
          <div id="history-panel-matches" role="tabpanel" aria-labelledby="history-tab-matches">
            <MatchHistorySection heading={t('historyPage.tabs.matches')} />
          </div>
        )}
      </main>
      <Footer onNavigate={onNavigatePolicy ?? onNavigateHome} />

      {showCreateModal && (
        <CreatePrivateTournamentModal
          onClose={() => setShowCreateModal(false)}
          onCreated={(inviteCode) => {
            setShowCreateModal(false)
            onOpenPrivateTournament?.(inviteCode)
          }}
        />
      )}
    </div>
  )
}
