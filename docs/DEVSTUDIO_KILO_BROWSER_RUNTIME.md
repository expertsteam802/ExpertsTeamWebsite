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

## Non-goals

- Do not require a paid per-user VM or InstaBox/Daytona machine for the browser-native path.
- Do not expose Kilo's TUI as the product interface.
- Do not rename a custom ExpertsTeam gateway into “Kilo CLI”.
- Do not store secrets in IndexedDB.
- Do not claim that all Kilo CLI features work in the browser until each capability passes its acceptance test.

## Current status

The IndexedDB persistence foundation is being added. The Kilo agent core has not yet been ported or integrated by this change. The full browser runtime is not complete until milestones 2–8 pass.
