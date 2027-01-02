-- The plan list decides the price and credits of an order; the order table only checks sane ranges.
alter table public.studio_subscription_orders
  drop constraint studio_subscription_orders_amount_rwf_check,
  add constraint studio_subscription_orders_amount_rwf_check check (amount_rwf between 100 and 100000),
  drop constraint studio_subscription_orders_credits_granted_check,
  add constraint studio_subscription_orders_credits_granted_check check (credits_granted between 1 and 100000);
