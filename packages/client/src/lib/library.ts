import type { GameGenre, GameManifest } from '@derasarium/shared'

export const LIBRARY_CATEGORIES = [
  { id: 'arcade', label: 'Arcade' },
  { id: 'puzzle', label: 'Puzzle' },
  { id: 'sports', label: 'Sports' },
  { id: 'board', label: 'Board' },
  { id: 'memory-trivia', label: 'Memory & Trivia' },
  { id: 'words', label: 'Words' },
] as const

type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number]['id']

const categoryByGenre: Record<GameGenre, LibraryCategory> = {
  puzzle: 'puzzle',
  runner: 'arcade',
  racer: 'arcade',
  'arena-shooter': 'arcade',
  'falling-block': 'puzzle',
  'physics-table': 'sports',
  'turn-based-board': 'board',
  'reflex-timing': 'arcade',
  'word-trivia': 'words',
  quiz: 'memory-trivia',
}

type LibraryEntry = {
  id: string
  category?: LibraryCategory
  title?: string
  aliases: string
}

// Start with recognizable mechanics from different categories.
const editorialOrder: readonly LibraryEntry[] = [
  { id: 'neon-snake', aliases: 'classic snake' },
  { id: 'blitz-chess', aliases: 'speed chess board game' },
  { id: 'competitive-sudoku', aliases: 'six by six sudoku numbers logic puzzle pencil marks' },
  { id: '2048-blitz', category: 'puzzle', title: '2048 Blitz', aliases: 'number puzzle merge tiles' },
  { id: 'penalty-clash', category: 'sports', aliases: 'football soccer shootout penalties goalkeeper' },
  { id: 'prism-drop', aliases: 'tetris falling blocks block puzzle tetromino' },
  { id: 'lexiduel', aliases: 'lexi duel wordle word game word guess spelling' },
  { id: 'brick-breaker', aliases: 'breakout arkanoid brickbreaker paddle ball' },
  { id: 'connect-4', aliases: 'connect four four in a row 4 in a row board game' },
  { id: 'memory-heist', category: 'memory-trivia', aliases: 'memory game observation recall' },
  { id: 'stack-tower', aliases: 'tower stack stacking timing' },
  { id: 'spot-the-difference', category: 'memory-trivia', aliases: 'spot the difference find differences picture puzzle observation' },
  { id: 'checkers', aliases: 'draughts board game' },
]

const entries = new Map(editorialOrder.map((entry, index) => [entry.id, { ...entry, index }]))

export function getLibraryTitle(manifest: GameManifest): string {
  return entries.get(manifest.id)?.title ?? manifest.title
}

function getCategory(manifest: GameManifest): LibraryCategory {
  return entries.get(manifest.id)?.category ?? categoryByGenre[manifest.genre]
}

export function getLibraryCategoryLabel(manifest: GameManifest): string | undefined {
  return LIBRARY_CATEGORIES.find(({ id }) => id === getCategory(manifest))?.label
}

export function formatGameDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  if (!minutes) return `${seconds} sec`
  return remainder ? `${minutes} min ${remainder} sec` : `${minutes} min`
}

function normalizeSearch(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

type LibraryOptions = {
  category?: string
  query?: string
  favorites?: readonly string[]
  recent?: readonly string[]
}

export function selectLibraryGames(
  manifests: readonly GameManifest[],
  { category = 'all', query = '', favorites = [], recent = [] }: LibraryOptions = {},
): GameManifest[] {
  const filter = category.toLowerCase() || 'all'
  const terms = normalizeSearch(query).split(' ').filter(Boolean)
  const favoriteIds = new Set(favorites)
  const recentOrder = new Map(recent.map((id, index) => [id, index]))
  const matches = manifests.filter((manifest) => {
    const { id, title, tagline, genre } = manifest
    switch (filter) {
      case 'favorites':
        if (!favoriteIds.has(id)) return false
        break
      case 'recent':
        if (!recentOrder.has(id)) return false
        break
      case 'all':
        break
      default:
        if (filter !== getCategory(manifest) && filter !== genre) return false
    }

    if (!terms.length) return true
    const shortTitle = getLibraryTitle(manifest)
    const compactTitle = normalizeSearch(shortTitle).replaceAll(' ', '')
    const aliases = entries.get(id)?.aliases ?? ''
    const words = normalizeSearch([
      id, title, shortTitle, compactTitle, tagline,
      getLibraryCategoryLabel(manifest), aliases,
    ].join(' ')).split(' ')
    return terms.every((term) => words.some((word) => word.startsWith(term)))
  })

  if (filter === 'recent') {
    return matches.sort((a, b) => (recentOrder.get(a.id) ?? 0) - (recentOrder.get(b.id) ?? 0))
  }

  return matches.sort((a, b) =>
    (entries.get(a.id)?.index ?? editorialOrder.length) -
    (entries.get(b.id)?.index ?? editorialOrder.length),
  )
}
