-- Cover foreign-key lookups used by payment review and MyLead conversion cleanup.
-- These indexes are intentionally separate from the existing status/user indexes.
create index if not exists idx_credit_topup_orders_reviewed_by_fk
  on public.credit_topup_orders (reviewed_by);

create index if not exists idx_credit_topup_rates_updated_by_fk
  on public.credit_topup_rates (updated_by);

create index if not exists idx_mylead_postback_events_cpa_conversion_id_fk
  on public.mylead_postback_events (cpa_conversion_id);
