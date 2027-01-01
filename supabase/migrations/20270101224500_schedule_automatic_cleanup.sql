-- Daily, at a quiet hour: clear finished temporary records, then unused files.
select cron.schedule('prune-finished-temporary-records', '17 3 * * *',
  'select public.prune_finished_temporary_records();');
select cron.schedule('storage-auto-cleanup', '27 3 * * *',
  'select public.dispatch_storage_cleanup();');
