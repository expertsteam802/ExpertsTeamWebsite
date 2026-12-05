create table if not exists public.project_vercel_links (
  project_id uuid primary key references public.agent_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid not null references public.user_plugin_connections(id) on delete cascade,
  vercel_project_id text,
  vercel_project_name text not null,
  team_id text,
  production_url text,
  last_deployment_id text,
  last_deployed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.project_vercel_links enable row level security;
drop policy if exists "Users can read their Vercel project links" on public.project_vercel_links;
create policy "Users can read their Vercel project links" on public.project_vercel_links for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.project_vercel_links from anon, authenticated;
grant select on public.project_vercel_links to authenticated;
