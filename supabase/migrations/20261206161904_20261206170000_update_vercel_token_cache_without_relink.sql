-- Update only the encrypted token payload. Unlike reconnecting an account,
-- rotating a short-lived access token must not reset connected_at or connection identity.
create or replace function public.update_user_plugin_connection_token_payload(
  p_connection_id uuid,
  p_user_id uuid,
  p_token_payload jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
  v_secret_name text;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_token_payload is null or jsonb_typeof(p_token_payload) <> 'object' then
    raise exception 'Invalid token payload';
  end if;

  select c.secret_id, s.name
    into v_secret_id, v_secret_name
    from public.user_plugin_connections c
    left join vault.secrets s on s.id = c.secret_id
   where c.id = p_connection_id
     and c.user_id = p_user_id
     and c.provider = 'vercel'
     and c.status = 'connected'
   for update of c;

  if not found or v_secret_id is null or v_secret_name is null then
    return false;
  end if;

  perform vault.update_secret(
    v_secret_id,
    p_token_payload::text,
    v_secret_name,
    'Encrypted OAuth credentials for ExpertsTeam plugin connection'
  );

  update public.user_plugin_connections
     set updated_at = now()
   where id = p_connection_id
     and user_id = p_user_id;

  return true;
end;
$$;

revoke all on function public.update_user_plugin_connection_token_payload(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.update_user_plugin_connection_token_payload(uuid,uuid,jsonb) to service_role;
