# ExpertsTeam authentication and abuse-protection audit — 2026-12-26

## Scope and verification

Repository: `expertsteam802/ExpertsTeamWebsite`, branch `main`.

This audit covers the source-level email/password flows and a live read-only Supabase Security Advisor check for project `btphazswhmkkuuyulqpt`. It is not a penetration test. Cloudflare and hosted Supabase dashboard settings cannot be changed through the repository.

## Implemented in source

- Added a forgot-password action using Supabase `resetPasswordForEmail`.
- Added a dedicated `/reset-password` page that requires a valid Supabase session before accepting a new password, checks password confirmation, updates the password, and signs out before returning to sign-in.
- Uses the canonical `APP_URL` for confirmation and recovery redirects.
- Added resend-confirmation support for accounts awaiting email verification.
- Added an optional Cloudflare Turnstile widget to email sign-in, sign-up, resend-confirmation and password-reset request flows. It activates only when `VITE_TURNSTILE_SITE_KEY` is configured. The token is passed to Supabase Auth and the widget is reset after an attempt.
- Set local Supabase Auth email confirmations to enabled in `supabase/config.toml`.
- Sign-up and recovery UI require at least 8 characters. The hosted Supabase Auth password policy must also be configured in the dashboard; client-side checks alone are not a security boundary.

## Required production dashboard setup

These steps are not completed by a GitHub commit:

1. **Supabase email confirmation:** In Authentication → Sign In / Providers, enable email confirmations. Hosted-project settings are separate from this repository's local `supabase/config.toml`.
2. **Redirect allow-list:** Set the Site URL to `https://expertsteam.us.ci` and allow the exact redirect URLs `https://expertsteam.us.ci/auth` and `https://expertsteam.us.ci/reset-password`. Add any intentionally used production hostname variants separately.
3. **SMTP:** Configure a verified custom SMTP sender for confirmation and recovery mail. Supabase's built-in sender is restricted and is not suitable for reliable public production email delivery.
4. **Password policy:** Set a minimum of at least 8 characters and the desired complexity in hosted Auth settings. Enable leaked-password protection where the plan supports it. A live Security Advisor check on 2026-12-26 reports leaked-password protection as disabled.
5. **Turnstile:** Create a Cloudflare Turnstile widget restricted to `expertsteam.us.ci` (and only any additional hostnames actually used). Add its public site key to Vercel as `VITE_TURNSTILE_SITE_KEY`. In Supabase Authentication → Bot and Abuse Protection, select Cloudflare Turnstile, enter the Turnstile secret key, enable CAPTCHA, and save. Do not enable Supabase CAPTCHA until both the frontend site key and Supabase secret are configured; otherwise sign-in, sign-up and recovery requests will be rejected.
6. **Test all email flows:** Test new sign-up, confirmation, resend, normal sign-in, unknown-email reset request, valid recovery link, expired/reused recovery link, and successful password update using a non-admin test account.

## IP and Cloudflare boundary

The website's browser Supabase client calls the Supabase Auth API directly at the project's Supabase hostname. A Cloudflare WAF/rate-limit rule on `expertsteam.us.ci` does not automatically inspect or rate-limit those direct requests. Use Supabase Auth's native per-IP rate limits and its integrated Turnstile verification for Auth endpoints. Use Cloudflare WAF/rate-limit rules for requests that actually pass through the proxied ExpertsTeam zone (for example, selected application API routes). Do not trust arbitrary client-supplied `X-Forwarded-For` values as an authenticated visitor IP.

Cloudflare Turnstile tokens expire after five minutes and are single-use. The implementation resets the widget after each attempt so a fresh token is obtained.

**Live IP-rate-limit note:** the public RPC `record_public_project_event` reads `cf-connecting-ip`, `x-real-ip`, then the first `x-forwarded-for` value from PostgREST's `request.headers`, hashes that value for a 30-per-minute per-IP bucket, and also applies a 300-per-minute per-project bucket. Because this RPC is called directly on Supabase rather than through the ExpertsTeam Cloudflare zone, verify that the Supabase gateway overwrites these headers before relying on them as trusted client IPs. If client-provided values can pass through, the per-IP bucket may be spoofable; the project-wide bucket is only a secondary guard. Do not replace this with `inet_client_addr()` without testing because database connections may be pooled.

**Positive control observed:** `ai_chat_shares.token` is generated from a random UUID with hyphens removed (32 hexadecimal characters, 128 bits), and `get_public_ai_chat_share` returns only non-revoked rows matching that exact token. Continue to keep share tokens unguessable and revocation enforced.

## Live Supabase Security Advisor findings

Read-only check executed 2026-12-26 against the active ExpertsTeam Supabase project:

- **Leaked Password Protection Disabled** — one warning. Enable this in hosted Auth settings (plan eligibility applies).
- **Public SECURITY DEFINER RPCs callable by anon** — two warnings:
  - `public.get_public_ai_chat_share(p_token text)`
  - `public.record_public_project_event(p_slug text, p_event_type text, p_route_path text)`
  These may be intentional public endpoints, but their SQL must be reviewed for strict input validation, token/slug scoping, and least-privilege access. Do not blindly revoke them if public sharing/analytics depends on them.
- **Authenticated SECURITY DEFINER RPCs callable by authenticated** — 34 warnings (the advisor returns up to 20 affected examples). These need function-by-function review of ownership checks, role checks, and allowed side effects. The fact that a signed-in role can execute a function is not automatically a vulnerability; many app RPCs intentionally require authenticated execution. Do not blanket-revoke them.
- **RLS enabled with no policies** — 13 informational findings, including private/internal tables. Verify that each table is intentionally inaccessible through PostgREST and that privileged server-side access is scoped correctly. No RLS policies were changed during this audit.

## Remaining production verification

- Hosted Supabase confirmation, SMTP, password policy, Turnstile secret and redirect allow-list are not confirmed from the GitHub repository.
- No real mailbox test, live password-reset click-through, Cloudflare widget verification, brute-force test, or account-enumeration test was run.
- No Cloudflare zone/WAF configuration was read or modified because no Cloudflare account integration or API token is connected to this workspace.
