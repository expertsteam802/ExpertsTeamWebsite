-- Central integration controls managed by admin and creator dashboards.
create table if not exists public.plugin_connection_blocks (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('github','supabase','vercel','netlify','stripe','figma','google_drive','instabox')),
  scope text not null check (scope in ('provider','user','account')),
  target_id text,
  reason text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint plugin_connection_blocks_scope_target_check check (
    (scope = 'provider' and target_id is null) or
    (scope in ('user','account') and target_id is not null and length(target_id) between 1 and 200)
  )
);
create unique index if not exists plugin_connection_blocks_unique_idx
  on public.plugin_connection_blocks(provider, scope, coalesce(target_id, ''));
create index if not exists plugin_connection_blocks_lookup_idx
  on public.plugin_connection_blocks(provider, scope, target_id);
alter table public.plugin_connection_blocks enable row level security;
revoke all on public.plugin_connection_blocks from anon, authenticated;
