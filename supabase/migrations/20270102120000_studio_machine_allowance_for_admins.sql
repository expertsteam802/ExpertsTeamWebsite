-- has_role() only answers for the signed-in person, and this function is called by the
-- server, so administrators were not recognised. They have no personal limit, but the
-- limit for everyone together still counts for them: it protects the shared account.
create or replace function public.studio_machine_allowance(p_user uuid)
returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
  v_plan public.studio_plans%rowtype;
  v_cap integer;
  v_all integer := public.studio_machine_seconds(null) / 60;
  v_left integer;
  v_open integer;
  v_admin boolean;
  v_reason text;
begin
  select * into v_plan from public.studio_active_plan(p_user);
  select coalesce(studio_machine_minutes_cap, 18000) into v_cap from public.site_settings where id = 1;
  v_cap := coalesce(v_cap, 18000);
  select exists (select 1 from public.user_roles where user_id = p_user and role::text in ('admin', 'creator')) into v_admin;
  v_left := v_cap - v_all;
  if not v_admin then
    v_left := least(v_left, v_plan.machine_minutes - public.studio_machine_seconds(p_user) / 60);
    select count(*) into v_open from public.studio_machine_runs
     where user_id = p_user and ended_at is null and last_seen_at > now() - interval '30 minutes';
  end if;
  v_reason := case
    when v_all >= v_cap then 'platform'
    when v_left < 1 then 'plan'
    when v_open >= 2 then 'busy'
  end;
  return jsonb_build_object('allowed', v_reason is null, 'unlimited', v_admin,
    'minutes_left', greatest(v_left, 0), 'reason', v_reason);
end;
$$;
