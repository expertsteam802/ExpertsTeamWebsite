-- Include authentication events in platform-wide and member-specific audit timelines.
create or replace function public.admin_list_platform_activity(
  p_before timestamptz default null, p_before_id uuid default null, p_limit integer default 50
)
returns table (
  id uuid, user_id uuid, username text, display_name text, action text,
  entity_type text, entity_id text, entity_name text, metadata jsonb, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $function$
begin
  if auth.uid() is null or not (
    public.has_role(auth.uid(), 'admin'::public.app_role)
    or public.has_role(auth.uid(), 'creator'::public.app_role)
  ) then raise exception 'Not authorized to view platform activity.' using errcode = '42501'; end if;
  return query
    with activity as (
      select e.id, e.user_id, p.username, p.display_name, e.action, e.entity_type,
        e.entity_id, e.entity_name, e.metadata, e.created_at
      from public.platform_activity_events e left join public.profiles p on p.id = e.user_id
      union all
      select a.id, a.user_id, p.username, p.display_name, 'auth_' || coalesce(a.event, 'unknown'),
        'account', null::text, null::text, jsonb_build_object('source', 'auth_events'), a.created_at
      from public.auth_events a left join public.profiles p on p.id = a.user_id
    )
    select x.id, x.user_id, x.username, x.display_name, x.action, x.entity_type,
      x.entity_id, x.entity_name, x.metadata, x.created_at
    from activity x where p_before is null or (x.created_at, x.id) < (p_before, p_before_id)
    order by x.created_at desc, x.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$function$;

create or replace function public.creator_list_member_activity(
  p_user_id uuid, p_before timestamptz default null, p_before_id uuid default null, p_limit integer default 50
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
  ) then raise exception 'Not authorized to view member activity.' using errcode = '42501'; end if;
  if p_user_id is null then raise exception 'A member ID is required.' using errcode = '22004'; end if;
  return query
    with activity as (
      select e.id, e.user_id, p.username, p.display_name, e.action, e.entity_type,
        e.entity_id, e.entity_name, e.metadata, e.created_at
      from public.platform_activity_events e left join public.profiles p on p.id = e.user_id
      where e.user_id = p_user_id
      union all
      select a.id, a.user_id, p.username, p.display_name, 'auth_' || coalesce(a.event, 'unknown'),
        'account', null::text, null::text, jsonb_build_object('source', 'auth_events'), a.created_at
      from public.auth_events a left join public.profiles p on p.id = a.user_id
      where a.user_id = p_user_id
    )
    select x.id, x.user_id, x.username, x.display_name, x.action, x.entity_type,
      x.entity_id, x.entity_name, x.metadata, x.created_at
    from activity x
    where p_before is null or x.created_at < p_before or (x.created_at = p_before and (p_before_id is null or x.id < p_before_id))
    order by x.created_at desc, x.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$function$;

revoke all on function public.admin_list_platform_activity(timestamptz, uuid, integer) from public, anon;
grant execute on function public.admin_list_platform_activity(timestamptz, uuid, integer) to authenticated;
revoke all on function public.creator_list_member_activity(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.creator_list_member_activity(uuid, timestamptz, uuid, integer) to authenticated;
