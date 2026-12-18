-- The Dev Studio plan label is an entitlement and must not be user-editable.
CREATE OR REPLACE FUNCTION public.guard_profile_entitlements()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Trusted database-owned functions and admins may grant or consume entitlements.
  IF current_user IN ('postgres', 'service_role', 'supabase_admin')
     OR public.has_role(auth.uid(), 'admin') THEN
    RETURN NEW;
  END IF;

  IF NEW.ai_credits IS DISTINCT FROM OLD.ai_credits
     OR NEW.ai_subscribed IS DISTINCT FROM OLD.ai_subscribed
     OR NEW.ai_subscription_expires_at IS DISTINCT FROM OLD.ai_subscription_expires_at
     OR NEW.ai_plan IS DISTINCT FROM OLD.ai_plan
     OR NEW.is_subscribed IS DISTINCT FROM OLD.is_subscribed
     OR NEW.storage_quota_bytes IS DISTINCT FROM OLD.storage_quota_bytes
     OR NEW.bonus_bytes IS DISTINCT FROM OLD.bonus_bytes THEN
    RAISE EXCEPTION 'Subscription and AI credit balances can only be changed by the platform.';
  END IF;

  RETURN NEW;
END;
$$;
NOTIFY pgrst, 'reload schema';
