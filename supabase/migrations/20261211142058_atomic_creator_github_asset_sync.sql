create or replace function public.finalize_agent_project_workspace_sync(
  p_project_id uuid,
  p_import_id uuid,
  p_revision bigint,
  p_replace_assets boolean default false
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_caller uuid := auth.uid();
  v_owner_id uuid;
  v_current_revision bigint;
  v_file_count integer := 0;
  v_asset_count integer := 0;
begin
  if v_caller is null then
    raise exception 'Authentication is required to sync project files.';
  end if;

  select p.user_id, p.file_revision
    into v_owner_id, v_current_revision
    from public.agent_projects p
    where p.id = p_project_id
    for update;

  if v_owner_id is null then
    raise exception 'Project not found or access denied.';
  end if;

  if v_owner_id <> v_caller and not public.has_role(v_caller, 'creator'::public.app_role) then
    raise exception 'Project not found or access denied.';
  end if;

  if v_current_revision is distinct from p_revision then
    delete from public.agent_project_file_staging
      where project_id = p_project_id and user_id = v_owner_id and import_id = p_import_id;
    delete from public.agent_project_asset_staging
      where project_id = p_project_id and user_id = v_owner_id and import_id = p_import_id;
    return -1;
  end if;

  select count(*)::integer into v_file_count
    from public.agent_project_file_staging s
    where s.project_id = p_project_id and s.user_id = v_owner_id and s.import_id = p_import_id;

  select count(*)::integer into v_asset_count
    from public.agent_project_asset_staging s
    where s.project_id = p_project_id and s.user_id = v_owner_id and s.import_id = p_import_id;

  if v_file_count + v_asset_count = 0 then
    raise exception 'No staged source files or binary assets were found to finalize.';
  end if;

  delete from public.agent_project_files
    where project_id = p_project_id and user_id = v_owner_id;

  insert into public.agent_project_files(project_id, user_id, file_path, content, updated_at)
    select p_project_id, v_owner_id, s.file_path, s.content, now()
    from public.agent_project_file_staging s
    where s.project_id = p_project_id and s.user_id = v_owner_id and s.import_id = p_import_id
    order by s.file_path;

  if p_replace_assets then
    delete from public.agent_project_assets
      where project_id = p_project_id and user_id = v_owner_id;

    insert into public.agent_project_assets(
      project_id, user_id, file_path, storage_path, mime_type, size_bytes, sha256, updated_at
    )
    select p_project_id, v_owner_id, s.file_path, s.storage_path, s.mime_type, s.size_bytes, s.sha256, now()
    from public.agent_project_asset_staging s
    where s.project_id = p_project_id and s.user_id = v_owner_id and s.import_id = p_import_id
    order by s.file_path;
  end if;

  update public.agent_projects
    set files = '{}'::jsonb, file_storage_ready_at = now(), updated_at = now()
    where id = p_project_id and user_id = v_owner_id;

  delete from public.agent_project_file_staging
    where project_id = p_project_id and user_id = v_owner_id and import_id = p_import_id;

  if p_replace_assets then
    delete from public.agent_project_asset_staging
      where project_id = p_project_id and user_id = v_owner_id and import_id = p_import_id;
  end if;

  return v_file_count;
end;
$function$;

revoke all on function public.finalize_agent_project_workspace_sync(uuid, uuid, bigint, boolean) from public, anon;
grant execute on function public.finalize_agent_project_workspace_sync(uuid, uuid, bigint, boolean) to authenticated;
