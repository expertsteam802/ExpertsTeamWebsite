-- Expired machine URLs/tokens must not remain in the database after the provider-side TTL.
select cron.schedule(
  'instabox-terminal-session-expiry-cleanup',
  '*/5 * * * *',
  $job$
    update public.instabox_terminal_sessions
       set status = 'deleted',
           deleted_at = coalesce(deleted_at, now()),
           terminal_url = '',
           terminal_token = ''
     where status in ('starting', 'running', 'error')
       and expires_at <= now();
  $job$
);
