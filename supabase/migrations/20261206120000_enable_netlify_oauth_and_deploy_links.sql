-- Enable per-user Netlify OAuth and per-project site linking.
create table if not exists public.project_netlify_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.agent_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid not null references public.user_plugin_connections(id) on delete cascade,
  netlify_site_id text not null,
  netlify_site_name text not null,
  site_url text,
  updated_at timestamptz not null default now(),
  unique(project_id),
  unique(user_id,netlify_site_id)
);
alter table public.project_netlify_links enable row level security;
drop policy if exists "Users can view their own Netlify project links" on public.project_netlify_links;
create policy "Users can view their own Netlify project links"
  on public.project_netlify_links for select to authenticated
  using ((select auth.uid()) = user_id);
revoke all on public.project_netlify_links from anon, authenticated;
grant select on public.project_netlify_links to authenticated;

create or replace function public.store_plugin_oauth_connection(
  p_user_id uuid,
  p_provider text,
  p_display_name text,
  p_provider_account_id text,
  p_provider_username text,
  p_scopes text[],
  p_token_payload jsonb
) returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_old_secret_id uuid;
  v_secret_id uuid;
  v_connection_id uuid;
  v_secret_name text;
  v_description text := 'Encrypted OAuth credentials for ExpertsTeam plugin connection';
begin
  if p_provider not in ('github','supabase','vercel','netlify','google_drive') then
    raise exception 'Unsupported OAuth provider';
  end if;
  if p_user_id is null or p_provider_account_id is null or length(p_provider_account_id) > 200 then
    raise exception 'Invalid OAuth connection identity';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || p_provider || ':' || p_provider_account_id, 0)
  );
  select id, secret_id into v_connection_id, v_old_secret_id
    from public.user_plugin_connections
   where user_id = p_user_id and provider = p_provider and provider_account_id = p_provider_account_id
   for update;
  v_secret_name := 'plugin-' || p_provider || '-' || p_user_id::text || '-' || p_provider_account_id;
  if v_old_secret_id is not null then
    v_secret_id := v_old_secret_id;
    perform vault.update_secret(v_secret_id, p_token_payload::text, v_secret_name, v_description);
  else
    select id into v_secret_id from vault.secrets where name = v_secret_name limit 1;
    if v_secret_id is not null then
      perform vault.update_secret(v_secret_id, p_token_payload::text, v_secret_name, v_description);
    else
      v_secret_id := vault.create_secret(p_token_payload::text, v_secret_name, v_description);
    end if;
  end if;
  insert into public.user_plugin_connections(
    user_id,provider,display_name,provider_account_id,provider_username,scopes,secret_id,status,connected_at,updated_at
  ) values (
    p_user_id,p_provider,left(p_display_name,120),p_provider_account_id,
    nullif(left(p_provider_username,100),''),coalesce(p_scopes,'{}'),v_secret_id,'connected',now(),now()
  )
  on conflict (user_id,provider,provider_account_id) do update set
    display_name=excluded.display_name,provider_username=excluded.provider_username,
    scopes=excluded.scopes,secret_id=excluded.secret_id,status='connected',
    connected_at=now(),updated_at=now()
  returning id into v_connection_id;
  return v_connection_id;
end;
$function$;
revoke all on function public.store_plugin_oauth_connection(uuid,text,text,text,text,text[],jsonb) from public,anon,authenticated;
grant execute on function public.store_plugin_oauth_connection(uuid,text,text,text,text,text[],jsonb) to service_role;
