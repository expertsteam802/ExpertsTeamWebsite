-- Allow the Vercel OAuth integration to persist its encrypted token using the same Vault flow.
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
set search_path = ''
as $$
declare
  v_old_secret_id uuid;
  v_secret_id uuid;
  v_connection_id uuid;
  v_secret_name text;
  v_description text := 'Encrypted OAuth credentials for ExpertsTeam plugin connection';
begin
  if p_provider not in ('github','supabase','vercel') then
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
   where user_id = p_user_id
     and provider = p_provider
     and provider_account_id = p_provider_account_id
   for update;

  v_secret_name := 'plugin-' || p_provider || '-' || p_user_id::text || '-' || p_provider_account_id;

  if v_old_secret_id is not null then
    v_secret_id := v_old_secret_id;
    perform vault.update_secret(v_secret_id, p_token_payload::text, v_secret_name, v_description);
  else
    v_secret_id := vault.create_secret(p_token_payload::text, v_secret_name, v_description);
  end if;

  insert into public.user_plugin_connections(
    user_id, provider, display_name, provider_account_id, provider_username,
    scopes, secret_id, status, connected_at, updated_at
  ) values (
    p_user_id, p_provider, left(p_display_name,120), p_provider_account_id,
    nullif(left(p_provider_username,100),''), coalesce(p_scopes,'{}'),
    v_secret_id, 'connected', now(), now()
  )
  on conflict (user_id,provider,provider_account_id) do update set
    display_name = excluded.display_name,
    provider_username = excluded.provider_username,
    scopes = excluded.scopes,
    secret_id = excluded.secret_id,
    status = 'connected',
    connected_at = now(),
    updated_at = now()
  returning id into v_connection_id;

  return v_connection_id;
end;
$$;

revoke all on function public.store_plugin_oauth_connection(uuid,text,text,text,text,text[],jsonb) from public,anon,authenticated;
grant execute on function public.store_plugin_oauth_connection(uuid,text,text,text,text,text[],jsonb) to service_role;

-- Preserve existing server-side Supabase secrets when a Management OAuth link only supplies
-- the publishable key. The previous function accidentally cleared the secret on relink.
create or replace function public.save_user_supabase_connection(
  p_display_name text,
  p_project_url text,
  p_project_ref text,
  p_publishable_key text,
  p_secret_key text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_id uuid;
  v_old_secret_id uuid;
  v_new_secret_id uuid;
  v_display_name text := left(nullif(trim(p_display_name), ''), 80);
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  if p_project_url !~ '^https://[a-z0-9-]+[.]supabase[.]co/?$' then raise exception 'Use your HTTPS Supabase project URL'; end if;
  if length(p_project_ref) < 3 or length(p_project_ref) > 64 then raise exception 'Invalid Supabase project reference'; end if;
  if length(p_publishable_key) < 20 or length(p_publishable_key) > 1000 then raise exception 'Invalid publishable/anon key'; end if;
  if p_secret_key is not null and length(p_secret_key) > 2000 then raise exception 'Secret key is too long'; end if;
  select id, secret_id into v_id, v_old_secret_id
    from public.user_cloud_connections
    where user_id = v_user_id and project_url = rtrim(p_project_url, '/')
    for update;
  v_new_secret_id := v_old_secret_id;
  if p_secret_key is not null and trim(p_secret_key) <> '' then
    v_new_secret_id := vault.create_secret(
      trim(p_secret_key),
      'user-cloud-' || v_user_id::text || '-' || gen_random_uuid()::text,
      'Server-side Supabase credential owned by an ExpertsTeam user'
    );
    if v_old_secret_id is not null then
      delete from vault.secrets where id = v_old_secret_id;
    end if;
  end if;
  insert into public.user_cloud_connections (
    user_id, display_name, project_url, project_ref, publishable_key, secret_id, status, tested_at, updated_at
  ) values (
    v_user_id, coalesce(v_display_name, p_project_ref), rtrim(p_project_url, '/'),
    p_project_ref, p_publishable_key, v_new_secret_id, 'connected', now(), now()
  )
  on conflict (user_id, project_url) do update set
    display_name = excluded.display_name,
    project_ref = excluded.project_ref,
    publishable_key = excluded.publishable_key,
    secret_id = excluded.secret_id,
    status = 'connected',
    tested_at = now(),
    updated_at = now()
  returning id into v_id;
  return jsonb_build_object(
    'id', v_id,
    'display_name', coalesce(v_display_name, p_project_ref),
    'project_url', rtrim(p_project_url, '/'),
    'project_ref', p_project_ref,
    'has_secret', v_new_secret_id is not null,
    'status', 'connected'
  );
end;
$$;

revoke all on function public.save_user_supabase_connection(text,text,text,text,text) from public,anon;
grant execute on function public.save_user_supabase_connection(text,text,text,text,text) to authenticated;
