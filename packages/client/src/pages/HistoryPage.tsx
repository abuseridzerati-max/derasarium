import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CompetitionTemplate } from '@fugluck/shared'
import { useAuth } from '../auth/AuthContext'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import MyCompetitions from '../components/MyCompetitions'
import CreatePrivateTournamentModal from '../components/CreatePrivateTournamentModal'
import { TrophyIcon } from '../components/icons'
import '../components/competition.css'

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
      <main className="competition-page ac-main">
        <header className="competition-heading">
          <div>
            <h1>{t('historyPage.title')}</h1>
            <p>{t('historyPage.subtitle')}</p>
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

        <MyCompetitions
          onLaunch={(template) => onLaunchCompetition(template.gameId, template)}
          onOpenPrivateTournament={onOpenPrivateTournament}
        />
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
