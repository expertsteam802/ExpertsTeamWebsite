alter table public.user_plugin_connections drop constraint if exists user_plugin_connections_provider_check;
alter table public.user_plugin_connections
  add constraint user_plugin_connections_provider_check
  check (provider in ('github','supabase','vercel','netlify','stripe','figma','google_drive','instabox'));
