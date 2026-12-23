# ExpertsTeam full platform audit — 2026-12-23

**Repository:** `expertsteam802/ExpertsTeamWebsite`  
**Branch:** `main`  
**Audited revision:** `aee3bb120ea02bc4ee74b5332c4c1aaa31616b64`  
**Product boundary:** ExpertsTeam is the parent platform; DevStudio is one product within it.

## Executive result

The repository contains a substantial production application, not a prototype. The current source tree has 528 entries, 20 API route files, 85 library modules, 101 component files, and 190 Supabase migrations. DevStudio includes a multi-mode Agent, Kilo Gateway, InstaBox-backed Expert Agent terminal, browser WebContainer preview and terminal, editor/file tree, staged project-file persistence, GitHub sync, Supabase Management OAuth and database actions, project secrets, security scans, and several deployment integrations.

The audit does **not** justify calling the whole platform fully production-verified. The most important immediate blocker is the current GitHub Actions TypeScript check: tests, lint, production build, dependency audits, and CodeQL passed on the audited revision, but TypeScript failed. The CI job reports 13 annotations; the exact annotation text was not available through the connected GitHub read interface. Vercel's commit status is successful, but a live smoke test against the canonical domain and real connected customer accounts was not performed.

No application code or user data was changed during this audit. This document records findings and verification boundaries; it is not a penetration-test certificate.

## Verification snapshot

| Check | Result | Evidence / limitation |
|---|---|---|
| Bun lockfile synchronization | PASS | Latest CI run 51428686507 |
| npm dependency install | PASS | Latest CI run 51428686507 |
| Automated tests | PASS | Latest CI run 51428686507; 18 test files are listed in package.json |
| ESLint | PASS | Latest CI run 51428686507 |
| Production build | PASS | Latest CI run 51428686507 |
| TypeScript | **FAIL** | Latest CI run 51428686507; 13 check annotations, exact messages unavailable |
| npm production and full dependency audits | PASS | Latest CI run 51428686507 |
| Bun production and full dependency audits | PASS | Latest CI run 51428686507 |
| CodeQL | PASS | Run 51428686421 |
| Vercel commit status | PASS | Commit status for audited SHA; does not prove canonical-domain smoke tests |
| Live Supabase / OAuth / InstaBox / payment-provider journeys | NOT TESTED | Requires real connected accounts and production-side verification |
| Browser accessibility / mobile journey / visual regression | NOT TESTED | No browser session or end-to-end test runner was available |
| Production penetration test | NOT PERFORMED | Repository inspection only |

**CI workflow defect:** `.github/workflows/ci.yml` runs Prettier with `--write`. This mutates the runner checkout rather than enforcing a formatting check. Replace it with a true `prettier --check` gate after formatting the baseline.

## Findings by priority

### P0 — Resolve the failing TypeScript gate

The audited commit's workflow completed tests, lint, build and all four dependency-audit steps successfully, but failed at `npx tsc --noEmit`. Do not treat a successful Vercel status or successful build as a substitute for a clean type check. Retrieve the 13 annotations from the GitHub run, fix the actual errors, and require a new green CI run before declaring the revision clean.

### P1 — Supabase Agent write verification is prompt-enforced, not server-enforced

The Agent system prompt correctly requires a security audit first, exact attached-project scope, minimal migrations, and readback after writes. The server executor in `src/lib/plugin-center.functions.ts` checks the attached project and permission, validates a limited set of SQL patterns, executes the Management API query, and returns the result. It does not itself perform a post-write schema/data readback or persist a verification result. The model can follow the prompt, but the executor does not guarantee the verification step.

**Required:** implement a server-side write/verify workflow that records the target project, operation, result, follow-up readback, and verification status. A write must not be reported as verified merely because the provider accepted the SQL request.

### P1 — SQL write guard is not a complete SQL safety policy

The current SQL guard blocks table DDL through the generic `sql.write` action and requires approval for detected DELETE/TRUNCATE patterns. It does not constitute a complete parser or policy for all privileged SQL forms (for example, role/grant/function/procedure and other administrative statements). The action can submit a broad single SQL statement to the Supabase Management API.

**Required:** use a constrained migration/query model or a SQL parser and explicit allowlist; separately gate privileged operations and require approval for destructive or privilege-changing statements. Keep the attached-project check and least-privilege permission model.

### P1 — Supabase connection attachment is a multi-step, partially committed operation

`attachOwnSupabaseProject` saves the runtime Supabase connection, then upserts the project link, then writes six encrypted public runtime variables. These are separate writes. If a later step fails, earlier writes remain, and the user receives a partial-success error. This can leave the UI, project link and runtime environment out of sync.

**Required:** make the attach operation transactional through a server-side RPC where feasible, or add compensating cleanup and a repair/retry state. Add readback checks for all three persisted records before returning success.

### P1 — Dedicated project-secret key lifecycle is not enforced

`src/lib/project-secrets.server.ts` prefers `PROJECT_SECRET_ENCRYPTION_KEY` but falls back to the Supabase service-role/secret key. This preserves compatibility, but couples project-secret decryptability to platform database-key rotation. The docs call the dedicated key optional while the environment-variable UI describes it as a security requirement.

**Required:** establish whether production currently uses the dedicated key without exposing its value. Introduce versioned encryption metadata and a staged re-encryption/rotation process before making the dedicated key mandatory. Never rotate the underlying key blindly or existing encrypted values may become unreadable.

### P1 — Google Drive is removed from the visible Connections UI, not fully removed from the codebase

The Connections panel no longer offers Google Drive, but the repository still contains a Google Drive OAuth callback, Drive-backed platform-storage functions, upload cleanup paths, and a legacy project-file fallback in `src/lib/project-files.ts`. Existing projects may still have their only saved source in Drive.

**Required:** do not delete these paths blindly. Inventory Drive-backed objects and manifests, migrate and verify them in the replacement storage, then remove the OAuth callback and Drive code in a controlled migration. Until then, describe the UI removal accurately as removal from Connections, not complete backend removal.

### P1 — InstaBox deletion is implemented, but fallback cleanup is bounded

The Agent workspace attempts deletion on `pagehide` with a keepalive request and again on component cleanup. The disconnect endpoint authenticates the user and checks project/role access; the deletion service verifies machine ownership and waits for provider confirmation. This matches the intended immediate-disconnect behavior when the request reaches the server.

The fallback cron runs every 15 minutes. `cleanupExpiredInstaBoxTerminalSessions` selects at most five expired sessions per run, while the provider-side delete deadline is 24 hours. If many sessions accumulate or page-exit requests fail, cleanup throughput is limited to five machines per invocation. A browser crash, network loss, or missing page-exit JWT can bypass immediate cleanup until fallback expiry.

**Required:** keep direct deletion as the primary path; add metrics/alerts for deletion failures and backlog age, and verify the cron is active in production. Consider bounded pagination/batch processing that drains more than five expired sessions safely. Do not change the 24-hour provider deadline without checking InstaBox's one-shot deadline behavior.

### P1 — Supabase management is a useful first phase, not full platform management yet

Current Agent actions cover organization/project listing, schema read, security audit, SQL read/write, table create/alter/drop, and project deletion. The live scan checks Security Advisor SQL lints and database catalog RLS/policies; the dedicated scan reports partial results if one source fails. It is not a complete audit of Supabase Auth configuration, Storage buckets and object policies, Edge Functions, secrets, backups, extensions, network restrictions, or all project settings. The public-schema scan is also bounded to 500 tables.

**Required:** label current support as database/schema/security-advisor management. Add the remaining Supabase areas as separate scoped capabilities with read-only discovery first, explicit write permissions, audit logging, and readback. Do not advertise complete Supabase management yet.

### P2 — Google Drive/platform storage dependency needs an explicit end state

The current project-file loader prefers GitHub when linked, supports a transactional Supabase file store, and retains Drive fallback for legacy projects. This is a deliberate compatibility path but conflicts with a claim that all Drive dependencies have been eliminated. Storage migration must include binary assets and published/user uploads, not only source text.

### P2 — Admin bulk storage cleanup is intentionally destructive

The admin UI exposes a bulk action that deletes objects from every storage bucket except `site-assets`. The Edge Function independently validates the bearer session, checks the user's role (admin or creator), and requires the exact `DELETE_ALL_USER_GENERATED_FILES` confirmation string. This is not a dead button; it is a high-impact operational action.

**Required:** retain strong confirmation, add a dry-run object/bucket count, exportable deletion report, and preferably a second typed confirmation or time-limited approval. Make sure operators understand it removes user-generated files across buckets, not just temporary uploads.

### P2 — Upload quotas and abuse controls remain incomplete

The upload endpoint has streamed multipart byte limits, which protects against unbounded chunked bodies. Per-user rate limits, storage quotas, and abuse monitoring remain open items in the previous audit and were not verified as completed in this revision.

### P2 — External-provider deployment observability is fragmented

Native ExpertsTeam hosting has release history, rollback, build logs, analytics and uptime alerts. The UI correctly notes that the native uptime monitor does not cover external Vercel, Netlify and GitHub Pages deployments. External-provider unified history, provider-aware rollback, and post-deploy smoke checks remain gaps.

### P2 — End-to-end Agent verification loop is incomplete

Preview console errors, uncaught exceptions and unhandled promise rejections can reach the Problems panel, and a user can insert a diagnostic into the Agent terminal. There is not yet a verified automated browser journey loop that captures failed network requests, runs customer-defined critical flows, repairs within a bounded budget, re-runs tests, and produces a reproducible release verification report.

### P2 — Collaboration, background jobs and mobile workflows are not complete

Shared multi-user workspaces, resumable queued background tasks, explicit cancellation/progress events, and a full Expo/mobile simulator/build/publishing workflow were not verified. Treat these as roadmap capabilities rather than completed equivalents to Bolt, Lovable or Replit.

## Area-by-area status

| Area | Current assessment |
|---|---|
| Parent ExpertsTeam website, routes and navigation | Implemented; full browser/mobile accessibility audit not run |
| Canonical URL / SEO | Source configuration uses `https://expertsteam.us.ci`; sitemap and robots point to the canonical domain; no old `expertsteam.giize.com` match was found in repository code search |
| Authentication / authorization | Auth middleware and role-aware ownership RPCs exist; production role/RLS matrix not live-tested |
| Database / migrations | 190 Supabase migration files and Drizzle migrations exist; live schema drift and migration replay were not tested |
| DevStudio Agent | Multi-mode orchestration and plugin tools exist; full generated-project journeys not live-tested |
| InstaBox Agent terminal | Direct disconnect deletion, ownership metadata, token refresh coordination and cleanup cron exist; provider-side live deletion not tested |
| Browser WebContainer | Preview and separate persistent browser shell exist; framework startup and multi-port handling exist; real browser tests not run |
| TanStack Start | Supported in configuration and preview code; a real TanStack customer project regression was not run in this audit |
| Project source persistence | GitHub-first plus staged/atomic Supabase file persistence and legacy Drive recovery exist; concurrent multi-client production tests not run |
| GitHub | OAuth, repository sync/import and webhook signature logic exist; real OAuth and conflict/recovery journey not tested |
| Supabase | OAuth, project attachment, schema/SQL actions and read-only security scan exist; not full Auth/Storage/Functions management |
| Secrets | Encrypted project variables and public-key allowlist exist; dedicated key lifecycle and real sandbox exposure require further verification |
| Deployments | Native, Vercel, Netlify and GitHub Pages code exists; provider account workflows and public smoke tests not run |
| Payments / credits | Stripe signature verification and order checks; Flutterwave signature plus provider-side transaction verification; live settlement and idempotency tests not run |
| Admin | 15-tab control room and operational actions exist; every control was not exercised in a browser |
| Security scanning | Source checks, dependency advisory scans, Supabase Security Advisor/RLS checks and CodeQL exist; not a penetration test or full Security Center |
| Performance / accessibility | No Lighthouse, Web Vitals, keyboard/screen-reader or mobile device run performed |
| Monitoring / recovery | Some native hosting and InstaBox cleanup/health paths exist; cross-provider observability and recovery drills remain |

## Recommended execution order

1. Fix the current TypeScript failure and make CI formatting a real check.
2. Complete server-enforced Supabase write/readback verification and tighten SQL permissions.
3. Make Supabase project attachment recoverable/atomic.
4. Confirm dedicated secret-key configuration and plan safe key rotation.
5. Verify InstaBox disconnect deletion and improve cleanup backlog monitoring/throughput.
6. Decide and execute a safe Google Drive data migration before removing remaining backend code.
7. Add automated browser journeys for project create → Agent edit → save/readback → preview → tests → deploy → public smoke test → rollback.
8. Expand Supabase management beyond SQL/schema, then external deployment history and security center.
9. Complete RLS/migration review against the live platform database, payment-provider reconciliation tests, accessibility/performance testing, and recovery drills.

## Explicit audit limitations

This audit read repository source, migrations, configuration, documentation, test declarations, and GitHub CI/security status. It did not access secret values, production database contents, customer OAuth tokens, InstaBox machines, payment accounts, Vercel environment variables, or user files. A local clone/build could not be run because this execution environment had no network access. No live browser session or production penetration test was available. Findings marked present/implemented are source-level findings unless the verification table explicitly records a passing CI check.
