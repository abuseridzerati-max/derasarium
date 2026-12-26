# Derasarium Command Center

## Entry and trust boundaries

| Deployment | Players and public links | Staff | API and Socket.IO |
| --- | --- | --- | --- |
| Staging | staging.derasarium.com | admin-staging.derasarium.com | api-staging.derasarium.com |
| Production target, separate authorization required | derasarium.com | admin.derasarium.com | api.derasarium.com |

Open the staff origin at /admin. Owner accounts land on Executive overview. Use Ctrl or Cmd + K to search by section or player, or enter a match or tournament identifier prefixed with `match:` or `cup:`. Internal record links keep the identifier in the URL. Never put a password, setup secret, private note or recovery code in a URL.

The staff host uses the existing Vercel application, Express API and database. Hosted player links redirect to the dedicated staff host. Vercel sets noindex on admin paths and staff hosts. The API rejects missing, player and cross-environment origins on staff routes. The player socket and staff support namespace check origins independently. Local development uses loopback. The environment label comes from the authenticated /api/admin/me response. Check the deployed SHA separately.

## Staff custody

1. Keep a stable, environment-specific 32-byte random hex ADMIN_MFA_SECRET in the server secret store. Retain the provider's protected recovery copy. Changing this key invalidates every authenticator and recovery code. A change requires a planned rotation with replacement enrollment and session revocation.
2. Deliver a different random 32-byte hex setup key privately to each verified staff member. ADMIN_ENROLLMENT_KEYS is a JSON object keyed by immutable user ID. An exact case-sensitive username prefixed with `username:` is accepted only before first enrollment. Never grant a role based on a username. The account must already have an eligible active role and a working password.
3. Enter the password on the staff origin, present the setup key, scan the QR code with a private authenticator and confirm a fresh code. Save all ten single-use recovery codes offline before acknowledging them. The server consumes the setup key atomically. Remove its mapping and local copy after verified sign-in. Never reuse a setup key across accounts.
4. Subsequent sign-in requires a password plus an authenticator or unused recovery code. Use a new code for the next prompt. Staff sessions last eight hours. Protected writes require a separate password and factor challenge with a five-minute session-bound proof. Revoke a lost session from Administration. Sign out other devices before replacing a lost authenticator. For replacement, independently verify the person, set a fresh ID-bound key, and use the replacement option at sign-in. Completed enrollment revokes previous staff sessions. Preserve the owner account and its offline recovery path.
5. The API stores consumed factors, login events and enrollment identifiers as protected audit records. It derives authenticators and recovery codes on the server and does not log their contents. These records are security state. Never prune them as telemetry. Sessions without enrollment evidence are rejected. The shared role matrix controls navigation, and the API checks the current role. Account changes cannot target peers or higher roles. Only an owner can promote an active lower account to owner.

## How to interpret the views

| Area | Evidence and limits |
| --- | --- |
| Overview and games | Choose 1–90 completed UTC days. The comparison is the preceding equal period with equivalent follow-up. Sample counts exclude immature D1, D7 and D30 cohorts. The game recommendation uses a minimum of 30 mature D7 players in each period and checks 95% Wilson intervals. It never changes the catalogue. |
| Exposure and queue | The client counts cards at least half visible on the homepage, and opens following visibility. Repeats count. GPC and DNT suppress events. Anonymous exposure cannot attribute a later signup or prove causality. Mean wait uses successful queue seats only. Both start with this deployment and reset per process. |
| Players and integrity | Inspect recent results, rating events, competitions, account audit and conversations. Most played is observed history. Private notes, reviews, decisions and appeals are staff audit records. An explicit warning creates a separate visible support message. Three disconnect losses in the bounded seven-day sample trigger human review only. |
| Tournaments and live operations | Compare one certified Coin gameplay version per game across seat capacities. Inspect recent rooms, slots, attempts and accounting. Only TEST GEL head-to-head instances have sandbox edit or recovery controls. Staff without wallet access can inspect bracket progress. Financial overviews, instance details, template controls and reconciliation require wallet access. Direct match voiding is blocked because only the authoritative runtime can safely finish a match and notify both players. Match investigation exposes terminal timestamps, result reasons and authority receipts. No live hidden information, seeds or raw input stream is returned. There is no full replay player. |
| Economy | The Coin ledger is separate from TEST GEL. Credits and debits include transfers and reserves, so do not treat them as net issuance or revenue. Use audited grants and compensating reversals for administrative Coin credits. Reversals reject insufficient balance, settlement entries and duplicate compensation. Maintenance requires elevated permissions, an unchanged signed preview and typed confirmation before bulk top-up. |
| Support and growth | Inbox assignment and response state are separate from private priority, linked records and draft replies. An inserted draft still needs an intentional send. Service timing samples the latest 1,000 cases created in 30 days. Existing signup, verification, play and partner attribution and commission views remain separate. |
| Infrastructure | Observe API p95 over the latest 256 requests per group, process CPU seconds, RSS, pool waiters, connected database size and connections. Set database, memory and latency warning thresholds independently of provider quotas. Reported headroom is relative to those thresholds. Missing measurements remain unavailable. |
| Administration | Review roles, session history, restricted maintenance and audit. Catalogue status changes document staff intent. Public eligibility, rules and availability still follow certification and a reviewed release. |

Bounded report caches combine concurrent requests. Intelligence caches 16 period keys for two minutes with a two-report concurrency limit and a three-second statement timeout. Ratings cache for ten minutes. Capacity, integrity and accounting summaries expire within one to five minutes. Live refresh stops on hidden pages. The journal reads the latest 40 events per subject, with current thresholds selected separately by type. Retain one authoritative result and use the existing input-log retention job. No new replay copies, historical monitoring database or schema migration are required.

The application lacks session boundary history, game-specific workload allocation and unit pricing. Provider billing, monthly transfer, service plan limits and detailed hosted SQL timing are unavailable to the application. Do not infer those figures from lifetime process counters, database size or match duration. Provider credentials must stay off the client.

## Cutover inventory and recovery

The staging owner confirmed authenticated access to Command Center on 2026-12-26. Check live mappings and revision receipts before any further removal.

- The Vercel staging branch serves staging.derasarium.com and admin-staging.derasarium.com. The old player, apex and www project bindings have been detached. Keep production offline until a separate release is authorized.
- The staging Render service tracks the staging branch with automatic deployments. Preserve the provider hostname targeted by api-staging.derasarium.com. The old custom API alias and both old staging DNS records still require verification and removal at their providers.
- The connected Cloudflare zone is derasarium.com. Use DNS-only routing for the staff staging host. Turnstile covers player hosts. Keep player analytics and challenge scripts off the staff host. Retain ownership, mail and verification records in the separate legacy zone.
- Account verification and recovery use application-owned links. Keep APP_URL, CLIENT_ORIGIN and ALLOWED_ORIGINS scoped to the player host, and VITE_API_URL scoped to the corresponding API. No application Supabase Auth or OAuth callback client was found. External provider redirect settings require access to their dashboards for confirmation. The Render connector exposes variable names only. Verify actual delivery using controlled staging accounts.
- The player application no longer depends on a retired branded origin. Applied SQL, blocked password examples and negative regression fixtures preserve historical identifiers. Short internal cookie and UI prefixes retain compatibility with existing users. Do not rename database identifiers or delete historical records.
- After the release, compare both deployment manifests and API health to the pushed commit. Verify staff noindex, exact-origin CORS, password plus authenticator, a recovery code and fresh action proof. Verify player sign-in, links, support and socket isolation. Only then remove redundant legacy staging aliases with rollback available. Do not detach a Render hostname still used as a DNS target.
- For an incident, stop cutover, retain both mappings and any enrolled security data, and inspect provider logs. Restrict staff access until a reviewed compatible deployment is available. Do not restore password-only access, overwrite a database, reissue consumed keys or enable commercial switches.

## Production decisions reserved for the owner

1. Authorize a separate production release and verify production database isolation, migration identity, secrets, staff roster, offline recovery and money-disabled startup.
2. Confirm the apex, www redirect and api.derasarium.com certificate and DNS. Bind admin.derasarium.com to the production branch and verify noindex, CSP, CORS, cookie and socket isolation.
3. Inspect production provider-specific Render hostnames and domain mappings, Vercel project integrations, Supabase Auth redirects, any external OAuth clients, sender domains, verification and recovery links, referrals, invitations, Turnstile, analytics and deployment webhooks. No production resources or databases were inspected directly for this release.
4. Review any future shared project rename and provider-generated alias cleanup separately. Preserve domain ownership and DNS needed for email and historical recovery.
