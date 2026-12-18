create table if not exists public.provider_deployment_history (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.agent_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('vercel','netlify','github-pages')),
  provider_deployment_id text not null,
  provider_project_id text,
  provider_project_name text,
  deployment_url text not null,
  status text not null default 'queued',
  environment text not null default 'production',
  details jsonb not null default '{}'::jsonb,
  provider_created_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(provider, provider_deployment_id)
);
create index if not exists provider_deployment_history_project_created_idx
  on public.provider_deployment_history(project_id, provider_created_at desc);
alter table public.provider_deployment_history enable row level security;
drop policy if exists "Project owners and creators read provider deployment history" on public.provider_deployment_history;
create policy "Project owners and creators read provider deployment history"
  on public.provider_deployment_history for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.user_roles r
      where r.user_id = (select auth.uid()) and r.role = 'creator'
    )
  );
revoke all on public.provider_deployment_history from anon, authenticated;
grant select on public.provider_deployment_history to authenticated;
revoke all on public.provider_deployment_history from public;
