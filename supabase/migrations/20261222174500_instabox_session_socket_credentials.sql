alter table public.instabox_terminal_sessions
  add column if not exists terminal_url text not null default '',
  add column if not exists terminal_token text not null default '';
