-- Track one user-owned GitHub Codespace per DevStudio project.
create table if not exists public.user_devstudio_codespaces (
  project_id uuid primary key references public.agent_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  codespace_name text not null check (length(codespace_name) between 1 and 128),
  repo_full_name text not null check (length(repo_full_name) between 3 and 205),
  branch_name text not null default 'main' check (length(branch_name) between 1 and 255),
  web_url text not null check (web_url like 'https://%'),
  state text not null default 'Queued' check (length(state) between 1 and 40),
  machine_type text,
  idle_timeout_minutes integer not null default 30 check (idle_timeout_minutes between 5 and 240),
  retention_period_minutes integer not null default 10080 check (retention_period_minutes between 60 and 43200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, codespace_name)
);
create index if not exists user_devstudio_codespaces_user_idx
  on public.user_devstudio_codespaces(user_id, updated_at desc);
alter table public.user_devstudio_codespaces enable row level security;
revoke all on public.user_devstudio_codespaces from public, anon, authenticated;
grant all on public.user_devstudio_codespaces to service_role;
