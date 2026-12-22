-- Secure token refresh coordination and ephemeral terminal ownership for InstaBox.
create table if not exists public.plugin_oauth_refresh_locks (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  lock_token uuid not null,
  lease_expires_at timestamptz not null,
  primary key (user_id, provider)
);
alter table public.plugin_oauth_refresh_locks enable row level security;
revoke all on public.plugin_oauth_refresh_locks from public, anon, authenticated;

create or replace function public.acquire_plugin_oauth_refresh_lock(
  p_user_id uuid, p_provider text, p_lock_token uuid, p_lease_seconds integer default 60
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_acquired boolean := false;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), auth.jwt()->>'role', '') <> 'service_role'
     or p_user_id is null or p_provider <> 'instabox' or p_lock_token is null
     or p_lease_seconds < 10 or p_lease_seconds > 180 then
    raise exception 'Invalid OAuth refresh lock request';
  end if;
  insert into public.plugin_oauth_refresh_locks(user_id, provider, lock_token, lease_expires_at)
  values (p_user_id, p_provider, p_lock_token, now() + make_interval(secs => p_lease_seconds))
  on conflict (user_id, provider) do update
    set lock_token = excluded.lock_token, lease_expires_at = excluded.lease_expires_at
    where public.plugin_oauth_refresh_locks.lease_expires_at < now()
       or public.plugin_oauth_refresh_locks.lock_token = p_lock_token
  returning true into v_acquired;
  return coalesce(v_acquired, false);
end;
$$;
revoke all on function public.acquire_plugin_oauth_refresh_lock(uuid,text,uuid,integer) from public, anon, authenticated;
grant execute on function public.acquire_plugin_oauth_refresh_lock(uuid,text,uuid,integer) to service_role;

create or replace function public.release_plugin_oauth_refresh_lock(
  p_user_id uuid, p_provider text, p_lock_token uuid
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_deleted_count integer := 0;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), auth.jwt()->>'role', '') <> 'service_role'
     or p_user_id is null or p_provider <> 'instabox' or p_lock_token is null then
    raise exception 'Invalid OAuth refresh lock release';
  end if;
  delete from public.plugin_oauth_refresh_locks
   where user_id = p_user_id and provider = p_provider and lock_token = p_lock_token;
  get diagnostics v_deleted_count = row_count;
  return v_deleted_count > 0;
end;
$$;
revoke all on function public.release_plugin_oauth_refresh_lock(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.release_plugin_oauth_refresh_lock(uuid,text,uuid) to service_role;

create or replace function public.get_user_plugin_oauth_secret(p_user_id uuid, p_provider text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_secret_id uuid; v_payload jsonb;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), auth.jwt()->>'role', '') <> 'service_role'
     or p_user_id is null or p_provider not in ('github','supabase','instabox') then
    raise exception 'Invalid plugin credential request';
  end if;
  select secret_id into v_secret_id
    from public.user_plugin_connections
   where user_id = p_user_id and provider = p_provider and status = 'connected'
   order by updated_at desc limit 1;
  if v_secret_id is null then raise exception 'No connected OAuth account was found for this provider'; end if;
  select decrypted_secret::jsonb into v_payload
    from vault.decrypted_secrets where id = v_secret_id;
  if v_payload is null then raise exception 'The encrypted OAuth credential could not be decrypted'; end if;
  return v_payload;
end;
$$;
revoke all on function public.get_user_plugin_oauth_secret(uuid,text) from public, anon, authenticated;
grant execute on function public.get_user_plugin_oauth_secret(uuid,text) to service_role;

create table if not exists public.instabox_terminal_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.agent_projects(id) on delete cascade,
  machine_id text not null unique,
  machine_name text not null,
  status text not null default 'starting' check (status in ('starting','running','deleting','deleted','error')),
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '2 hours'),
  deleted_at timestamptz
);
create index if not exists instabox_terminal_sessions_cleanup_idx
  on public.instabox_terminal_sessions(status, expires_at);
create index if not exists instabox_terminal_sessions_owner_idx
  on public.instabox_terminal_sessions(user_id, project_id, status);
alter table public.instabox_terminal_sessions enable row level security;
revoke all on public.instabox_terminal_sessions from public, anon, authenticated;
