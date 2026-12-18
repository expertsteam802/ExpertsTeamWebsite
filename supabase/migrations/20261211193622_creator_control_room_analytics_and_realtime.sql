-- Creator-only platform overview, per-member activity history, and realtime feeds.
create or replace function public.creator_list_member_activity(
  p_user_id uuid,
  p_before timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns table (
  id uuid, user_id uuid, username text, display_name text, action text,
  entity_type text, entity_id text, entity_name text, metadata jsonb, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $function$
begin
  if auth.uid() is null or not (
    public.has_role(auth.uid(), 'creator'::public.app_role)
    or public.has_role(auth.uid(), 'admin'::public.app_role)
  ) then
    raise exception 'Not authorized to view member activity.' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'A member ID is required.' using errcode = '22004';
  end if;
  return query
    select e.id, e.user_id, p.username, p.display_name, e.action,
      e.entity_type, e.entity_id, e.entity_name, e.metadata, e.created_at
    from public.platform_activity_events e
    left join public.profiles p on p.id = e.user_id
    where e.user_id = p_user_id
      and (p_before is null or e.created_at < p_before
        or (e.created_at = p_before and (p_before_id is null or e.id < p_before_id)))
    order by e.created_at desc, e.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$function$;

create or replace function public.creator_get_platform_overview()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $function$
declare v_now timestamptz := now();
begin
  if auth.uid() is null or not (
    public.has_role(auth.uid(), 'creator'::public.app_role)
    or public.has_role(auth.uid(), 'admin'::public.app_role)
  ) then
    raise exception 'Not authorized to view creator platform overview.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'members_total', (select count(*) from public.profiles),
    'members_24h', (select count(*) from public.profiles where created_at >= v_now - interval '24 hours'),
    'members_7d', (select count(*) from public.profiles where created_at >= v_now - interval '7 days'),
    'projects_total', (select count(*) from public.agent_projects),
    'projects_24h', (select count(*) from public.agent_projects where created_at >= v_now - interval '24 hours'),
    'projects_published', (select count(*) from public.agent_projects where published is true),
    'active_members_24h', (select count(distinct user_id) from public.platform_activity_events where created_at >= v_now - interval '24 hours'),
    'activity_24h', (select count(*) from public.platform_activity_events where created_at >= v_now - interval '24 hours'),
    'builds_24h', (select count(*) from public.agent_project_runs where created_at >= v_now - interval '24 hours'),
    'build_failures_24h', (select count(*) from public.agent_project_runs where created_at >= v_now - interval '24 hours' and lower(coalesce(status, '')) in ('failed','error','failure')),
    'deployments_total', (select count(*) from public.agent_project_deployments),
    'deployments_24h', (select count(*) from public.agent_project_deployments where created_at >= v_now - interval '24 hours'),
    'deployments_failed', (select count(*) from public.agent_project_deployments where lower(coalesce(status, '')) in ('failed','error','failure')),
    'domains_total', (select count(*) from public.agent_project_domains),
    'domains_pending', (select count(*) from public.agent_project_domains where lower(coalesce(status, '')) not in ('verified','active','ready')),
    'community_posts', (select count(*) from public.community_posts),
    'community_comments', (select count(*) from public.community_comments),
    'uploads', (select count(*) from public.files),
    'videos', (select count(*) from public.videos),
    'pending_project_requests', (select count(*) from public.project_requests where lower(coalesce(status, 'pending')) = 'pending'),
    'pending_software_requests', (select count(*) from public.software_requests where lower(coalesce(status, 'pending')) = 'pending'),
    'pending_subscription_requests', (select count(*) from public.subscription_requests where lower(coalesce(status, 'pending')) = 'pending'),
    'cloud_connections', (select count(*) from public.user_cloud_connections),
    'plugin_connections', (select count(*) from public.user_plugin_connections),
    'checked_at', v_now
  );
end;
$function$;

revoke all on function public.creator_list_member_activity(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.creator_list_member_activity(uuid, timestamptz, uuid, integer) to authenticated;
revoke all on function public.creator_get_platform_overview() from public, anon;
grant execute on function public.creator_get_platform_overview() to authenticated;

alter table public.platform_activity_events enable row level security;
grant select on public.platform_activity_events to authenticated;
drop policy if exists "Creators and admins read platform activity" on public.platform_activity_events;
create policy "Creators and admins read platform activity" on public.platform_activity_events
  for select to authenticated using (
    public.has_role((select auth.uid()), 'creator'::public.app_role)
    or public.has_role((select auth.uid()), 'admin'::public.app_role)
  );

alter table public.auth_events enable row level security;
drop policy if exists "Creators and admins read auth events" on public.auth_events;
create policy "Creators and admins read auth events" on public.auth_events
  for select to authenticated using (
    public.has_role((select auth.uid()), 'creator'::public.app_role)
    or public.has_role((select auth.uid()), 'admin'::public.app_role)
    or user_id = (select auth.uid())
  );

do $publication$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='profiles') then alter publication supabase_realtime add table public.profiles; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='agent_projects') then alter publication supabase_realtime add table public.agent_projects; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='platform_activity_events') then alter publication supabase_realtime add table public.platform_activity_events; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='auth_events') then alter publication supabase_realtime add table public.auth_events; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='agent_project_runs') then alter publication supabase_realtime add table public.agent_project_runs; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='agent_project_deployments') then alter publication supabase_realtime add table public.agent_project_deployments; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='agent_project_domains') then alter publication supabase_realtime add table public.agent_project_domains; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='agent_project_checkpoints') then alter publication supabase_realtime add table public.agent_project_checkpoints; end if;
end;
$publication$;
