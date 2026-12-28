# DevStudio runtime connections

The Agent terminal launcher exposes four account connections, but they do not all provide the same kind of service:

| Connection | Purpose | Runtime behavior |
| --- | --- | --- |
| InstaBox | User-owned managed compute | OAuth-authorized disposable Linux machine; InstaBox handles billing and DevStudio handles machine creation and cleanup. |
| Daytona (platform-managed) | ExpertsTeam shared terminal compute | Uses only the server-side `DAYTONA_API_KEY` Vercel environment variable. Members never provide or select Daytona credentials. Each launch creates a separate user- and project-scoped disposable sandbox. |
| Upstash Redis (BYO) | User-owned project data/cache | User supplies a REST URL and token; Upstash bills the connected account. DevStudio verifies Redis PING, stores credentials in Vault, and can copy them into the current project's encrypted server environment as `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. The UI provides a separate remove-from-project action. It is not a shell or compute provider. |
| GitHub Codespaces | User-owned terminal compute | Creates or resumes one Codespace for the linked project repository, with the lowest valid machine type selected by GitHub by default, a 30-minute idle timeout, and 7-day retention. It creates a dedicated `devstudio/codespaces-*` branch (leaving the default branch untouched), syncs the saved DevStudio project files to that branch, makes it the project's linked active branch for subsequent GitHub sync, adds a Dev Container config that installs the official `kilocode.Kilo-Code` VS Code extension and the real `@kilocode/cli`, then opens GitHub’s VS Code workspace in a separate tab. The user can use Kilo's official agent panel in the editor or run `kilo` in the terminal, then sign in to their Kilo account. This is the upstream Kilo GUI running inside Codespaces, not an embedded panel inside the DevStudio browser tab. GitHub bills the connected account and applies its own included-hours and spending limits. |

The existing browser WebContainer remains available as a separate browser terminal.

## Credential handling

- Daytona uses only the platform-owned `DAYTONA_API_KEY` Vercel server environment variable. Daytona credentials are not loaded from member records, are not stored in per-user Vault entries, and are never returned to the browser.
- Upstash Redis REST tokens are sent to authenticated server functions over HTTPS and stored as JSON secrets in Supabase Vault. The metadata table contains only provider, display name, endpoint host and secret ID.
- The browser receives connection status and non-secret metadata only. Secret values are never returned by status functions, written to IndexedDB, or copied into project files.
- Upstash credentials are only copied to project environment variables after the project owner explicitly clicks **Add to project**. These names are server-only and are not allowed to use `VITE_` or `NEXT_PUBLIC_` prefixes.
- GitHub OAuth credentials continue to use the existing plugin connection Vault flow. The OAuth App flow requests the `codespace` scope; when a GitHub App user token is used, the GitHub App must have Codespaces repository read/write permission. InstaBox uses its existing OAuth connection and machine permissions.

## Daytona session lifecycle

Each launch creates a unique project- and user-scoped disposable sandbox using the shared `DAYTONA_API_KEY` from Vercel. Project ownership is checked before launch and follow-up operations; sandbox names are bound to the requesting user and project. The shared API key is never passed to the browser or placed inside the sandbox. Sandbox contents are isolated per sandbox; one member cannot select another member’s sandbox through DevStudio actions. The sandbox retains the existing configured idle-stop and TTL policies.

## Disconnect behavior

- Daytona is a platform-managed runtime and cannot be disconnected by an individual member. The site operator rotates or removes `DAYTONA_API_KEY` in Vercel. DevStudio disconnect/delete actions remove only the current member’s project-scoped sandbox and its associated snapshots.
- Disconnecting Upstash removes the account credential from Vault but does not silently remove environment variables previously attached to projects. Use **Remove from project** for each project that should stop using those values. Existing deployed copies may remain until the next deployment or hosting-provider environment update.
- Disconnecting GitHub does not automatically stop or delete existing Codespaces. Stop/delete them first, or they will auto-stop after 30 idle minutes and expire after 7 days.\n- Deleting a GitHub Codespace leaves its dedicated GitHub branch intact so user changes are not discarded. The branch remains the project's linked active branch and can be merged or deleted from GitHub separately. Subsequent DevStudio syncs use the same branch and refuse to overwrite newer remote commits.

## Operational requirements

1. The provider-connection migrations are already applied to the ExpertsTeam Supabase project; verify the migration history before deploying a fresh environment.
2. Deploy the application branch so the new server functions and terminal provider selector are available.
3. Verify the GitHub OAuth client configuration and InstaBox OAuth application are still active.
4. For Daytona, configure `DAYTONA_API_KEY` as a server-only Vercel environment variable with sandbox read/write/delete permissions, then redeploy. The connection status checks this shared key against Daytona's current-key endpoint. Personal/member Daytona keys are rejected and ignored.
5. For Upstash Box, create a key under Box → Settings → Box API Keys. DevStudio verifies it by creating and deleting a temporary Box; Redis REST URLs and tokens are not accepted.
6. For GitHub Codespaces, link a repository to the DevStudio project, then authorize the `codespace` OAuth scope (or grant the GitHub App Codespaces repository read/write permission). Launch creates a separate `devstudio/codespaces-*` branch with a Dev Container file that installs the official Kilo Code VS Code extension (`kilocode.Kilo-Code`) and the actual CLI; the default branch is not modified. Open the Codespace in GitHub's VS Code web workspace and use the official Kilo Code panel. The CLI is also available in its terminal.

## Upstash Box API connection

Upstash Box is a separate product from Upstash Redis. It provides isolated Linux boxes with a shell, filesystem, Git, live command sessions and optional built-in coding agents. Do not use a Redis database REST URL or Redis REST token to launch a terminal.

### Create the Box API key

1. Open the [Upstash Console](https://console.upstash.com/).
2. Open **Box**.
3. Go to **Settings → Box API Keys**.
4. Create a full-access Box API key. A read-only key cannot create/delete boxes or start writable terminal sessions.
5. Add the key to the server environment as `UPSTASH_BOX_API_KEY`. Keep it server-side; never expose it in browser code, project source, or chat.
6. Install the official TypeScript SDK in the server application with `npm install @upstash/box`.

Official setup references:
- [Upstash Box quickstart](https://upstash.com/docs/box/overall/quickstart)
- [TypeScript and Python SDKs](https://upstash.com/docs/box/overall/sdks)
- [Shell and live sessions](https://upstash.com/docs/box/overall/shell)
- [Live session lifecycle](https://upstash.com/docs/box/overall/live-sessions)
- [Box security and API key permissions](https://upstash.com/docs/box/overall/security)

### Redis remains separate

Redis uses its database REST URL and REST token. Those credentials are for application data/cache access only. They must never be treated as Box credentials or passed to the terminal launcher.

### Runtime implementation status

The current DevStudio terminal adapters are InstaBox and Daytona. The existing Upstash connection form still represents Redis, and its **Add to project** action only attaches Redis environment variables. It does not create a Box or start a terminal. Upstash Box must be implemented as its own server-side runtime adapter before it can appear as a working Launch option. Do not label a Redis connection as an Upstash Box connection.

## Verification boundary

Unit tests cover the Upstash URL allowlist and reject non-HTTPS, non-Upstash, credential-bearing, path, port, query and fragment variants. A successful connection form test proves the submitted provider credentials are valid at connection time; it does not prove a later sandbox launch, project deployment, or GitHub repository operation. Those require browser end-to-end checks with the user's actual connected accounts.
