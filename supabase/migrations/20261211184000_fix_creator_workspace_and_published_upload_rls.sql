-- Permit the trusted Creator/Admin role to stage edits for projects they are
-- explicitly allowed to manage, while keeping member staging owner-scoped.
drop policy if exists "Project owners insert staged files" on public.agent_project_file_staging;
create policy "Project owners insert staged files"
  on public.agent_project_file_staging
  for insert to authenticated
  with check (
    exists (
      select 1
      from public.agent_projects p
      where p.id = agent_project_file_staging.project_id
        and p.user_id = agent_project_file_staging.user_id
        and (
          p.user_id = (select auth.uid())
          or public.has_role((select auth.uid()), 'admin'::public.app_role)
        )
    )
  );

drop policy if exists "Project owners read staged files" on public.agent_project_file_staging;
create policy "Project owners read staged files"
  on public.agent_project_file_staging
  for select to authenticated
  using (
    exists (
      select 1
      from public.agent_projects p
      where p.id = agent_project_file_staging.project_id
        and p.user_id = agent_project_file_staging.user_id
        and (
          p.user_id = (select auth.uid())
          or public.has_role((select auth.uid()), 'admin'::public.app_role)
        )
    )
  );

drop policy if exists "Project owners delete staged files" on public.agent_project_file_staging;
create policy "Project owners delete staged files"
  on public.agent_project_file_staging
  for delete to authenticated
  using (
    exists (
      select 1
      from public.agent_projects p
      where p.id = agent_project_file_staging.project_id
        and p.user_id = agent_project_file_staging.user_id
        and (
          p.user_id = (select auth.uid())
          or public.has_role((select auth.uid()), 'admin'::public.app_role)
        )
    )
  );

-- The published-app bucket uses a legacy Published_Apps/ prefix. Validate the
-- owner folder after that prefix instead of rejecting every such upload.
drop policy if exists "Users can publish their own app files" on storage.objects;
create policy "Users can publish their own app files"
  on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'published-apps'
    and (
      (storage.foldername(name))[1] = (select auth.uid()::text)
      or (
        (storage.foldername(name))[1] = 'Published_Apps'
        and (
          (storage.foldername(name))[2] = (select auth.uid()::text)
          or public.has_role((select auth.uid()), 'admin'::public.app_role)
        )
      )
    )
  );
