# Dev Studio Rwanda checkout

## Plans

The database table `public.studio_plans` is what the site enforces. `src/lib/studio-plans.ts` describes the same numbers on the page, and a test keeps both equal.

| Plan | Price for 30 days | Credits every day | Extra credits, never expire | Shared machine time a month |
| --- | --- | --- | --- | --- |
| Free | 0 | 15 | 0 | 2 h |
| Starter | 1,000 RWF (about $0.70) | 50 | 300 | 6 h |
| Pro | 2,900 RWF (about $2) | 150 | 1,000 | 20 h |

Questions are free, a change costs 1 credit, the stronger mode costs 3, and a failed change costs nothing. Daily credits are used before extra credits.

All members together can use `site_settings.studio_machine_minutes_cap` minutes of shared machines a month (18,000 by default, about $14 at $0.047 an hour). Lower it to spend less, and 0 turns the shared machines off.

Paid plans do not auto-renew. Paying again adds 30 days to the time that is left. Extra credits are never taken away.

## Provider

The implementation uses Flutterwave Standard hosted checkout with:
- RWF as the charged currency.
- Card and Rwanda Mobile Money payment options. Flutterwave displays the networks enabled for the merchant account.
- A signed webhook plus server-side transaction verification before granting a plan.
- A verified return handler so members see activation immediately after a successful redirect.

## Required server environment

Set these in the Vercel Production environment (and Preview if you want to test there):

- FLW_SECRET_KEY: Flutterwave secret key. Never expose this in a browser variable.
- FLW_WEBHOOK_SECRET_HASH: the exact webhook secret hash configured in Flutterwave.
- APP_URL: canonical HTTPS origin from the Vercel deployment. See `docs/CENTRAL_DOMAIN_CONFIGURATION.md`.

After deploying, configure this webhook URL in Flutterwave:
`${APP_URL}/api/flutterwave/studio/webhook`

Enable card and Rwanda Mobile Money in the Flutterwave merchant dashboard. If the app sends `payment_options` per transaction, disable **Enable Dashboard Payment Options** in Account Settings so those per-payment options are honored. Confirm the available Rwanda networks in the hosted checkout, complete Flutterwave KYC, and test with test credentials before switching to live credentials.

## Settlement protections

The browser never grants credits. The server creates an order with a fixed plan price, Flutterwave's transaction verification endpoint confirms transaction ID, reference, currency and amount, and a service-role-only database function atomically applies the entitlement. Duplicate webhook deliveries are idempotent.

Mobile Money may settle asynchronously. A pending payment does not activate a plan; Flutterwave's successful webhook or the verified return handler does.
