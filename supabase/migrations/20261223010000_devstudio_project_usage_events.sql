-- Provisional DevStudio provider usage. These rows are not charged until an explicit project settlement.
create table if not exists public.devstudio_project_usage_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.agent_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null,
  session_id text not null,
  provider text not null,
  model text not null,
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  reasoning_tokens bigint not null default 0 check (reasoning_tokens >= 0),
  cache_read_tokens bigint not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens bigint not null default 0 check (cache_write_tokens >= 0),
  provider_reported_cost_usd numeric(20,10) check (provider_reported_cost_usd is null or provider_reported_cost_usd >= 0),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  settlement_id uuid,
  unique (project_id, event_id)
);

create index if not exists devstudio_project_usage_events_project_idx
  on public.devstudio_project_usage_events(project_id, received_at);
create index if not exists devstudio_project_usage_events_user_idx
  on public.devstudio_project_usage_events(user_id, project_id);

alter table public.devstudio_project_usage_events enable row level security;
revoke all on public.devstudio_project_usage_events from public, anon, authenticated;
grant select, insert, update on public.devstudio_project_usage_events to service_role;
