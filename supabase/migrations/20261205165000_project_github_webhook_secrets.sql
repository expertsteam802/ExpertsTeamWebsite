-- Private storage for per-project GitHub webhook signing secrets.
create table if not exists public.project_github_webhooks (
  project_id uuid primary key references public.project_repos(project_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  repo_owner text not null,
  repo_name text not null,
  webhook_id bigint not null,
  encrypted_value text not null,
  nonce text not null,
  auth_tag text not null,
  last_delivery_id text,
  last_delivery_at timestamptz,
  last_status text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists project_github_webhooks_repo_idx
  on public.project_github_webhooks(repo_owner, repo_name, webhook_id);
alter table public.project_github_webhooks enable row level security;
revoke all on public.project_github_webhooks from anon, authenticated;
grant all on public.project_github_webhooks to service_role;
