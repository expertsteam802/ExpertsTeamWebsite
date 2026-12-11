-- Ensure inbox messages, call offers and read-state changes reach signed-in clients.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_messages'
  ) then
    alter publication supabase_realtime add table public.direct_messages;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_call_signals'
  ) then
    alter publication supabase_realtime add table public.direct_call_signals;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_conversation_members'
  ) then
    alter publication supabase_realtime add table public.direct_conversation_members;
  end if;
end
$$;
