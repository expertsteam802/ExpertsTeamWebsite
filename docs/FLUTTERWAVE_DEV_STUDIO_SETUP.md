# Dev Studio Rwanda checkout

## Plans

- Starter: 500 RWF (display estimate $0.34), 25,000 AI credits, 30 days.
- Pro: 1,000 RWF (display estimate $0.68), 100,000 AI credits, 30 days.
- Free: 100 baseline AI credits; additional credits are available through daily rewards, referrals, and credit purchases.

Paid plans do not auto-renew. Renewals extend an active plan by 30 days and reset the plan allowance to the purchased tier.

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
