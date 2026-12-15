# Fugluck — Agent Standing Rules

## Source of Truth & Verification
- **Code is the source of truth.** Never assume an architectural claim from docs or memory — grep or read the actual source first, and fix stale docs when code disagrees.
- **Verify before reporting done.** Run `npm run typecheck`, `npm --workspace=@fugluck/client run lint`, and `npm run test:read-only` (or `npm test` with an explicit disposable local `TEST_DATABASE_URL` when touching DB/schema/settlement code). Report exact pass/fail counts for every check run — never write "tests pass" without counts.
- **Keep checks ahead of prose.** When adding a durable architectural constraint, encode it in TypeScript types, Oxlint, or `scripts/*-check.ts` rather than expanding this file (`scripts/repo-invariants-check.ts` enforces a size cap on `AGENTS.md`).

## Windows Environment Gotchas (This Machine)
- **Node PATH:** Node.js may not be on the default PowerShell `PATH` — prefix commands with `$env:Path = "C:\Program Files\nodejs;" + $env:Path` when needed.
- **Restarting servers:** Kill Windows-native Node processes via PowerShell (`Get-CimInstance Win32_Process` + `Stop-Process`), never git-bash `pkill` (silently leaves stale servers running). Confirm port ownership with `netstat`.
- **Confirm both servers before diagnosing UI bugs:** Run `netstat` and verify both the client (`5173`) and Express API (`4000`) are `LISTENING` before reporting missing UI features or auth failures.

## High-Risk Change Guardrails
- **Two permanent hard boundaries:**
  1. Never touch **production** infrastructure, production databases, or production Vercel/Render services — and never push `main` autonomously (Vercel `productionBranch` is `main`) — unless explicitly instructed.
  2. Never edit already-applied migration files, ban destructive/data-modifying migrations outright, and keep all `REAL_MONEY_*` switches `false` (never loosen commercial, staging/production isolation, or migration-identity guards).
- **Autonomous `/architect` delivery:** Local implementation (including additive-only sequential Drizzle migrations, wallet ledger/settlement logic, and matchmaking queues/invites), Git commits on `stage-1-4-matchmaking`, additive **staging** DB migrations (per `docs/DEPLOYMENT.md`), and pushes to `origin/stage-1-4-matchmaking` only proceed autonomously under `/architect` **only after** `fugluck-reviewer` independently verifies and returns **`APPROVE`**.

## Living Documentation
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Level 3 authority, dual-currency isolation, knockout rules, and security boundaries.
- [docs/ADDING_A_GAME.md](docs/ADDING_A_GAME.md) — Plugin contract checklist for registering or certifying a game.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — Vercel/Render deployment guards, environment variables, and migration checklist.
- [docs/LEGAL_REVIEW_REQUIRED.md](docs/LEGAL_REVIEW_REQUIRED.md) — Internal regulatory/legal pre-launch register (never render as public copy).
