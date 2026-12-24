-- Keep the ephemeral Codespaces GITHUB_TOKEN encrypted at rest.
-- It is refreshed by the Codespace bootstrap endpoint whenever the machine starts.
alter table public.user_devstudio_codespaces
  add column if not exists codespace_access_token_ciphertext text;

alter table public.user_devstudio_codespaces
  add column if not exists kilo_runtime_version integer not null default 0;
