# Derasarium Design System

Source of truth: `packages/client/src/styles/tokens.css` and `packages/client/index.html`.
All public client surfaces inherit these tokens (imported after `@derasarium/theme/theme.css`).

## 1. Brand & Tone
- **Aesthetic:** Dark-mode competitive arcade arena (obsidian canvas, crisp slate surfaces, emerald primary actions, gold currency/trophy highlights, zero purple/pink).
- **Copy:** Direct, concise, English-only (`lang="en"`, `packages/client/src/locales/en.json`). No hype language, no marketing fluff, no em-dash bloat, and no decorative clutter.
- **Clarity first:** Keep match controls, scores, balances, and legal/sandbox notices legible at a glance (WCAG AA/AAA contrast on dark surfaces).

Use the faceted emerald D with its gold lower stroke on obsidian. The master paths live in `packages/client/src/components/brand-mark.json`. Render them through `BrandLockup` or `BrandMarkIcon`. Run `node scripts/generate-brand-assets.mjs` to rebuild the favicon, install icons and sharing card. Keep the wordmark in title case and use the existing rivals artwork on the card.

The English variable fonts ship with the client through `styles/identity.css`. Keep their licenses in `public/font-licenses.txt`. Use the shared line icons for actions, gold for Coins and trophies, and emerald for primary actions and focus. On mobile, Games and How it works share the navigation disclosure. Account actions remain under the avatar.

## 2. Color & Surface Tokens (`packages/client/src/styles/tokens.css`)

### Surfaces & Borders (`color-scheme: dark`)
| Token | Value | Role |
|---|---|---|
| `--color-bg` | `#070a10` | Page canvas & game shell backdrop (`theme-color`) |
| `--color-bg-subtle` | `#0b1019` | Secondary canvas regions |
| `--color-surface` | `#0e1420` | Cards, panels, modals |
| `--color-surface-raised` | `#151d2e` | Elevated controls, active pills, dropdowns |
| `--color-surface-hover` | `#1b263b` | Interactive surface hover state |
| `--color-surface-glass` | `rgba(7, 10, 16, 0.86)` | Translucent sticky navbar / overlay backdrop |
| `--color-border` | `#222d42` | Default card and input borders |
| `--color-border-strong` | `#334361` | Emphasized / active borders |
| `--color-border-subtle` | `rgba(255, 255, 255, 0.07)` | Hairline dividers |

### Accents, Semantics & Text
| Token | Value | Role |
|---|---|---|
| `--color-primary` / `-hover` / `-active` | `#10b981` / `#34d399` / `#059669` | Primary CTA, active brand mark, focus ring |
| `--color-primary-subtle` / `-border` | `rgba(16, 185, 129, 0.13)` / `0.36` | Subtle emerald tint and outline |
| `--color-on-accent` | `#04130d` | High-contrast text/icon on emerald fills |
| `--color-secondary` / `-hover` / `-active` | `#f59e0b` / `#fbbf24` / `#d97706` | COINS, trophies, tournament badges |
| `--color-secondary-subtle` / `-border` | `rgba(245, 158, 11, 0.13)` / `0.34` | Gold chip tint and outline |
| `--color-success` / `--color-danger` | `#22c55e` / `#ef4444` | Win/valid and loss/error/destructive states |
| `--color-warning` / `--color-info` | `#f59e0b` / `#38bdf8` | Caution notices and informational highlights |
| `--color-text` / `-secondary` / `-muted` | `#f3f6fc` / `#cbd5e1` / `#8b9bb4` | Primary, secondary, and muted text hierarchy |

### Game Genre Tag Tokens
`--category-runner: #22c55e`, `--category-racer: #38bdf8`, `--category-arena-shooter: #f43f5e`, `--category-falling-block: #fb923c`, `--category-physics-table: #14b8a6`, `--category-turn-based-board: #60a5fa`, `--category-reflex-timing: #a3e635`, `--category-word-trivia: #22d3ee`.

### Spacing, Radii, Elevation & Motion
- **Spacing (4px base):** `--space-1` (`0.25rem`) through `--space-10` (`4rem`).
- **Radii:** `--radius-xs: 6px`, `--radius-sm: 8px`, `--radius-md: 12px`, `--radius-lg: 16px`, `--radius-xl: 20px`, `--radius-full: 9999px`.
- **Elevation & focus:** `--shadow-sm`, `--shadow-elevate`, `--shadow-elevate-hover`, `--glow-primary`, `--focus-ring: 0 0 0 2px var(--color-bg), 0 0 0 4px var(--color-primary)`.
- **Layout:** `--container-max: 1280px`, `--container-narrow: 760px`, `--container-gutter: clamp(1rem, 3vw, 2rem)`, `--navbar-height: 64px`, plus `--safe-top/right/bottom/left` env insets.
- **Motion:** `--ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1)`, `--ease-out-quart: cubic-bezier(0.25, 1, 0.5, 1)`, `--ease-in-quick: cubic-bezier(0.4, 0, 1, 1)`, `--transition-fast: 140ms cubic-bezier(0.16, 1, 0.3, 1)`, `--transition-normal: 220ms cubic-bezier(0.16, 1, 0.3, 1)`, `--transition-slow: 320ms cubic-bezier(0.16, 1, 0.3, 1)`.

## 3. Typography (`packages/client/index.html`)
Self-hosted variable fonts from Fontsource: `Space Grotesk` (`600, 700`), `Inter` (`400, 500, 600, 700`), `JetBrains Mono` (`500, 700`).

| Token | Font Stack | Role |
|---|---|---|
| `--font-display` | `'Space Grotesk', system-ui, ...` | Brand mark, `h1` to `h4` headings (`letter-spacing: -0.02em`) |
| `--font-sans` | `'Inter', system-ui, ...` | Body copy (`--font-size-base: 0.9375rem`, `line-height: 1.55`), buttons, labels |
| `--font-mono` | `'JetBrains Mono', ui-monospace, ...` | Match clocks, countdowns, scores, ranks, tabular numbers, wallet/COIN figures |

Type scale: `--font-size-xs` (`12px`), `sm` (`14px`), `base` (`15px`), `md` (`17px`), `lg` (`20px`), `xl` (`24px`), `2xl` (`30px`), `3xl` (`36px`), `4xl` (`44px`). Line heights: `--line-height-tight: 1.18`, `--line-height-normal: 1.55`.

## 4. Locked Layout & UX Rules
- **Navbar (`packages/client/src/components/Navbar.tsx`):** Minimal 64px top bar. Left side is strictly the `Derasarium` brand button (navigates to `/`, resets home filters, scrolls to top, `aria-label="Derasarium Home"`). Desktop navigation offers Games and How it works. Right side holds balance chips and auth/user menu controls. No `Home`, `Leaderboards`, `Friends`, or `Invites` header links, and no language switcher. Enforced by `scripts/repo-invariants-check.ts` and `scripts/i18n-check.ts`.
- **Player progress:** Keep the daily challenge compact above the library. Count finished solo and casual games by local calendar day, once per game. Weeks start Monday. Keep personal achievements browser-local, separate per player, with no effect on scores, balances, or ratings.
- **Arcade home:** Pair Play now and Challenge a friend on the illustrated hero. Offer a solo replay of the last game for returning players. Keep favorites and six recent games local to this browser and separate by account. Use one searchable library with category, duration, original WebP covers, SVG fallbacks and visible touch actions. Show only actual results within 24 hours and open Coins brackets with players and seats left.
- **Game Pre-Play Pages (`packages/client/src/pages/CompetitionsPage.tsx`):** Place Challenge a friend and Practice together before tournament choices. Show free public 1v1 search and real free waiting counts only after a player selects a casual game. Keep public queues off the homepage and navigation. Never switch a free search into a staked match. The per-game Top 10 `LeaderboardPanel` (`limit={10}`, `lockedGameId={gameId}`) sits directly below Tournaments without blocking play controls.
- **Post-Match PvP Final Reveal Hold (`MatchLoader.tsx`, `AuthorityCompetition.tsx`, `FinalRevealBanner.tsx`):** Never unmount a PvP board immediately when a completed match ends (`lexiduel`, `peakguess`, `blitz-chess`, `connect-4`, `checkers`). Freeze the board read-only for 3 seconds (`FINAL_REVEAL_HOLD_MS = 3000`) with the bottom non-blocking `FinalRevealBanner`, animated countdown bar, and click-only `"Continue"` button so players see the target word, Round 5 verified answer, or final board state before the result screen appears. Skip the hold on `CANCELLED` / `VOIDED` / `ABANDONED` or pre-play aborts.
- **Game Viewports:** Fixed `1280x720` virtual canvas (`VIRTUAL_VIEWPORT`) letterboxed via `object-fit: contain` inside `.ac-game-shell__stage`.

## 5. Do Not Do (Anti-Drift Guardrails)
- Never invent parallel color palettes, Tailwind/shadcn utility stacks, or inline hex values when a `tokens.css` CSS variable exists.
- Never introduce purple or pink accent colors.
- Never add a light-mode toggle (`color-scheme: dark` is locked).
- Never add decorative background gradients, nested cards inside cards, or marketing hero banners on app views (only the subtle top emerald radial tint on `body` in `tokens.css` is permitted).
- Never reintroduce a navbar language switcher, non-English locale files, or standalone top-level `Home`/`Leaderboards`/`Friends` navbar links.
- Always honor `@media (prefers-reduced-motion: reduce)` for transitions and animations.
