-- The full scan can outlast the API statement timeout, so the scheduled job runs
-- it in the database. The Edge Function only reads files checked within the hour.
alter table public.storage_cleanup_queue add column checked_at timestamptz not null default now();

drop function public.refresh_unused_storage_files(integer);

-- Vaults, messages, workspace media and showcase buckets are never considered.
create function public.refresh_unused_storage_files()
returns void language plpgsql security definer set search_path to '' as $$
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
      'with content as materialized (select to_jsonb(t)::text as body from public.%I t)
       delete from pg_temp.unused_candidates c
       where exists (select 1 from content where strpos(content.body, c.needle) > 0)',
      v_table
    );
  end loop;

  delete from public.storage_cleanup_queue q
  where not exists (
    select 1 from pg_temp.unused_candidates c where c.bucket = q.bucket_id and c.path = q.name
  );
  insert into public.storage_cleanup_queue (bucket_id, name, size_bytes)
  select c.bucket, c.path, c.bytes from pg_temp.unused_candidates c
  on conflict (bucket_id, name) do update set checked_at = now();
end;
$$;

create function public.list_due_unused_storage_files()
returns table (bucket_id text, name text, size_bytes bigint)
language sql stable security definer set search_path to '' as $$
  select q.bucket_id, q.name, q.size_bytes from public.storage_cleanup_queue q
  where q.unused_since <= now() - interval '7 days'
    and q.checked_at > now() - interval '1 hour'
  order by q.unused_since, q.bucket_id, q.name
  limit 200;
$$;

create or replace function public.dispatch_storage_cleanup()
returns void language plpgsql security definer set search_path to '' as $$
declare
  v_secret text;
begin
  perform public.refresh_unused_storage_files();
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'storage_cleanup_secret';
  if v_secret is null then raise exception 'The storage cleanup secret is missing.'; end if;
  -- pg_net sends this after the transaction commits, so the queue is up to date.
  perform net.http_post(
    url := 'https://btphazswhmkkuuyulqpt.supabase.co/functions/v1/storage-auto-cleanup',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cleanup-secret', v_secret),
    timeout_milliseconds := 60000
  );
end;
$$;

revoke all on function public.refresh_unused_storage_files() from public, anon, authenticated, service_role;
revoke all on function public.list_due_unused_storage_files() from public, anon, authenticated;
grant execute on function public.list_due_unused_storage_files() to service_role;
