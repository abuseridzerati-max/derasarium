import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { useTranslation } from 'react-i18next'
import { getGameManifest } from '@derasarium/shared'
import { parseShelf, readShelf, subscribeShelf, updateShelf } from '../lib/arcadeShelf'
import { getLibraryTitle } from '../lib/library'
import { HomeProgress } from '../components/ProgressActivity'
import FeaturedBracket from '../components/FeaturedBracket'
import GameArtwork from '../components/GameArtwork'
import AuthModal from '../components/AuthModal'
import Footer from '../components/Footer'
import GamePicker from '../components/GamePicker'
import Navbar from '../components/Navbar'
import RecentWinnersFeed from '../components/RecentWinnersFeed'
import TrendingArena from '../components/TrendingArena'
import { PlayIcon, UsersIcon, TrophyIcon } from '../components/icons'

type HomePageProps = {
  currentShelf: string | null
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

const EMPTY_SHELF = parseShelf(null)

export default function HomePage({
  currentShelf: key,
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
  const [saved, setSaved] = useState(() => ({ key, data: key ? readShelf(key) : EMPTY_SHELF }))
  const shelf = saved.key === key ? saved.data : key ? readShelf(key) : EMPTY_SHELF
  const lastGame = getGameManifest(shelf.recent[0])
  useEffect(() => {
    if (!key) return
    return subscribeShelf(key, data => setSaved({ key, data }))
  }, [key])

  const [pickMode, setPickMode] = useState<'practice' | 'challenge' | null>(null)
  const [selectedCategory, setSelectedCategory] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup' | null>(initialAuthModalMode ?? null)
  const clearSearch = useCallback(() => setSearchQuery(''), [])
  const toggleFavorite = useCallback((id: string) => {
    if (key) updateShelf(key, 'favorite', id)
  }, [key])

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
        <section className={lastGame ? 'arcade-hero arcade-hero--return' : 'arcade-hero'} aria-labelledby="arcade-title">
          {lastGame ? <GameArtwork gameId={lastGame.id} fetchPriority="high" /> : (
            <img
              src="/covers/rivals.webp"
              srcSet="/covers/rivals-640.webp 640w, /covers/rivals-1280.webp 1280w, /covers/rivals.webp 2098w"
              sizes="(min-width: 1280px) 1216px, calc(100vw - clamp(32px, 6vw, 64px))"
              fetchPriority="high"
              alt=""
              width={2098}
              height={749}
            />
          )}
          <div className="arcade-hero__copy">
            {lastGame ? (
              <>
                <span className="arcade-hero__eyebrow">Last played</span>
                <h1 id="arcade-title">{getLibraryTitle(lastGame)}</h1>
                <button className="arcade-hero__switch" onClick={() => setPickMode('practice')}>
                  Choose another game
                </button>
              </>
            ) : (
              <>
                <h1 id="arcade-title">{t('home.heroFirst')} <span>{t('home.heroSecond')}</span></h1>
                <p>{t('home.heroSub')}</p>
              </>
            )}
            <div className="arcade-hero__actions">
              <button className="ac-btn ac-btn--primary" disabled={!!loadingGameId}
                onClick={() => lastGame ? onPractice(lastGame.id, lastGame.title) : setPickMode('practice')}>
                <PlayIcon size={16} />{lastGame ? 'Play solo' : t('home.playNow')}
              </button>
              <button className="ac-btn arcade-challenge" disabled={!!loadingGameId}
                onClick={() => lastGame ? onChallenge(lastGame.id, lastGame.title) : setPickMode('challenge')}>
                <UsersIcon size={18} />{t('gameHub.playWithFriendCta')}
              </button>
            </div>
          </div>
        </section>
        {key ? <HomeProgress key={key} identity={key} onPractice={onPractice} disabled={!!loadingGameId} /> : (
          <div className="player-progress player-progress--pending" aria-hidden="true" />
        )}
        <TrendingArena
          favorites={shelf.favorites}
          recent={shelf.recent}
          onToggleFavorite={key ? toggleFavorite : undefined}
          onPractice={onPractice}
          onOpenCompetitions={onOpenCompetitions}
          loadingGameId={loadingGameId}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onClearSearch={clearSearch}
        />
        <FeaturedBracket onOpen={onOpenCompetitions} />
        <RecentWinnersFeed limit={6} hideWhenEmpty onOpenCompetitions={onOpenCompetitions} />
        <a className="arcade-fair" href="/fair-play">
          <TrophyIcon size={16} /> {t('home.tournamentCertified')} · {t('home.fairPlayVerified')}
        </a>
        {pickMode && (
          <GamePicker
            mode={pickMode}
            preferred={[...shelf.recent, ...shelf.favorites]}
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
