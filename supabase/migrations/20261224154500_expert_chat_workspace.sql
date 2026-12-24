-- Expand Expert Intelligence with private workspace organization, preferences, feedback and opt-in sharing.
create table if not exists public.ai_chat_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 64),
  color text not null default 'blue' check (color in ('blue','violet','emerald','amber','rose','slate')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);
create index if not exists ai_chat_folders_user_created_idx on public.ai_chat_folders(user_id, created_at);

create table if not exists public.ai_chat_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  instructions text not null default '' check (char_length(instructions) <= 8000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_chat_projects_user_updated_idx on public.ai_chat_projects(user_id, updated_at desc);

alter table public.ai_chat_thread_metadata
  add column if not exists folder_id uuid,
  add column if not exists project_id uuid;

create table if not exists public.ai_chat_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  custom_instructions text not null default '' check (char_length(custom_instructions) <= 8000),
  response_style text not null default 'balanced' check (response_style in ('balanced','concise','detailed')),
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_chat_message_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid not null references public.ai_chats(id) on delete cascade,
  thread_id uuid not null,
  rating smallint not null check (rating in (-1, 1)),
  comment text not null default '' check (char_length(comment) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, message_id)
);
create index if not exists ai_chat_message_feedback_user_created_idx on public.ai_chat_message_feedback(user_id, created_at desc);

create table if not exists public.ai_chat_shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid not null,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  title text not null default 'Shared conversation' check (char_length(title) <= 120),
  messages jsonb not null check (jsonb_typeof(messages) = 'array' and jsonb_array_length(messages) <= 500),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists ai_chat_shares_user_created_idx on public.ai_chat_shares(user_id, created_at desc);

alter table public.ai_chat_folders enable row level security;
alter table public.ai_chat_projects enable row level security;
alter table public.ai_chat_preferences enable row level security;
alter table public.ai_chat_message_feedback enable row level security;
alter table public.ai_chat_shares enable row level security;

grant select, insert, update, delete on public.ai_chat_folders to authenticated;
grant select, insert, update, delete on public.ai_chat_projects to authenticated;
grant select, insert, update, delete on public.ai_chat_preferences to authenticated;
grant select, insert, update, delete on public.ai_chat_message_feedback to authenticated;
grant select, insert, update, delete on public.ai_chat_shares to authenticated;

drop policy if exists "Users manage own chat folders" on public.ai_chat_folders;
create policy "Users manage own chat folders" on public.ai_chat_folders for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users manage own chat projects" on public.ai_chat_projects;
create policy "Users manage own chat projects" on public.ai_chat_projects for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users manage own chat preferences" on public.ai_chat_preferences;
create policy "Users manage own chat preferences" on public.ai_chat_preferences for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users manage own chat feedback" on public.ai_chat_message_feedback;
create policy "Users manage own chat feedback" on public.ai_chat_message_feedback for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users manage own chat shares" on public.ai_chat_shares;
create policy "Users manage own chat shares" on public.ai_chat_shares for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create or replace function public.get_public_ai_chat_share(p_token text)
returns table(title text, messages jsonb, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select s.title, s.messages, s.created_at
  from public.ai_chat_shares s
  where s.token = p_token and s.revoked_at is null
  limit 1;
$$;
revoke all on function public.get_public_ai_chat_share(text) from public;
grant execute on function public.get_public_ai_chat_share(text) to anon, authenticated;
