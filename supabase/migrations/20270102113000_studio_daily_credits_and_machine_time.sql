-- DevStudio plans: credits that refill every day, extra credits that never expire,
-- and a monthly allowance of time on the machine ExpertsTeam pays for.

create table if not exists public.studio_plans (
  code text primary key check (code in ('free', 'starter', 'pro')),
  name text not null,
  price_rwf integer not null check (price_rwf >= 0),
  daily_credits integer not null check (daily_credits >= 0),
  extra_credits integer not null check (extra_credits >= 0),
  machine_minutes integer not null check (machine_minutes >= 0),
  hide_badge boolean not null default false,
  sort_order smallint not null,
  updated_at timestamptz not null default now()
);

insert into public.studio_plans (code, name, price_rwf, daily_credits, extra_credits, machine_minutes, hide_badge, sort_order)
values
  ('free', 'Free', 0, 15, 0, 120, false, 1),
  ('starter', 'Starter', 1000, 50, 300, 360, true, 2),
  ('pro', 'Pro', 2900, 150, 1000, 1200, true, 3)
on conflict (code) do update set
  name = excluded.name, price_rwf = excluded.price_rwf, daily_credits = excluded.daily_credits,
  extra_credits = excluded.extra_credits, machine_minutes = excluded.machine_minutes,
  hide_badge = excluded.hide_badge, sort_order = excluded.sort_order, updated_at = now();

alter table public.studio_plans enable row level security;
create policy "Anyone can read the DevStudio plans" on public.studio_plans for select using (true);
revoke insert, update, delete, truncate on public.studio_plans from anon, authenticated;
grant select on public.studio_plans to anon, authenticated;
grant all on public.studio_plans to service_role;

create table if not exists public.studio_credit_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  used integer not null default 0 check (used >= 0),
  primary key (user_id, day)
);
alter table public.studio_credit_days enable row level security;
create policy "Members read their own daily credit use" on public.studio_credit_days
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.studio_credit_days from anon;
revoke insert, update, delete, truncate on public.studio_credit_days from authenticated;
grant select on public.studio_credit_days to authenticated;
grant all on public.studio_credit_days to service_role;

-- One row for each run of a shared machine. Members' own machines are not recorded.
create table if not exists public.studio_machine_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid,
  machine_name text not null unique,
  kind text not null check (kind in ('agent', 'server')),
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  ended_at timestamptz,
  used_seconds integer not null default 0 check (used_seconds >= 0)
);
create index if not exists studio_machine_runs_user_started_idx on public.studio_machine_runs (user_id, started_at desc);
create index if not exists studio_machine_runs_started_idx on public.studio_machine_runs (started_at);
alter table public.studio_machine_runs enable row level security;
create policy "Members read their own machine time" on public.studio_machine_runs
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.studio_machine_runs from anon;
revoke insert, update, delete, truncate on public.studio_machine_runs from authenticated;
grant select on public.studio_machine_runs to authenticated;
grant all on public.studio_machine_runs to service_role;

alter table public.ai_credit_transactions
  add column if not exists daily_credits integer not null default 0 check (daily_credits >= 0);
comment on column public.ai_credit_transactions.daily_credits is
  'How many of the spent credits came from the daily allowance instead of the balance.';

-- Safety limit for everyone together, so the shared machine account is never drained.
alter table public.site_settings
  add column if not exists studio_machine_minutes_cap integer not null default 18000
  check (studio_machine_minutes_cap between 0 and 1000000);

create or replace function public.studio_active_plan(p_user uuid)
returns public.studio_plans
language sql stable security definer set search_path to ''
as $$
  select plan.* from public.studio_plans plan
   where plan.code = coalesce((
     select profile.ai_plan from public.profiles profile
      where profile.id = p_user and profile.ai_subscribed
        and (profile.ai_subscription_expires_at is null or profile.ai_subscription_expires_at > now())
   ), 'free');
$$;

-- A run that is still open counts until it was last seen plus at most 30 idle minutes,
-- because an unused machine switches itself off after that.
create or replace function public.studio_machine_seconds(p_user uuid)
returns integer
language sql stable security definer set search_path to ''
as $$
  select coalesce(sum(run.used_seconds + case when run.ended_at is null
           then least(extract(epoch from now() - run.last_seen_at), 1800)::integer else 0 end), 0)::integer
    from public.studio_machine_runs run
   where (p_user is null or run.user_id = p_user)
     and run.started_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
$$;

create or replace function public.get_my_studio_usage()
returns jsonb
language plpgsql stable security definer set search_path to ''
as $$
declare
  v_user uuid := auth.uid();
  v_plan public.studio_plans%rowtype;
  v_used integer;
  v_balance integer;
  v_expires timestamptz;
  v_seconds integer;
  v_today date := (now() at time zone 'UTC')::date;
begin
  if v_user is null then raise exception 'Sign in to see your usage.'; end if;
  select * into v_plan from public.studio_active_plan(v_user);
  select ai_credits, case when v_plan.code = 'free' then null else ai_subscription_expires_at end
    into v_balance, v_expires from public.profiles where id = v_user;
  select used into v_used from public.studio_credit_days where user_id = v_user and day = v_today;
  v_used := least(coalesce(v_used, 0), v_plan.daily_credits);
  v_seconds := public.studio_machine_seconds(v_user);
  return jsonb_build_object(
    'plan', v_plan.code,
    'plan_name', v_plan.name,
    'expires_at', v_expires,
    'daily_limit', v_plan.daily_credits,
    'daily_used', v_used,
    'daily_left', v_plan.daily_credits - v_used,
    'balance', coalesce(v_balance, 0),
    'available', v_plan.daily_credits - v_used + coalesce(v_balance, 0),
    'resets_at', (v_today + 1)::timestamp at time zone 'UTC',
    'machine_minutes_limit', v_plan.machine_minutes,
    'machine_minutes_used', least(ceil(v_seconds / 60.0)::integer, v_plan.machine_minutes),
    'machine_resets_at', (date_trunc('month', now() at time zone 'UTC') + interval '1 month') at time zone 'UTC',
    'unlimited', public.has_role(v_user, 'admin')
  );
end;
$$;

-- Today's credits are spent first; the balance is only used when they run out.
create or replace function public.consume_ai_credits(p_amount integer, p_description text default 'Agent request'::text)
returns integer
language plpgsql security definer set search_path to ''
as $$
declare
  v_user uuid := auth.uid();
  v_plan public.studio_plans%rowtype;
  v_today date := (now() at time zone 'UTC')::date;
  v_balance integer;
  v_used integer;
  v_daily integer;
begin
  if v_user is null then raise exception 'Sign in to use DevStudio.'; end if;
  if p_amount is null or p_amount < 1 or p_amount > 3 then raise exception 'Invalid AI credit amount.'; end if;

  -- An ended plan goes back to Free. Unused extra credits stay with the member.
  update public.profiles
     set ai_subscribed = false, ai_plan = 'free', ai_subscription_expires_at = null
   where id = v_user and ai_subscribed
     and ai_subscription_expires_at is not null and ai_subscription_expires_at <= now();

  if exists (select 1 from public.credit_debts where user_id = v_user and amount > 0) then
    raise exception 'A partner offer was reversed after its credits were used. Earn credits to clear this balance before using DevStudio again.';
  end if;

  select ai_credits into v_balance from public.profiles where id = v_user for update;
  if v_balance is null then raise exception 'Your member profile could not be found.'; end if;
  select * into v_plan from public.studio_active_plan(v_user);

  insert into public.studio_credit_days (user_id, day) values (v_user, v_today) on conflict do nothing;
  select used into v_used from public.studio_credit_days where user_id = v_user and day = v_today for update;
  v_daily := least(p_amount, greatest(v_plan.daily_credits - v_used, 0));
  if v_balance < p_amount - v_daily then
    raise exception 'You have used today''s credits. New free credits arrive tomorrow, or you can choose a plan to keep going now.';
  end if;

  update public.studio_credit_days set used = used + v_daily where user_id = v_user and day = v_today;
  if p_amount > v_daily then
    update public.profiles set ai_credits = ai_credits - (p_amount - v_daily)
     where id = v_user returning ai_credits into v_balance;
  end if;

  insert into public.ai_credit_transactions (user_id, amount, daily_credits, balance_after, source, description)
  values (v_user, -p_amount, v_daily, v_balance, 'ai_usage', left(coalesce(p_description, 'Agent request'), 500));

  return v_balance + greatest(v_plan.daily_credits - v_used - v_daily, 0);
end;
$$;

create or replace function public.consume_ai_credit()
returns integer
language sql security definer set search_path to ''
as $$ select public.consume_ai_credits(1, 'AI request'); $$;

-- Free credits now refill by themselves every day. Older pages that still call this only read the total.
create or replace function public.claim_free_ai_credits()
returns integer
language sql security definer set search_path to ''
as $$ select (public.get_my_studio_usage() ->> 'available')::integer; $$;

create or replace function public.create_studio_subscription_order(p_plan_code text)
returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
  v_user uuid := auth.uid();
  v_plan public.studio_plans%rowtype;
  v_active public.studio_plans%rowtype;
  v_order public.studio_subscription_orders%rowtype;
begin
  if v_user is null then raise exception 'Sign in before choosing a DevStudio plan.'; end if;
  select * into v_plan from public.studio_plans where code = p_plan_code and price_rwf > 0;
  if v_plan.code is null then raise exception 'Choose a valid DevStudio plan.'; end if;
  select * into v_active from public.studio_active_plan(v_user);
  if v_active.price_rwf > v_plan.price_rwf then
    raise exception 'Your % plan is still active and includes more. You can choose % when it ends.', v_active.name, v_plan.name;
  end if;

  update public.studio_subscription_orders
     set status = 'expired', updated_at = now()
   where user_id = v_user and plan_code = p_plan_code and status = 'pending'
     and (created_at < now() - interval '30 minutes' or amount_rwf <> v_plan.price_rwf);

  select * into v_order from public.studio_subscription_orders
   where user_id = v_user and plan_code = p_plan_code and status = 'pending'
   order by created_at desc limit 1;

  if v_order.id is null then
    insert into public.studio_subscription_orders (user_id, plan_code, amount_rwf, credits_granted, tx_ref)
    values (v_user, p_plan_code, v_plan.price_rwf, v_plan.extra_credits,
      'ETS-' || upper(replace(gen_random_uuid()::text, '-', '')))
    returning * into v_order;
  end if;

  return jsonb_build_object(
    'id', v_order.id, 'plan_code', v_order.plan_code,
    'amount_rwf', v_order.amount_rwf, 'credits_granted', v_order.credits_granted,
    'daily_credits', v_plan.daily_credits, 'plan_name', v_plan.name,
    'tx_ref', v_order.tx_ref, 'status', v_order.status, 'checkout_url', v_order.checkout_url
  );
end;
$$;

create or replace function public.complete_flutterwave_studio_subscription(
  p_order_id uuid, p_tx_ref text, p_transaction_id text, p_amount numeric, p_currency text
) returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
  v_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), auth.role());
  v_order public.studio_subscription_orders%rowtype;
  v_active public.studio_plans%rowtype;
  v_price integer;
  v_left interval := interval '0';
  v_balance integer;
  v_expiry timestamptz;
begin
  if coalesce(v_role, '') <> 'service_role' then
    raise exception 'Flutterwave settlement requires service-role authentication.';
  end if;
  if coalesce(p_transaction_id, '') = '' or coalesce(p_tx_ref, '') = '' then
    raise exception 'Missing Flutterwave transaction identifiers.';
  end if;
  if upper(coalesce(p_currency, '')) <> 'RWF' or p_amount is null then
    raise exception 'Payment currency or amount is invalid.';
  end if;

  select * into v_order from public.studio_subscription_orders where id = p_order_id for update;
  if v_order.id is null then raise exception 'Dev Studio payment order not found.'; end if;
  if v_order.status = 'paid' then
    if v_order.flutterwave_transaction_id = p_transaction_id then
      return jsonb_build_object('ok', true, 'duplicate', true);
    end if;
    raise exception 'This order has already been settled by another transaction.';
  end if;
  -- A payment can arrive after its order expired. The money was still paid, so it still counts.
  if v_order.status not in ('pending', 'expired') or v_order.tx_ref <> p_tx_ref
     or v_order.currency <> upper(p_currency) or p_amount < v_order.amount_rwf then
    raise exception 'Flutterwave payment does not match the pending order.';
  end if;

  -- Time left on the current plan is kept. When the plan changes it is converted by price.
  select * into v_active from public.studio_active_plan(v_order.user_id);
  select price_rwf into v_price from public.studio_plans where code = v_order.plan_code;
  if v_active.price_rwf > 0 then
    select greatest(coalesce(ai_subscription_expires_at, now()) - now(), interval '0') into v_left
      from public.profiles where id = v_order.user_id;
    if v_active.code <> v_order.plan_code then
      v_left := v_left * (v_active.price_rwf::double precision / v_price);
    end if;
  end if;

  update public.profiles
     set ai_subscribed = true, ai_plan = v_order.plan_code,
         ai_credits = ai_credits + v_order.credits_granted,
         ai_subscription_expires_at = now() + v_left + interval '30 days'
   where id = v_order.user_id
   returning ai_credits, ai_subscription_expires_at into v_balance, v_expiry;
  if v_balance is null then raise exception 'Member profile is unavailable.'; end if;

  insert into public.ai_credit_transactions (user_id, amount, balance_after, source, reference_id, description)
  values (v_order.user_id, v_order.credits_granted, v_balance, 'subscription', v_order.id,
    initcap(v_order.plan_code) || ' plan · extra credits');

  update public.studio_subscription_orders
     set status = 'paid', flutterwave_transaction_id = p_transaction_id, paid_at = now(), updated_at = now()
   where id = v_order.id;

  return jsonb_build_object('ok', true, 'duplicate', false, 'plan', v_order.plan_code,
    'credits', v_balance, 'expires_at', v_expiry);
end;
$$;

-- Asked by the server before it starts a shared machine.
create or replace function public.studio_machine_allowance(p_user uuid)
returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
  v_plan public.studio_plans%rowtype;
  v_cap integer;
  v_all integer := public.studio_machine_seconds(null);
  v_left integer;
  v_open integer;
  v_reason text;
begin
  select * into v_plan from public.studio_active_plan(p_user);
  select studio_machine_minutes_cap into v_cap from public.site_settings where id = 1;
  v_left := least(v_plan.machine_minutes - public.studio_machine_seconds(p_user) / 60, coalesce(v_cap, 18000) - v_all / 60);
  if public.has_role(p_user, 'admin') then
    return jsonb_build_object('allowed', true, 'unlimited', true, 'minutes_left', null);
  end if;
  select count(*) into v_open from public.studio_machine_runs
   where user_id = p_user and ended_at is null and last_seen_at > now() - interval '30 minutes';
  v_reason := case
    when v_all / 60 >= coalesce(v_cap, 18000) then 'platform'
    when v_left < 1 then 'plan'
    when v_open >= 2 then 'busy'
  end;
  return jsonb_build_object('allowed', v_reason is null, 'unlimited', false,
    'minutes_left', greatest(v_left, 0), 'reason', v_reason);
end;
$$;

-- Start, heartbeat and end of a run. Returns the minutes that are left.
create or replace function public.record_studio_machine(
  p_user uuid, p_project uuid, p_machine text, p_kind text, p_event text, p_seconds integer default 0
) returns jsonb
language plpgsql security definer set search_path to ''
as $$
begin
  if p_event = 'start' then
    insert into public.studio_machine_runs (user_id, project_id, machine_name, kind)
    values (p_user, p_project, p_machine, p_kind)
    on conflict (machine_name) do update set
      used_seconds = studio_machine_runs.used_seconds + case when studio_machine_runs.ended_at is null
        then least(extract(epoch from now() - studio_machine_runs.last_seen_at), 1800)::integer else 0 end,
      last_seen_at = now(), ended_at = null;
  elsif p_event = 'fixed' then
    -- Used for servers that run without a browser attached: the expected time is counted at once.
    insert into public.studio_machine_runs (user_id, project_id, machine_name, kind, used_seconds, ended_at)
    values (p_user, p_project, p_machine || ':' || gen_random_uuid(), p_kind, greatest(p_seconds, 0), now());
  elsif p_event in ('beat', 'end') then
    update public.studio_machine_runs
       set used_seconds = used_seconds + least(extract(epoch from now() - last_seen_at), 1800)::integer,
           last_seen_at = now(),
           ended_at = case when p_event = 'end' then now() end
     where machine_name = p_machine and user_id = p_user and ended_at is null;
  else
    raise exception 'Unknown machine event.';
  end if;
  return public.studio_machine_allowance(p_user);
end;
$$;

-- Published apps of paying members do not carry the "Built with ExpertsTeam" badge.
create or replace function public.studio_app_hides_badge(p_slug text)
returns boolean
language sql stable security definer set search_path to ''
as $$
  select coalesce((
    select (public.studio_active_plan(project.user_id)).hide_badge
      from public.agent_projects project where project.slug = p_slug and project.published limit 1
  ), false);
$$;

-- For the administrator: what the shared machine account used this month.
create or replace function public.get_studio_platform_usage()
returns jsonb
language plpgsql stable security definer set search_path to ''
as $$
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'admin') then
    raise exception 'Only administrators can see this.';
  end if;
  return jsonb_build_object(
    'machine_minutes_used', ceil(public.studio_machine_seconds(null) / 60.0)::integer,
    'machine_minutes_cap', (select studio_machine_minutes_cap from public.site_settings where id = 1),
    'credits_used_today', (select coalesce(sum(used), 0) from public.studio_credit_days where day = (now() at time zone 'UTC')::date),
    'members_active_today', (select count(*) from public.studio_credit_days where used > 0 and day = (now() at time zone 'UTC')::date),
    'paid_members', (select count(*) from public.profiles where ai_subscribed and ai_plan <> 'free' and ai_subscription_expires_at > now())
  );
end;
$$;

revoke execute on function public.studio_active_plan(uuid), public.studio_machine_seconds(uuid),
  public.studio_machine_allowance(uuid), public.record_studio_machine(uuid, uuid, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.studio_active_plan(uuid), public.studio_machine_seconds(uuid),
  public.studio_machine_allowance(uuid), public.record_studio_machine(uuid, uuid, text, text, text, integer) to service_role;
revoke execute on function public.get_my_studio_usage(), public.get_studio_platform_usage() from public, anon;
grant execute on function public.get_my_studio_usage(), public.get_studio_platform_usage() to authenticated, service_role;
revoke execute on function public.studio_app_hides_badge(text) from public;
grant execute on function public.studio_app_hides_badge(text) to anon, authenticated, service_role;

-- The builder conversation of a project. It is kept apart from agent_projects because
-- everyone can read that row once the project is published.
create table if not exists public.agent_project_chats (
  project_id uuid primary key references public.agent_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  messages jsonb not null default '[]'::jsonb check (jsonb_typeof(messages) = 'array' and pg_column_size(messages) < 1000000),
  updated_at timestamptz not null default now()
);
create index if not exists agent_project_chats_user_idx on public.agent_project_chats (user_id);
alter table public.agent_project_chats enable row level security;
create policy "Owners keep the chat of their projects" on public.agent_project_chats
  for all to authenticated
  using (user_id = (select auth.uid()) or (select public.has_role((select auth.uid()), 'creator')))
  with check (exists (
    select 1 from public.agent_projects project
     where project.id = agent_project_chats.project_id and project.user_id = agent_project_chats.user_id
       and (project.user_id = (select auth.uid()) or (select public.has_role((select auth.uid()), 'creator')))
  ));
revoke all on public.agent_project_chats from anon;
revoke truncate on public.agent_project_chats from authenticated;
grant select, insert, update, delete on public.agent_project_chats to authenticated;
grant all on public.agent_project_chats to service_role;

-- Five free repairs of preview errors for each member every day.
alter table public.studio_credit_days
  add column if not exists repairs integer not null default 0 check (repairs >= 0);

create or replace function public.use_free_studio_repair(p_user uuid)
returns boolean
language plpgsql security definer set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
  v_ok boolean;
begin
  insert into public.studio_credit_days (user_id, day) values (p_user, v_today) on conflict do nothing;
  update public.studio_credit_days set repairs = repairs + 1
   where user_id = p_user and day = v_today and repairs < 5
   returning true into v_ok;
  return coalesce(v_ok, false);
end;
$$;
revoke execute on function public.use_free_studio_repair(uuid) from public, anon, authenticated;
grant execute on function public.use_free_studio_repair(uuid) to service_role;
