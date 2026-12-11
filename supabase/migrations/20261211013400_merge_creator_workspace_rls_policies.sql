-- Merge creator access into existing owner policies to avoid duplicate permissive policy evaluation.
drop policy if exists "Creator can view all Agent Studio projects" on public.agent_projects;
drop policy if exists "Creator manages project files" on public.agent_project_files;
drop policy if exists "Creator manages project file staging" on public.agent_project_file_staging;
drop policy if exists "Creator manages project binary assets" on public.agent_project_assets;

drop policy if exists "Owners and published apps readable" on public.agent_projects;
create policy "Owners and published apps readable" on public.agent_projects for select to anon,authenticated
using (published = true or user_id = (select auth.uid()) or (select public.has_role((select auth.uid()), 'creator'::public.app_role)));

drop policy if exists "Project owners read project files" on public.agent_project_files;
create policy "Project owners read project files" on public.agent_project_files for select to authenticated
using (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=agent_project_files.user_id))
);
drop policy if exists "Project owners insert project files" on public.agent_project_files;
create policy "Project owners insert project files" on public.agent_project_files for insert to authenticated
with check (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=agent_project_files.user_id))
);
drop policy if exists "Project owners update project files" on public.agent_project_files;
create policy "Project owners update project files" on public.agent_project_files for update to authenticated
using (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=agent_project_files.user_id))
)
with check (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=agent_project_files.user_id))
);
drop policy if exists "Project owners delete project files" on public.agent_project_files;
create policy "Project owners delete project files" on public.agent_project_files for delete to authenticated
using (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_files.project_id and p.user_id=agent_project_files.user_id))
);

drop policy if exists "Project owners read staged files" on public.agent_project_file_staging;
create policy "Project owners read staged files" on public.agent_project_file_staging for select to authenticated
using (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_file_staging.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_file_staging.project_id and p.user_id=agent_project_file_staging.user_id))
);
drop policy if exists "Project owners insert staged files" on public.agent_project_file_staging;
create policy "Project owners insert staged files" on public.agent_project_file_staging for insert to authenticated
with check (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_file_staging.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_file_staging.project_id and p.user_id=agent_project_file_staging.user_id))
);
drop policy if exists "Project owners delete staged files" on public.agent_project_file_staging;
create policy "Project owners delete staged files" on public.agent_project_file_staging for delete to authenticated
using (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_file_staging.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_file_staging.project_id and p.user_id=agent_project_file_staging.user_id))
);

drop policy if exists "Project owners read binary assets" on public.agent_project_assets;
create policy "Project owners read binary assets" on public.agent_project_assets for select to authenticated
using (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_assets.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_assets.project_id and p.user_id=agent_project_assets.user_id))
);
drop policy if exists "Project owners insert binary assets" on public.agent_project_assets;
create policy "Project owners insert binary assets" on public.agent_project_assets for insert to authenticated
with check (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_assets.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_assets.project_id and p.user_id=agent_project_assets.user_id))
);
drop policy if exists "Project owners delete binary assets" on public.agent_project_assets;
create policy "Project owners delete binary assets" on public.agent_project_assets for delete to authenticated
using (
  (user_id = (select auth.uid()) and exists (select 1 from public.agent_projects p where p.id=agent_project_assets.project_id and p.user_id=(select auth.uid())))
  or ((select public.has_role((select auth.uid()), 'creator'::public.app_role)) and exists (select 1 from public.agent_projects p where p.id=agent_project_assets.project_id and p.user_id=agent_project_assets.user_id))
);
