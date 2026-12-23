-- Keep a single stopped InstaBox machine per user so reconnects can reuse its disk.
alter table public.instabox_terminal_sessions
  drop constraint if exists instabox_terminal_sessions_status_check;
alter table public.instabox_terminal_sessions
  add constraint instabox_terminal_sessions_status_check
  check (status in ('starting','running','stopped','deleting','deleted','error'));
