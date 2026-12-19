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
