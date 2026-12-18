-- Enforce 30-day plan expiry in the actual multi-credit path used by Dev Studio agents.
CREATE OR REPLACE FUNCTION public.consume_ai_credits(
  p_amount integer,
  p_description text DEFAULT 'Agent request'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_remaining integer;
  v_free_allowance integer;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in to use Dev Studio.'; END IF;
  IF p_amount IS NULL OR p_amount < 1 OR p_amount > 3 THEN
    RAISE EXCEPTION 'Invalid AI credit amount.';
  END IF;

  SELECT ai_free_credits INTO v_free_allowance
    FROM public.site_settings WHERE id = 1;

  -- Expired paid credits are reduced to the current free allowance before
  -- every agent charge. This is the function called by the live agent path.
  UPDATE public.profiles
     SET ai_subscribed = false,
         ai_plan = 'free',
         ai_credits = LEAST(ai_credits, GREATEST(COALESCE(v_free_allowance, 100), 0)),
         ai_subscription_expires_at = NULL
   WHERE id = v_user
     AND ai_subscribed = true
     AND ai_subscription_expires_at IS NOT NULL
     AND ai_subscription_expires_at <= now();

  IF EXISTS (
    SELECT 1 FROM public.credit_debts
     WHERE user_id = v_user AND amount > 0
  ) THEN
    RAISE EXCEPTION 'A partner offer was reversed after its credits were used. Earn credits to clear this balance before using Dev Studio again.';
  END IF;

  UPDATE public.profiles
     SET ai_credits = ai_credits - p_amount
   WHERE id = v_user AND ai_credits >= p_amount
   RETURNING ai_credits INTO v_remaining;

  IF v_remaining IS NULL THEN
    RAISE EXCEPTION 'Not enough AI credits for this model. Choose a Dev Studio plan or earn more credits.';
  END IF;

  INSERT INTO public.ai_credit_transactions(user_id, amount, balance_after, source, description)
  VALUES (v_user, -p_amount, v_remaining, 'ai_usage', left(coalesce(p_description, 'Agent request'), 500));

  RETURN v_remaining;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_ai_credits(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_ai_credits(integer, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
