create or replace function public.capture_additional_platform_activity()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare
  v_new jsonb := case when tg_op='DELETE' then '{}'::jsonb else to_jsonb(new) end;
  v_old jsonb := case when tg_op='INSERT' then '{}'::jsonb else to_jsonb(old) end;
  v_row jsonb;
  v_user_id uuid;
  v_project_id uuid;
  v_entity_id text;
  v_entity_name text;
  v_entity_type text;
  v_action text;
  v_metadata jsonb;
  v_project_name text;
begin
  v_row := case when tg_op='DELETE' then v_old else v_new end;
  v_user_id := nullif(v_row->>'user_id','')::uuid;
  v_project_id := nullif(v_row->>'project_id','')::uuid;
  v_entity_id := coalesce(nullif(v_row->>'id',''),nullif(v_row->>'project_id',''));
  v_entity_name := coalesce(nullif(v_row->>'name',''),nullif(v_row->>'domain',''),
    nullif(v_row->>'vercel_project_name',''),nullif(v_row->>'netlify_site_name',''),nullif(v_row->>'supabase_project_name',''));
  if v_user_id is null then return case when tg_op='DELETE' then old else new end; end if;

  if tg_table_name='ai_chats' then
    if tg_op<>'INSERT' or v_row->>'role'<>'user' then return new; end if;
    v_action:='ai_chat_message_sent'; v_entity_type:='ai_chat';
    v_entity_id:=v_row->>'thread_id'; v_entity_name:='ExpertAI conversation';
  elsif tg_table_name='agent_project_checkpoints' then
    v_action:=case when tg_op='DELETE' then 'project_checkpoint_deleted' else 'project_checkpoint_saved' end;
    v_entity_type:='project_checkpoint';
  elsif tg_table_name='agent_project_domains' then
    v_entity_type:='custom_domain';
    if tg_op='INSERT' then v_action:='custom_domain_added';
    elsif tg_op='DELETE' then v_action:='custom_domain_removed';
    elsif v_old->>'status' is distinct from v_new->>'status' then v_action:='custom_domain_'||coalesce(nullif(v_new->>'status',''),'updated');
    else return new; end if;
  elsif tg_table_name in ('project_vercel_links','project_netlify_links','project_supabase_links') then
    v_entity_type:='connected_integration';
    v_action:=case when tg_op='INSERT' then 'integration_connected' when tg_op='DELETE' then 'integration_disconnected' else 'integration_updated' end;
    if tg_table_name='project_vercel_links' then v_entity_name:=coalesce(v_entity_name,'Vercel');
    elsif tg_table_name='project_netlify_links' then v_entity_name:=coalesce(v_entity_name,'Netlify');
    else v_entity_name:=coalesce(v_entity_name,'Supabase'); end if;
  else
    return case when tg_op='DELETE' then old else new end;
  end if;

  if v_entity_name is null and v_project_id is not null then
    select p.name into v_project_name from public.agent_projects p where p.id=v_project_id;
    v_entity_name:=v_project_name;
  end if;
  v_metadata:=jsonb_strip_nulls(jsonb_build_object(
    'status',nullif(v_row->>'status',''),
    'provider',case when tg_table_name='project_vercel_links' then 'Vercel'
      when tg_table_name='project_netlify_links' then 'Netlify'
      when tg_table_name='project_supabase_links' then 'Supabase' else null end
  ));
  insert into public.platform_activity_events(user_id,action,entity_type,entity_id,entity_name,metadata)
  values(v_user_id,left(v_action,80),left(v_entity_type,60),left(v_entity_id,120),left(v_entity_name,180),v_metadata);
  return case when tg_op='DELETE' then old else new end;
end;
$function$;

do $$
declare t text;
begin
  foreach t in array array['ai_chats','agent_project_checkpoints','agent_project_domains',
    'project_vercel_links','project_netlify_links','project_supabase_links'] loop
    execute format('drop trigger if exists platform_activity_capture_extra on public.%I',t);
    execute format('create trigger platform_activity_capture_extra after insert or update or delete on public.%I for each row execute function public.capture_additional_platform_activity()',t);
  end loop;
end $$;
revoke all on function public.capture_additional_platform_activity() from public,anon,authenticated;

insert into public.platform_activity_events(user_id,action,entity_type,entity_id,entity_name,created_at)
select p.user_id,'project_created','project',p.id::text,p.name,p.created_at
from public.agent_projects p
where not exists(select 1 from public.platform_activity_events e where e.user_id=p.user_id and e.action='project_created' and e.entity_type='project' and e.entity_id=p.id::text);

insert into public.platform_activity_events(user_id,action,entity_type,entity_id,entity_name,metadata,created_at)
select d.user_id,'deployment_created','deployment',d.id::text,coalesce(p.name,d.public_url),
  jsonb_strip_nulls(jsonb_build_object('status',d.status,'file_count',d.file_count)),d.created_at
from public.agent_project_deployments d left join public.agent_projects p on p.id=d.project_id
where not exists(select 1 from public.platform_activity_events e where e.user_id=d.user_id and e.action='deployment_created' and e.entity_type='deployment' and e.entity_id=d.id::text);

insert into public.platform_activity_events(user_id,action,entity_type,entity_id,entity_name,metadata,created_at)
select r.user_id,'repository_connected','github_repository',r.project_id::text,concat_ws('/',r.repo_owner,r.repo_name),
  jsonb_strip_nulls(jsonb_build_object('branch',coalesce(r.active_branch,r.default_branch))),r.linked_at
from public.project_repos r
where not exists(select 1 from public.platform_activity_events e where e.user_id=r.user_id and e.action='repository_connected' and e.entity_type='github_repository' and e.entity_id=r.project_id::text);

notify pgrst,'reload schema';