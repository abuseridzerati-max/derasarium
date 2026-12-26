# Archived evaluation criteria

Historical only. Command Center now uses selected periods. The deadline and freeze below no longer apply. See [Command Center](COMMAND_CENTER.md).

# Derasarium Pre-Launch Decision Rule — March 1, 2027

- **Committed Date:** December 16, 2026
- **Experiment Window:** January 10, 2027 → March 1, 2027 (7 full weeks)
- **Source of Truth:** `/admin` → **Analytics** tab (`GET /api/admin/analytics`, backed by `packages/server/src/analytics/analyticsService.ts` and `packages/server/drizzle/0022_product_analytics_events.sql`)

---

## 1. Locked March 1, 2027 Pass Bar

On **March 1, 2027**, we evaluate the **best-performing game** across our 12 certified games (`packages/shared/src/games/registry.ts`) using first-party `product_events` data collected during the experiment window.

To **PASS**, the top-performing game must beat **all three** thresholds simultaneously (strictly above each threshold):

| Metric | Pass Bar (Strictly Above) | Mature Cohort Rule |
| --- | --- | --- |
| **D1 Retention** | **> 25%** | Returned in `[24h, 48h)` after anchor; denominator includes only users with anchor age `>= 48h` |
| **D7 Retention** | **> 10%** | Returned in **Days 7–13** (`[168h, 336h)`) after anchor; denominator includes only users with anchor age `>= 14d` |
| **Rematch Rate** | **> 35%** | User-level `rematchUsers / activeMatchUsers * 100` (bounded `0..100%`, whale-resistant) |

Exact equality (`25.0%`, `10.0%`, or `35.0%`) is a **MISS**. Immature cohorts (`0` mature users) render as `—` and evaluate as `IN_PROGRESS`, never fabricated as `0%` or `100%`.

---

## 2. Exact Metric & Cohort Definitions

Both cohort views are tracked side-by-side in `packages/shared/src/analytics.ts` and `/admin` → **Analytics**:

1. **First-Game Cohort (`first_game` — default decision-rule view):**
   - Users are attributed to a game `G` by their `first_match_completed` game (or their `signup` game attribution if they have not yet completed a match).
   - Anchor timestamp: `first_match_completed.created_at` (falling back to `signup.created_at` when no match has been completed yet).
   - Return activity: any `match_completed` or `return_activity` event in the D1 (`[24h, 48h)`) or D7 (`[168h, 336h)`) window after the anchor.
2. **Per-Game Active Cohort (`per_game_active`):**
   - Users are anchored at their earliest `match_completed` event in game `G`.
   - Return activity: any subsequent `match_completed` event in game `G` during the D1 (`[24h, 48h)`) or D7 (`[168h, 336h)`) window after that anchor.
3. **Funnel & Depth Metrics:**
   - **OTP Verification %:** `otpVerifiedUsers / totalSignups * 100` (or `attributedSignups` per game).
   - **First-Match Conversion %:** `firstMatchUsers / totalSignups * 100` (or `firstGameUsers` per game).
   - **Rematch Rate %:** `rematchUsers / activeMatchUsers * 100` (distinct players who completed at least one rematch divided by distinct players who completed at least one match).
   - **Matches / User / Week:** `(completedMatches / activeMatchUsers) / (spanDays / 7)`.

---

## 3. Pre-Committed Actions (No Moving Goalposts)

### Action if MET (Pass on >= 1 Game by March 1, 2027)
- **Double down and scale the winning game(s):** concentrate matchmaking liquidity, tournament schedules, creator/friend distribution, and gameplay polish on the proven winner(s) rather than spreading effort evenly across underperforming titles.

### Action if MISSED (Zero Games Beat All Three Thresholds by March 1, 2027)
- **Cut weak games / narrow the catalog or pivot the core loop immediately.**
- **Zero rationalization:** we will not extend the deadline, lower the `25% / 10% / 35%` thresholds, cherry-pick single-day spikes, or blame sample noise to keep an unretentive loop alive.

---

## 4. Hard Experiment Constraints (Jan 10 → March 1, 2027)

1. **Catalog Freeze:** **Zero new games** may be added between **January 10, 2027** and **March 1, 2027**. The catalog stays locked at the 12 certified games in `GAME_MANIFESTS` (`packages/shared/src/games/registry.ts`).
2. **Real Money Hard-Disabled:** Every `REAL_MONEY_*` environment switch (`REAL_MONEY_ENABLED`, `REAL_MONEY_DEPOSITS_ENABLED`, `REAL_MONEY_WITHDRAWALS_ENABLED`, `REAL_MONEY_COMPETITIONS_ENABLED`) remains strictly `false` throughout Tier 3.
3. **No Fake Liquidity:** Zero disguised/fake human bots or synthetic analytics events.
4. **Monday Weekly Review Cadence:** Every Monday morning during the experiment window, open `/admin` → **Analytics**, select the active range (`Last 7 days`, `Last 30 days`, or `Since Launch`), click **Copy Monday Review Markdown**, and log the snapshot for trend review without altering the March 1 bar.
