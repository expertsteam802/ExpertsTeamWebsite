create or replace function public.verify_agent_project_staging_password_server(
  p_slug text,
  p_password text,
  p_legacy_verified boolean default false
) returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_access record;
  v_headers jsonb;
  v_ip text;
  v_key text;
  v_project_key text;
  v_locked_until timestamptz;
  v_allowed boolean;
  v_verified boolean := false;
  v_url text;
begin
  if p_slug is null or length(p_slug) < 3 or length(p_slug) > 60
    or p_slug !~ '^[a-z0-9][a-z0-9-]*[a-z0-9]$'
    or p_password is null or length(p_password) < 1 or length(p_password) > 128 then
    return jsonb_build_object('ok', false);
  end if;

  select a.project_id, a.password_hash into v_access
  from public.agent_projects p
  join public.agent_project_staging_access a on a.project_id = p.id and a.enabled = true
  where p.slug = p_slug
  for update of a;
  if not found then return jsonb_build_object('ok', false); end if;

  v_headers := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  v_ip := coalesce(
    nullif(v_headers->>'cf-connecting-ip', ''),
    nullif(v_headers->>'x-real-ip', ''),
    nullif(trim(split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1)), ''),
    coalesce(inet_client_addr()::text, 'unknown')
  );
  v_key := encode(extensions.digest(v_access.project_id::text || ':' || v_ip, 'sha256'), 'hex');
  select locked_until into v_locked_until
  from public.agent_public_rpc_rate_limits
  where scope = 'staging_password' and key_hash = v_key;
  if v_locked_until is not null and v_locked_until > now() then
    return jsonb_build_object('ok', false, 'locked', true);
  end if;

  v_project_key := encode(extensions.digest(v_access.project_id::text, 'sha256'), 'hex');
  v_allowed := public.consume_agent_public_rpc_limit('staging_project', v_project_key, 100, 60, 0);
  if not v_allowed then return jsonb_build_object('ok', false, 'rate_limited', true); end if;

  if v_access.password_hash ~ '^[0-9a-fA-F]{128}$' then
    -- Legacy hashes are Node scrypt hashes. Only the trusted server role may
    -- attest that it verified one; public callers cannot bypass password checks.
    v_verified := coalesce(p_legacy_verified, false);
  elsif v_access.password_hash like '$2%' then
    v_verified := extensions.crypt(p_password, v_access.password_hash) = v_access.password_hash;
  else
    v_verified := false;
  end if;

  if v_verified then
    select d.public_url into v_url
    from public.agent_project_deployments d
    where d.project_id = v_access.project_id
      and d.environment = 'staging'
      and d.is_current = true
      and d.status = 'success'
    order by d.created_at desc
    limit 1;
    if v_url is null or v_url !~ '^https://[a-zA-Z0-9.-]+(/|$)' then
      return jsonb_build_object('ok', false, 'not_ready', true);
    end if;
    delete from public.agent_public_rpc_rate_limits
    where scope = 'staging_password' and key_hash = v_key;
    return jsonb_build_object('ok', true, 'url', v_url);
  end if;

  v_allowed := public.consume_agent_public_rpc_limit('staging_password', v_key, 5, 600, 900);
  if not v_allowed then return jsonb_build_object('ok', false, 'locked', true); end if;
  return jsonb_build_object('ok', false, 'locked', false);
end;
$function$;

revoke all on function public.verify_agent_project_staging_password_server(text, text, boolean) from public, anon, authenticated;
grant execute on function public.verify_agent_project_staging_password_server(text, text, boolean) to service_role;
-- The older public verifier uses a bcrypt-only format and is no longer used.
-- Keep staging password checks on the service-only verifier so legacy scrypt
-- hashes remain compatible and public callers cannot bypass the server check.
revoke all on function public.verify_agent_project_staging_password(text, text) from public, anon, authenticated;
