alter table public.agent_projects
  add column if not exists file_revision bigint not null default 0;

create or replace function public.begin_agent_project_file_staging(p_project_id uuid)
returns bigint language plpgsql set search_path to '' as $function$
declare v_user_id uuid := auth.uid(); v_revision bigint;
begin
  if v_user_id is null then raise exception 'Authentication is required to save project files.'; end if;
  update public.agent_projects set file_revision=coalesce(file_revision,0)+1
    where id=p_project_id and user_id=v_user_id returning file_revision into v_revision;
  if v_revision is null then raise exception 'Project not found or access denied.'; end if;
  return v_revision;
end; $function$;

create or replace function public.finalize_agent_project_file_staging(
  p_project_id uuid,p_import_id uuid,p_revision bigint
) returns integer language plpgsql set search_path to '' as $function$
declare v_user_id uuid := auth.uid(); v_file_count integer := 0; v_current_revision bigint;
begin
  if v_user_id is null then raise exception 'Authentication is required to save project files.'; end if;
  select p.file_revision into v_current_revision from public.agent_projects p
    where p.id=p_project_id and p.user_id=v_user_id for update;
  if not found then raise exception 'Project not found or access denied.'; end if;
  if v_current_revision<>p_revision then
    delete from public.agent_project_file_staging where project_id=p_project_id and user_id=v_user_id and import_id=p_import_id;
    return 0;
  end if;
  select count(*)::integer into v_file_count from public.agent_project_file_staging s
    where s.project_id=p_project_id and s.user_id=v_user_id and s.import_id=p_import_id;
  delete from public.agent_project_files where project_id=p_project_id and user_id=v_user_id;
  insert into public.agent_project_files(project_id,user_id,file_path,content,updated_at)
    select p_project_id,v_user_id,s.file_path,s.content,now()
    from public.agent_project_file_staging s
    where s.project_id=p_project_id and s.user_id=v_user_id and s.import_id=p_import_id
    order by s.file_path;
  update public.agent_projects set files='{}'::jsonb,file_storage_ready_at=now(),updated_at=now()
    where id=p_project_id and user_id=v_user_id;
  delete from public.agent_project_file_staging where project_id=p_project_id and user_id=v_user_id and import_id=p_import_id;
  return v_file_count;
end; $function$;

create or replace function public.finalize_agent_project_file_staging(p_project_id uuid,p_import_id uuid)
returns integer language plpgsql set search_path to '' as $function$
begin
  raise exception 'The workspace save protocol has changed. Reload the Builder before saving.';
end; $function$;

revoke all on function public.begin_agent_project_file_staging(uuid) from public,anon;
grant execute on function public.begin_agent_project_file_staging(uuid) to authenticated;
revoke all on function public.finalize_agent_project_file_staging(uuid,uuid,bigint) from public,anon;
grant execute on function public.finalize_agent_project_file_staging(uuid,uuid,bigint) to authenticated;
revoke all on function public.finalize_agent_project_file_staging(uuid,uuid) from public,anon;
grant execute on function public.finalize_agent_project_file_staging(uuid,uuid) to authenticated;
