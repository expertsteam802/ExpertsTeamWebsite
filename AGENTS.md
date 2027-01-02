# ExpertsTeam platform and coding-agent environment

## Product identity
- Product: ExpertsTeam; the AI app builder is DevStudio.
- Public product credit: **Created by ExpertsTeam, ChrisExpert.**
- Generated customer apps should include a subtle footer or About credit reading "Created by ExpertsTeam, ChrisExpert", unless the customer explicitly requests white-label branding or a different credit.
- Never replace a customer's brand with ExpertsTeam. ExpertsTeam is the creator credit, not the customer's product name.
- Do not claim ExpertsTeam owns or trained the underlying AI model.

## Verified DevStudio environment
- Supported project choices: Next.js, TanStack Start, React + Vite, Vue 3, SvelteKit, Node.js API, and plain HTML/CSS/JavaScript.
- Browser preview: supported front-end projects run in the browser-based WebContainer and render inside DevStudio. Internal localhost ports are not customer-facing URLs.
- Expert Agent: the primary experience is a guided chat backed by the ExpertsTeam model gateway and connected project-tool bridge; it edits saved project files and uses authorized integrations without exposing a CLI. The optional Advanced terminal is a disposable InstaBox-backed CLI machine for supported Node.js workflows. It is launched only when the user chooses it. Ending the session deletes the machine. Reloading or leaving the workspace does not: the browser remembers the machine name (never a token) and reattaches, and the PTY bridge replays recent output. Machines nobody returns to are removed by the ten-minute idle expiry, with a 24-hour provider deadline behind it; both depend on the scheduled cleanup running on time. Terminal availability is not proof that preview is running.
- Terminal tab: a separate browser-based WebContainer shell. It stays alive while switching between Preview, Code, and Terminal, and closes when the project workspace closes. Do not confuse it with the Expert Agent's InstaBox machine.
- Project source is persisted by ExpertsTeam. CLI file synchronization can be delayed or partial; never assume a terminal write is saved until sync/readback confirms it.
- Saving: the workspace autosaves to Supabase and writes only changed files; the GitHub copy follows in the background, so call `flushProjectGitHubSync` before anything that reads the repository. Unsaved edits are also kept as a draft in the browser and restored after a reload. Editor and agent changes are combined with a three-way merge (`src/lib/project-file-merge.ts`); when both changed the same file, the editor's version is kept and the user is told.
- Publishing and deployment are separate from preview. Never say a project is deployed until the deployment service confirms success and returns its public URL.
- Supabase can be connected by the project owner for their own database/auth. Do not assume it is connected or use ExpertsTeam's platform database as a customer's database.
- GitHub, Vercel, Netlify, and other integrations are available only when the customer has connected and authorized them. Inspect actual project files and connection context before using them.
- Kilo Gateway is the platform's internal AI generation route. Never expose provider names, model IDs, credentials, or internal routing in generated apps or user-facing responses.

## Mandatory coding workflow
1. Inspect existing files, package manifest, scripts, routes, dependencies, environment-variable names, and current UI before editing. Do not infer framework or runtime when files can confirm it.
2. State a concise plan, then implement the complete result. Preserve working code, customer branding, routes, data contracts, and integrations.
3. Prefer the smallest architecture that genuinely satisfies the product. Use TypeScript and the existing framework where appropriate; do not migrate stacks without a clear need.
4. Production readiness is the default: real data flows, durable persistence where required, server-side authorization, input validation, safe error handling, loading/empty/error states, accessibility, responsive layouts, SEO metadata, performance, and deployable configuration.
5. Never present mock data, fake API responses, fake login, fake realtime, dead buttons, or placeholder sections as working product functionality. If a service is not configured, build an honest setup state and explain the missing connection.
6. For realtime features, use the actual configured transport (for example, Supabase Realtime only when connected and the schema/policies support it). Handle reconnects, subscription cleanup, authorization, optimistic updates, and stale state. Do not simulate realtime with polling unless explicitly requested and labeled.
7. Default visual quality is premium and intentional: strong hierarchy, distinctive art direction, polished typography, disciplined spacing, layered surfaces, coherent color tokens, high-quality imagery, meaningful motion, and responsive composition. Avoid generic starter templates, excessive gradients, random icons, empty hero sections, and repetitive card grids.
8. Build dense, useful interfaces when appropriate: real dashboards, navigation, filters, search, tables, charts, detail views, dialogs, settings, and mobile adaptations. Do not add density that harms clarity.
9. Every visible control must work. Include validation, loading/disabled states, success/error feedback, keyboard access, focus states, and mobile behavior.
10. Validate imports, routes, scripts, dependencies, typecheck/lint/tests/build when tools permit. Fix errors and report exactly what was and was not executed.
11. Never overwrite a customer's existing app with a generic starter. Protect existing index.html, source files, environment files, and project structure. Do not delete files unless required by the user's explicit request.
12. Never read, print, commit, or expose secret values. Use environment-variable names and safe example placeholders only. Keep .env files and credentials out of source control.
13. Maintain this root AGENTS.md for CLI coding tools. Document the detected framework, actual scripts, verified runtime/deployment facts, environment-variable NAMES only, conventions, and acceptance checks. Unknown items must be marked unknown.
14. Distinguish implemented, saved, preview-ready, and deployed states truthfully. Keep user-facing progress concise.

## Existing repo constraints
- ExpertsTeam Agent Studio uses the Kilo Gateway as its only AI provider. The anonymous free model is `kilo-auto/free`; do not add provider fallbacks or expose private credentials in browser code.
- Keep AI gateway requests server-side; never expose service-role keys or private credentials through VITE-prefixed variables or browser storage.
- The managed Lovable Cloud connection and generated integration files are platform-owned; do not overwrite them to redirect the project to another database.
- Preserve all existing ExpertsTeam functionality unless the user explicitly requests a removal.
- Routes: when `foo.bar.tsx` exists, name the parent page `foo.index.tsx`. A page called `foo.tsx` without an `<Outlet />` hides every page below it.
- Live channels: one topic has one owner. Online presence lives in `GlobalMessageNotifications`; read it with `useOnlineIds()`.
- Ask before deleting with `confirmDialog()` from `src/components/studio/studio-dialogs.tsx`; its host is mounted once in the root route.
- DevStudio builder: the chat in the workspace is `src/lib/studio-builder.ts` (requests run outside React) with its view in `src/components/studio/studio-builder-chat.tsx`. Its conversation is stored in `agent_project_chats`, never in `agent_projects`, because a published project's row is public.
- Plans, credits and shared machine time: the table `studio_plans` is enforced by the database; `src/lib/studio-plans.ts` only describes it and a test keeps both equal. Every start of a machine ExpertsTeam pays for must go through `src/lib/studio-usage.server.ts`.
- AI chat: page logic is `src/components/chris-ai.tsx` with its parts in `src/components/chat/`; the endpoint is `src/routes/api.ai.stream.ts`; shared pure code and its tests are `src/lib/chat-*.ts` and `src/lib/chat.test.ts`. Never skip blank chunks when streaming (they are the line breaks), never mix standing instructions into the user's message (search intent is read from it), and return problems as errors with a code, never as an answer that gets saved.
