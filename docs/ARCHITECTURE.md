# Derasarium — Architecture

> Code is the source of truth. This document describes the currently built architecture verified in `packages/` and `games/`.

---

## 1. Level 3 Live Server Authority

For competition-certified games, gameplay is **not** validated by trusting browser-reported scores or end-of-run replay uploads:

- **Client role:** Renders authoritative server snapshots on a letterboxed canonical `1280×720` canvas (`VIRTUAL_VIEWPORT` in `@derasarium/shared`) and emits permitted control intents.
- **Server role (`packages/server/src/competitions/authorityRuntime.ts`):** Owns the 60 FPS fixed-timestep simulation, deterministic seed, collision detection, scoring, controller reconnect ownership, admission RTT/jitter checks, and terminal settlement handoff.
- **Failure safety:** If infrastructure or lease uncertainty prevents a safe authoritative outcome, the runtime voids the match and releases/refunds entries rather than inventing a winner.
- **Casual play** runs separately from TEST GEL and prize competitions. Prism Drop practice runs locally. Casual and friend Prism Drop duels run on the server with a shared seed, readiness deadline, synchronized 120-second clock and server-computed scores. They ignore client score submissions. Only the locked rival board, display name, score, line count and finish status cross seats. Casual v2 and practice reward three-corner T twist clears. Certified v1 templates retain their existing points table. Other legacy arcade modules may submit casual scores.

---

## 2. Game Catalog & Certification Status

The **13** games in `GAME_MANIFESTS` (`packages/shared/src/games/registry.ts`) include 12 Level 3 certified tournament games and Competitive Sudoku for practice and casual head-to-head play.

Competitive Sudoku uses the existing duel transport. The server generates a private puzzle, waits for both players and sends identical 6×6 clues on the first active frame. Each seat receives its own confirmed entries and only the rival’s aggregate progress. Pencil marks stay on the device. An incorrect commit adds five seconds. The server keeps the race open until the other player can no longer tie or win on adjusted time, or the five-minute clock expires. Two incomplete grids or equal adjusted times draw. A solved grid ranks above any unfinished grid. The stored score is a fixed offset minus the adjusted milliseconds so higher still wins. See `packages/server/src/matchmaking/sudokuDuel.ts` and `games/competitive-sudoku/rules.ts`.

- **Single source of truth:** `packages/shared/src/games/registry.ts` (`GAME_MANIFESTS`), paired with `packages/client/src/games/registry.ts` (`CLIENT_GAME_PLUGINS`) and `packages/server/src/games/registry.ts` (`SERVER_GAME_PLUGINS`).
- **Automated parity:** `scripts/game-plugin-contract-check.ts`, `scripts/game-module-lifecycle-check.ts`, `scripts/canvas-render-check.ts`, and `scripts/determinism-check.ts` enforce manifest, viewport, rendering, and server-plugin contract parity for every game.

---

## 3. Dual-Currency Isolation

Derasarium maintains **strict schema, accounting, and UI separation** between its two currencies. No conversion path exists between them.

### A. COINS (Free Non-Monetary Virtual Points)
- **Ledger:** Append-only `ledger_entries` (`currency = 'COINS'`), serialized per user via PostgreSQL advisory lock (`lockWalletUsers`) and non-negative balance triggers.
- **Signup grant:** `1,000 COINS` on registration (`SIGNUP_COIN_GRANT = 1000`).
- **Monthly allowance reset (`Asia/Tbilisi`, UTC+4):** On the first request of each Tbilisi calendar month (`00:00` on the 1st), users with `< 1,000 COINS` are topped up to exactly `1,000 COINS`; users with `>= 1,000 COINS` are left untouched.
- **Administrative Coin allowances** use an idempotent top-up to 1,000 Coins for balances below that amount. Single-account changes require `WALLET_GRANT_COINS`. Platform-wide changes additionally require `ADMIN_MANAGE_ADMINS`, confirmation, and a signed five-minute impact preview bound to the actor and session. The server verifies the affected balances under lock. Reversals compensate eligible administrative Coin credits only.
- **Casual 1v1 matchmaking:** `0%` platform rake (`COINS_RAKE_PERCENT = 0`); guests are restricted to `stake = 0` (Free Play).

### B. TEST / SANDBOX GEL (Simulated Zero-Value Currency)
- **Ledger:** Isolated double-entry `sandbox_ledger_entries`, `sandbox_entry_reservations`, and `sandbox_settlements` tables (`currency = 'GEL'`, integer tetri minor units).
- **UI visibility:** Gated behind admin/operator roles (`OWNER`, `SUPER_ADMIN`, `ADMIN`, `MODERATOR`, `SUPPORT`) or explicit `VITE_SHOW_SANDBOX_GEL=true` (`packages/client/src/lib/sandboxVisibility.ts`). Regular signed-in players and guests see only the clean Coins experience.
- **Real-money hard disable:** `REAL_MONEY_ENABLED`, `REAL_MONEY_DEPOSITS_ENABLED`, `REAL_MONEY_WITHDRAWALS_ENABLED`, and `REAL_MONEY_COMPETITIONS_ENABLED` are enforced `false` across startup validation, health checks, and routes.

---

## 4. Knockout Tournament Rules

All certified games share the server-authoritative single-elimination knockout engine (`packages/server/src/competitions/tournamentService.ts` & `packages/server/src/competitions/tournamentRules.ts`):

- **Coins Knockout Tournaments (`currency = 'COINS'`):**
  - **Brackets:** 2, 4, 8, and 16-player `STANDARD` knockout formats (`100 Coins` entry, `0%` rake, `100%` of pot to champion: `200 / 400 / 800 / 1,600 Coins`), plus **player-created private Coins brackets** (`0–10,000` whole Coins entry, `0%` rake, 128-bit invite-only links `/tournaments/invite/:code`, 30-minute auto-refund expiry, stored in `private_tournaments` bound 1-to-1 to `tmpl_coin_priv_*`).
  - **No promotionals:** DB-level `CHECK` constraints (`0015_coin_tournaments.sql`) forbid `PROMO`/`GIFT` products and qualification cycles for `COINS`.
  - **Accounting:** Isolated `CoinTournamentAccountingAdapter` (`coin_tournament_reservations`, `coin_tournament_settlements`, `ledger_entries`); single upfront entry capture, Final-only settlement, zero spillover into GEL tables.
- **TEST GEL Knockout Tournaments (`currency = 'GEL'`):**
  - **Brackets:** 2, 4, 8, and 16-player `STANDARD` (90/10 frozen terms) plus scheduled `PROMO` (Wednesday) and `GIFT` (Sunday) qualification tracks on `Asia/Tbilisi` cycles with a 5-minute pre-start cutoff.
  - **Integrity:** One entry capture per tournament, no BYEs, deterministic server seeding, idempotent Final-only settlement, and persisted attempt recovery across server restarts.

---

## 5. Database Migrations & Security Boundaries

- **Migration chain (`packages/server/drizzle/`):** 24 sequential migrations (`0000_early_marrow` through `0023_partner_referrals_and_commissions`), verified at server startup via exact SHA-256 hash comparison (`enforceMigrationIdentity()`).
- **Partner Referral Attribution & Monthly Net-10 Commissions (`0023_partner_referrals_and_commissions.sql`):** Dedicated `partner` role (zero admin permissions) mapped 1:1 to `partner_profiles` (`?ref=<slug>` and uppercase `<CODE>`). Players attach permanently at signup or once within 24h (`users.referred_by_partner_id` protected by an immutability + anti-self-referral trigger). Paid GEL tournament settlements (`tournamentService.ts` `FINALIZING -> SETTLED` tx) idempotently accrue 5% (`500` bps) on settled entry fees funded by deposited cash or reinvested wallet winnings (excluding `COINS`, free `GIFT`, `PROMO_BONUS`, and canceled/voided tournaments) using advisory lock namespace `2094927187` and unique `(tournament_id, player_user_id)` rows in `partner_commission_ledger`, rolled up into `partner_monthly_statements` (`ACCRUING` → Days 1–10 `PENDING_AUDIT` hold → `READY_FOR_PAYOUT` → `PAID`). Partners access strictly self-scoped, zero-PII `/api/partner/*` endpoints (masked handles only); admins manage reps, review non-blocking >5 H2H 30d alerts, void chargebacked entries, and record payouts via `/api/admin/partners/*` with immutable `admin_audit_logs`.
- **First-Party Per-Game Funnel Analytics (`product_events`, `0022_product_analytics_events.sql`):** Server-authoritative, non-blocking, PII-free event log (`signup`, `otp_verified`, `first_match_completed`, `match_completed`, `rematch_completed`, `return_activity`) deduplicated via a partial unique `dedupe_key` index and queried through indexed SQL CTEs in `packages/server/src/analytics/analyticsService.ts`. Exposed strictly to `ADMIN`+ roles (`ANALYTICS_VIEW`) via `GET /api/admin/analytics` and the Growth & Partners view. Game Intelligence compares complete UTC periods with mature cohorts and equal follow-up. The March 1 rule is historical.
- **Per-Game Glicko-1 Rating System:** Independent Chess.com-style ratings per registered game (`player_game_ratings` and append-only `player_rating_events`, `0021_player_game_ratings.sql`, default `1200`, RD `350 → 45` with inactivity decay, provisional `<10` games or `RD >= 110`, 7 tiers `Bronze`–`Grandmaster`). Computed exclusively server-side inside terminal match (`CASUAL_PVP`) and knockout bracket (`TOURNAMENT`, `1.25x` weighted) transactions using sorted PostgreSQL advisory locks (`2094927186`) and `(match_id, user_id)` uniqueness for idempotency; guest, friend-invite, and voided/aborted matches are strictly unrated.
- **Match History Storage & Retention:** `GET /api/matches/history` and `GET /api/competitions/mine` use strict cursor pagination (`limit` 1..50, default 20) backed by composite keyset indexes (`0020_match_history_indexes.sql`), batched competition queries, and summary-only projections (never serializing legacy `input_log_p1/p2` JSONB blobs). Permanent match summaries and wallet/settlement ledgers are retained indefinitely, while an idempotent PgBouncer-safe retention job (`packages/server/src/matchmaking/historyRetention.ts`) clears nullable `input_log_p1/p2` payloads 30 days after match completion (skipping active matches and players with open risk/fair-play disputes).
- **Auth & Sessions:** HttpOnly/SameSite `ac_session` cookies, durable logout/password-change revocation (`0014_security_boundaries.sql`), short-lived purpose-scoped competition socket tickets, and strict Origin/CORS + proxy-aware rate limiting (`TRUST_PROXY=render` in hosted ingress).
- **[Derasarium Command Center](COMMAND_CENTER.md)** uses the dedicated staff origin, a separate host-only API session, mandatory TOTP or single-use recovery proof, short-lived reauthentication and server-side role checks. Enrollment and consumption records are private audit entries. Security records are excluded from general audit reads. Staff decisions, including game lifecycle and support priority, are recorded independently of authoritative gameplay, player messages and settlement.
