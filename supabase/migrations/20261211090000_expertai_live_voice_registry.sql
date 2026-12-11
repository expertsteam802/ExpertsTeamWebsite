-- Persist the prompt-generated ExpertAI Live voice ID.
-- The voice is created once on the first authenticated live session and reused.
create table if not exists public.expertai_live_voice_registry (
  id text primary key check (id = 'default'),
  voice_id text not null unique,
  voice_name text not null default 'ExpertAI — Obsidian',
  created_at timestamptz not null default now()
);

alter table public.expertai_live_voice_registry enable row level security;
revoke all on public.expertai_live_voice_registry from anon, authenticated, public;
grant all on public.expertai_live_voice_registry to service_role;
