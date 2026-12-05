create table if not exists public.project_supabase_links (
 project_id uuid primary key references public.agent_projects(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 plugin_connection_id uuid not null references public.user_plugin_connections(id) on delete cascade,
 supabase_project_ref text not null,
 supabase_project_name text not null,
 project_url text not null,
 linked_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.project_supabase_links enable row level security;
drop policy if exists "Users can read their Supabase project links" on public.project_supabase_links;
create policy "Users can read their Supabase project links" on public.project_supabase_links for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.project_supabase_links from anon,authenticated;
grant select on public.project_supabase_links to authenticated;
