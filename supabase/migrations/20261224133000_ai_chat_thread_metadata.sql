-- Persist conversation organization separately from individual message rows.
create table if not exists public.ai_chat_thread_metadata (
  user_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid not null,
  title text not null default '' check (char_length(title) <= 120),
  is_pinned boolean not null default false,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, thread_id)
);

create index if not exists ai_chat_thread_metadata_user_archive_pin_idx
  on public.ai_chat_thread_metadata (user_id, is_archived, is_pinned, updated_at desc);

alter table public.ai_chat_thread_metadata enable row level security;

grant select, insert, update, delete on public.ai_chat_thread_metadata to authenticated;

drop policy if exists "Users manage own chat thread metadata" on public.ai_chat_thread_metadata;
create policy "Users manage own chat thread metadata"
  on public.ai_chat_thread_metadata
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'ai_chat_thread_metadata'
     ) then
    alter publication supabase_realtime add table public.ai_chat_thread_metadata;
  end if;
end
$$;
