-- Remove CPA and offerwall processing while preserving the shared credit ledger,
-- daily rewards, referrals, paid top-ups, and DevStudio credit-debt accounting.

drop function if exists public.admin_review_cpa_conversion(uuid, boolean, text);
drop function if exists public.start_cpa_offer(uuid);
drop function if exists public.process_cpa_grip_conversion(text, text);
drop function if exists public.process_mylead_offerwall_postback(
  text, uuid, text, integer, text, text, text, text,
  numeric, numeric, text, text, inet, text, text
);
drop function if exists public.process_offerwall_provider_event(
  text, text, uuid, text, integer, numeric, text, text, text, inet, jsonb
);

-- These tables contain only provider/offerwall-specific records. The general
-- ai_credit_transactions ledger is deliberately retained for account history.
drop table if exists public.mylead_postback_events cascade;
drop table if exists public.offerwall_provider_events cascade;
drop table if exists public.cpa_conversions cascade;
drop table if exists public.cpa_offers cascade;

-- Keep credit_debts: DevStudio usage/plan enforcement also relies on it.
