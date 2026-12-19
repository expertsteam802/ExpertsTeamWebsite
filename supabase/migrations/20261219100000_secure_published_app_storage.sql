-- Keep customer-authored projects private at the database and Storage boundaries.
-- Public app metadata is exposed through a deliberately narrow view; app files
-- are served only by the publication proxy after checking the active release.

begin;

-- These views intentionally run with their owner privileges so public clients
-- can read a safe projection without base-table grants. Keep each SELECT list
-- narrowly scoped; adding a column here is a public data disclosure decision.
create or replace view public.public_agent_projects
with (security_barrier = true)
as
select
  slug,
  name,
  description,
  framework,
  published,
  deployment_url,
  thumbnail_url,
  created_at,
  updated_at
from public.agent_projects
where published = true;

grant select on public.public_agent_projects to anon, authenticated;
revoke select on public.agent_projects from anon;

create or replace view public.public_profiles
with (security_barrier = true)
as
select
  id,
  username,
  display_name,
  avatar_url,
  bio,
  created_at
from public.profiles;

grant select on public.public_profiles to anon, authenticated;
revoke select on public.profiles from anon;

-- Public downloads expose catalog metadata and public profile labels, never payout accounts.
create or replace view public.public_files
with (security_barrier = true)
as
select
  f.id,
  f.user_id,
  f.title,
  f.description,
  f.storage_path,
  f.file_name,
  f.mime_type,
  f.size_bytes,
  f.category,
  f.price,
  f.downloads,
  f.created_at,
  f.updated_at,
  f.source_url,
  f.thumbnail_url,
  case
    when p.id is null then null
    else jsonb_build_object('username', p.username, 'display_name', p.display_name)
  end as profiles
from public.files f
left join public.public_profiles p on p.id = f.user_id;

grant select on public.public_files to anon, authenticated;
revoke select on public.files from anon;

drop policy if exists "Files viewable by everyone" on public.files;
drop policy if exists "File owners and platform administrators can read full file records" on public.files;
create policy "File owners and platform administrators can read full file records"
on public.files
for select
to authenticated
using (
  user_id = (select auth.uid())
  or (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

-- External file links and thumbnails are navigated/rendered by public clients; reject script/data schemes at the database boundary too.
alter table public.files
  drop constraint if exists files_source_url_https_check,
  drop constraint if exists files_thumbnail_url_https_check;

alter table public.files
  add constraint files_source_url_https_check
    check (source_url is null or btrim(source_url) = '' or source_url ~* '^https://[^[:space:]]+
-- Public site settings contain only fields deliberately used by the public UI.
-- Internal terminal routing, builder limits, and ad configuration remain private.
create or replace view public.public_site_settings
with (security_barrier = true)
as
select
  id,
  site_name,
  tagline,
  logo_url,
  owner_email,
  youtube_url,
  instagram_url,
  subscription_price,
  subscription_quota_bytes,
  ai_subscription_price,
  ai_subscription_credits,
  ai_free_credits,
  payout_account,
  jsonb_strip_nulls(jsonb_build_object(
    'siteBranding', site_branding_settings -> 'siteBranding',
    'siteCopy', site_branding_settings -> 'siteCopy',
    'siteNavigation', site_branding_settings -> 'siteNavigation'
  )) as site_branding_settings,
  error_dialog_enabled
from public.site_settings;

grant select on public.public_site_settings to anon, authenticated;
revoke select on public.site_settings from anon;

drop policy if exists "Site settings readable by everyone" on public.site_settings;
drop policy if exists "Platform owners can read full site settings" on public.site_settings;
create policy "Platform owners can read full site settings"
on public.site_settings
for select
to authenticated
using (
  (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

-- Extend the private rate-limit key table to the two public form scopes.
alter table public.agent_public_rpc_rate_limits
  drop constraint if exists agent_public_rpc_rate_limits_scope_check;
alter table public.agent_public_rpc_rate_limits
  add constraint agent_public_rpc_rate_limits_scope_check
  check (scope = any (array[
    'staging_password',
    'public_analytics',
    'staging_project',
    'public_analytics_project',
    'public_form_contact',
    'public_form_software_request'
  ]::text[]));

-- Public forms are rate-limited at the database boundary, not just in the browser.
create or replace function public.consume_agent_public_rpc_limit(
  p_scope text,
  p_key_hash text,
  p_max_requests integer,
  p_window_seconds integer,
  p_lock_seconds integer default 0
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_count integer;
  v_locked_until timestamptz;
begin
  if p_scope not in (
    'staging_password',
    'public_analytics',
    'staging_project',
    'public_analytics_project',
    'public_form_contact',
    'public_form_software_request'
  )
    or p_key_hash is null
    or length(p_key_hash) <> 64
    or p_max_requests < 1
    or p_window_seconds < 1
    or p_lock_seconds < 0
  then
    return false;
  end if;

  insert into public.agent_public_rpc_rate_limits(scope, key_hash, window_started_at, request_count, locked_until, updated_at)
  values (
    p_scope,
    p_key_hash,
    now(),
    1,
    case when p_lock_seconds > 0 and p_max_requests <= 1 then now() + make_interval(secs => p_lock_seconds) else null end,
    now()
  )
  on conflict(scope, key_hash) do update set
    window_started_at = case
      when public.agent_public_rpc_rate_limits.window_started_at < now() - make_interval(secs => p_window_seconds) then now()
      else public.agent_public_rpc_rate_limits.window_started_at
    end,
    request_count = case
      when public.agent_public_rpc_rate_limits.window_started_at < now() - make_interval(secs => p_window_seconds) then 1
      else public.agent_public_rpc_rate_limits.request_count + 1
    end,
    locked_until = case
      when public.agent_public_rpc_rate_limits.locked_until > now() then public.agent_public_rpc_rate_limits.locked_until
      when p_lock_seconds > 0
        and (case
          when public.agent_public_rpc_rate_limits.window_started_at < now() - make_interval(secs => p_window_seconds) then 1
          else public.agent_public_rpc_rate_limits.request_count + 1
        end) >= p_max_requests
      then now() + make_interval(secs => p_lock_seconds)
      else null
    end,
    updated_at = now()
  returning request_count, locked_until into v_count, v_locked_until;

  return v_count <= p_max_requests and (v_locked_until is null or v_locked_until <= now());
end;
$function$;

create or replace function public.normalize_public_contact_message()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  new.user_id := auth.uid();
  new.read_at := null;
  new.created_at := now();
  return new;
end;
$function$;

create or replace function public.normalize_public_software_request()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  new.user_id := auth.uid();
  new.status := 'pending';
  new.admin_note := null;
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$function$;

create or replace function public.enforce_public_form_rate_limit()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_headers jsonb;
  v_ip text;
  v_scope text;
  v_key text;
  v_allowed boolean;
begin
  v_headers := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  v_ip := coalesce(
    nullif(v_headers ->> 'cf-connecting-ip', ''),
    nullif(v_headers ->> 'x-real-ip', ''),
    nullif(trim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), ''),
    coalesce(inet_client_addr()::text, 'unknown')
  );
  v_scope := case
    when tg_table_name = 'contact_messages' then 'public_form_contact'
    else 'public_form_software_request'
  end;
  v_key := encode(extensions.digest(v_scope || ':' || v_ip, 'sha256'), 'hex');
  v_allowed := public.consume_agent_public_rpc_limit(v_scope, v_key, 5, 600, 0);
  if not v_allowed then
    raise exception 'Too many submissions. Please try again later.' using errcode = 'P0001';
  end if;
  return new;
end;
$function$;

drop trigger if exists normalize_public_contact_message on public.contact_messages;
create trigger normalize_public_contact_message
before insert on public.contact_messages
for each row execute function public.normalize_public_contact_message();

drop trigger if exists enforce_public_form_rate_limit on public.contact_messages;
create trigger enforce_public_form_rate_limit
before insert on public.contact_messages
for each row execute function public.enforce_public_form_rate_limit();

drop policy if exists "Anyone can send contact messages" on public.contact_messages;
create policy "Anyone can send contact messages"
on public.contact_messages
for insert
to anon, authenticated
with check (
  char_length(trim(sender_name)) between 1 and 80
  and char_length(trim(sender_email)) between 3 and 254
  and char_length(trim(subject)) between 1 and 120
  and char_length(trim(message)) between 1 and 4000
  and read_at is null
  and (user_id is null or user_id = (select auth.uid()))
);

drop trigger if exists normalize_public_software_request on public.software_requests;
create trigger normalize_public_software_request
before insert on public.software_requests
for each row execute function public.normalize_public_software_request();

drop trigger if exists enforce_public_form_rate_limit on public.software_requests;
create trigger enforce_public_form_rate_limit
before insert on public.software_requests
for each row execute function public.enforce_public_form_rate_limit();

drop policy if exists "Anyone can submit a software request" on public.software_requests;
create policy "Anyone can submit a software request"
on public.software_requests
for insert
to anon, authenticated
with check (
  (user_id is null or user_id = (select auth.uid()))
  and status = 'pending'
  and admin_note is null
  and char_length(trim(full_name)) between 1 and 120
  and char_length(trim(email)) between 3 and 254
  and char_length(trim(project_type)) between 1 and 100
  and char_length(trim(description)) between 1 and 5000
  and (business_name is null or char_length(trim(business_name)) <= 120)
  and (budget is null or char_length(trim(budget)) <= 120)
  and (contact_method is null or char_length(trim(contact_method)) <= 120)
);

drop policy if exists "Profiles are viewable by everyone" on public.profiles;
drop policy if exists "Profile owners and platform administrators can read profiles" on public.profiles;
create policy "Profile owners and platform administrators can read profiles"
on public.profiles
for select
to authenticated
using (
  id = (select auth.uid())
  or (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

-- All object/table references in these SECURITY DEFINER functions are schema-qualified.
-- An empty search_path prevents future objects in writable schemas from shadowing them.
alter function public.grant_configured_admin() set search_path = '';
alter function public.assign_expertsteam_creator_role() set search_path = '';
alter function public.admin_review_subscription_request(uuid, boolean) set search_path = '';
alter function public.has_role(uuid, public.app_role) set search_path = '';
alter function public.is_workspace_member(uuid) set search_path = '';
alter function public.redeem_invite(text) set search_path = '';
alter function public.consume_ai_credit() set search_path = '';
alter function public.prepare_video_view_event() set search_path = '';
alter function public.increment_video_view_count() set search_path = '';
alter function public.record_video_view(uuid) set search_path = '';

drop policy if exists "Project owners and platform administrators can read project rows" on public.agent_projects;
create policy "Project owners and platform administrators can read project rows"
on public.agent_projects
for select
to authenticated
using (
  user_id = (select auth.uid())
  or (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

update storage.buckets
set public = false
where id = 'published-apps';

drop policy if exists "Public can read published app files" on storage.objects;

drop policy if exists "Published app owners can read their releases" on storage.objects;
create policy "Published app owners can read their releases"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'published-apps'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (
      (storage.foldername(name))[1] = 'Published_Apps'
      and (storage.foldername(name))[2] = (select auth.uid())::text
    )
    or (select has_role((select auth.uid()), 'creator'::app_role))
    or (select has_role((select auth.uid()), 'admin'::app_role))
  )
);

drop policy if exists "Published app owners can delete their releases" on storage.objects;
create policy "Published app owners can delete their releases"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'published-apps'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (
      (storage.foldername(name))[1] = 'Published_Apps'
      and (storage.foldername(name))[2] = (select auth.uid())::text
    )
  )
);

commit;
),
  add constraint files_thumbnail_url_https_check
    check (thumbnail_url is null or btrim(thumbnail_url) = '' or thumbnail_url ~* '^https://[^[:space:]]+
-- Public site settings contain only fields deliberately used by the public UI.
-- Internal terminal routing, builder limits, and ad configuration remain private.
create or replace view public.public_site_settings
with (security_barrier = true)
as
select
  id,
  site_name,
  tagline,
  logo_url,
  owner_email,
  youtube_url,
  instagram_url,
  subscription_price,
  subscription_quota_bytes,
  ai_subscription_price,
  ai_subscription_credits,
  ai_free_credits,
  payout_account,
  jsonb_strip_nulls(jsonb_build_object(
    'siteBranding', site_branding_settings -> 'siteBranding',
    'siteCopy', site_branding_settings -> 'siteCopy',
    'siteNavigation', site_branding_settings -> 'siteNavigation'
  )) as site_branding_settings,
  error_dialog_enabled
from public.site_settings;

grant select on public.public_site_settings to anon, authenticated;
revoke select on public.site_settings from anon;

drop policy if exists "Site settings readable by everyone" on public.site_settings;
drop policy if exists "Platform owners can read full site settings" on public.site_settings;
create policy "Platform owners can read full site settings"
on public.site_settings
for select
to authenticated
using (
  (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

drop policy if exists "Profiles are viewable by everyone" on public.profiles;
drop policy if exists "Profile owners and platform administrators can read profiles" on public.profiles;
create policy "Profile owners and platform administrators can read profiles"
on public.profiles
for select
to authenticated
using (
  id = (select auth.uid())
  or (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

-- All object/table references in these SECURITY DEFINER functions are schema-qualified.
-- An empty search_path prevents future objects in writable schemas from shadowing them.
alter function public.grant_configured_admin() set search_path = '';
alter function public.assign_expertsteam_creator_role() set search_path = '';
alter function public.admin_review_subscription_request(uuid, boolean) set search_path = '';
alter function public.has_role(uuid, public.app_role) set search_path = '';
alter function public.is_workspace_member(uuid) set search_path = '';
alter function public.redeem_invite(text) set search_path = '';
alter function public.consume_ai_credit() set search_path = '';
alter function public.prepare_video_view_event() set search_path = '';
alter function public.increment_video_view_count() set search_path = '';
alter function public.record_video_view(uuid) set search_path = '';

drop policy if exists "Project owners and platform administrators can read project rows" on public.agent_projects;
create policy "Project owners and platform administrators can read project rows"
on public.agent_projects
for select
to authenticated
using (
  user_id = (select auth.uid())
  or (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

update storage.buckets
set public = false
where id = 'published-apps';

drop policy if exists "Public can read published app files" on storage.objects;

drop policy if exists "Published app owners can read their releases" on storage.objects;
create policy "Published app owners can read their releases"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'published-apps'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (
      (storage.foldername(name))[1] = 'Published_Apps'
      and (storage.foldername(name))[2] = (select auth.uid())::text
    )
    or (select has_role((select auth.uid()), 'creator'::app_role))
    or (select has_role((select auth.uid()), 'admin'::app_role))
  )
);

drop policy if exists "Published app owners can delete their releases" on storage.objects;
create policy "Published app owners can delete their releases"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'published-apps'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (
      (storage.foldername(name))[1] = 'Published_Apps'
      and (storage.foldername(name))[2] = (select auth.uid())::text
    )
  )
);

commit;
);

-- Public site settings contain only fields deliberately used by the public UI.
-- Internal terminal routing, builder limits, and ad configuration remain private.
create or replace view public.public_site_settings
with (security_barrier = true)
as
select
  id,
  site_name,
  tagline,
  logo_url,
  owner_email,
  youtube_url,
  instagram_url,
  subscription_price,
  subscription_quota_bytes,
  ai_subscription_price,
  ai_subscription_credits,
  ai_free_credits,
  payout_account,
  jsonb_strip_nulls(jsonb_build_object(
    'siteBranding', site_branding_settings -> 'siteBranding',
    'siteCopy', site_branding_settings -> 'siteCopy',
    'siteNavigation', site_branding_settings -> 'siteNavigation'
  )) as site_branding_settings,
  error_dialog_enabled
from public.site_settings;

grant select on public.public_site_settings to anon, authenticated;
revoke select on public.site_settings from anon;

drop policy if exists "Site settings readable by everyone" on public.site_settings;
drop policy if exists "Platform owners can read full site settings" on public.site_settings;
create policy "Platform owners can read full site settings"
on public.site_settings
for select
to authenticated
using (
  (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

drop policy if exists "Profiles are viewable by everyone" on public.profiles;
drop policy if exists "Profile owners and platform administrators can read profiles" on public.profiles;
create policy "Profile owners and platform administrators can read profiles"
on public.profiles
for select
to authenticated
using (
  id = (select auth.uid())
  or (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

-- All object/table references in these SECURITY DEFINER functions are schema-qualified.
-- An empty search_path prevents future objects in writable schemas from shadowing them.
alter function public.grant_configured_admin() set search_path = '';
alter function public.assign_expertsteam_creator_role() set search_path = '';
alter function public.admin_review_subscription_request(uuid, boolean) set search_path = '';
alter function public.has_role(uuid, public.app_role) set search_path = '';
alter function public.is_workspace_member(uuid) set search_path = '';
alter function public.redeem_invite(text) set search_path = '';
alter function public.consume_ai_credit() set search_path = '';
alter function public.prepare_video_view_event() set search_path = '';
alter function public.increment_video_view_count() set search_path = '';
alter function public.record_video_view(uuid) set search_path = '';

drop policy if exists "Project owners and platform administrators can read project rows" on public.agent_projects;
create policy "Project owners and platform administrators can read project rows"
on public.agent_projects
for select
to authenticated
using (
  user_id = (select auth.uid())
  or (select has_role((select auth.uid()), 'creator'::app_role))
  or (select has_role((select auth.uid()), 'admin'::app_role))
);

update storage.buckets
set public = false
where id = 'published-apps';

drop policy if exists "Public can read published app files" on storage.objects;

drop policy if exists "Published app owners can read their releases" on storage.objects;
create policy "Published app owners can read their releases"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'published-apps'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (
      (storage.foldername(name))[1] = 'Published_Apps'
      and (storage.foldername(name))[2] = (select auth.uid())::text
    )
    or (select has_role((select auth.uid()), 'creator'::app_role))
    or (select has_role((select auth.uid()), 'admin'::app_role))
  )
);

drop policy if exists "Published app owners can delete their releases" on storage.objects;
create policy "Published app owners can delete their releases"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'published-apps'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (
      (storage.foldername(name))[1] = 'Published_Apps'
      and (storage.foldername(name))[2] = (select auth.uid())::text
    )
  )
);

commit;
