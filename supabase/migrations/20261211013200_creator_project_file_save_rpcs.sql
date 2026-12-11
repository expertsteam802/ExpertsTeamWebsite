create or replace function public.begin_agent_project_file_staging(p_project_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_caller uuid := auth.uid();
  v_owner_id uuid;
  v_revision bigint;
begin
  if v_caller is null then raise exception 'Authentication is required to save project files.'; end if;
  select p.user_id into v_owner_id from public.agent_projects p where p.id = p_project_id;
  if v_owner_id is null then raise exception 'Project not found or access denied.'; end if;
  if v_owner_id <> v_caller and not public.has_role(v_caller, 'creator'::public.app_role) then
    raise exception 'Project not found or access denied.';
  end if;
  update public.agent_projects
    set file_revision = coalesce(file_revision, 0) + 1
    where id = p_project_id and user_id = v_owner_id
    returning file_revision into v_revision;
  if v_revision is null then raise exception 'Project not found or access denied.'; end if;
  return v_revision;
end;
$function$;

create or replace function public.finalize_agent_project_file_staging(p_project_id uuid,p_import_id uuid,p_revision bigint)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_caller uuid := auth.uid();
  v_owner_id uuid;
  v_file_count integer := 0;
  v_current_revision bigint;
begin
  if v_caller is null then raise exception 'Authentication is required to save project files.'; end if;
  select p.user_id,p.file_revision into v_owner_id,v_current_revision
    from public.agent_projects p where p.id=p_project_id for update;
  if v_owner_id is null then raise exception 'Project not found or access denied.'; end if;
  if v_owner_id <> v_caller and not public.has_role(v_caller, 'creator'::public.app_role) then
    raise exception 'Project not found or access denied.';
  end if;
  if v_current_revision <> p_revision then
    delete from public.agent_project_file_staging where project_id=p_project_id and user_id=v_owner_id and import_id=p_import_id;
    return -1;
  end if;
  select count(*)::integer into v_file_count from public.agent_project_file_staging s
    where s.project_id=p_project_id and s.user_id=v_owner_id and s.import_id=p_import_id;
  delete from public.agent_project_files where project_id=p_project_id and user_id=v_owner_id;
  insert into public.agent_project_files(project_id,user_id,file_path,content,updated_at)
    select p_project_id,v_owner_id,s.file_path,s.content,now()
    from public.agent_project_file_staging s
    where s.project_id=p_project_id and s.user_id=v_owner_id and s.import_id=p_import_id
    order by s.file_path;
  update public.agent_projects set files='{}'::jsonb,file_storage_ready_at=now(),updated_at=now()
    where id=p_project_id and user_id=v_owner_id;
  delete from public.agent_project_file_staging where project_id=p_project_id and user_id=v_owner_id and import_id=p_import_id;
  return v_file_count;
end;
$function$;

revoke all on function public.begin_agent_project_file_staging(uuid) from public,anon;
revoke all on function public.finalize_agent_project_file_staging(uuid,uuid,bigint) from public,anon;
grant execute on function public.begin_agent_project_file_staging(uuid) to authenticated;
grant execute on function public.finalize_agent_project_file_staging(uuid,uuid,bigint) to authenticated;
