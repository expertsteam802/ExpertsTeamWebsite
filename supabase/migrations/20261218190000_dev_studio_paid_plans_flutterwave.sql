-- Rwanda-ready Dev Studio subscriptions with verified Flutterwave settlement.
-- Starter: 500 RWF / 25,000 AI credits / 30 days.
-- Pro: 1,000 RWF / 100,000 AI credits / 30 days.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS ai_plan text NOT NULL DEFAULT 'free';
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_ai_plan_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_ai_plan_check
  CHECK (ai_plan IN ('free', 'starter', 'pro'));

CREATE TABLE IF NOT EXISTS public.studio_subscription_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_code text NOT NULL CHECK (plan_code IN ('starter', 'pro')),
  amount_rwf integer NOT NULL CHECK (amount_rwf IN (500, 1000)),
  credits_granted integer NOT NULL CHECK (credits_granted IN (25000, 100000)),
  currency text NOT NULL DEFAULT 'RWF' CHECK (currency = 'RWF'),
  tx_ref text NOT NULL UNIQUE,
  checkout_url text,
  flutterwave_transaction_id text UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'expired')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS studio_subscription_orders_user_created_idx
  ON public.studio_subscription_orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS studio_subscription_orders_status_created_idx
  ON public.studio_subscription_orders(status, created_at DESC);

ALTER TABLE public.studio_subscription_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members view own Dev Studio subscription orders" ON public.studio_subscription_orders;
CREATE POLICY "Members view own Dev Studio subscription orders"
  ON public.studio_subscription_orders FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role));
GRANT SELECT ON public.studio_subscription_orders TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.studio_subscription_orders FROM anon, authenticated;

ALTER TABLE public.ai_credit_transactions DROP CONSTRAINT IF EXISTS ai_credit_transactions_source_check;
ALTER TABLE public.ai_credit_transactions ADD CONSTRAINT ai_credit_transactions_source_check
  CHECK (source = ANY (ARRAY[
    'cpa_reward','admin_adjustment','ai_usage','welcome_bonus','refund',
    'daily_streak','referral_bonus','creator_tip','credit_topup',
    'offerwall_reward','offerwall_reversal','subscription'
  ]));

CREATE OR REPLACE FUNCTION public.create_studio_subscription_order(p_plan_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_amount integer;
  v_credits integer;
  v_order public.studio_subscription_orders%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in before choosing a Dev Studio plan.'; END IF;
  IF p_plan_code = 'starter' THEN
    v_amount := 500; v_credits := 25000;
  ELSIF p_plan_code = 'pro' THEN
    v_amount := 1000; v_credits := 100000;
  ELSE
    RAISE EXCEPTION 'Choose a valid Dev Studio plan.';
  END IF;

  UPDATE public.studio_subscription_orders
     SET status = 'expired', updated_at = now()
   WHERE user_id = v_user AND plan_code = p_plan_code
     AND status = 'pending' AND created_at < now() - interval '30 minutes';

  SELECT * INTO v_order
    FROM public.studio_subscription_orders
   WHERE user_id = v_user AND plan_code = p_plan_code
     AND status = 'pending' AND created_at >= now() - interval '30 minutes'
   ORDER BY created_at DESC LIMIT 1;

  IF v_order.id IS NULL THEN
    INSERT INTO public.studio_subscription_orders(user_id, plan_code, amount_rwf, credits_granted, tx_ref)
    VALUES (v_user, p_plan_code, v_amount, v_credits,
      'ETS-' || upper(replace(gen_random_uuid()::text, '-', '')))
    RETURNING * INTO v_order;
  END IF;

  RETURN jsonb_build_object(
    'id', v_order.id, 'plan_code', v_order.plan_code,
    'amount_rwf', v_order.amount_rwf, 'credits_granted', v_order.credits_granted,
    'tx_ref', v_order.tx_ref, 'status', v_order.status, 'checkout_url', v_order.checkout_url
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_studio_subscription_order(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_studio_subscription_order(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_flutterwave_studio_subscription(
  p_order_id uuid, p_tx_ref text, p_transaction_id text, p_amount numeric, p_currency text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := current_setting('request.jwt.claim.role', true);
  v_order public.studio_subscription_orders%ROWTYPE;
  v_balance integer;
  v_expiry timestamptz;
BEGIN
  IF coalesce(v_role, '') <> 'service_role' THEN
    RAISE EXCEPTION 'Flutterwave settlement requires service-role authentication.';
  END IF;
  IF coalesce(p_transaction_id, '') = '' OR coalesce(p_tx_ref, '') = '' THEN
    RAISE EXCEPTION 'Missing Flutterwave transaction identifiers.';
  END IF;
  IF upper(coalesce(p_currency, '')) <> 'RWF' OR p_amount IS NULL THEN
    RAISE EXCEPTION 'Payment currency or amount is invalid.';
  END IF;

  SELECT * INTO v_order FROM public.studio_subscription_orders WHERE id = p_order_id FOR UPDATE;
  IF v_order.id IS NULL THEN RAISE EXCEPTION 'Dev Studio payment order not found.'; END IF;
  IF v_order.status = 'paid' THEN
    IF v_order.flutterwave_transaction_id = p_transaction_id THEN
      RETURN jsonb_build_object('ok', true, 'duplicate', true);
    END IF;
    RAISE EXCEPTION 'This order has already been settled by another transaction.';
  END IF;
  IF v_order.status <> 'pending' OR v_order.tx_ref <> p_tx_ref
     OR v_order.currency <> upper(p_currency) OR p_amount < v_order.amount_rwf THEN
    RAISE EXCEPTION 'Flutterwave payment does not match the pending order.';
  END IF;

  UPDATE public.profiles
     SET ai_subscribed = true,
         ai_plan = v_order.plan_code,
         ai_credits = v_order.credits_granted,
         ai_subscription_expires_at = GREATEST(now(), coalesce(ai_subscription_expires_at, now())) + interval '30 days'
   WHERE id = v_order.user_id
   RETURNING ai_credits, ai_subscription_expires_at INTO v_balance, v_expiry;
  IF v_balance IS NULL THEN RAISE EXCEPTION 'Member profile is unavailable.'; END IF;

  INSERT INTO public.ai_credit_transactions(user_id, amount, balance_after, source, reference_id, description)
  VALUES (v_order.user_id, v_order.credits_granted, v_balance, 'subscription', v_order.id,
    'Verified Flutterwave Dev Studio ' || upper(v_order.plan_code) || ' plan');

  UPDATE public.studio_subscription_orders
     SET status = 'paid', flutterwave_transaction_id = p_transaction_id,
         paid_at = now(), updated_at = now()
   WHERE id = v_order.id;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'plan', v_order.plan_code,
    'credits', v_balance, 'expires_at', v_expiry);
END;
$$;
REVOKE ALL ON FUNCTION public.complete_flutterwave_studio_subscription(uuid, text, text, numeric, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_flutterwave_studio_subscription(uuid, text, text, numeric, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.consume_ai_credit()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  remaining integer;
  free_allowance integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to use Dev Studio AI.'; END IF;
  SELECT ai_free_credits INTO free_allowance FROM public.site_settings WHERE id = 1;

  UPDATE public.profiles
     SET ai_subscribed = false,
         ai_plan = 'free',
         ai_credits = LEAST(ai_credits, GREATEST(COALESCE(free_allowance, 100), 0)),
         ai_subscription_expires_at = NULL
   WHERE id = auth.uid()
     AND ai_subscribed = true
     AND ai_subscription_expires_at IS NOT NULL
     AND ai_subscription_expires_at <= now();

  UPDATE public.profiles SET ai_credits = ai_credits - 1
   WHERE id = auth.uid() AND ai_credits > 0
   RETURNING ai_credits INTO remaining;
  IF remaining IS NULL THEN
    RAISE EXCEPTION 'You have no AI credits remaining. Choose a Dev Studio plan or earn more free credits.';
  END IF;
  RETURN remaining;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_ai_credit() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_ai_credit() TO authenticated;
-- The broader creators/admin policy already includes each user's own auth events.
-- Removing the redundant SELECT policy avoids duplicate permissive-policy evaluation.
DROP POLICY IF EXISTS "Users read own auth events" ON public.auth_events;

-- Keep legacy admin-configured navigation labels aligned with the public Dev Studio name.
UPDATE public.site_settings
   SET site_branding_settings = jsonb_set(
     jsonb_set(
       coalesce(site_branding_settings, '{}'::jsonb),
       '{siteNavigation,expertai}', '"Dev Studio"'::jsonb, true
     ),
     '{siteNavigation,intelligence}', '"Dev Studio"'::jsonb, true
   ),
   updated_at = now()
 WHERE id = 1;

NOTIFY pgrst, 'reload schema';
