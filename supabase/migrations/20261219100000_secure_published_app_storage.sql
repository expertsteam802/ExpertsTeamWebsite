-- Keep customer-authored projects private at the database and Storage boundaries.
-- Public app metadata is exposed through a deliberately narrow view; app files
-- are served only by the publication proxy after checking the active release.

begin;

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
