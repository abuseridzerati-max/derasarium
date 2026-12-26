import { GAME_MANIFESTS } from '../../../shared/src/games/registry'

export const PRODUCTION_ORIGIN = 'https://derasarium.com'

export const PRODUCTION_HOSTS: ReadonlySet<string> = new Set([
  'derasarium.com',
  'www.derasarium.com',
])

export type RobotsDirective = 'index, follow' | 'noindex, nofollow'

type PrivateView = 'history' | 'profile' | 'partner' | 'friends' | 'wallet' | 'login'
  | 'signup' | 'admin' | 'verify-email' | 'reset-password' | 'invite' | 'private-tournament'

export type SeoView =
  | 'home'
  | 'help'
  | 'faq'
  | PrivateView
  | 'not-found'
  | `private-tournament:${string}`
  | `game:${string}`
  | `game-competitions:${string}`
  | `policy:${string}`

type SocialImage = { path: string; alt: string; width?: number; height?: number }
type PageCopy = { heading: string; description: string }

export type RouteSeoMetadata = PageCopy & {
  title: string
  canonicalUrl: string | null
  ogUrl: string
  robots: RobotsDirective
  image: SocialImage
}

const DEFAULT_IMAGE: SocialImage = {
  path: '/og-image.png',
  alt: 'Derasarium. Play solo. Challenge friends. Two helmeted rivals face off.',
  width: 1200,
  height: 630,
}

const HOME_URL = `${PRODUCTION_ORIGIN}/`
const HOME_DESCRIPTION = 'Play skill games in your browser. Practice solo, challenge a friend, or compete in 1v1 matches and knockout tournaments using free virtual Coins.'

const PUBLIC_COPY = {
  '/': { heading: 'Derasarium', description: HOME_DESCRIPTION },
  '/help': {
    heading: 'Help Center',
    description: 'Get help with your Derasarium account, practice games, friend challenges, 1v1 matches, virtual Coins and tournament rules.',
  },
  '/faq': {
    heading: 'Frequently Asked Questions',
    description: 'Find answers about playing Derasarium games, inviting a friend, entering a tournament, using virtual Coins and managing your account.',
  },
  '/about': {
    heading: 'About',
    description: 'Explore Derasarium, a browser arcade for skill games, solo practice, friend challenges and organized competitions.',
  },
  '/how-it-works': {
    heading: 'How to Play',
    description: 'Learn how to practice games, challenge friends and join 1v1 matches or knockout tournaments on Derasarium.',
  },
  '/competition-model': {
    heading: 'Competition Formats',
    description: 'See how Derasarium organizes head-to-head matches and knockout brackets, how players enter, and how results are decided.',
  },
  '/entry-fees-prizes': {
    heading: 'Competition Entries and Prizes',
    description: 'See where Derasarium shows a competition’s entry requirements, prize schedule and rules before you enter.',
  },
  '/games-and-skill': {
    heading: 'Games and Skill',
    description: 'Explore the timing, strategy and accuracy skills used across Derasarium games, and see how the platform checks competitive results.',
  },
  '/coins': {
    heading: 'Virtual Coins',
    description: 'Learn how to get and use free virtual Coins for eligible Derasarium matches and tournaments. Coins have no cash value.',
  },
  '/terms': {
    heading: 'Terms of Service',
    description: 'Read the draft Derasarium Terms of Service covering accounts, gameplay, competitions, virtual Coins and player conduct.',
  },
  '/privacy': {
    heading: 'Privacy Policy',
    description: 'Read the draft Derasarium Privacy Policy about account, gameplay and security data.',
  },
  '/rules': {
    heading: 'Competition Rules',
    description: 'Review Derasarium’s competition rules for entries, scoring, ties, forfeits and interrupted matches.',
  },
  '/fair-play': {
    heading: 'Fair Play',
    description: 'See how Derasarium checks game results, handles cheating and enforces fair-play rules.',
  },
  '/contact': {
    heading: 'Contact and Support',
    description: 'Find out how to report a problem with your account, a game or a Derasarium competition.',
  },
  '/legal': {
    heading: 'Policies and Rules',
    description: 'Find Derasarium’s terms, privacy policy, competition rules and fair-play information.',
  },
} satisfies Record<string, PageCopy>

const SANDBOX_COPY = {
  '/test-gel': {
    heading: 'Test Funds',
    description: 'Learn how simulated funds work in Derasarium’s test competitions. Test funds have no cash value.',
  },
  '/sandbox-notice': {
    heading: 'Test Play Notice',
    description: 'Derasarium test competitions use simulated funds with no cash value.',
  },
} satisfies Record<string, PageCopy>

const GAME_DESCRIPTIONS: Readonly<Record<string, string>> = {
  'prism-drop': 'Build and clear falling-block combos in two minutes.',
  'penalty-clash': 'Take turns shooting and saving penalties in a soccer shootout.',
  'stack-tower': 'Time your drops and line up blocks to build a taller tower.',
  'competitive-sudoku': 'Solve a 6×6 Sudoku alone or race a rival on the same grid. Each wrong entry adds five seconds.',
  '2048-blitz': 'Merge number tiles on a 4×4 board in a two-minute 2048 challenge.',
  'neon-snake': 'Collect apples and steer around walls and your own tail as the pace picks up.',
  'memory-heist': 'Study each scene, then answer questions about what you saw.',
  'brick-breaker': 'Aim your rebounds and clear waves of armored bricks.',
  'blitz-chess': 'Think fast and play chess with three minutes per side.',
  'connect-4': 'Drop pieces and connect four before your opponent does.',
  checkers: 'Plan your jumps and captures on a classic checkers board.',
  lexiduel: 'Solve a five-letter word puzzle in a three-minute duel.',
  'spot-the-difference': 'Find five changes in each illustrated scene before time runs out.',
}

function publicGamePath(gameId: string): string {
  return `/games/${encodeURIComponent(gameId)}/competitions`
}

export const INDEXABLE_PATHS = [
  ...Object.keys(PUBLIC_COPY),
  ...GAME_MANIFESTS.map(({ id }) => publicGamePath(id)),
]
export const PUBLIC_SEO_PATHS = [...INDEXABLE_PATHS, ...Object.keys(SANDBOX_COPY)]

const PRIVATE_COPY: Record<PrivateView, PageCopy> = {
  admin: { heading: 'Command Center', description: 'Derasarium account administration.' },
  login: { heading: 'Log In', description: 'Sign in to your Derasarium account.' },
  signup: { heading: 'Create Account', description: 'Create an account to play on Derasarium.' },
  'verify-email': { heading: 'Verify Your Email', description: 'Verify the email address for your Derasarium account.' },
  'reset-password': { heading: 'Reset Password', description: 'Reset your Derasarium account password.' },
  profile: { heading: 'Player Profile', description: 'View your Derasarium player stats and account details.' },
  partner: { heading: 'Partner Portal', description: 'Sign in to the Derasarium Partner Portal.' },
  wallet: { heading: 'Coins Balance', description: 'View your virtual Coins balance and activity.' },
  friends: { heading: 'Friends and Challenges', description: 'Manage your friends and send match invites.' },
  history: { heading: 'Competition History', description: 'Review your entries and match results.' },
  invite: { heading: 'Match Invite', description: 'Join a private 1v1 match on Derasarium.' },
  'private-tournament': { heading: 'Private Tournament Invite', description: 'Join a private Coins tournament on Derasarium.' },
}

function noindexMetadata(heading: string, description: string): RouteSeoMetadata {
  return {
    heading,
    title: `${heading} | Derasarium`,
    description,
    canonicalUrl: null,
    ogUrl: HOME_URL,
    robots: 'noindex, nofollow',
    image: DEFAULT_IMAGE,
  }
}

const NOT_FOUND = noindexMetadata('Page Not Found', 'This Derasarium page could not be found.')

export const SPA_FALLBACK_METADATA: RouteSeoMetadata = {
  ...noindexMetadata('Derasarium', HOME_DESCRIPTION),
  title: 'Derasarium',
}

export function isProductionHost(hostname: string): boolean {
  return PRODUCTION_HOSTS.has(hostname.trim().toLowerCase())
}

export function resolvePublicSeoMetadata(path: string, hostname: string): RouteSeoMetadata {
  const game = GAME_MANIFESTS.find(({ id }) => publicGamePath(id) === path)
  const indexedCopy = (PUBLIC_COPY as Record<string, PageCopy>)[path]
  const sandboxCopy = (SANDBOX_COPY as Record<string, PageCopy>)[path]
  const copy = game ? {
    heading: game.title,
    description: `Play ${game.title} on Derasarium. ${GAME_DESCRIPTIONS[game.id] ?? game.tagline} Practice solo or challenge a friend.`,
  } : indexedCopy ?? sandboxCopy

  if (!copy) return NOT_FOUND

  const url = `${PRODUCTION_ORIGIN}${path}`
  return {
    ...copy,
    title: game
      ? `${copy.heading} Online | Derasarium`
      : path === '/' ? 'Derasarium | Browser Arcade and Skill Games' : `${copy.heading} | Derasarium`,
    canonicalUrl: url,
    ogUrl: url,
    robots: isProductionHost(hostname) && !sandboxCopy ? 'index, follow' : 'noindex, nofollow',
    image: game ? { path: `/covers/${game.thumbnail}.webp`, alt: `${game.title} game artwork` } : DEFAULT_IMAGE,
  }
}

export function resolveRouteSeoMetadata(
  view: SeoView,
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
): RouteSeoMetadata {
  if (view.startsWith('game-competitions:')) {
    return resolvePublicSeoMetadata(publicGamePath(view.slice('game-competitions:'.length)), hostname)
  }
  if (view.startsWith('policy:')) {
    return resolvePublicSeoMetadata(`/${view.slice('policy:'.length)}`, hostname)
  }
  if (view === 'home' || view === 'help' || view === 'faq') {
    return resolvePublicSeoMetadata(view === 'home' ? '/' : `/${view}`, hostname)
  }
  if (view.startsWith('game:')) {
    return noindexMetadata('Live Match', 'Play your Derasarium match.')
  }
  if (view.startsWith('private-tournament:')) {
    const { heading, description } = PRIVATE_COPY['private-tournament']
    return noindexMetadata(heading, description)
  }
  const copy = (PRIVATE_COPY as Record<string, PageCopy>)[view]
  return copy ? noindexMetadata(copy.heading, copy.description) : NOT_FOUND
}

export function getRouteMetaTags(meta: RouteSeoMetadata) {
  const imageUrl = `${PRODUCTION_ORIGIN}${meta.image.path}`
  return [
    ['name', 'description', meta.description],
    ['name', 'robots', meta.robots],
    ['property', 'og:title', meta.title],
    ['property', 'og:description', meta.description],
    ['property', 'og:url', meta.ogUrl],
    ['property', 'og:image', imageUrl],
    ['property', 'og:image:alt', meta.image.alt],
    ['property', 'og:image:width', meta.image.width?.toString()],
    ['property', 'og:image:height', meta.image.height?.toString()],
    ['name', 'twitter:title', meta.title],
    ['name', 'twitter:description', meta.description],
    ['name', 'twitter:image', imageUrl],
    ['name', 'twitter:image:alt', meta.image.alt],
  ] as const
}

export function applyRouteSeoMetadata(
  meta: RouteSeoMetadata,
  doc: Document = document,
): void {
  doc.title = meta.title

  for (const [attrName, attrValue, content] of getRouteMetaTags(meta)) {
    const existing = doc.querySelector(`meta[${attrName}="${attrValue}"]`)
    if (content === undefined) {
      existing?.remove()
      continue
    }
    const element = existing ?? doc.head.appendChild(doc.createElement('meta'))
    element.setAttribute(attrName, attrValue)
    element.setAttribute('content', content)
  }

  const existingCanonical = doc.querySelector('link[rel="canonical"]')
  if (meta.canonicalUrl === null) {
    existingCanonical?.remove()
    return
  }
  const canonical = existingCanonical ?? doc.head.appendChild(doc.createElement('link'))
  canonical.setAttribute('rel', 'canonical')
  canonical.setAttribute('href', meta.canonicalUrl)
}
