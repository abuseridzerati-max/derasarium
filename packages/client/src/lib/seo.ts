import { getGameManifest } from '@derasarium/shared'

export const PRODUCTION_ORIGIN = 'https://derasarium.com'

export const PRODUCTION_HOSTS: ReadonlySet<string> = new Set([
  'derasarium.com',
  'www.derasarium.com',
])

export type RobotsDirective = 'index, follow' | 'noindex, nofollow'

export type SeoView =
  | 'home'
  | 'help'
  | 'faq'
  | 'history'
  | 'profile'
  | 'partner'
  | 'friends'
  | 'wallet'
  | 'login'
  | 'signup'
  | 'admin'
  | 'verify-email'
  | 'reset-password'
  | 'invite'
  | 'private-tournament'
  | `private-tournament:${string}`
  | 'not-found'
  | `game:${string}`
  | `game-competitions:${string}`
  | `policy:${string}`

export type RouteSeoMetadata = {
  title: string
  description: string
  canonicalUrl: string | null
  ogUrl: string
  robots: RobotsDirective
}

type KnownPolicySlug =
  | 'about'
  | 'how-it-works'
  | 'competition-model'
  | 'entry-fees-prizes'
  | 'games-and-skill'
  | 'coins'
  | 'test-gel'
  | 'sandbox-notice'
  | 'terms'
  | 'privacy'
  | 'rules'
  | 'fair-play'
  | 'contact'
  | 'legal'

const POLICY_SEO_METADATA = {
  about: {
    title: 'About Derasarium | Derasarium',
    description:
      'Overview of Derasarium, a browser-based competitive skill-gaming platform with solo practice, casual play, and platform-defined competitions.',
  },
  'how-it-works': {
    title: 'How Derasarium Works | Derasarium',
    description:
      'How practice, casual 1v1 play, friend challenges, and structured server-authoritative competitions work on Derasarium.',
  },
  'competition-model': {
    title: 'Competition Model | Derasarium',
    description:
      'How Derasarium defines competition formats, participant capacities, entry fees, predetermined prizes, and immutable competition instances.',
  },
  'entry-fees-prizes': {
    title: 'Entry Fees and Predetermined Prizes | Derasarium',
    description:
      'How Derasarium publishes competition entry fees and predetermined prize schedules transparently prior to entry.',
  },
  'games-and-skill': {
    title: 'Games and Skill Certification | Derasarium',
    description:
      'Details on skill-based gameplay, server-authoritative scoring, deterministic seeded engines, and game certification on Derasarium.',
  },
  coins: {
    title: 'Coins — Free Virtual Points | Derasarium',
    description:
      'How free virtual Coins work on Derasarium for casual matches and knockout tournaments, with zero real-world monetary value.',
  },
  'test-gel': {
    title: 'TEST / Sandbox GEL Notice | Derasarium',
    description:
      'Information about simulated TEST / SANDBOX GEL values used solely for staging competition demonstrations with zero real-world value.',
  },
  'sandbox-notice': {
    title: 'Sandbox & Test Money Notice | Derasarium',
    description:
      'Clarification that simulated sandbox values on review builds have no cash value and no real-money payment rails are active.',
  },
  terms: {
    title: 'Terms of Service | Derasarium',
    description:
      'Draft Terms of Service covering account access, skill gameplay, competition rules, virtual Coins, and fair-play conduct on Derasarium.',
  },
  privacy: {
    title: 'Privacy Policy | Derasarium',
    description:
      'Draft Privacy Policy framework describing account, gameplay, security, and session data handling on Derasarium.',
  },
  rules: {
    title: 'General Competition Rules | Derasarium',
    description:
      'Standard rules for Derasarium platform-defined competitions, including eligibility, scoring authority, ties, forfeits, and disconnects.',
  },
  'fair-play': {
    title: 'Fair Competition & Server Authority | Derasarium',
    description:
      'How Derasarium server-authoritative game verification and anti-cheat rules protect fair competition.',
  },
  contact: {
    title: 'Contact & Operator Information | Derasarium',
    description:
      'Contact status, technical support reporting guidelines, and operator publication details for Derasarium.',
  },
  legal: {
    title: 'Legal & Policy Index | Derasarium',
    description:
      'Index of Derasarium product information pages, competition rules, and policy review drafts.',
  },
} satisfies Record<KnownPolicySlug, { title: string; description: string }>

const HOME_OG_URL = `${PRODUCTION_ORIGIN}/`

function buildNoindexMetadata(title: string, description: string): RouteSeoMetadata {
  return {
    title,
    description,
    canonicalUrl: null,
    ogUrl: HOME_OG_URL,
    robots: 'noindex, nofollow',
  }
}

const NOT_FOUND_METADATA: RouteSeoMetadata = buildNoindexMetadata(
  'Page Not Found (404) | Derasarium',
  'The requested page could not be found on Derasarium.',
)

export function isProductionHost(hostname: string): boolean {
  return PRODUCTION_HOSTS.has(hostname.trim().toLowerCase())
}

function isKnownPolicySlug(slug: string): slug is KnownPolicySlug {
  return Object.prototype.hasOwnProperty.call(POLICY_SEO_METADATA, slug)
}

export function resolveRouteSeoMetadata(
  view: SeoView,
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
): RouteSeoMetadata {
  const publicRobots: RobotsDirective = isProductionHost(hostname)
    ? 'index, follow'
    : 'noindex, nofollow'

  if (view.startsWith('game-competitions:')) {
    const gameId = view.slice('game-competitions:'.length)
    const manifest = getGameManifest(gameId)
    if (!manifest) {
      return NOT_FOUND_METADATA
    }
    const url = `${PRODUCTION_ORIGIN}/games/${encodeURIComponent(gameId)}/competitions`
    return {
      title: `${manifest.title} — Tournaments & 1v1 | Derasarium`,
      description: `Play ${manifest.title} on Derasarium — ${manifest.tagline}. Solo practice, 1v1 matches, and Coins knockout tournaments.`,
      canonicalUrl: url,
      ogUrl: url,
      robots: publicRobots,
    }
  }

  if (view.startsWith('policy:')) {
    const slug = view.slice('policy:'.length)
    if (!isKnownPolicySlug(slug)) {
      return NOT_FOUND_METADATA
    }
    const policyMeta = POLICY_SEO_METADATA[slug]
    const url = `${PRODUCTION_ORIGIN}/${slug}`
    return {
      title: policyMeta.title,
      description: policyMeta.description,
      canonicalUrl: url,
      ogUrl: url,
      robots: publicRobots,
    }
  }

  if (view.startsWith('game:')) {
    return buildNoindexMetadata(
      'Live Match | Derasarium',
      'Active competitive match session on Derasarium.',
    )
  }

  if (view === 'private-tournament' || view.startsWith('private-tournament:')) {
    return buildNoindexMetadata(
      'Private Tournament Invite | Derasarium',
      'Join an invite-only private Coins knockout tournament on Derasarium.',
    )
  }

  switch (view) {
    case 'home':
      return {
        title: 'Derasarium — Competitive Browser Arcade & Skill Tournaments',
        description:
          'Play 12 server-verified browser skill games on Derasarium. Practice solo, challenge friends, or enter free Coins 1v1 matches and knockout tournaments.',
        canonicalUrl: HOME_OG_URL,
        ogUrl: HOME_OG_URL,
        robots: publicRobots,
      }
    case 'help':
      return {
        title: 'Help Center & Player Guide | Derasarium',
        description:
          'Learn how Derasarium works: solo practice, 1v1 matchmaking, friend challenges, free virtual Coins, knockout tournament rules, and fair-play verification.',
        canonicalUrl: `${PRODUCTION_ORIGIN}/help`,
        ogUrl: `${PRODUCTION_ORIGIN}/help`,
        robots: publicRobots,
      }
    case 'faq':
      return {
        title: 'Frequently Asked Questions | Derasarium',
        description:
          'Answers to 42 common questions about Derasarium skill games, free virtual Coins, 1v1 matches, knockout brackets, account setup, and fair play.',
        canonicalUrl: `${PRODUCTION_ORIGIN}/faq`,
        ogUrl: `${PRODUCTION_ORIGIN}/faq`,
        robots: publicRobots,
      }
    case 'admin':
      return buildNoindexMetadata(
        'Admin Console | Derasarium',
        'Derasarium operator administration console.',
      )
    case 'login':
      return buildNoindexMetadata(
        'Log In | Derasarium',
        'Sign in to your Derasarium account to join 1v1 matches and Coins knockout tournaments.',
      )
    case 'signup':
      return buildNoindexMetadata(
        'Create Account | Derasarium',
        'Create a free Derasarium account to receive 1,000 starter Coins and compete in skill tournaments.',
      )
    case 'verify-email':
      return buildNoindexMetadata(
        'Verify Account | Derasarium',
        'Email verification for your Derasarium account.',
      )
    case 'reset-password':
      return buildNoindexMetadata(
        'Reset Password | Derasarium',
        'Reset the password for your Derasarium account.',
      )
    case 'profile':
      return buildNoindexMetadata(
        'Player Profile | Derasarium',
        'View your Derasarium player stats, personal bests, and account details.',
      )
    case 'partner':
      return buildNoindexMetadata(
        'Partner Portal | Derasarium',
        'Derasarium partner referral analytics, anonymized player activity, and monthly Net-10 commission statements.',
      )
    case 'wallet':
      return buildNoindexMetadata(
        'Wallet & Coins Ledger | Derasarium',
        'View your virtual Coins balance, monthly top-up schedule, and transaction history on Derasarium.',
      )
    case 'friends':
      return buildNoindexMetadata(
        'Friends & Challenges | Derasarium',
        'Manage your Derasarium friends list and send 1v1 match invites.',
      )
    case 'history':
      return buildNoindexMetadata(
        'Competition History | Derasarium',
        'Review your active entries and completed match results on Derasarium.',
      )
    case 'invite':
      return buildNoindexMetadata(
        'Match Invite | Derasarium',
        'Join a private 1v1 skill game invite on Derasarium.',
      )
    case 'not-found':
    default:
      return NOT_FOUND_METADATA
  }
}

function upsertMetaTag(
  doc: Document,
  attrName: 'name' | 'property',
  attrValue: string,
  content: string,
): void {
  let el = doc.querySelector(`meta[${attrName}="${attrValue}"]`)
  if (!el) {
    el = doc.createElement('meta')
    el.setAttribute(attrName, attrValue)
    doc.head?.appendChild(el)
  }
  el.setAttribute('content', content)
}

export function applyRouteSeoMetadata(
  meta: RouteSeoMetadata,
  doc: Document = document,
): void {
  doc.title = meta.title

  upsertMetaTag(doc, 'name', 'description', meta.description)
  upsertMetaTag(doc, 'name', 'robots', meta.robots)
  upsertMetaTag(doc, 'property', 'og:title', meta.title)
  upsertMetaTag(doc, 'property', 'og:description', meta.description)
  upsertMetaTag(doc, 'property', 'og:url', meta.ogUrl)
  upsertMetaTag(doc, 'name', 'twitter:title', meta.title)
  upsertMetaTag(doc, 'name', 'twitter:description', meta.description)

  const existingCanonical = doc.querySelector('link[rel="canonical"]')
  if (meta.canonicalUrl !== null) {
    if (existingCanonical) {
      existingCanonical.setAttribute('href', meta.canonicalUrl)
    } else {
      const link = doc.createElement('link')
      link.setAttribute('rel', 'canonical')
      link.setAttribute('href', meta.canonicalUrl)
      doc.head?.appendChild(link)
    }
  } else if (existingCanonical) {
    existingCanonical.remove()
  }
}
