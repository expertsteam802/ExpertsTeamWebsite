# ExpertsTeam Platform Security Audit

**Review date:** 2026-12-19  
**Repository:** `expertsteam802/ExpertsTeamWebsite`  
**Production data project:** `btphazswhmkkuuyulqpt`  
**Review type:** source review, database/RLS review, deployed Edge Function review, CI review, and attacker-oriented threat modeling.

## Executive summary

ExpertsTeam already has several meaningful security controls: database RLS is enabled on every public/storage table reviewed; user-role checks bind the requested user ID to `auth.uid()`; plugin credentials are stored through server-side Vault RPCs; project environment values are encrypted with AES-256-GCM; and the published-app viewer uses a sandboxed iframe without `allow-same-origin`.

The review also found high-priority gaps that should be closed before treating DevStudio as a production-grade multi-tenant app platform:

1. **Untrusted customer HTML can be served from shared origins.** The published-file and shared-media routes now receive a restrictive CSP sandbox in this branch; the live `published-app` Edge Function is at version 7 with CSP sandboxing. However, the `published-apps` Storage bucket remains public and contains 184 objects, including 20 HTML and 70 JavaScript objects. Raw Storage URLs bypass the function's CSP.
2. **Published-project row and column permissions are too broad for authenticated users.** The live `agent_projects` SELECT policy allows any authenticated user to read all columns of published rows, including `files`, `messages`, repository metadata, and workspace settings. Anonymous users have no base-table SELECT grant, which also makes the current public `/apps/:slug` metadata query fail for logged-out visitors.
3. **Credit enforcement is not a reservation.** The coding-agent and chat paths check a balance, perform the paid model call, and deduct credits afterward. Parallel requests can pass the same pre-check before any debit occurs, creating avoidable model-cost exposure.
4. **Migration history is materially out of sync.** A comparison found 179 local SQL migration files versus 158 remote migration records; 78 same-named migrations have different version IDs, 28 are local-only, 7 are remote-only, and 3 local version IDs are duplicated. Do not run a blanket `supabase db push` until this is reconciled.
5. **Public profile reads expose more than profile presentation data.** The public SELECT policy on `profiles` permits all columns, including AI credits, storage quota, subscription state, plan, and entitlement expiry.

This branch prepares narrow public project and profile views, owner/admin-only base-table access, private published-app Storage, active-release authorization in both published-app proxies, and safer cleanup policies. The database migration is not yet applied to production.

This was not an external penetration test. No unauthorized account, production project, or customer data was attacked. Findings below are based on the code and database state inspected during this review.

## Findings and remediation status

### P1 — Published HTML origin isolation

**Evidence:** `src/routes/api.published-app.$userId.$projectId.$releaseId.$.ts` and `src/routes/api.platform-media.$id.ts` return customer-controlled HTML/SVG-capable content from the ExpertsTeam application origin. The normal `/apps/:slug` viewer embeds the content in an iframe with `sandbox="allow-scripts allow-forms allow-popups allow-downloads"` and intentionally omits `allow-same-origin`. However, a visitor can also navigate directly to the underlying published-file URL. The previous response policy only set `frame-ancestors *`, which does not sandbox a top-level document.

**Impact:** A malicious published app could run JavaScript with the platform origin's browser privileges when opened directly, potentially reaching same-origin storage or authenticated application endpoints.

**Remediation in progress:**
- Added `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors *` to direct published-file and shared-media responses.
- Added a regression test that forbids `allow-same-origin` and top-level navigation privileges.
- Tracked the deployed Edge Function source in `supabase/functions/published-app/index.ts`.
- Deployed the same CSP sandbox to the live `published-app` Edge Function (version 7).

**Remaining:** The application routes and Edge Function authorization changes still require this branch to pass CI and deploy. The live `published-apps` bucket is still public: the database contains 184 objects, including 20 HTML and 70 JavaScript objects, and those raw Storage URLs bypass the Edge Function CSP. There are currently zero published projects and zero deployment records. This branch adds a migration to make the bucket private, restrict Storage reads/deletes to owners, and serve only current production releases through the sandboxed proxy. That migration has not yet been applied to production. Verify all raw Storage URLs are blocked and the proxy works before enabling customer publishing. CSP sandbox is defense in depth, not a substitute for origin separation.

### P1 — Raw public Storage URLs bypass the document sandbox

**Evidence:** The live `published-apps` bucket is configured as public. The normal viewer sandboxes HTML in an iframe, but legacy deployment URLs can resolve directly to the raw Supabase Storage public URL. That bypasses the application route and the Edge Function response headers.

**Impact:** Customer-controlled HTML can execute on the shared Supabase project origin. This is a cross-tenant origin-isolation risk even though it is not the ExpertsTeam website origin.

**Remediation in this branch:** Make `published-apps` private; remove public read; add owner-only read/delete policies for both legacy and prefixed release paths; route legacy URLs through the Edge Function; and require a current production deployment plus a published project before the function serves any object. The API proxy also checks the active release. The migration is not yet applied to production. There were zero published projects and zero deployment records at review time, making this the right time to complete the migration before customer releases accumulate.

### P1 — Published-project metadata grant must be column-safe

**Evidence:** `agent_projects` has a SELECT policy for `anon,authenticated` with `published = true`, but the live `anon` role has no table SELECT privilege. Authenticated users do have table SELECT, so any signed-in user can read every column of every published project, including `files`, `messages`, repository metadata, and workspace settings. The `/apps/:slug` page queries `name,deployment_url` through the public client, but logged-out visitors cannot use that query because the `anon` role lacks the table grant. The table also stores `files`, `messages`, `github_repo`, `repository_url`, `workspace_settings`, and other private workspace state.

**Impact:** The public metadata route can fail for logged-out visitors, while signed-in users can read private columns of every published project. A careless fix that grants `SELECT` to `anon` would extend that exposure to everyone, including private conversation history and source snapshots.

**Remediation in this branch:** Create `public_agent_projects` as a security-barrier view with only slug, name, description, framework, publication status, deployment URL, thumbnail, and timestamps; move `/apps/:slug` to that view; revoke anonymous base-table access; and restrict base-table rows to the owner and platform creator/admin. The migration is not yet applied to production. Test both anon and authenticated roles.

**Current data check:** There were zero published rows and zero deployment records in the live database at review time, so no current published-row data exposure was observed.

### P1 — Atomic AI credit reservation

**Evidence:** `runCodingAgent` in `src/lib/agent.functions.ts` reads `profiles.ai_credits`, runs the model, and calls `consume_ai_credits` afterward. `src/routes/api.ai.chat.ts` follows the same check → model call → debit sequence.

**Impact:** Multiple concurrent requests can all pass the initial balance check and start paid model work before the first debit commits. A user may receive more generations than their balance should permit, while the platform absorbs the provider cost.

**Required fix:** Implement an atomic reservation/debit operation before the provider call, keyed by a unique request ID. Commit the reservation on success and release/refund it on failure or cancellation. Add per-user and per-IP concurrency limits, request-size limits, and provider-cost budgets. Do not implement this as a client-side balance check.

### P1 — Supabase migration-history drift

**Evidence:** Comparing the repository's `supabase/migrations` filenames with the live Supabase migration history found:
- 179 local files vs 158 remote records
- 78 same-named migrations with different version IDs
- 28 local-only migration names
- 7 remote-only migration names
- 3 duplicated local version IDs

**Impact:** Future migration pushes can attempt to replay already-applied SQL, skip changes, or fail due to duplicate versions. This is a release-integrity and data-availability risk.

**Required fix:** Produce an explicit local/remote migration reconciliation map. Preserve the exact SQL that was applied to production. Rename only unapplied local migrations after review, restore missing remote migration files where possible, and verify the result with `supabase migration list` / `supabase db push --dry-run` against a disposable branch. Do not reset production or use `--include-all` as a shortcut.

### P2 — Public profile property overexposure

**Evidence:** The live `profiles` table has a SELECT policy for `public` with `USING (true)`. The table includes presentation fields and account/usage fields such as `ai_credits`, `storage_quota_bytes`, `bonus_bytes`, `is_subscribed`, `ai_subscribed`, `ai_plan`, and `ai_subscription_expires_at`.

**Impact:** Anonymous visitors can query account and entitlement metadata for all profiles, not just public profile details.

**Remediation in this branch:** Create `public_profiles` with only ID, username, display name, avatar, bio, and creation time; move community and messaging profile lookups to that view; revoke anonymous base-table SELECT; and restrict base-table SELECT to the row owner and platform creator/admin. The migration is not yet applied to production. A user's own account/credit reads and creator/admin management remain on the protected base table.

### P2 — Missing automated security gates in CI

**Evidence:** The original CI had no dedicated CodeQL or dependency-audit workflow and used `prettier --write`. This branch adds CodeQL for JavaScript/TypeScript and GitHub Actions, Gitleaks history scanning, scheduled `npm audit`, Dependabot for npm and Actions, pinned Actions SHAs, and `prettier --check` for new security artifacts. GitHub repository settings for secret scanning/push protection were not accessible through this review and remain unverified.

**Additional finding — lockfile drift (remediated in this branch):** Switching CI to `npm ci` exposed a pre-existing `package-lock.json` mismatch: npm reported dozens of transitive packages missing from the lockfile (including OpenTelemetry packages, gRPC, and other dependencies). The lockfile has now been regenerated from the current `package.json`, and both CI and the security audit workflow are back on `npm ci`. The latest checks must pass before this is considered closed.

**Impact:** Before these changes, known dependency CVEs and source-level security bugs had no dedicated automated gate. The stale lockfile also makes clean, deterministic installs fail and allows dependency resolution to vary between builds.

**Required fix:** Confirm the refreshed lockfile passes clean `npm ci` in CI. Keep `prettier --check`, triage all high/critical audit findings, and enable GitHub secret scanning/push protection in repository settings.

### P2 — Public catalog and settings tables exposed internal columns (remediated in this branch)

**Evidence:** The public `files` table policy allowed every visitor to select all columns, including per-file `payout_account`. The public `site_settings` policy exposed the full `site_branding_settings` JSON, including internal `terminalSettings` and `builderLimits`, and the `ad_settings` column.

**Impact:** Public clients could enumerate private payout details and internal platform configuration by querying the base tables directly, even though the normal UI only needed a smaller projection.

**Remediation in this branch:** Public catalog pages now use `public_files`, which omits per-file payout accounts. Public pages use `public_site_settings`, which allowlists branding/copy/navigation keys and only the explicitly public contact/payment fields already displayed in the UI. Full base-table reads are restricted to the file owner or platform owner roles. The admin page now uses a separate RLS-protected full-settings query.

### P2 — Anonymous form inserts could spoof workflow fields and spam the database (remediated in this branch)

**Evidence:** The public `software_requests` INSERT policy only checked `user_id`, so a caller could supply internal `status` or `admin_note` values and arbitrarily large text. Contact-message inserts had field-length checks but no server-side submission rate limit and did not force `read_at` to remain null.

**Impact:** Anonymous users could forge request workflow state, create oversized records, mark messages as already read, and repeatedly consume database/storage capacity.

**Remediation in this branch:** BEFORE INSERT triggers now overwrite user IDs and server-managed timestamps, force software requests to `pending` with no admin note, and keep contact messages unread. RLS checks enforce bounded field lengths and valid initial state. A database-side IP-keyed rate limiter caps each public form at five submissions per ten minutes.

### P2 — Public file links needed a database-level scheme allowlist (remediated in this branch)

**Evidence:** Public file cards open `files.source_url` in a new window. The upload and edit forms validate HTTPS, but direct authenticated database writes could bypass those client checks.

**Impact:** A malicious owner could store a script or data URL that the public download UI would attempt to navigate to.

**Remediation in this branch:** Add database constraints allowing only HTTPS source/thumbnail URLs, and validate the source URL again immediately before opening it. Public file cards now read from a view that omits the per-file payout account.

### P2 — Project secrets were previously inherited by the coding CLI (remediated in this branch)

**Evidence:** The live implementation loaded private project variables and passed them to the Daytona terminal bridge, whose coding CLI inherited the environment. The preview and terminal already use separate sandbox names, so this was not a cross-project escape, but it exposed each owner's own project secrets to prompt-injected CLI commands. The terminal sync also previously included sensitive file paths.

**Impact:** A malicious repository instruction could ask the coding agent to print or transmit a project's private Supabase/API credentials. System-prompt rules are not a security boundary.

**Remediation in this branch:** The terminal startup no longer loads private or public environment values; the terminal bridge receives only its own control variables. Sensitive paths (including `.env`, credential files, private keys, and package registry auth files) are excluded from CLI text and binary sync. The separate preview runtime still receives the project's runtime environment. This closes the direct CLI environment/file exposure path; a future secret-scanning gate should also detect secrets accidentally hardcoded into ordinary source files.

### P2 — Staging password verification performs synchronous scrypt before throttling

**Evidence:** `getStagingDeployment` in `src/lib/deployment.functions.ts` performs `scryptSync` on the request path before the database verification function applies its per-IP/per-project password throttle.

**Impact:** Repeated unauthenticated requests can consume Node.js event-loop CPU before the database lockout is reached.

**Required fix:** Apply a cheap distributed pre-auth rate limit before password hashing and use asynchronous `scrypt` with bounded concurrency. Preserve constant-time comparison and the existing generic failure response.

### P2 — Auth leaked-password protection is disabled

**Evidence:** Supabase Auth security configuration reports leaked-password protection disabled.

**Impact:** Users can choose passwords known to appear in breach corpora.

**Required fix:** Enable leaked-password protection in Supabase Auth settings and test signup/password-change UX. This is a dashboard-level configuration change, not a source-code fix.

### P2 — Web Push delivery endpoint parses unauthenticated bodies before authorization

**Evidence:** The live `web-push-delivery` Edge Function has `verify_jwt=false` because it accepts a database webhook secret. The original handler parsed arbitrary JSON before checking the webhook secret or a user JWT, compared the shared secret with ordinary string equality, and did not cap request-body size.

**Impact:** Unauthenticated callers could force body parsing and memory use before rejection. A leaked webhook secret also allowed oversized notification payloads and protocol-relative notification URLs.

**Remediation in this branch:** Authenticate the webhook secret before reading the body, compare it without an early-exit string comparison, stream-limit request bodies to 16 KB, validate the target user UUID and notification lengths, and reject protocol-relative/backslash URLs. The deployed Edge Function remains on its old version until this PR's updated source is deployed.

### P2 — Encryption key fallback creates rotation coupling

**Evidence:** `src/lib/project-secrets.server.ts` falls back from `PROJECT_SECRET_ENCRYPTION_KEY` to the Supabase service-role/secret key. Documentation describes this as an optional override.

**Impact:** Rotating the Supabase service key can make existing encrypted project variables undecryptable. It also couples control-plane API credentials to application data encryption.

**Required fix:** Require a dedicated 32-byte encryption key, add a key-version field, and support controlled re-encryption/rotation before removing the fallback. Never rotate the current fallback key without a migration plan.

## Positive controls verified

- Every table in the reviewed `public` and `storage` schemas had RLS enabled; no RLS-disabled table was found.
- `has_role(_user_id, _role)` rejects calls where `auth.uid()` is null or differs from the supplied user ID.
- Only `record_public_project_event` is executable by `anon`; its fixed empty search path and per-IP/per-project rate limits were verified. Other callable `SECURITY DEFINER` functions are authenticated-only. Nine existing functions/triggers used `search_path=public` or `public, pg_temp`; no untrusted role can `CREATE` in `public`, and this branch moves those functions plus the public video-view RPC to an empty search path because their object references are schema-qualified. The video-view trigger also overwrites client-supplied viewer identity with a per-IP/per-day key and enforces one view per video per day.
- The inspected administrator review RPC checks the caller against `user_roles` inside the SECURITY DEFINER function.
- The reviewed service-role offerwall processing RPC rejects callers whose JWT role is not `service_role`.
- Plugin OAuth/token storage is server-side; secret lookup RPCs are not executable by `anon` or `authenticated`.
- Project environment values use AES-256-GCM storage; only an explicit public Supabase-key allowlist is returned to browser builds.
- The existing published-app proxy validates IDs and path segments and reads indexed objects; this branch adds active-release authorization and private-bucket enforcement. The live raw bucket is not yet private.
- The `/apps/:slug` iframe omits `allow-same-origin`.
- GitHub webhook signature verification uses HMAC-SHA256 and constant-time comparison.
- The TURN credential Edge Function has JWT verification enabled.
- The inspected staging-password server RPC is executable only by `service_role` and has database-side throttling.
- Supabase performance and health checks returned no findings at the time of review. The security checks did report leaked-password protection disabled and a public analytics SECURITY DEFINER function; the latter is rate-limited and only updates aggregate daily analytics in the inspected definition.

## Competitive product direction

Public product/security material from Bolt, Lovable, and Replit points to a common bar: security must be built into the generation and publishing lifecycle, not left as a checklist for users.

- **Bolt:** secure generation defaults, RLS-aware code generation, an in-product security agent, and browser-level project execution isolation.
- **Lovable:** automatic pre-publish scans for database/RLS and authorization gaps, code security review, dependency auditing, and scheduled scans.
- **Replit:** pre-deployment SAST/SCA, per-project isolation, secret proxying, audit visibility, and ongoing vulnerability monitoring.

ExpertsTeam should build a **DevStudio Security Gate** with four stages:

1. **Before generation:** verified environment manifest, secret redaction, dependency policy, and prompt-injection boundaries for untrusted repository content.
2. **During development:** project-scoped secret broker, per-project sandbox/network boundaries, dependency/CVE checks, and audit events for agent/CLI actions.
3. **Before publish:** block critical/high findings by default; scan secrets, dependency CVEs, unsafe HTML, auth/RLS gaps, exposed admin routes, SSRF, unsafe redirects, and missing server-side authorization. Show evidence and a one-click reviewed fix.
4. **After publish:** scheduled dependency rescans, deployment health monitoring, security event history, rollback, and a responsible vulnerability-reporting channel.

Do not advertise SOC 2, ISO certification, 24/7 security operations, or independent penetration testing until those controls and attestations actually exist.

## Competitor references

- Bolt Security & Trust: https://bolt.new/platform/security
- Bolt security audit release notes: https://support.bolt.new/release-notes
- Lovable automatic pre-publish and scheduled scans: https://lovable.dev/blog/how-lovable-protects-your-apps-automatically
- Lovable Security view update (December 8, 2026): https://lovable.dev/en/blog/redesigned-security-view
- Lovable security scanner architecture: https://lovable.dev/blog/a-founders-guide-to-lovable-security
- Replit secure-by-default platform: https://replit.com/security
- Replit Project Security Center: https://docs.replit.com/features/security/project-security-center
- Replit Security Agent: https://replit.com/blog/meet-replit-security-agent

## External security baselines

- OWASP ASVS 5.0: https://owasp.org/www-project-application-security-verification-standard/
- OWASP Top 10:2025: https://owasp.org/Top10/2025/
- OWASP Top 10 for LLM Applications: https://owasp.org/projects/top-10-for-large-language-model-applications
- OWASP API Security Top 10: https://owasp.org/API-Security/
- NIST SSDF SP 800-218: https://csrc.nist.gov/pubs/sp/800/218/final
- GitHub CodeQL: https://docs.github.com/en/code-security/code-scanning/introduction-to-code-scanning/about-code-scanning-with-codeql
- GitHub secret scanning and push protection: https://docs.github.com/en/code-security/secret-scanning/introduction/about-secret-scanning
- Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security

---
**Status note:** This audit is a source/database configuration review, not a certification or a substitute for an independent penetration test. Production changes are identified individually; do not batch risky schema or migration-history changes into an unreviewed deployment.
