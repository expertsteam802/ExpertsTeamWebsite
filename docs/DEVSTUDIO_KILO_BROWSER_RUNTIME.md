# DevStudio browser-native Kilo runtime port

## Goal

Replace the remote CLI machine requirement with a browser-native adaptation of the Kilo CLI runtime. DevStudio owns the GUI; Kilo remains the source of agent orchestration, model/provider semantics, sessions, and tool behavior wherever the upstream implementation can run in a browser.

This is a port of the Kilo runtime, not a custom chat agent and not a Kilo Gateway-only wrapper.

## Runtime boundaries

- **Kilo agent core:** preserve upstream agent loop, tool registry, model/provider resolution, prompt construction, and session semantics.
- **DevStudio GUI:** replace the terminal UI with the existing React workspace and connect it to a typed browser runtime facade.
- **Project filesystem:** WebContainer filesystem is the live workspace filesystem. IndexedDB is a recovery cache, not a competing source of truth.
- **Persistence:** IndexedDB stores non-secret session and agent state. GitHub remains the durable project source when connected.
- **Execution:** WebContainer runs supported Node.js project commands and preview servers inside the browser tab.
- **Credentials:** provider keys and OAuth credentials are never persisted in ordinary IndexedDB records or copied into project files. Use an authenticated server-side credential broker or explicit provider-supported browser auth.
- **Unsupported services:** native PTY, Bun-only APIs, SQLite, native addons, LSP servers, MCP transports, Git subprocesses, snapshots, and server HTTP services must be individually ported, replaced, or explicitly marked unsupported. They must not be silently stubbed.

## Port milestones and acceptance gates

1. **Storage adapter (started):** IndexedDB record store for Kilo sessions, messages, todos, permissions, and agent state. Tests must cover upgrade, isolation by project, CRUD, blocked storage, and quota failures.
2. **Runtime dependency inventory:** identify every Node/Bun/server-only dependency imported by the selected Kilo CLI entry points. Produce a browser compatibility matrix with no guessed support.
3. **Filesystem adapter:** map Kilo file tools to WebContainer FS; preserve path safety, streaming reads/writes, directory operations, and file change notifications.
4. **Process adapter:** map supported command execution to WebContainer processes; implement cancellation, streaming output, exit codes, and process lifecycle. Do not claim full PTY compatibility unless tested.
5. **Agent core browser bundle:** isolate and bundle the actual Kilo agent loop and provider/model packages without importing CLI TUI or server-only modules.
6. **Session/provider facade:** expose Kilo-native session, message, model, provider, tool, and permission APIs to the GUI. No hand-written substitute agent loop.
7. **GUI integration:** connect DevStudio chat, model picker, tool approvals, file edits, and session history to the browser runtime.
8. **Verification:** browser tests for a real model response, tool call, multi-file edit, command run, preview, refresh recovery, and failure/cancel flows. Verify a clean production build and supported browser matrix.

## Browser implementation delivered in this branch

The first browser port now contains a typed local API facade in `src/lib/kilo-browser/api.ts`:

- `providers.list()` and `models.list()` expose provider/model catalog operations.
- `sessions.list/get/delete()` and `messages.list()` expose session and transcript operations.
- `tools.list()` exposes the browser-supported Kilo tool definitions.
- `runtime.create()` connects the custom DevStudio GUI to the browser agent runtime.

Browser-supported Kilo-style tool adapters currently include `read`, `write`, `edit`, `apply_patch`, `glob`, `grep`, `bash`, `task`, `question`, `skill`, `todowrite`, `websearch`, and `webfetch`. Writes, patches, deletes, commands, subagent starts, web reads and skill loads use explicit approval or user interaction. The project path adapter rejects traversal, dependency directories and credential files.

Kilo Gateway is the default model provider. The Kilo Gateway catalog is loaded from its documented public `GET /api/v1/models` endpoint without a token. DevStudio preserves Kilo's `preferredIndex` order and displays provider-supplied names and IDs, context lengths, per-million-token input/output prices, free/rate-limit status, and the `mayTrainOnYourPrompts` data-use flag. It does not filter the catalog to `:free` IDs or auto-select a model. Authenticated inference keys stay in tab memory. The browser stream adapter handles OpenAI-compatible SSE tool calls and the supported content-block SSE event shape.

Project text files now have an IndexedDB recovery snapshot. The workspace prefers a newer complete local snapshot over the server copy after refresh, then lets the existing debounced workspace autosave reconcile it. Kilo sessions, messages and todo lists are stored in a separate IndexedDB database. API keys and detected credential material are excluded from these stores.

## Explicit compatibility boundary

This is **not yet the original Kilo CLI binary running in a browser**. The upstream `@kilocode/cli` package is Bun-oriented, its package scripts invoke Bun, its storage adapters use SQLite, and its HTTP API server composes Node/server services including LSP, MCP, PTY, Git, snapshots and background jobs. The browser build does not import that server or TUI. The current agent loop is a browser port of Kilo's tool-driven workflow and API concepts; it is not the upstream Effect-based `Agent` / `SessionProcessor` implementation.

The following upstream features remain outside the browser port until they have browser-safe implementations and tests: full upstream agent orchestration and compaction, native LSP/diagnostics, arbitrary MCP transports, native PTY semantics, Git/worktree/snapshot/revert services, Kilo background jobs and presence, and the complete upstream provider-auth/configuration catalog. Browser webfetch is limited by the target site's CORS policy. Do not claim those features work.

## Acceptance tests still required

- Real-browser live Kilo Gateway inference using an explicit free model selected from the live catalogue (Chromium CI smoke has passed this request and verified non-empty assistant text).
- Real-browser authenticated Kilo Gateway inference and websearch.
- File read/write/edit/apply_patch, bash process streaming/cancellation, question UI, subagent delegation and session recovery.
- Refresh recovery for project files and transcript, including credential exclusion and quota failure.
- Clean production build, TypeScript check, lint and all unit tests.
- Manual verification in the supported browser matrix with the project's cross-origin isolation headers.

## Non-goals

- Do not require a paid per-user VM or InstaBox/Daytona machine for the browser-native path.
- Do not expose Kilo's TUI as the product interface.
- Do not rename a custom ExpertsTeam gateway into “Kilo CLI”.
- Do not store secrets in IndexedDB.
- Do not claim that all Kilo CLI features work in the browser until each capability passes its acceptance test.

## Upstream source research and feasibility

Kilo's current architecture documentation identifies `packages/opencode/` as the core engine. The TUI, VS Code and JetBrains clients communicate with an editor-owned `kilo serve` process over HTTP + SSE (and selected WebSocket paths), using the official `@kilocode/sdk`. The CLI server composes `@effect/platform-node`, Node HTTP, SQLite, and runtime services for LSP, MCP, PTY, Git, snapshots, permissions and sessions. The published `kilo` launcher selects a platform-specific native CLI binary. The documented `--conditions=browser` development command still runs under Bun; it is not a browser JavaScript bundle.

This means the supported no-remote-sandbox architecture cannot simply install the published CLI binary in a web page. The actual upstream runtime must either:
- run inside WebContainer's Node process with its native/server dependencies replaced by tested WebContainer and browser adapters, then expose its own API to the GUI; or
- have the upstream agent/session/provider/tool core selectively ported while retaining upstream behavior and schemas, with browser-native implementations for filesystem, process, persistence and permissions.

Kilo Cloud Agent is a separate hosted execution product and uses billed remote containers, so it is not an acceptable substitute for the requested browser-only path. No server or paid remote sandbox is being added as a workaround.

## Current status

The browser adapter now loads the full live Kilo Gateway model catalogue, applies bounded provider/catalogue requests, surfaces provider error details, and caps a browser agent turn at two minutes. Chromium smoke coverage now checks the real cross-origin model catalogue and makes a live anonymous inference request using an explicit free model ID returned by that catalogue (not Auto Free); the test verifies a non-empty assistant response. These checks do not establish upstream CLI parity.

The original Kilo agent core has **not yet been ported or integrated**. The current runtime still has its own agent loop. The full browser runtime is not complete until the upstream core and milestones 2–8 pass. No merge or deployment should be made on the basis of this interim adapter.
