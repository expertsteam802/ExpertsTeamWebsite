create or replace function public.record_agent_project_deployment(
  p_project_id uuid,p_slug text,p_environment text,p_release_id text,
  p_deployment_url text,p_public_url text,p_file_count integer
)
returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_caller uuid := auth.uid();
  v_owner uuid;
  v_id uuid;
begin
  if v_caller is null then raise exception 'Sign in to publish this project.'; end if;
  if p_environment not in ('production','staging') then raise exception 'Invalid deployment environment.'; end if;
  if p_slug !~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$' then raise exception 'Invalid deployment slug.'; end if;
  if p_release_id is null or p_release_id='' or p_deployment_url !~ '^https://' or p_public_url !~ '^https://' then raise exception 'Invalid deployment release metadata.'; end if;
  if p_file_count is null or p_file_count<1 or p_file_count>50000 then raise exception 'Invalid published file count.'; end if;
  select p.user_id into v_owner from public.agent_projects p where p.id=p_project_id;
  if v_owner is null then raise exception 'Project not found or access denied.'; end if;
  if v_owner <> v_caller and not public.has_role(v_caller,'creator'::public.app_role) then
    raise exception 'Project not found or access denied.';
  end if;
  update public.agent_project_deployments set is_current=false
    where project_id=p_project_id and environment=p_environment and is_current=true;
  insert into public.agent_project_deployments(project_id,user_id,slug,environment,release_id,deployment_url,public_url,file_count,is_current,created_by)
  values(p_project_id,v_owner,p_slug,p_environment,p_release_id,p_deployment_url,p_public_url,p_file_count,true,v_caller)
  returning id into v_id;
  if p_environment='production' then
    update public.agent_projects set published=true,slug=p_slug,deployment_url=p_deployment_url,last_build_status='success',last_build_at=now(),updated_at=now()
      where id=p_project_id and user_id=v_owner;
    update public.agent_project_domains set slug=p_slug,updated_at=now() where project_id=p_project_id;
  else
    update public.agent_projects set last_build_status='success',last_build_at=now(),updated_at=now()
      where id=p_project_id and user_id=v_owner;
  end if;
  return v_id;
end;
$function$;
