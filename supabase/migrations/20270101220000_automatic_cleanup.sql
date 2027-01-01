-- Automatic cleanup of finished temporary records and unused stored files.
-- A file is deleted only after it has stayed unused for 7 days in a row.
-- Files are removed by the storage-auto-cleanup Edge Function, because Storage
-- objects must be deleted through the Storage API and never with SQL.

create table public.storage_cleanup_queue (
  bucket_id text not null,
  name text not null,
  size_bytes bigint not null default 0,
  unused_since timestamptz not null default now(),
  primary key (bucket_id, name)
);
create table public.storage_cleanup_log (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  deleted_count integer not null default 0,
  deleted_bytes bigint not null default 0,
  deleted_files jsonb not null default '[]'::jsonb,
  errors jsonb not null default '[]'::jsonb
);
alter table public.storage_cleanup_queue enable row level security;
alter table public.storage_cleanup_log enable row level security;
revoke all on public.storage_cleanup_queue, public.storage_cleanup_log from anon, authenticated;
grant select, insert, update, delete on public.storage_cleanup_queue, public.storage_cleanup_log to service_role;

-- Refreshes the queue of unused files and returns those that are due.
-- Vaults, messages, workspace media and showcase buckets are never considered.
create or replace function public.refresh_unused_storage_files(p_limit integer default 200)
returns table (bucket_id text, name text, size_bytes bigint)
language plpgsql security definer set search_path to '' as $$
declare
  v_table text;
begin
  -- A missing or empty database must never make every file look unused.
  if not exists (select 1 from public.site_settings)
     or not exists (select 1 from public.profiles)
     or not exists (select 1 from public.agent_projects) then
    raise exception 'Storage cleanup stopped: core tables are empty.';
  end if;

  drop table if exists pg_temp.unused_candidates;
  create temporary table unused_candidates on commit drop as
  select o.bucket_id as bucket, o.name as path,
    coalesce((o.metadata ->> 'size')::bigint, 0) as bytes,
    case
      when o.bucket_id in ('uploads', 'site-assets') then regexp_replace(o.name, '^.*/', '')
      -- <user>/<project>/<asset id>/<file path>
      when o.bucket_id = 'builder-project-assets' and split_part(o.name, '/', 3) ~ '^[0-9a-f-]{36}$'
        then split_part(o.name, '/', 3)
      else o.name
    end as needle
  from storage.objects o
  where o.bucket_id in ('uploads', 'site-assets', 'builder-project-assets', 'published-apps')
    -- Names that could be escaped in a stored link cannot be matched reliably.
    and o.name ~ '^[A-Za-z0-9._/-]+$'
    and o.created_at < now() - interval '1 day'
    -- Every release of an existing project is kept, so rollbacks keep working.
    and (o.bucket_id <> 'published-apps' or not exists (
      select 1 from public.agent_projects p where p.id::text = split_part(o.name, '/', 2)
    ));

  -- Keep every file that any table mentions. New tables are covered as well.
  for v_table in
    select c.relname from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and c.relname not in ('storage_cleanup_queue', 'storage_cleanup_log')
  loop
    execute format(
      'delete from pg_temp.unused_candidates c where exists (select 1 from public.%I t where strpos(to_jsonb(t)::text, c.needle) > 0)',
      v_table
    );
  end loop;

  delete from public.storage_cleanup_queue q
  where not exists (
    select 1 from pg_temp.unused_candidates c where c.bucket = q.bucket_id and c.path = q.name
  );
  insert into public.storage_cleanup_queue as q (bucket_id, name, size_bytes)
  select c.bucket, c.path, c.bytes from pg_temp.unused_candidates c
  on conflict on constraint storage_cleanup_queue_pkey do nothing;

  return query
    select q.bucket_id, q.name, q.size_bytes from public.storage_cleanup_queue q
    where q.unused_since <= now() - interval '7 days'
    order by q.unused_since, q.bucket_id, q.name
    limit least(greatest(coalesce(p_limit, 200), 1), 200);
end;
$$;

create or replace function public.verify_storage_cleanup_secret(p_secret text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'storage_cleanup_secret'
      and extensions.digest(s.decrypted_secret, 'sha256') = extensions.digest(coalesce(p_secret, ''), 'sha256')
  );
$$;

create or replace function public.dispatch_storage_cleanup()
returns void language plpgsql security definer set search_path to '' as $$
declare
  v_secret text;
begin
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'storage_cleanup_secret';
  if v_secret is null then raise exception 'The storage cleanup secret is missing.'; end if;
  perform net.http_post(
    url := 'https://btphazswhmkkuuyulqpt.supabase.co/functions/v1/storage-auto-cleanup',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cleanup-secret', v_secret),
    timeout_milliseconds := 60000
  );
end;
$$;

create or replace function public.prune_finished_temporary_records()
returns void language plpgsql security definer set search_path to '' as $$
begin
  delete from cron.job_run_details where end_time < now() - interval '7 days';
  delete from public.agent_project_file_staging where created_at < now() - interval '1 day';
  delete from public.direct_call_signals where created_at < now() - interval '1 day';
  -- Nobody can see a story after it expires. Its image is then picked up as unused.
  delete from public.community_stories where expires_at < now() - interval '7 days';
  delete from public.storage_cleanup_log where ran_at < now() - interval '90 days';
end;
$$;

revoke all on function public.refresh_unused_storage_files(integer) from public, anon, authenticated;
revoke all on function public.verify_storage_cleanup_secret(text) from public, anon, authenticated;
revoke all on function public.dispatch_storage_cleanup() from public, anon, authenticated, service_role;
revoke all on function public.prune_finished_temporary_records() from public, anon, authenticated, service_role;
grant execute on function public.refresh_unused_storage_files(integer) to service_role;
grant execute on function public.verify_storage_cleanup_secret(text) to service_role;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'storage_cleanup_secret',
  'Internal database-to-Edge-Function storage cleanup credential');
