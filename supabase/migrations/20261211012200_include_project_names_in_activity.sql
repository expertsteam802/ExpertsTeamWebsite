create or replace function public.enrich_platform_activity_project_name()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare v_project_name text;
begin
  if new.entity_type='project' then v_project_name:=new.entity_name;
  elsif new.entity_type='agent_run' then
    select p.name into v_project_name from public.agent_project_runs r join public.agent_projects p on p.id=r.project_id where r.id::text=new.entity_id;
  elsif new.entity_type='deployment' then
    select p.name into v_project_name from public.agent_project_deployments d join public.agent_projects p on p.id=d.project_id where d.id::text=new.entity_id;
  elsif new.entity_type in ('github_repository','connected_integration') then
    select p.name into v_project_name from public.agent_projects p where p.id::text=new.entity_id;
  elsif new.entity_type='project_checkpoint' then
    select p.name into v_project_name from public.agent_project_checkpoints c join public.agent_projects p on p.id=c.project_id where c.id::text=new.entity_id;
  elsif new.entity_type='custom_domain' then
    select p.name into v_project_name from public.agent_project_domains d join public.agent_projects p on p.id=d.project_id where d.id::text=new.entity_id;
  end if;
  if v_project_name is not null then
    update public.platform_activity_events set metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('project_name',v_project_name) where id=new.id;
  end if;
  return new;
end;
$function$;
drop trigger if exists platform_activity_project_name on public.platform_activity_events;
create trigger platform_activity_project_name after insert on public.platform_activity_events for each row execute function public.enrich_platform_activity_project_name();
revoke all on function public.enrich_platform_activity_project_name() from public,anon,authenticated;

update public.platform_activity_events e set metadata=coalesce(e.metadata,'{}'::jsonb)||jsonb_build_object('project_name',p.name)
from public.agent_project_runs r join public.agent_projects p on p.id=r.project_id
where e.entity_type='agent_run' and e.entity_id=r.id::text;
update public.platform_activity_events e set metadata=coalesce(e.metadata,'{}'::jsonb)||jsonb_build_object('project_name',p.name)
from public.agent_project_deployments d join public.agent_projects p on p.id=d.project_id
where e.entity_type='deployment' and e.entity_id=d.id::text;
update public.platform_activity_events e set metadata=coalesce(e.metadata,'{}'::jsonb)||jsonb_build_object('project_name',p.name)
from public.agent_projects p where e.entity_type in ('github_repository','connected_integration') and e.entity_id=p.id::text;
update public.platform_activity_events e set metadata=coalesce(e.metadata,'{}'::jsonb)||jsonb_build_object('project_name',p.name)
from public.agent_project_checkpoints c join public.agent_projects p on p.id=c.project_id
where e.entity_type='project_checkpoint' and e.entity_id=c.id::text;
update public.platform_activity_events e set metadata=coalesce(e.metadata,'{}'::jsonb)||jsonb_build_object('project_name',p.name)
from public.agent_project_domains d join public.agent_projects p on p.id=d.project_id
where e.entity_type='custom_domain' and e.entity_id=d.id::text;
notify pgrst,'reload schema';