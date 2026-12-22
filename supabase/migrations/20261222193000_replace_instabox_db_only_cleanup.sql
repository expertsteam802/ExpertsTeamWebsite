-- The previous pg_cron task only marked rows deleted; it never deleted the
-- actual InstaBox machine. Vercel now calls the authenticated server cleanup route,
-- which deletes the provider machine before clearing its session credentials.
do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
    from cron.job
   where jobname = 'instabox-terminal-session-expiry-cleanup'
   limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
end;
$$;
