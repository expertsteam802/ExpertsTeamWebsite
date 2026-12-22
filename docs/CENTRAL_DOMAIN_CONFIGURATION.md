# Central domain configuration

ExpertsTeam uses one canonical application origin: `APP_URL`.

## Change the domain

1. In Vercel, open the `expertsteam` project → Settings → Environment Variables.
2. Set `APP_URL` to the new HTTPS origin only, for example `https://example.com` (no trailing path, query, or hash).
3. Apply it to Production, Preview, and Development only where those deployments should use the same canonical domain.
4. Redeploy. The build injects this same value into browser metadata and synchronizes `robots.txt` and `sitemap.xml`; server callbacks, Stripe/Flutterwave returns, plugin OAuth callbacks, webhook URLs, legacy-domain redirects, published-app attribution, and YouTube embed origins read the shared configuration.

Do not set a separate `VITE_APP_URL`; the build injects `APP_URL` for client-side metadata.

## Supabase Auth (external dashboard setting)

The app can generate correct redirect URLs, but Supabase Auth's allow-list is managed by Supabase and is not changed by the app's `APP_URL` setting.

In Supabase Dashboard → Authentication → URL Configuration:
- Set **Site URL** to the new origin.
- Add the new origin's required callback/redirect URLs, including `https://example.com/**` (or the exact redirect paths you use).
- Keep the old origin temporarily during migration if users still arrive through it; remove it only after the migration is complete.

## Supabase Edge Functions

Set the Edge Function secret `APP_URL` to the same origin for the `web-push-delivery` and `published-app` functions, then redeploy those functions. This keeps CORS/VAPID origin and published-app attribution aligned.

## OAuth provider consoles and payment webhooks

External providers maintain their own callback allow-lists. Update the registered callback URLs to the new origin:
- GitHub / Google / other enabled OAuth provider callback URLs: `https://example.com/api/plugins/{provider}/callback`.
- Flutterwave webhook: `https://example.com/api/flutterwave/studio/webhook`.

Update any Stripe or other provider allow-lists only if that provider has a configured domain restriction. Keep the existing secrets; changing a domain does not require rotating API keys.

## Safety checks after changing domains

- Verify signup, email verification, Google sign-in, password reset, and sign-out/sign-in.
- Verify paid credit checkout and Flutterwave plan checkout/return.
- Verify plugin OAuth connections and GitHub webhook delivery.
- Verify push subscription/delivery and published app attribution.
- Verify canonical tags, Open Graph URLs, `robots.txt`, and `sitemap.xml`.

A domain change is not complete until DNS and HTTPS are active and the external Supabase/provider allow-lists are updated.
