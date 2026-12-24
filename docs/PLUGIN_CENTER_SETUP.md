# ExpertsTeam Plugin Center setup

The Plugin Center stores per-user connections, permissions, and audit logs. OAuth tokens and user AI API keys are stored server-side in Supabase Vault; the browser receives connection metadata only.

## Server environment variables

Set these as server-only environment variables on the production host. Never expose OAuth client secrets, service-role keys, or user API keys with a `VITE_` prefix.

- `APP_URL`: set this to the canonical HTTPS origin configured for the ExpertsTeam deployment. See `docs/CENTRAL_DOMAIN_CONFIGURATION.md`.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (or the existing supported Supabase secret-key variable)
- Optional OAuth credentials if you prefer OAuth over personal/access tokens: End-user GitHub connections use `GITHUB_OAUTH_CLIENT_ID` and `GITHUB_OAUTH_CLIENT_SECRET`. The platform creator uses `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` for transfer authority. Supabase uses `SUPABASE_OAUTH_CLIENT_ID` and `SUPABASE_OAUTH_CLIENT_SECRET`; Vercel uses `VERCEL_INTEGRATION_SLUG`, `VERCEL_INTEGRATION_CLIENT_ID`, and `VERCEL_INTEGRATION_CLIENT_SECRET`; Netlify uses `NETLIFY_OAUTH_CLIENT_ID` and `NETLIFY_OAUTH_CLIENT_SECRET`.
- Google Drive OAuth: `GOOGLE_DRIVE_OAUTH_CLIENT_ID` and `GOOGLE_DRIVE_OAUTH_CLIENT_SECRET`.

`PLUGIN_OAUTH_STATE_SECRET` and `PROJECT_SECRET_ENCRYPTION_KEY` are optional overrides. If omitted, the server derives their keys from the existing Supabase service-role/secret key, so no extra API credential is required.

## API token connection (simplest setup)

You can connect GitHub, Supabase, and Vercel from Plugin Center using personal/access tokens instead of registering OAuth applications. The token is validated on the server, stored in Supabase Vault, and never returned to the browser. Use a GitHub classic PAT with the repository/workflow/hook permissions needed by the enabled actions, a Supabase PAT with access to the intended organization/projects and database operations, and a Vercel token with project read/write and deployment permissions. For Vercel team projects, provide the Team ID; leave it blank for a personal account.

## GitHub OAuth App

Register an OAuth App in GitHub Developer Settings:

- Homepage URL: the value of `APP_URL`
- Authorization callback URL: `${APP_URL}/api/plugins/github/callback`
- Requested scopes: `repo workflow delete_repo admin:repo_hook read:org read:user user:email`

The `repo` scope enables private repository access. The additional scopes enable workflow access, repository hook management, organization reads, and the repository deletion action exposed by the permission system. Reauthorize the app after changing scopes.

## GitHub App user authorization and project ownership transfer

For repository ownership transfers, configure `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` using the **Client ID** and **Client secret** from the existing ExpertsTeam GitHub App (not the numeric App ID). The platform creator connects with this GitHub App once; normal users continue using the existing GitHub OAuth App credentials. The OAuth callback remains `/api/plugins/github/callback`. Reconnect the platform creator after setting these values; the creator token must be a GitHub App user token (prefix `ghu_`).

The GitHub App must have **Administration: Read and write** repository permission for the transfer endpoint, plus the existing contents/workflow permissions needed by DevStudio. The app must be installed on the source organization with access to the source repository. The platform creator must authorize the GitHub App once with an account that has administrator access to the source organization; DevStudio uses that creator-owned App user token only after the project owner explicitly approves a transfer. The requesting user must connect their own GitHub account to verify the destination and must own the personal destination account or belong to the destination organization. GitHub's transfer endpoint accepts a GitHub App user access token, not an installation token or a classic OAuth App token. If these requirements are not met, the transfer is rejected and DevStudio leaves its saved repository link unchanged.

Developer, creator, and admin accounts create new private repositories directly in their connected GitHub account. Existing private repositories in `Expert-Dev-Studio` can be moved individually or all together from the workspace GitHub panel after the user confirms the transfer. DevStudio pushes the latest saved files first, requests the GitHub-side repository transfer, verifies the destination, and only then updates the project link. GitHub performs the repository move, preserving the repository's commit history, branches, issues, pull requests, releases, and settings. GitHub may adjust issue assignees, read-only collaborators, and features based on the destination account plan. Normal member accounts continue using the platform organization.

## Supabase Management OAuth

Register an OAuth application in the Supabase organization that owns the ExpertsTeam integration. Set its redirect URI to:

`https://expertsteam.us.ci/api/plugins/supabase/callback`

The integration uses Supabase's authorization-code + PKCE flow. Configure the Management API scopes required for project/organization reads and database read/write operations, including `database:read` and `database:write` for the SQL actions. Add deletion scopes only if you intend to enable project deletion.

## Vercel integration

Create a Vercel integration and register this callback URL:

`https://expertsteam.us.ci/api/plugins/vercel/callback`

In the Vercel Integration Console, enable these API scopes with the listed access levels:

- **Project — Read/Write** (create projects and update build settings)
- **Deployment — Read/Write** (create deployments and inspect deployment status)
- **Project Environment Variables — Read/Write** (sync variables created by this integration)
- **Current User — Read** (verify the connected Vercel account)
- **Team — Read** only when team-owned projects are supported/used

The app creates integration-owned project environment variables, so Project Environment Variables is required; Global Project Environment Variables is not needed. Reauthorize/reinstall the integration after changing its permissions so the grant is refreshed. For team-owned resources, API requests must include the correct `teamId`; personal-account resources do not need it. The integration slug and client credentials must match the values configured in the server environment.

Vercel now deprecates long-lived integration access tokens. ExpertsTeam stores the installation ID (`icfg_...`) in Supabase Vault and requests short-lived one-hour access tokens from `POST https://api.vercel.com/v2/oauth/access_token` with HTTP Basic authentication and `grant_type=client_credentials`. The token is cached encrypted per installation until it is close to expiry, then renewed automatically; Vercel does not issue refresh tokens for this flow. Users authorize the installation once and do not need to reconnect for routine token renewal. If Vercel returns `invalid_grant`, the installation was removed, disabled, or its authorization was revoked, and that connection is marked as needing reauthorization. Temporary rate limits or Vercel server errors do not mark the user's connection as revoked. For team-owned resources, API requests must include the installation's `teamId`; ExpertsTeam remembers the exact Vercel installation linked to each Studio project so connecting another team does not silently switch an existing project to the wrong account. Personal access tokens entered manually remain a separate option and are not exchanged through the integration token endpoint.

## Netlify OAuth

Register a Netlify OAuth application in Netlify user settings and configure this exact redirect URI:

`https://expertsteam.us.ci/api/plugins/netlify/callback`

Set the resulting client ID and secret as `NETLIFY_OAUTH_CLIENT_ID` and `NETLIFY_OAUTH_CLIENT_SECRET` in the production server environment. The callback receives the OAuth access token in the URL fragment, forwards it to the server over HTTPS, validates the account against Netlify, and stores it in Supabase Vault.

## Google Drive OAuth

Create an OAuth 2.0 Client ID of type **Web application** in Google Cloud Console and enable the Google Drive API. Add this exact authorized redirect URI:

`https://expertsteam.us.ci/api/plugins/google_drive/callback`

Configure the OAuth consent screen and add the ExpertsTeam account as a test user while the app is in Testing. The app requests `openid`, `email`, `profile`, and the narrow `https://www.googleapis.com/auth/drive.file` scope. This lets ExpertsTeam create and manage files it creates or files explicitly opened/shared with it; it does not grant access to the entire Drive. Offline access is requested so the backend can refresh access tokens. Keep the OAuth client secret server-side.

## Callback endpoints

- Google Drive: `/api/plugins/google_drive/callback`
- GitHub: `/api/plugins/github/callback`
- Supabase: `/api/plugins/supabase/callback`
- Vercel: `/api/plugins/vercel/callback`
- Netlify: `/api/plugins/netlify/callback`

## DevStudio Agent Supabase management workflow

When a Supabase Management connection is attached to a Studio project, the Agent receives that exact project's reference, name, URL, and only the actions enabled for that connection/project in Plugin Center. It must use the attached project rather than guessing a project or using ExpertsTeam's internal database.

For data-backed builds, the Agent is instructed to:
- run the Supabase Security Advisor plus a live table/RLS-policy inventory, then inspect the existing schema before proposing changes;
- make minimal, data-preserving schema changes using enabled Management API actions;
- configure application runtime with the attached project's URL and publishable key only;
- review RLS and create ownership/role-scoped policies rather than disabling RLS;
- verify schema changes and data writes by reading the affected objects back;
- stop when the project is not attached, the connection is disconnected, or the required permission is disabled;
- require explicit approval for destructive or irreversible actions.

This is an Agent workflow contract, not proof of a successful live database operation. A deployment/release must still pass build checks and a real test against a user-owned Supabase project before this integration is considered production-verified. The user must connect Supabase, attach a project to the Studio project, and enable the required read/write actions in Plugin Center. OAuth connection alone does not grant the Agent unrestricted database access.

## What the foundation now provides

- GitHub account/repository listing, private repository creation, importing an existing repository into a new Studio project, and manual push/pull synchronization with stale-snapshot protection.
- Supabase Management OAuth, project listing, project attachment, encrypted public runtime URL/publishable-key environment variables, and preservation of any existing server-side project secret.
- Vercel OAuth with automatic short-lived installation-token renewal, per-installation Vault caching, per-project account/team linking, file uploads using Vercel's SHA-1 file API, project environment-variable synchronization, production deployment creation, and deployment-state polling.
- Netlify OAuth, encrypted per-user credentials, per-project site linking, SHA-1 file-digest deploys, and deployment-state polling for static output. Netlify file-digest deploys publish built files and do not run project build commands; Studio accepts `dist/`, `build/`, or `out/` output, or a root static `index.html` project.
- Google Drive OAuth connection with encrypted Vault token storage and refresh-token retention. Media upload/download routing is not enabled in this connection-only step.
- Optional user-owned AI providers: OpenAI, Anthropic, Gemini, OpenRouter, Groq, Together AI, DeepSeek, Mistral, xAI, and custom OpenAI-compatible endpoints. If a user does not connect a provider, the existing ExpertsTeam AI gateway remains the default. When a personal provider fails, ExpertsTeam fallback is allowed only when the user has enough credits; only ExpertsTeam-served requests consume credits.

## Security notes

- OAuth state is encrypted, provider-bound, and time-limited; Supabase OAuth uses PKCE.
- OAuth tokens and user AI keys are stored in Supabase Vault and are not returned to the browser.
- Supabase browser runtime variables contain only the project URL and publishable/anon key. Service-role credentials are never injected into a browser build.
- Custom AI endpoints must use HTTPS and cannot target local/private IP addresses.
- ChatGPT subscriptions are not API credentials. Users who choose OpenAI must provide an OpenAI API key and pay OpenAI API usage separately.

## Remaining external setup

GitHub, Supabase, Vercel, and Netlify deployment actions are executable when the required account permissions and OAuth credentials are enabled. Stripe and Figma are not currently executable integrations. GitHub Pages deployment requires a linked GitHub repository and static site build output; dynamic server-side applications are not hosted by GitHub Pages. Google Drive upload, resumable chunk upload, download, and delete routing are implemented through the central platform storage connection; exactly one connected administrator Google Drive account and the Google Drive OAuth client credentials must be configured for this storage path. This is separate from a user's personal GitHub, Supabase, or Vercel connection.

## GitHub automatic synchronization

When a project owner enables **Auto-sync AI build changes** in the Studio GitHub panel, ExpertsTeam creates a repository-level GitHub webhook subscribed to push events. The callback is `/api/plugins/github/webhook`; GitHub signs each payload with a per-project secret encrypted at rest in the private `project_github_webhooks` table.

- The connected GitHub token must have repository hook administration permission (`admin:repo_hook`) as well as repository read/write access.
- Only pushes to the project's currently selected branch are considered.
- The webhook signature is checked against the raw request body using HMAC-SHA256.
- Duplicate deliveries and pushes to other branches are ignored.
- Remote changes are applied only when the local file revision still matches the last successful sync. If Studio has newer edits, automatic pull is skipped and marked as a conflict instead of overwriting local work.
- Disabling auto-sync removes the remote GitHub webhook and deletes its encrypted signing secret.
- Automatic webhook sync imports eligible text source files and binary assets, within bounded per-project file and storage limits. Internal runtime files and secret-bearing paths are excluded.


## Netlify source builds in DevStudio

DevStudio supports two distinct Netlify paths:

- **Git-connected source builds (recommended):** link a GitHub repository and push the latest saved workspace revision. DevStudio configures the Netlify Git repository, build command, base directory, and publish directory. Netlify installs dependencies and runs the build on its own build infrastructure.
- **Manual static deploy:** the file-digest API publishes an already-built static output directory. It does not run package scripts or host server-rendered applications. Draft mode creates a preview deploy without replacing production.

### Netlify OAuth app setup

1. Sign in to [Netlify](https://app.netlify.com/).
2. Open [User settings → Applications → OAuth applications](https://app.netlify.com/user/applications#oauth).
3. Create an OAuth application named **ExpertsTeam**.
4. Set its callback URL to exactly:
   `https://expertsteam.us.ci/api/plugins/netlify/callback`
5. Copy the generated **Client ID** and **Client Secret**.
6. In the Vercel project hosting ExpertsTeam, open **Settings → Environment Variables** and add:
   - `NETLIFY_OAUTH_CLIENT_ID` = OAuth Client ID
   - `NETLIFY_OAUTH_CLIENT_SECRET` = OAuth Client Secret
7. Add both to Production (and Preview if needed), save, and redeploy ExpertsTeam.
8. Open **Connections → Netlify → Connect Netlify** in ExpertsTeam and authorize your account.

Never put either credential in a `VITE_` variable, browser code, a project `.env` file, or GitHub. The OAuth secret belongs only in the ExpertsTeam server environment. Users do not need a separate Netlify API token when using OAuth.

### GitHub authorization for Netlify builds

Netlify's Git provider authorization is separate from ExpertsTeam's GitHub connection.

1. In your Netlify account, connect GitHub and install/authorize the Netlify GitHub App for the account or organization that owns the project repository.
2. Grant that app access to the exact repository linked in DevStudio. Private organization repositories may be subject to Netlify plan and repository-access restrictions.
3. In DevStudio, connect GitHub, link the repository, and push the latest saved project files.
4. Open **Deploy → Netlify deployment**, review the build command and publish directory, and select **Configure source builds**.

DevStudio refuses to configure a Git build when the saved project revision is newer than the last successful GitHub sync. Push first to avoid building a stale repository snapshot.

### Framework settings

- **Next.js:** default build command `npm run build`; Netlify's maintained Next.js adapter handles supported SSR, route handlers, server actions, and image optimization.
- **TanStack Start:** add `@netlify/vite-plugin-tanstack-start` to devDependencies and add `netlify()` beside `tanstackStart()` in the existing Vite plugin array. Default build command: `npm run build`; publish directory: `dist/client`. DevStudio checks for this adapter and will not silently publish a generic `index.html`.
- **React + Vite / Vue 3 Vite:** default build command `npm run build`; publish directory `dist`. This is for static SPA output.
- **Other frameworks:** use the framework's Netlify-supported adapter and set its real build command and publish directory. Do not treat server-rendered output as a static site.

### Environment variables, previews, and history

After a Netlify site is linked/configured, use the **Netlify environment variables** section in the Deploy panel. Values are sent server-to-server to Netlify, stored as secrets by default, and never read back into the browser. A new build/deploy is required for changed variables to take effect.

Connect the repository through Netlify's GitHub App to enable native branch builds and pull-request Deploy Previews. Previews do not replace production. DevStudio displays recent deploy state, branch/context, preview URL, and a link to Netlify's build details/logs.

### Netlify API references

- [Netlify API setup and authentication](https://docs.netlify.com/api-and-cli-guides/api-guides/get-started-with-api/)
- [Environment variable API](https://open-api.netlify.com/#tag/environmentVariables)
- [Build settings](https://docs.netlify.com/build/configure-builds/overview/)
- [TanStack Start on Netlify](https://docs.netlify.com/build/frameworks/framework-setup-guides/tanstack-start/)
- [Next.js on Netlify](https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/)
