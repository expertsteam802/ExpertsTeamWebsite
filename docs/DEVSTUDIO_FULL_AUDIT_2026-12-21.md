# DevStudio platform audit and implementation roadmap

**Audit date:** 2026-12-21  
**Repository:** `expertsteam802/ExpertsTeamWebsite`  
**Branch:** `main`  
**Product:** ExpertsTeam DevStudio

> **Historical snapshot:** This audit predates the current terminal runtime. Its Daytona CLI-session references are superseded: Expert Agent now uses a disposable InstaBox machine, while the separate Terminal tab uses a browser-based WebContainer shell. Follow the current `AGENTS.md` and implementation for runtime behavior.

## Executive assessment

DevStudio already has a substantial coding-workspace foundation: a multi-round agent, planning/chat/build modes, Kilo Gateway, Daytona CLI sessions, browser WebContainer previews, framework detection, code editing, project-file persistence, GitHub sync/import, Supabase connections, deployment integrations, encrypted project environment variables, project checkpoints, and creator-level workspace access.

The main weakness is not a lack of a code editor. It is the gap between those individual capabilities and a verified, secure, end-to-end build-and-ship system. The next quality bar is: **plan → edit → run → inspect the real browser → test critical flows → scan security → repair → review diff → publish → smoke-test → monitor → rollback**.

This audit combines repository inspection, GitHub Actions results, and public competitor documentation. It is not a penetration test, a live production database audit, or proof that every integration works against live customer accounts.

## Competitor benchmark

### Bolt.new

Bolt's public support documentation describes a wider product than its original open-source demo. Its current product combines:
- Browser-based WebContainers and a choice of agents.
- GitHub, Figma, Google Stitch, Expo, Stripe and MCP integrations.
- Bolt Cloud databases, authentication, server functions, file storage, secrets, hosting, custom domains and analytics.
- Project sharing and multiplayer collaboration.
- A security agent and generation-time security guardrails.

Public references:
- https://support.bolt.new/get-started/intro-bolt
- https://bolt.new/platform/security
- https://bolt.new/get-started

The public `stackblitz/bolt.new` repository is useful for learning the WebContainer workbench, but it is not the full hosted Bolt Cloud product. The community `stackblitz-labs/bolt.diy` fork is a separate reference, not Bolt's complete production backend.

### Lovable

Lovable's current documentation describes:
- Git synchronization and a full-stack app workflow.
- TanStack Start for newer projects, with older React/Vite projects continuing to work.
- Automatic checks for database/RLS security, public MCP tools and vulnerable dependencies.
- Advanced code/security review, project security maps and workspace-level security reporting.
- A publishing gate that surfaces security findings before release.

Lovable's OJ project is especially relevant to DevStudio's preview architecture. Lovable describes OJ as a Rust-native developer server that supports existing Vite configuration and plugins, TanStack Start, hot reload, and batching rapid agent file edits. It is a preview engine, not the entire Lovable application.

Public references:
- https://docs.lovable.dev/features/security
- https://docs.lovable.dev/features/publish
- https://docs.lovable.dev/introduction/faq
- https://lovable.dev/blog/faster-previews-oj
- https://lovable.dev/blog/building-apps-using-tanstack-start

### Replit

Replit's public Agent documentation describes:
- Browser-based app testing and automatic repair.
- Checkpoints and rollback during Agent work.
- Multi-artifact projects (web apps, mobile apps, slides, videos and visualizations).
- Design Canvas, visual editing, connectors and background tasks.
- A Security Center with dependency scans, code/security scans and Auto-Protect patch preparation.
- Separate development and production database environments.
- Deployment options, custom domains and published-app analytics.

Public references:
- https://docs.replit.com/features/agent/overview
- https://docs.replit.com/features/security/project-security-center
- https://docs.replit.com/features/editor/preview
- https://docs.replit.com/features/data-and-storage/development-and-production
- https://docs.replit.com/features/publishing/custom-domains

Replit Agent's complete implementation is not available as a public source repository; its public documentation is the appropriate comparison source.

## DevStudio capability inventory

| Area | Repository evidence | Assessment |
|---|---|---|
| Agent workflow | Planner, chat and build modes; multi-round architect/implementer/reviewer loop; plugin actions; runtime repair helper | Present; end-to-end verification still needs strengthening |
| CLI | Daytona-backed Kilo/OpenCode/Aider sessions, WebSocket PTY bridge, session TTL and cleanup | Present; sandbox and secret boundaries needed hardening |
| Browser runtime | WebContainer preview and Daytona server preview; framework-aware startup including TanStack Start | Present; must keep framework-specific regression coverage |
| Editor | Code editor, file tree, preview, terminal and project file synchronization | Present; needs full browser journey tests |
| Project persistence | Supabase/Drive storage, binary assets, ownership-aware storage resolution, checkpoints | Present; owner/viewer cases need regression coverage |
| GitHub | Import, repository sync and push | Present; conflict/recovery UX needs validation |
| Deployments | Vercel, Netlify and GitHub Pages integrations | Present; server-rendered versus static targets need explicit compatibility checks |
| Database/backend | Supabase connection and database tooling | Partial: external Supabase connection is present; first-party per-project database provisioning and isolated dev/prod environments are not verified |
| Secrets | Encrypted project environment values and public-key allowlist for browser builds | Present; key rotation and sandbox exposure require continued hardening |
| Domains/analytics | Custom-domain flows, native release analytics, build logs and uptime alerts | Partial: native hosting has these controls; external provider domains/health are still provider-specific |
| Security center | Offline source checks, critical-secret publish gates, npm/pnpm/Yarn/Bun OSV scans and live Supabase RLS/Security Advisor scan | Partial: route/auth analysis, persisted findings and reviewed remediation workflow remain |
| Browser testing | Preview, terminal, browser error capture and Problems-to-Agent handoff | Partial: automated Playwright/browser-agent test-and-repair loop and failed-network capture remain |
| Collaboration | Creator/admin access and role-aware project ownership | Partial: real-time multiplayer collaboration and shared team workspaces not verified |
| Mobile | Expo-related paths exist in runtime exclusions | Gap: no complete Expo/mobile build, simulator and publishing workflow verified |
| Multi-artifact/design canvas | No complete equivalent found in the inspected workspace | Gap |
| Observability | Native release history/rollback, build logs, traffic analytics and 5-minute uptime alerts | Partial: this is native ExpertsTeam hosting; external provider deployments do not yet share unified history, provider-aware rollback or post-deploy smoke checks |

## Findings and changes already applied

### P0 — Sandbox preview exposure

**Finding:** Daytona sandboxes were created as public and the code explicitly set them public. The terminal bridge had its own WebSocket token, but that did not protect every other exposed port.

**Change:** Daytona sandboxes now default to private, and app/terminal preview URLs use port-specific signed preview URLs with an expiry. The implementation fails closed if the SDK cannot produce a signed URL.

**Verification still required:** run the updated CI and validate a real preview and terminal session against the configured Daytona account.

### P0 — Project secrets exposed to the coding CLI

**Finding:** the terminal launch path loaded project environment values and spread them into the persistent terminal bridge process environment. The shell and coding CLI inherited that environment. Sensitive files such as `.env`, `.npmrc`, private keys and service-account files were also not centrally classified for CLI transfer.

**Changes:**
- The CLI bridge now receives only its terminal token, working directory, port, relaunch flag and PATH.
- The terminal launch action no longer loads project secrets just to start a coding session.
- Sensitive project path detection is centralized.
- Sensitive files and binary assets are filtered before upload to the CLI sandbox.
- Previously synchronized sensitive files are removed from the sandbox manifest paths.
- A regression test verifies the terminal environment does not include project secret keys.

Project secrets remain available to the app's preview/runtime path where the app needs them; they are not handed to the interactive coding CLI.

### P0 — Published HTML/SVG origin isolation

**Finding:** the published asset proxy served customer HTML on the main ExpertsTeam origin. The normal `/apps/:slug` route already used a sandboxed iframe, but a visitor could open the asset URL directly. HTML and SVG are active document formats and must not execute with the platform's normal origin privileges.

**Change:** direct published HTML responses now carry a restrictive CSP sandbox; SVG responses receive a stricter sandbox without script permission. The app iframe remains sandboxed. Published badges and the sitemap now point to `/devstudio`.

**Verification still required:** test direct navigation, iframe rendering, links, downloads, SVG rendering and common app flows after deployment.

### P0 — Dependency vulnerabilities and lockfile drift

**Finding:** the initial production dependency audit reported 20 vulnerabilities (2 critical, 11 high, 7 moderate). The dependency manifests and npm lockfile were out of sync; `npm ci` failed because the lockfile did not contain dependencies present in `package.json`.

**Changes:**
- Raised the Vite dependency to the patched 8.4.x line and upgraded `@daytona/sdk` to 0.234.3.
- Removed the unused Firebase dependency after searching application imports.
- Upgraded Zod to 4.6.7 and pinned patched `js-yaml`, `yaml`, and `source-map-js` versions.
- Refreshed vulnerable transitive releases including `cross-spawn`, `brace-expansion`, and `launch-editor`.
- Added npm and Bun lockfile regeneration, `npm ci`, artifact retention and a narrowly scoped bot commit step. Both lockfiles are synchronized.
- Added npm and Bun production/full-tree audit gates; they still run when TypeScript checking fails.

**Verification:** CI run [50909490033](https://github.com/expertsteam802/ExpertsTeamWebsite/actions/runs/50909490033) passed dependency installation, tests, lint, production build, TypeScript, and all four npm/Bun audit gates. The production npm audit reported zero vulnerabilities. The full npm audit still reports four moderate findings through Drizzle Kit's deprecated `@esbuild-kit/esm-loader → @esbuild-kit/core-utils → esbuild@0.18.20` development-tool chain. Bun and npm audit gates report no high-severity findings. I did not force an out-of-range Drizzle/esbuild override because that needs a separate Drizzle CLI compatibility test.

### P1 — TypeScript verification

**Finding:** CI had four strict TypeScript errors in the Kilo Gateway research-tool argument handling.

**Change:** optional location, timezone, amount and currency values are now copied into local variables and explicitly validated before tool execution.

**Verification:** the TypeScript check passed in CI run [50909490033](https://github.com/expertsteam802/ExpertsTeamWebsite/actions/runs/50909490033).

## Additional risks to close

1. **Project-secret key lifecycle:** `project-secrets.server.ts` falls back to the Supabase service-role key when `PROJECT_SECRET_ENCRYPTION_KEY` is absent. This couples encrypted-secret decryptability to service-role key rotation. Introduce a dedicated key with a versioned, staged re-encryption/rotation plan before making it mandatory.
2. **Install-script secret exposure:** preview installs now receive only explicitly scoped package-registry credentials, and registry config files are removed before app build/runtime code starts. Package lifecycle scripts can still see those registry tokens during installation; users should use short-lived, read-only registry credentials.
3. **Upload resource limits:** the media endpoint rejects oversized declared bodies and now counts streamed multipart bytes when `Content-Length` is missing or untrusted. Per-user rate/size quotas and abuse monitoring remain.
4. **CI format gate:** the current Prettier step writes files in the runner instead of checking formatting. Replace it with a true check after establishing a clean formatted baseline.
5. **Platform code scanning:** scheduled CodeQL analysis is now enabled for JavaScript/TypeScript, and Dependabot checks npm and GitHub Actions weekly. Major version updates are held for manual review; patch/minor updates are grouped. The current grouped Dependabot update PR is not auto-merged.
6. **End-to-end coverage:** add browser-driven tests for new project creation, framework detection, TanStack Start startup, edit/save/reload, CLI attach/detach, creator access to another user's project, GitHub sync, deploy, and publish/rollback.
7. **Per-project security:** source checks, server-side critical-secret publish gates, npm OSV advisory scans, and live read-only Supabase Security Advisor/RLS checks are implemented. Remaining work: pnpm/Yarn/Bun advisory support, route/auth analysis, persisted findings/remediation status, and reviewed fix proposals.
8. **Preview verification:** browser `console.error`, uncaught exceptions and unhandled promise rejections are now captured in a Preview Problems panel. Remaining work: failed network request capture, screenshots, automated browser journeys and a bounded repair loop.
9. **Deploy verification:** native ExpertsTeam releases already have history and rollback, and native hosting has uptime alerts. Remaining work: post-deploy smoke tests and provider-aware history/rollback for Vercel, Netlify and GitHub Pages.
10. **Collaboration and background work:** add task history, resumable queued jobs, cancellation, progress events and explicit multi-user access rules before claiming multiplayer support.
11. **Mobile and multi-artifact workflows:** treat Expo/mobile builds and design/document/video artifacts as separate product tracks rather than advertising them as complete.

## Prioritized implementation sequence

### Phase 0 — Release safety (in progress)
- Finish sandbox privacy and secret isolation.
- Finish published-content origin isolation.
- Synchronize npm and Bun lockfiles.
- Resolve all TypeScript errors and dependency advisories.
- Add regression tests for every security fix.

### Phase 1 — Customer-project security center (in progress; source scan and critical publish gate implemented)
- Dependency inventory and OSV.dev checks for npm `package-lock.json`, pnpm `pnpm-lock.yaml`, Yarn `yarn.lock` (Classic and Berry), and text Bun `bun.lock` (up to 500 unique packages per scan). Binary `bun.lockb` is not yet supported.
- Secret and credential scanning.
- Static code checks for common authorization, injection and XSS mistakes.
- Live read-only Supabase Security Advisor and public-schema RLS/policy checks when a project has a linked Management account (database read scope required).
- Findings dashboard and pre-publish critical-finding gate.
- One-click remediation proposals with diff review and retesting.

### Phase 2 — Agent verification loop
- Start the correct framework runtime.
- Capture browser console errors, uncaught exceptions and unhandled rejections in the Problems panel.
- Add failed network request capture and inspect server output alongside browser errors.
- Execute project-defined tests and production builds.
- Add browser automation for critical journeys.
- Apply bounded fixes, rerun checks and show a truthful verification report.
- Preserve checkpoints and require review for destructive or deployment actions.

### Phase 3 — Production platform
- Separate development and production environment values.
- Add per-project logs, health checks, usage and deploy history.
- Smoke-test published releases and provide rollback.
- Improve domain setup and provider compatibility.

### Phase 4 — Competitive expansion
- Shared workspaces and controlled collaboration.
- Background task queue and multi-agent orchestration.
- Expo/mobile simulator and publishing workflow.
- Design canvas and multi-artifact project outputs.
- First-party backend/database provisioning where operationally feasible.

## Audit boundaries

This review inspected repository source, migrations, routes, workflows, package manifests, lockfiles, tests and public competitor documentation. It did not:
- Log into production as a customer or creator.
- Run a live Daytona sandbox against the user's API account.
- Execute a penetration test against production.
- Verify every Supabase RLS policy against a live database.
- Validate real Vercel, Netlify, GitHub, Google Drive or Supabase credentials.
- Confirm every deployment provider or generated customer project works in production.

A feature should be marked **verified** only after a reproducible test or live integration check passes. Static code presence alone is not proof of working behavior.


## Implementation continuation — 2026-12-22

The following work was added after the initial audit snapshot:

- Added an offline per-project source scan and Deploy-panel security view. It checks environment files, package-manager credential files, private-key markers, likely hard-coded credentials, dynamic code execution, HTML injection sinks, wildcard CORS and floating dependency declarations. Credential values are never included in findings.
- Added a server-side critical-secret gate to native ExpertsTeam publishing and the Vercel, Netlify and GitHub Pages deployment functions. The UI scan is informational; the server-side checks are the enforcement boundary for provider deploys.
- Expanded the on-demand OSV.dev vulnerability scanner to exact versions from npm, pnpm, Yarn Classic/Berry and text Bun lockfiles (up to 500 unique packages per run), with severity, advisory IDs, summaries and fixed versions shown in the Deploy security panel. This does not block publish by itself.
- Added a streaming multipart byte limit to the platform-media upload endpoint. The declared content length remains an early rejection path; the streaming limiter also caps chunked requests before multipart parsing can buffer an unbounded body.
- Hardened GitHub Pages deployment generation: it no longer injects `vite: "latest"` into customer manifests, and lockfile-based installs no longer fall back to unlocked installs when frozen installs fail.
- Added regression tests for source-security findings, npm lockfile/OSV response mapping, Supabase RLS/advisor findings, streaming upload limits, chat research evidence normalization and WebContainer preview diagnostics.
- Updated `/chat` to use the Kilo free route instead of connected paid BYOK providers. It tries Kilo-native web search when the Kilo credential is configured, falls back to free public search when unavailable, and instructs Kilo to review evidence quality and cite only supplied source URLs.
- Enabled WebContainer preview error forwarding for console errors as well as uncaught exceptions and unhandled promise rejections; added a per-project Problems panel with bounded stack traces and a user-confirmed action to insert the issue into the connected Agent CLI input. The action targets the Daytona Agent socket, not the separate browser shell.
- Enabled Kilo CLI native web search (`KILO_ENABLE_EXA`, `KILO_WEBSEARCH_PROVIDER=kilo-exa`) and public repository overview/clone tools (`KILO_EXPERIMENTAL_SCOUT`) without injecting any platform API key or project secrets into the sandbox. Updated the managed CLI instructions to use Kilo search, fetch public community pages, and inspect public source repositories when available.
- Added a live Supabase security scan using the linked Management OAuth account, the Security Advisor SQL lints endpoint, and the read-only database query endpoint. It reports disabled RLS and unconditional public/authenticated policies without modifying the database.
- Fixed Netlify deployment URL selection so the stable site URL is the primary production link and the unique deploy URL is shown separately as a preview. Netlify build failures now retain the linked site, expose provider error details, and refresh the recent deployment list.
- Fixed Vercel deployment metadata so a failed, canceled or still-building deployment cannot overwrite the last known-good production URL or its successful deployment timestamp.
- Clarified that the existing deployment-history panel tracks native ExpertsTeam releases; those already support rollback, build logs, analytics and native-host uptime alerts. External-provider history and provider-specific rollback remain a separate implementation task.

**Verification:** CI run [50922328856](https://github.com/expertsteam802/ExpertsTeamWebsite/actions/runs/50922328856) passed tests, lint, production build, TypeScript and all npm/Bun audit gates. The production npm audit remained at zero vulnerabilities; the four moderate full-tree npm findings through the deprecated Drizzle Kit `@esbuild-kit` chain remain documented above. CodeQL completed successfully for the current source revision: [run 50915593525](https://github.com/expertsteam802/ExpertsTeamWebsite/actions/runs/50915593525).

**Scope boundary:** this is not yet a complete customer Security Center. OSV coverage supports npm, pnpm, Yarn Classic/Berry and text Bun lockfiles, up to 500 unique packages per scan; binary `bun.lockb` is not supported. Supabase scanning is live and read-only but depends on Management API database-read permission and has not been run against every customer project. Browser error capture and Agent handoff are implemented, but automated browser journeys, failed-network capture, persisted findings, remediation proposals and penetration-test assurance are still absent. Native ExpertsTeam hosting already has deployment history, rollback, build logs, traffic analytics and uptime alerts; external Vercel/Netlify/GitHub Pages deployments still need a unified history, provider-aware rollback and automated smoke checks.
