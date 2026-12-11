-- The Creator dashboard also reads the platform-wide activity feed.
-- Keep the RPC restricted to trusted elevated roles; ordinary members remain denied.
create or replace function public.admin_list_platform_activity(
  p_before timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns table(
  id uuid,
  user_id uuid,
  username text,
  display_name text,
  action text,
  entity_type text,
  entity_id text,
  entity_name text,
  metadata jsonb,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null
     or not (
       public.has_role(auth.uid(), 'admin'::public.app_role)
       or public.has_role(auth.uid(), 'creator'::public.app_role)
     ) then
    raise exception 'Not authorized to view platform activity.' using errcode = '42501';
  end if;

  return query
    select e.id, e.user_id, p.username, p.display_name, e.action,
      e.entity_type, e.entity_id, e.entity_name, e.metadata, e.created_at
    from public.platform_activity_events e
    left join public.profiles p on p.id = e.user_id
    where p_before is null or (e.created_at, e.id) < (p_before, p_before_id)
    order by e.created_at desc, e.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$function$;

revoke all on function public.admin_list_platform_activity(timestamptz, uuid, integer) from public, anon;
grant execute on function public.admin_list_platform_activity(timestamptz, uuid, integer) to authenticated;
notify pgrst, 'reload schema';
