create or replace function public.acknowledge_agent_project_uptime_alert(p_alert_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_project_id uuid;
  v_owner_id uuid;
begin
  if v_user is null then raise exception 'Sign in to acknowledge uptime alerts.'; end if;

  select a.project_id, a.user_id into v_project_id, v_owner_id
  from public.agent_project_uptime_alerts a
  where a.id = p_alert_id
  for update;

  if v_project_id is null or v_owner_id is null then
    raise exception 'Uptime alert not found or access denied.';
  end if;
  if not exists (
    select 1 from public.agent_projects p
    where p.id = v_project_id and p.user_id = v_owner_id
  ) then
    raise exception 'Uptime alert not found or access denied.';
  end if;
  if v_owner_id <> v_user and not public.has_role(v_user, 'creator'::public.app_role) then
    raise exception 'Uptime alert not found or access denied.';
  end if;

  update public.agent_project_uptime_alerts
  set acknowledged_at = now()
  where id = p_alert_id and project_id = v_project_id and user_id = v_owner_id
    and acknowledged_at is null;
  return found;
end;
$function$;

create or replace function public.rollback_agent_project_deployment(p_project_id uuid, p_deployment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_owner_id uuid;
  v_target public.agent_project_deployments%rowtype;
begin
  if v_user is null then raise exception 'Sign in to roll back a deployment.'; end if;

  select p.user_id into v_owner_id
  from public.agent_projects p where p.id = p_project_id;
  if v_owner_id is null then raise exception 'Project not found or access denied.'; end if;
  if v_owner_id <> v_user and not public.has_role(v_user, 'creator'::public.app_role) then
    raise exception 'Project not found or access denied.';
  end if;

  select * into v_target from public.agent_project_deployments
  where id = p_deployment_id and project_id = p_project_id and user_id = v_owner_id
    and environment = 'production' and status = 'success'
  for update;
  if v_target.id is null then raise exception 'The selected production release is unavailable.'; end if;

  update public.agent_project_deployments set is_current = false
  where project_id = p_project_id and user_id = v_owner_id
    and environment = 'production' and is_current = true;
  update public.agent_project_deployments set is_current = true
  where id = p_deployment_id and project_id = p_project_id and user_id = v_owner_id;
  update public.agent_projects set published = true, slug = v_target.slug,
    deployment_url = v_target.deployment_url, last_build_status = 'success',
    last_build_at = now(), updated_at = now()
  where id = p_project_id and user_id = v_owner_id;

  return jsonb_build_object('deployment_id', v_target.id, 'public_url', v_target.public_url, 'release_id', v_target.release_id);
end;
$function$;

create or replace function public.set_agent_project_staging_password(p_project_id uuid, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_owner_id uuid;
begin
  if v_user is null then raise exception 'Sign in to manage staging protection.'; end if;
  select p.user_id into v_owner_id from public.agent_projects p where p.id = p_project_id;
  if v_owner_id is null then raise exception 'Project not found or access denied.'; end if;
  if v_owner_id <> v_user and not public.has_role(v_user, 'creator'::public.app_role) then
    raise exception 'Project not found or access denied.';
  end if;

  if p_password is null or p_password = '' then
    delete from public.agent_project_staging_access
    where project_id = p_project_id and user_id = v_owner_id;
    return jsonb_build_object('enabled', false);
  end if;
  if length(p_password) < 8 or length(p_password) > 128 then
    raise exception 'Staging passwords must be between 8 and 128 characters.';
  end if;

  insert into public.agent_project_staging_access(
    project_id,user_id,password_salt,password_hash,enabled,failed_attempts,window_started_at,locked_until,updated_at
  )
  values(
    p_project_id,v_owner_id,encode(extensions.gen_random_bytes(16),'hex'),
    extensions.crypt(p_password,extensions.gen_salt('bf',10)),true,0,null,null,now()
  )
  on conflict(project_id) do update set
    user_id=excluded.user_id,password_salt=excluded.password_salt,password_hash=excluded.password_hash,
    enabled=true,failed_attempts=0,window_started_at=null,locked_until=null,updated_at=now();

  return jsonb_build_object('enabled', true);
end;
$function$;

create or replace function public.set_agent_project_uptime_settings(
  p_project_id uuid,
  p_enabled boolean,
  p_failure_threshold integer default 3,
  p_recovery_threshold integer default 2
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_owner_id uuid;
  v_published boolean;
begin
  if v_user is null then raise exception 'Sign in to configure uptime monitoring.'; end if;
  if p_failure_threshold not between 1 and 10 or p_recovery_threshold not between 1 and 10 then
    raise exception 'Alert thresholds must be between 1 and 10 checks.';
  end if;

  select p.user_id, p.published into v_owner_id, v_published
  from public.agent_projects p where p.id = p_project_id;
  if v_owner_id is null then raise exception 'Project not found or access denied.'; end if;
  if v_owner_id <> v_user and not public.has_role(v_user, 'creator'::public.app_role) then
    raise exception 'Project not found or access denied.';
  end if;
  if not coalesce(v_published, false) then
    raise exception 'Publish this project to production before enabling uptime monitoring.';
  end if;

  insert into public.agent_project_uptime_settings(
    project_id,user_id,enabled,failure_threshold,recovery_threshold,updated_at
  )
  values(p_project_id,v_owner_id,p_enabled,p_failure_threshold,p_recovery_threshold,now())
  on conflict(project_id) do update set enabled=excluded.enabled,
    failure_threshold=excluded.failure_threshold,recovery_threshold=excluded.recovery_threshold,updated_at=now();

  return jsonb_build_object('enabled',p_enabled,'failure_threshold',p_failure_threshold,'recovery_threshold',p_recovery_threshold);
end;
$function$;

revoke all on function public.acknowledge_agent_project_uptime_alert(uuid) from public, anon;
grant execute on function public.acknowledge_agent_project_uptime_alert(uuid) to authenticated;
revoke all on function public.rollback_agent_project_deployment(uuid, uuid) from public, anon;
grant execute on function public.rollback_agent_project_deployment(uuid, uuid) to authenticated;
revoke all on function public.set_agent_project_staging_password(uuid, text) from public, anon;
grant execute on function public.set_agent_project_staging_password(uuid, text) to authenticated;
revoke all on function public.set_agent_project_uptime_settings(uuid, boolean, integer, integer) from public, anon;
grant execute on function public.set_agent_project_uptime_settings(uuid, boolean, integer, integer) to authenticated;
