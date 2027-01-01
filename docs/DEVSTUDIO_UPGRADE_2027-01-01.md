# DevStudio audit and upgrade, 1 January 2027

Scope: `/devstudio`, `/studio/$projectId`, their saving and sync code, and the agent terminal. The dark blue theme and the core flow (agent, preview, code, terminal) are unchanged.

## Fixed

### Saving and sync
- `main` did not build because of a stray `\n` in the project dashboard.
- Every edit uploaded the whole project to Supabase and then pushed the whole repository. Now only changed files are written and GitHub follows in the background.
- A save that lost a race with another save was reported as successful. It is now detected and retried.
- One `.env*` file made every save of a project fail, because the database rejects that path. These paths are now left out of the cloud copy.
- Edits made while the agent was working could be overwritten in either direction. Changes are now combined file by file.
- Edits made to a file in the editor were not sent to the agent's machine.
- The first AI generation overwrote anything already edited in the new workspace.
- A failed repository creation left an empty project behind.

### Persistence
- A reload deleted the agent's machine and its conversation. The workspace now reattaches and shows the recent output.
- Unsaved edits survive a reload, a crash and lost connections, and are saved when the connection returns.
- The open tab, open files, panel widths and a running preview are restored.
- Opening the same agent in a second tab caused an endless reconnect fight. The first tab now offers to take it back.

### Mechanisms
- The project terminal never became interactive because of a wrongly escaped handshake pattern.
- Daytona file updates skipped some edits and deletions; deleting a Daytona terminal could crash.
- "Send a copy by email" rejected every valid address.
- "Delete current file" had no undo.

### Interface
- One toolbar with the project name, save state with Retry, and one button height. Text is at least 11 px with readable contrast.
- On phones: four tabs (Agent, Preview, Code, Terminal) and a menu for the other actions.
- Browser prompts are replaced with dialogs. Panels close with Escape, keep focus inside and return it.
- Messages no longer cover the workspace tabs.

## Checked
Unit tests, type check, production build, and a Chrome run on desktop and phone sizes against a simulated Supabase and a simulated agent machine.

## Not checked
Real InstaBox, Daytona, Upstash and Codespaces machines, real GitHub pushes, deploys, payments and WebContainer previews need live accounts.

## Open points
- Idle agent machines are cleaned up by a scheduled route that runs late. Until that is fixed, a forgotten machine can stay up to the provider's 24-hour limit.
- An InstaBox conversation ends with its machine. Upstash keeps it.
- These components are not used by any page: `code-agent.tsx`, `embedded-kilo-panel.tsx`, `expert-agent-chat.tsx`, `agent-code-editor.tsx`, `agent-prompt-library.tsx`, `bolt-port/Chat.tsx`.
