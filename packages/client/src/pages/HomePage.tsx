import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../auth/AuthContext'
import AuthModal from '../components/AuthModal'
import Footer from '../components/Footer'
import GamePicker from '../components/GamePicker'
import Navbar from '../components/Navbar'
import RecentWinnersFeed from '../components/RecentWinnersFeed'
import TrendingArena from '../components/TrendingArena'
import { PlayIcon, UsersIcon, TrophyIcon } from '../components/icons'

type HomePageProps = {
  onPractice: (id: string, title: string) => void
  onChallenge: (id: string, title: string) => void
  onOpenCompetitions: (id: string, title: string) => void
  loadingGameId: string | null
  onNavigateProfile: () => void
  onNavigateFriends: () => void
  onNavigateWallet?: () => void
  onNavigatePolicy?: (path: string) => void
  initialAuthModalMode?: 'login' | 'signup'
}

export default function HomePage({
  onOpenCompetitions,
  onPractice,
  onChallenge,
  loadingGameId,
  onNavigateProfile,
  onNavigateFriends,
  onNavigateWallet,
  onNavigatePolicy,
  initialAuthModalMode,
}: HomePageProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [pickMode, setPickMode] = useState<'practice' | 'challenge' | null>(null)
  const [selectedCategory, setSelectedCategory] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup' | null>(initialAuthModalMode ?? null)

  useEffect(() => {
    if (user) setAuthModalMode(null)
  }, [user])

  return (
    <div className="ac-shell">
      <Navbar
        activePage="home"
        onNavigateHome={() => {
          setSelectedCategory('all')
          setSearchQuery('')
        }}
        onNavigateProfile={onNavigateProfile}
        onNavigateFriends={onNavigateFriends}
        onNavigateWallet={onNavigateWallet}
      />
      <main className="ac-main arcade-home">
        <section className="arcade-hero" aria-labelledby="arcade-title">
          <img src="/covers/rivals.webp" fetchPriority="high" alt="" width={2098} height={749} />
          <div className="arcade-hero__copy">
            <h1 id="arcade-title">{t('home.heroFirst')} <span>{t('home.heroSecond')}</span></h1>
            <p>{t('home.heroSub')}</p>
            <div className="arcade-hero__actions">
              <button className="ac-btn ac-btn--primary" onClick={() => setPickMode('practice')}>
                <PlayIcon size={16} />{t('home.playNow')}
              </button>
              <button className="ac-btn arcade-challenge" onClick={() => setPickMode('challenge')}>
                <UsersIcon size={18} />{t('gameHub.playWithFriendCta')}
              </button>
            </div>
          </div>
        </section>
        <TrendingArena
          onOpenCompetitions={onOpenCompetitions}
          loadingGameId={loadingGameId}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onClearSearch={() => setSearchQuery('')}
        />
        <RecentWinnersFeed limit={6} hideWhenEmpty />
        <a className="arcade-fair" href="/fair-play">
          <TrophyIcon size={16} /> {t('home.tournamentCertified')} · {t('home.fairPlayVerified')}
        </a>
        {pickMode && (
          <GamePicker
            mode={pickMode}
            onClose={() => setPickMode(null)}
            onPick={(id, title) => {
              setPickMode(null)
              if (pickMode === 'challenge') onChallenge(id, title)
              else onPractice(id, title)
            }}
          />
        )}
      </main>
      <Footer onNavigate={onNavigatePolicy ?? (() => {})} />
      {authModalMode && <AuthModal initialMode={authModalMode} onClose={() => setAuthModalMode(null)} />}
    </div>
  )
}
