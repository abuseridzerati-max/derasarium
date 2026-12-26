# Adding a New Game to Derasarium

Derasarium uses a standardized **Game Plugin Contract** across `@derasarium/shared`, `@derasarium/client`, and `@derasarium/server` so new games can be registered in minutes without editing scattered `switch (gameId)` statements or hardcoded game lists.

---

## Architecture Overview

| Layer | Contract | Registry |
| --- | --- | --- |
| **Shared** | `GameManifest` (`packages/shared/src/games/contract.ts`) | `GAME_MANIFESTS` (`packages/shared/src/games/registry.ts`) |
| **Client** | `ClientGamePlugin` (`packages/client/src/games/contract.ts`) | `CLIENT_GAME_PLUGINS` (`packages/client/src/games/registry.ts`) |
| **Server** *(certified only)* | `ServerGamePlugin` (`packages/server/src/games/contract.ts`) | `SERVER_GAME_PLUGINS` (`packages/server/src/games/registry.ts`) |

Adding a game to `GAME_MANIFESTS` automatically propagates to:
- `GAME_REGISTRY` and `@derasarium/games` (`gameRegistry`)
- `GAME_COMPETITION_CERTIFICATIONS` and `GAME_COMPETITION_ELIGIBILITY_REGISTRY`
- Home lobby catalog, genre filter pills, `LaunchModal`, and `NotFoundPage`
- Server matchmaking queue game-ID validation (`packages/server/src/matchmaking/queue.ts`)
- Competitions page filters and tournament catalogs (when `certified: true`)

---

## Track A: Adding a Practice & Casual Game (3 Steps)

### Step 1 — Implement the Game Module & Add Its Manifest
1. Create `games/<game-id>/` implementing `GameModule` (`packages/shared/src/gameModule.ts`) at the canonical `1280x720` `VIRTUAL_VIEWPORT`.
2. Export `./<game-id>` (and `./<game-id>/engine` if canvas-based) in `games/package.json` under `"exports"`.
3. Append a `GameManifest` entry (`packages/shared/src/games/contract.ts`) to `GAME_MANIFESTS` in `packages/shared/src/games/registry.ts`.

### Step 2 — Register the Client Plugin & Artwork
1. Add the entry to `CLIENT_GAME_PLUGINS` in `packages/client/src/games/registry.ts` using `defineModulePlugin(...)` (or a direct `ClientGamePlugin` with `loadComponent` for React-native games — see `packages/client/src/games/contract.ts`).
2. Use the manifest thumbnail key for the WebP cover, thumbnail and fallback SVG in `packages/client/public/covers/`. `GameArtwork.tsx` reads the manifest directly.

### Step 3 — Add UI Copy Keys & Verify
1. If introducing a new genre, add `home.filters.<genre>` in `packages/client/src/locales/en.json` (plus a badge color in `packages/theme`).
2. Add game copy under your `i18nKeyPrefix` in `packages/client/src/locales/en.json` (`scripts/i18n-check.ts` enforces English-only integrity).
3. If your game has a canvas `engine.ts`, register it in `scripts/game-module-lifecycle-check.ts`, `scripts/canvas-render-check.ts`, and `scripts/determinism-check.ts` (`scripts/repo-invariants-check.ts` enforces coverage).
4. Verify with `npm run typecheck`, `npm --workspace=@derasarium/client run lint`, and `npm run test:read-only`.

---

## Track B: Promoting a Game to Tournament Certified (+2 Steps)

Only games with a deterministic, fixed-timestep (`60Hz`) server-authoritative engine are eligible for Coins Knockout Tournaments and Level 3 competitions.

### Step 1 — Implement & Register `ServerGamePlugin`
1. Export your deterministic engine from `games/package.json` (`./<game-id>/engine`).
2. Add an authority version constant in `packages/shared/src/authority.ts`.
3. Update the manifest in `packages/shared/src/games/registry.ts` (`certified: true`, `modes` including `"tournament"`, `authorityVersion`, `certificationScope: "LEVEL_3_CERTIFIED"`).
4. Implement `ServerGamePlugin<TState>` (`packages/server/src/games/contract.ts`) and register it in `SERVER_GAME_PLUGINS` (`packages/server/src/games/registry.ts`).

### Step 2 — Verify Certification & Startup Invariants
- `assertServerGamePluginsValid()` (`packages/server/src/config/startup.ts`) checks plugin/authority parity on boot.
- `scripts/game-plugin-contract-check.ts` validates client/server registry parity and exercises server lifecycle hooks deterministically.
- Run `npm run typecheck`, `npm --workspace=@derasarium/client run lint`, and `npm run test:read-only`.
