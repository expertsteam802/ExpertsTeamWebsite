-- User-owned DevStudio BYO credentials. Secrets live in Supabase Vault, never in browser storage or project files.
create table if not exists public.user_devstudio_provider_credentials (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('daytona','upstash')),
  display_name text not null default '',
  endpoint_host text not null default '',
  secret_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, provider)
);
alter table public.user_devstudio_provider_credentials enable row level security;
revoke all on public.user_devstudio_provider_credentials from public, anon, authenticated;
grant select on public.user_devstudio_provider_credentials to service_role;

create or replace function public.save_user_devstudio_provider_credential(
  p_provider text, p_display_name text, p_endpoint_host text, p_credentials jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_secret_id uuid;
  v_name text;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  if p_provider is null or p_provider not in ('daytona','upstash') then raise exception 'Unsupported DevStudio provider'; end if;
  if p_credentials is null or jsonb_typeof(p_credentials) <> 'object' then raise exception 'Invalid provider credentials'; end if;
  if length(coalesce(p_display_name,'')) > 120 or length(coalesce(p_endpoint_host,'')) > 255 then raise exception 'Invalid connection metadata'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_provider, 0));
  v_name := 'devstudio-' || p_provider || '-' || v_user_id::text;
  select secret_id into v_secret_id from public.user_devstudio_provider_credentials
    where user_id = v_user_id and provider = p_provider for update;
  if v_secret_id is null then
    select id into v_secret_id from vault.secrets where name = v_name limit 1;
    if v_secret_id is null then
      v_secret_id := vault.create_secret(p_credentials::text, v_name, 'Encrypted user-owned DevStudio ' || p_provider || ' credentials');
    else
      perform vault.update_secret(v_secret_id, p_credentials::text, v_name, 'Encrypted user-owned DevStudio ' || p_provider || ' credentials');
    end if;
  else
    perform vault.update_secret(v_secret_id, p_credentials::text, v_name, 'Encrypted user-owned DevStudio ' || p_provider || ' credentials');
  end if;
  insert into public.user_devstudio_provider_credentials(user_id,provider,display_name,endpoint_host,secret_id,updated_at)
  values(v_user_id,p_provider,left(coalesce(p_display_name,''),120),left(coalesce(p_endpoint_host,''),255),v_secret_id,now())
  on conflict(user_id,provider) do update set display_name=excluded.display_name,
    endpoint_host=excluded.endpoint_host,secret_id=excluded.secret_id,updated_at=now();
  return jsonb_build_object('provider',p_provider,'display_name',left(coalesce(p_display_name,''),120),
    'endpoint_host',left(coalesce(p_endpoint_host,''),255),'updated_at',now());
end;
$$;
revoke all on function public.save_user_devstudio_provider_credential(text,text,text,jsonb) from public, anon;
grant execute on function public.save_user_devstudio_provider_credential(text,text,text,jsonb) to authenticated;

create or replace function public.get_user_devstudio_provider_credential(p_user_id uuid, p_provider text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_secret_id uuid; v_payload jsonb;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), auth.jwt()->>'role', '') <> 'service_role'
     or p_user_id is null or p_provider is null or p_provider not in ('daytona','upstash') then
    raise exception 'Invalid DevStudio credential request';
  end if;
  select secret_id into v_secret_id from public.user_devstudio_provider_credentials
    where user_id=p_user_id and provider=p_provider;
  if v_secret_id is null then return null; end if;
  select decrypted_secret::jsonb into v_payload from vault.decrypted_secrets where id=v_secret_id;
  return v_payload;
end;
$$;
revoke all on function public.get_user_devstudio_provider_credential(uuid,text) from public, anon, authenticated;
grant execute on function public.get_user_devstudio_provider_credential(uuid,text) to service_role;

create or replace function public.delete_user_devstudio_provider_credential(p_provider text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_user_id uuid := auth.uid(); v_secret_id uuid;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  if p_provider is null or p_provider not in ('daytona','upstash') then raise exception 'Unsupported DevStudio provider'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_provider, 0));
  delete from public.user_devstudio_provider_credentials
    where user_id=v_user_id and provider=p_provider returning secret_id into v_secret_id;
  if v_secret_id is not null then delete from vault.secrets where id=v_secret_id; end if;
  return v_secret_id is not null;
end;
$$;
revoke all on function public.delete_user_devstudio_provider_credential(text) from public, anon;
grant execute on function public.delete_user_devstudio_provider_credential(text) to authenticated;
