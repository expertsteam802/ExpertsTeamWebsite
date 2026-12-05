revoke select on public.user_ai_provider_credentials from authenticated;
create or replace function public.get_user_ai_provider_status()
returns table(provider text, model text, updated_at timestamptz)
language sql security definer set search_path = '' as $$
 select c.provider,c.model,c.updated_at
 from public.user_ai_provider_credentials c
 where c.user_id = auth.uid()
$$;
revoke all on function public.get_user_ai_provider_status() from public,anon;
grant execute on function public.get_user_ai_provider_status() to authenticated;
