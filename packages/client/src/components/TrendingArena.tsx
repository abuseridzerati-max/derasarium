import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { CLIENT_GAME_PLUGIN_LIST } from '../games/registry'
import { getLibraryTitle, LIBRARY_CATEGORIES, selectLibraryGames } from '../lib/library'
import { usePersonalBests } from '../lib/usePersonalBests'
import { usePlayerRatings } from '../lib/usePlayerRatings'
import { useLobbyCounts } from '../matchmaking/useLobbyCounts'
import GameCard from './GameCard'
import { CloseIcon, SearchIcon } from './icons'
import '../styles/library.css'

type TrendingArenaProps = {
  onOpenCompetitions: (id: string, title: string) => void
  loadingGameId: string | null
  favorites: string[]
  recent: string[]
  onToggleFavorite?: (id: string) => void
  onPractice: (id: string, title: string) => void
  selectedCategory?: string
  onSelectCategory?: (category: string) => void
  searchQuery?: string
  onSearchChange?: (query: string) => void
  onClearSearch?: () => void
}

const manifests = CLIENT_GAME_PLUGIN_LIST.map(({ manifest }) => manifest)
const categories = [{ id: 'all', label: 'All' }, ...LIBRARY_CATEGORIES]
const libraryViews = [
  { id: 'favorites', label: 'Favorites' },
  { id: 'recent', label: 'Recent' },
]

export default function TrendingArena({
  onOpenCompetitions,
  loadingGameId,
  favorites,
  recent,
  onToggleFavorite,
  onPractice,
  selectedCategory = 'all',
  onSelectCategory,
  searchQuery = '',
  onSearchChange,
  onClearSearch,
}: TrendingArenaProps) {
  const { t } = useTranslation()
  const { bests } = usePersonalBests()
  const { ratings } = usePlayerRatings()
  const { counts } = useLobbyCounts()
  const searchInput = useRef<HTMLInputElement>(null)
  const allGamesButton = useRef<HTMLButtonElement>(null)

  const category = selectedCategory.toLowerCase() || 'all'
  const query = searchQuery.trim()
  const games = selectLibraryGames(manifests, { category, query, favorites, recent })
  const emptyView = category === 'favorites'
    ? { title: 'No favorites yet', hint: 'Select the star on a game to save it here.' }
    : { title: 'Nothing played yet', hint: 'Start a game and it will appear here.' }
  const personalView = libraryViews.some(({ id }) => id === category)

  function clearSearch() {
    if (onClearSearch) onClearSearch()
    else onSearchChange?.('')
    searchInput.current?.focus()
  }

  function resetFilters() {
    if (query) clearSearch()
    if (category !== 'all') {
      onSelectCategory?.('all')
      allGamesButton.current?.focus()
    }
  }

  return (
    <section id="arena-games" className="arcade-library" aria-labelledby="arcade-library-title">
      <div className="arcade-library__heading">
        <h2 id="arcade-library-title" className="arcade-library-title">Game library</h2>
        {onSelectCategory && (
          <div className="arcade-library__views" role="group" aria-label="Your games">
            {libraryViews.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                className="arcade-library__view"
                aria-pressed={category === id}
                onClick={() => onSelectCategory(category === id ? 'all' : id)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {(onSelectCategory || onSearchChange) && (
        <div className="arcade-library__toolbar">
          {onSelectCategory && (
            <div className="arcade-library__categories" role="group" aria-label="Game categories">
              {categories.map(({ id, label }) => (
                <button
                  key={id}
                  ref={id === 'all' ? allGamesButton : undefined}
                  type="button"
                  className={`ac-pill${category === id ? ' ac-pill--active' : ''}`}
                  aria-pressed={category === id}
                  onClick={() => onSelectCategory(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {onSearchChange && (
            <div className="ac-search arcade-library__search" role="search">
              <SearchIcon size={16} />
              <input
                ref={searchInput}
                aria-label={t('common.search')}
                type="search"
                value={searchQuery}
                onChange={(event) => onSearchChange(event.target.value)}
                placeholder={t('common.search')}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="arcade-library__clear"
                  onClick={clearSearch}
                  title={t('common.clearSearch')}
                  aria-label={t('common.clearSearch')}
                >
                  <CloseIcon size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <p className="arcade-library__status" role="status" aria-atomic="true">
        {games.length} {games.length === 1 ? 'game' : 'games'}
      </p>

      {games.length === 0 ? (
        <div className="arcade-library__empty">
          <h3>{query ? `No games match “${query}”` : personalView ? emptyView.title : 'No games in this category'}</h3>
          <p>{query ? 'Try a different name or keyword.' : personalView ? emptyView.hint : 'Browse all games to find another one.'}</p>
          {(onSelectCategory || onSearchChange || onClearSearch) && (
            <button type="button" className="ac-btn ac-btn--ghost" onClick={resetFilters}>
              {category === 'all' && query ? t('common.clearSearch') : 'Show all games'}
            </button>
          )}
        </div>
      ) : (
        <div className="ac-game-grid">
          {games.map((manifest) => (
            <GameCard
              key={manifest.id}
              gameId={manifest.id}
              title={getLibraryTitle(manifest)}
              engine={manifest.genre}
              thumbnailKey={manifest.thumbnail}
              certified={manifest.certified}
              personalBest={bests[manifest.id]}
              playerRating={ratings[manifest.id]}
              waitingCount={counts[manifest.id] ?? 0}
              loading={loadingGameId === manifest.id}
              favorite={favorites.includes(manifest.id)}
              onToggleFavorite={onToggleFavorite ? () => onToggleFavorite(manifest.id) : undefined}
              practiceDisabled={loadingGameId !== null}
              onPractice={manifest.modes.includes('practice') ? () => onPractice(manifest.id, manifest.title) : undefined}
              onOpenCompetitions={() => onOpenCompetitions(manifest.id, manifest.title)}
            />
          ))}
        </div>
      )}
    </section>
  )
}
