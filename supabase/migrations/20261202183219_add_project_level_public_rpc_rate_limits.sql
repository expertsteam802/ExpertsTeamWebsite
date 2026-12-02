alter table public.agent_public_rpc_rate_limits drop constraint if exists agent_public_rpc_rate_limits_scope_check;
alter table public.agent_public_rpc_rate_limits add constraint agent_public_rpc_rate_limits_scope_check
check (scope in ('staging_password','public_analytics','staging_project','public_analytics_project'));

create or replace function public.consume_agent_public_rpc_limit(
  p_scope text,p_key_hash text,p_max_requests integer,p_window_seconds integer,p_lock_seconds integer default 0
) returns boolean language plpgsql security definer set search_path to '' as $function$
declare v_count integer; v_locked_until timestamptz;
begin
  if p_scope not in ('staging_password','public_analytics','staging_project','public_analytics_project')
     or p_key_hash is null or length(p_key_hash)<>64 or p_max_requests<1 or p_window_seconds<1 or p_lock_seconds<0 then return false; end if;
  insert into public.agent_public_rpc_rate_limits(scope,key_hash,window_started_at,request_count,locked_until,updated_at)
  values(p_scope,p_key_hash,now(),1,case when p_lock_seconds>0 and p_max_requests<=1 then now()+make_interval(secs=>p_lock_seconds) else null end,now())
  on conflict(scope,key_hash) do update set
    window_started_at=case when public.agent_public_rpc_rate_limits.window_started_at<now()-make_interval(secs=>p_window_seconds) then now() else public.agent_public_rpc_rate_limits.window_started_at end,
    request_count=case when public.agent_public_rpc_rate_limits.window_started_at<now()-make_interval(secs=>p_window_seconds) then 1 else public.agent_public_rpc_rate_limits.request_count+1 end,
    locked_until=case when public.agent_public_rpc_rate_limits.locked_until>now() then public.agent_public_rpc_rate_limits.locked_until
      when p_lock_seconds>0 and (case when public.agent_public_rpc_rate_limits.window_started_at<now()-make_interval(secs=>p_window_seconds) then 1 else public.agent_public_rpc_rate_limits.request_count+1 end)>=p_max_requests
      then now()+make_interval(secs=>p_lock_seconds) else null end,
    updated_at=now()
  returning request_count,locked_until into v_count,v_locked_until;
  return v_count<=p_max_requests and (v_locked_until is null or v_locked_until<=now());
end; $function$;

create or replace function public.record_public_project_event(p_slug text,p_event_type text,p_route_path text default '/')
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare v_project_id uuid; v_headers jsonb; v_ip text; v_key text; v_project_key text; v_allowed boolean;
begin
  if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$' then return jsonb_build_object('recorded',false); end if;
  if p_event_type not in ('view','error') then raise exception 'Unsupported analytics event.'; end if;
  select id into v_project_id from public.agent_projects where slug=p_slug and published=true limit 1;
  if v_project_id is null then return jsonb_build_object('recorded',false); end if;
  v_project_key:=encode(extensions.digest(v_project_id::text,'sha256'),'hex');
  v_allowed:=public.consume_agent_public_rpc_limit('public_analytics_project',v_project_key,300,60,0);
  if not v_allowed then return jsonb_build_object('recorded',false,'rate_limited',true); end if;
  v_headers:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}'::jsonb);
  v_ip:=coalesce(nullif(v_headers->>'cf-connecting-ip',''),nullif(v_headers->>'x-real-ip',''),
    nullif(trim(split_part(coalesce(v_headers->>'x-forwarded-for',''),',',1)),''),coalesce(inet_client_addr()::text,'unknown'));
  v_key:=encode(extensions.digest(v_project_id::text||':'||v_ip,'sha256'),'hex');
  v_allowed:=public.consume_agent_public_rpc_limit('public_analytics',v_key,30,60,0);
  if not v_allowed then return jsonb_build_object('recorded',false,'rate_limited',true); end if;
  if p_event_type='view' then
    insert into public.agent_project_analytics_daily(project_id,day,views) values(v_project_id,(now() at time zone 'UTC')::date,1)
    on conflict(project_id,day) do update set views=public.agent_project_analytics_daily.views+1,updated_at=now();
  else
    insert into public.agent_project_analytics_daily(project_id,day,errors) values(v_project_id,(now() at time zone 'UTC')::date,1)
    on conflict(project_id,day) do update set errors=public.agent_project_analytics_daily.errors+1,updated_at=now();
  end if;
  return jsonb_build_object('recorded',true);
end; $function$;

create or replace function public.verify_agent_project_staging_password(p_slug text,p_password text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare v_access record; v_headers jsonb; v_ip text; v_key text; v_project_key text; v_locked_until timestamptz; v_allowed boolean; v_url text;
begin
  if p_slug is null or length(p_slug)<3 or length(p_slug)>60 or p_slug !~ '^[a-z0-9][a-z0-9-]*[a-z0-9]$'
     or p_password is null or length(p_password)<1 or length(p_password)>128 then return jsonb_build_object('ok',false); end if;
  select a.project_id,a.password_hash into v_access from public.agent_projects p
    join public.agent_project_staging_access a on a.project_id=p.id and a.enabled=true where p.slug=p_slug for update of a;
  if not found then return jsonb_build_object('ok',false); end if;
  v_project_key:=encode(extensions.digest(v_access.project_id::text,'sha256'),'hex');
  v_allowed:=public.consume_agent_public_rpc_limit('staging_project',v_project_key,100,60,0);
  if not v_allowed then return jsonb_build_object('ok',false,'rate_limited',true); end if;
  v_headers:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}'::jsonb);
  v_ip:=coalesce(nullif(v_headers->>'cf-connecting-ip',''),nullif(v_headers->>'x-real-ip',''),
    nullif(trim(split_part(coalesce(v_headers->>'x-forwarded-for',''),',',1)),''),coalesce(inet_client_addr()::text,'unknown'));
  v_key:=encode(extensions.digest(v_access.project_id::text||':'||v_ip,'sha256'),'hex');
  select locked_until into v_locked_until from public.agent_public_rpc_rate_limits where scope='staging_password' and key_hash=v_key;
  if v_locked_until is not null and v_locked_until>now() then return jsonb_build_object('ok',false,'locked',true); end if;
  if extensions.crypt(p_password,v_access.password_hash)=v_access.password_hash then
    select d.public_url into v_url from public.agent_project_deployments d where d.project_id=v_access.project_id
      and d.environment='staging' and d.is_current=true and d.status='success' order by d.created_at desc limit 1;
    if v_url is null or v_url !~ '^https://[a-zA-Z0-9.-]+(/|$)' then return jsonb_build_object('ok',false,'not_ready',true); end if;
    delete from public.agent_public_rpc_rate_limits where scope='staging_password' and key_hash=v_key;
    update public.agent_project_staging_access set failed_attempts=0,window_started_at=null,locked_until=null,updated_at=now() where project_id=v_access.project_id;
    return jsonb_build_object('ok',true,'url',v_url);
  end if;
  v_allowed:=public.consume_agent_public_rpc_limit('staging_password',v_key,5,600,900);
  if not v_allowed then return jsonb_build_object('ok',false,'locked',true); end if;
  return jsonb_build_object('ok',false,'locked',false);
end; $function$;

revoke all on function public.consume_agent_public_rpc_limit(text,text,integer,integer,integer) from public,anon,authenticated;
revoke all on function public.record_public_project_event(text,text,text) from public;
revoke all on function public.verify_agent_project_staging_password(text,text) from public;
grant execute on function public.record_public_project_event(text,text,text) to anon,authenticated;
grant execute on function public.verify_agent_project_staging_password(text,text) to anon,authenticated;
