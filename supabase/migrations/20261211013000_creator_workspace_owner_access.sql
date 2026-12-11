-- Creator-only owner access to Agent Studio projects and their source assets.
drop policy if exists "Creator can view all Agent Studio projects" on public.agent_projects;
create policy "Creator can view all Agent Studio projects"
on public.agent_projects for select to authenticated
using ((select public.has_role((select auth.uid()), 'creator'::public.app_role)));

drop policy if exists "Creator manages project files" on public.agent_project_files;
create policy "Creator manages project files"
on public.agent_project_files for all to authenticated
using (
  (select public.has_role((select auth.uid()), 'creator'::public.app_role))
  and exists (select 1 from public.agent_projects p where p.id = agent_project_files.project_id and p.user_id = agent_project_files.user_id)
)
with check (
  (select public.has_role((select auth.uid()), 'creator'::public.app_role))
  and exists (select 1 from public.agent_projects p where p.id = agent_project_files.project_id and p.user_id = agent_project_files.user_id)
);

drop policy if exists "Creator manages project file staging" on public.agent_project_file_staging;
create policy "Creator manages project file staging"
on public.agent_project_file_staging for all to authenticated
using (
  (select public.has_role((select auth.uid()), 'creator'::public.app_role))
  and exists (select 1 from public.agent_projects p where p.id = agent_project_file_staging.project_id and p.user_id = agent_project_file_staging.user_id)
)
with check (
  (select public.has_role((select auth.uid()), 'creator'::public.app_role))
  and exists (select 1 from public.agent_projects p where p.id = agent_project_file_staging.project_id and p.user_id = agent_project_file_staging.user_id)
);

drop policy if exists "Creator manages project binary assets" on public.agent_project_assets;
create policy "Creator manages project binary assets"
on public.agent_project_assets for all to authenticated
using (
  (select public.has_role((select auth.uid()), 'creator'::public.app_role))
  and exists (select 1 from public.agent_projects p where p.id = agent_project_assets.project_id and p.user_id = agent_project_assets.user_id)
)
with check (
  (select public.has_role((select auth.uid()), 'creator'::public.app_role))
  and exists (select 1 from public.agent_projects p where p.id = agent_project_assets.project_id and p.user_id = agent_project_assets.user_id)
);

drop policy if exists "Creator manages Agent Studio binary objects" on storage.objects;
create policy "Creator manages Agent Studio binary objects"
on storage.objects for all to authenticated
using (bucket_id = 'builder-project-assets' and (select public.has_role((select auth.uid()), 'creator'::public.app_role)))
with check (bucket_id = 'builder-project-assets' and (select public.has_role((select auth.uid()), 'creator'::public.app_role)));
