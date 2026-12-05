create table if not exists public.user_ai_provider_credentials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  provider text not null check (provider in ('openai','anthropic','gemini','openrouter','groq','together','deepseek','mistral','xai','custom')),
  model text not null,
  base_url text,
  secret_id uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.user_ai_provider_credentials enable row level security;
create policy "Users can read own AI provider settings" on public.user_ai_provider_credentials for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.user_ai_provider_credentials from anon, authenticated;
grant select on public.user_ai_provider_credentials to authenticated;
