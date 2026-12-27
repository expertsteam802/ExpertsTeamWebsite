alter table public.files
  add column if not exists views integer not null default 0 check (views >= 0),
  add column if not exists clicks integer not null default 0 check (clicks >= 0);

create table if not exists public.file_activity_events (
  file_id uuid not null references public.files(id) on delete cascade,
  event_type text not null check (event_type in ('view', 'click', 'download')),
  viewer_key text not null,
  occurred_on date not null default current_date,
  created_at timestamptz not null default now(),
  primary key (file_id, event_type, viewer_key, occurred_on)
);

create index if not exists file_activity_events_occurred_on_idx
  on public.file_activity_events (occurred_on);

alter table public.file_activity_events enable row level security;
revoke all on public.file_activity_events from public, anon, authenticated;
grant insert (file_id, event_type) on public.file_activity_events to anon, authenticated;

drop policy if exists file_activity_events_insert_public on public.file_activity_events;
create policy file_activity_events_insert_public
  on public.file_activity_events
  for insert to anon, authenticated
  with check (true);

create or replace function public.prepare_file_activity_event()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_headers jsonb;
  v_client_ip text;
begin
  if new.file_id is null or new.event_type not in ('view', 'click', 'download') then
    return null;
  end if;

  if not exists (select 1 from public.files where id = new.file_id) then
    return null;
  end if;

  if auth.uid() is not null then
    new.viewer_key := 'user:' || auth.uid()::text;
  else
    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
    v_client_ip := split_part(
      coalesce(
        v_headers->>'cf-connecting-ip',
        v_headers->>'x-real-ip',
        v_headers->>'x-forwarded-for',
        ''
      ),
      ',',
      1
    );
    if v_client_ip is null or btrim(v_client_ip) = '' then
      return null;
    end if;
    new.viewer_key := 'ip:' || md5(btrim(v_client_ip) || ':' || current_date::text);
  end if;

  new.occurred_on := current_date;
  return new;
end;
$function$;

create or replace function public.increment_file_activity_count()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  if new.event_type = 'view' then
    update public.files set views = coalesce(views, 0) + 1 where id = new.file_id;
  elsif new.event_type = 'click' then
    update public.files set clicks = coalesce(clicks, 0) + 1 where id = new.file_id;
  elsif new.event_type = 'download' then
    update public.files set downloads = coalesce(downloads, 0) + 1 where id = new.file_id;
  end if;
  return new;
end;
$function$;

drop trigger if exists prepare_file_activity_event_before_insert on public.file_activity_events;
create trigger prepare_file_activity_event_before_insert
  before insert on public.file_activity_events
  for each row execute function public.prepare_file_activity_event();

drop trigger if exists increment_file_activity_count_after_insert on public.file_activity_events;
create trigger increment_file_activity_count_after_insert
  after insert on public.file_activity_events
  for each row execute function public.increment_file_activity_count();

revoke all on function public.prepare_file_activity_event() from public, anon, authenticated;
revoke all on function public.increment_file_activity_count() from public, anon, authenticated;

create or replace function public.record_file_activity(p_file_id uuid, p_event_type text)
returns void
language plpgsql
security invoker
set search_path to 'public'
as $function$
begin
  if p_file_id is null or p_event_type not in ('view', 'click', 'download') then
    return;
  end if;

  insert into public.file_activity_events (file_id, event_type)
  values (p_file_id, p_event_type)
  on conflict (file_id, event_type, viewer_key, occurred_on) do nothing;
end;
$function$;

revoke all on function public.record_file_activity(uuid, text) from public, anon, authenticated;
grant execute on function public.record_file_activity(uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';
