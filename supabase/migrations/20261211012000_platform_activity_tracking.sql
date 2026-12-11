create table if not exists public.platform_activity_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  entity_type text not null,
  entity_id text,
  entity_name text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists platform_activity_events_created_idx on public.platform_activity_events (created_at desc, id desc);
create index if not exists platform_activity_events_user_created_idx on public.platform_activity_events (user_id, created_at desc, id desc);
alter table public.platform_activity_events enable row level security;
revoke all on table public.platform_activity_events from anon, authenticated;

create or replace function public.capture_platform_activity()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare
  v_new jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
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
  v_row := case when tg_op = 'DELETE' then v_old else v_new end;
  v_user_id := nullif(coalesce(v_row->>'user_id', v_row->>'sender_id', v_row->>'created_by'), '')::uuid;
  v_project_id := nullif(coalesce(v_row->>'project_id', case when tg_table_name = 'agent_projects' then v_row->>'id' end), '')::uuid;
  v_entity_id := coalesce(nullif(v_row->>'id', ''), nullif(v_row->>'project_id', ''));
  v_entity_name := coalesce(nullif(v_row->>'name', ''), nullif(v_row->>'title', ''),
    nullif(v_row->>'repo_name', ''), nullif(v_row->>'file_name', ''), nullif(v_row->>'slug', ''));
  v_entity_type := tg_table_name;
  v_action := lower(tg_table_name) || '_' || lower(tg_op);

  if v_user_id is null then return case when tg_op = 'DELETE' then old else new end; end if;

  if tg_table_name = 'agent_projects' then
    v_entity_type := 'project';
    if tg_op = 'INSERT' then v_action := 'project_created';
    elsif tg_op = 'UPDATE' then
      if v_old->>'name' is distinct from v_new->>'name' then v_action := 'project_renamed';
      elsif v_old->>'file_revision' is distinct from v_new->>'file_revision' then v_action := 'project_files_saved';
      elsif v_old->>'published' is distinct from v_new->>'published'
         or v_old->>'deployment_url' is distinct from v_new->>'deployment_url' then v_action := 'project_published';
      else return new; end if;
    else v_action := 'project_deleted'; end if;
  elsif tg_table_name = 'agent_project_runs' then
    v_entity_type := 'agent_run';
    v_action := case when tg_op = 'INSERT' then 'agent_run_started'
      when v_old->>'status' is distinct from v_new->>'status' then 'agent_run_' || coalesce(nullif(v_new->>'status',''), 'updated')
      else 'agent_run_updated' end;
    if tg_op = 'UPDATE' and v_old->>'status' is not distinct from v_new->>'status' then return new; end if;
  elsif tg_table_name = 'agent_project_deployments' then
    v_entity_type := 'deployment';
    v_action := case when tg_op = 'INSERT' then 'deployment_created'
      when v_old->>'status' is distinct from v_new->>'status' then 'deployment_' || coalesce(nullif(v_new->>'status',''), 'updated')
      else 'deployment_updated' end;
    if tg_op = 'UPDATE' and v_old->>'status' is not distinct from v_new->>'status' then return new; end if;
  elsif tg_table_name = 'project_repos' then
    v_entity_type := 'github_repository';
    v_entity_id := coalesce(v_row->>'project_id', v_entity_id);
    v_entity_name := concat_ws('/', nullif(v_row->>'repo_owner',''), nullif(v_row->>'repo_name',''));
    if tg_op = 'INSERT' then v_action := 'repository_connected';
    elsif tg_op = 'DELETE' then v_action := 'repository_disconnected';
    elsif v_old->>'last_synced_sha' is distinct from v_new->>'last_synced_sha' then v_action := 'repository_synced';
    elsif v_old->>'auto_sync_enabled' is distinct from v_new->>'auto_sync_enabled' then v_action := 'repository_auto_sync_changed';
    else return new; end if;
  elsif tg_table_name = 'auth_events' then
    v_entity_type := 'account';
    v_action := 'auth_' || coalesce(nullif(v_row->>'event',''), 'activity');
  elsif tg_table_name = 'files' then
    v_entity_type := 'upload';
    v_action := case when tg_op = 'INSERT' then 'file_uploaded' when tg_op = 'DELETE' then 'file_deleted' else 'file_updated' end;
  elsif tg_table_name = 'videos' then
    v_entity_type := 'video';
    v_action := case when tg_op = 'INSERT' then 'video_published' when tg_op = 'DELETE' then 'video_deleted' else 'video_updated' end;
  elsif tg_table_name = 'community_posts' then
    v_entity_type := 'community_post';
    v_action := case when tg_op = 'INSERT' then 'community_post_created' when tg_op = 'DELETE' then 'community_post_deleted' else 'community_post_updated' end;
  elsif tg_table_name = 'community_comments' then
    v_entity_type := 'community_comment';
    v_action := case when tg_op = 'INSERT' then 'community_comment_added' when tg_op = 'DELETE' then 'community_comment_deleted' else 'community_comment_updated' end;
  elsif tg_table_name = 'community_likes' then
    v_entity_type := 'community_reaction';
    v_action := case when tg_op = 'INSERT' then 'community_reaction_added' else 'community_reaction_removed' end;
  elsif tg_table_name = 'community_stories' then
    v_entity_type := 'community_story';
    v_action := case when tg_op = 'INSERT' then 'community_story_created' when tg_op = 'DELETE' then 'community_story_deleted' else 'community_story_updated' end;
  elsif tg_table_name = 'direct_messages' then
    v_entity_type := 'direct_message';
    v_action := case when tg_op = 'INSERT' then 'direct_message_sent' else 'direct_message_removed' end;
    v_entity_name := 'Direct message';
  elsif tg_table_name = 'workspace_messages' then
    v_entity_type := 'workspace_message';
    v_action := case when tg_op = 'INSERT' then 'workspace_message_sent' else 'workspace_message_updated' end;
    v_entity_name := 'Workspace message';
  elsif tg_table_name = 'project_requests' then
    v_entity_type := 'developer_request';
    v_action := case when tg_op = 'INSERT' then 'developer_request_submitted' else 'developer_request_updated' end;
  elsif tg_table_name = 'subscription_requests' then
    v_entity_type := 'payment_request';
    v_action := case when tg_op = 'INSERT' then 'subscription_request_submitted' else 'subscription_request_updated' end;
  end if;

  if v_entity_name is null and v_project_id is not null then
    select p.name into v_project_name from public.agent_projects p where p.id = v_project_id;
    v_entity_name := v_project_name;
  end if;

  v_metadata := jsonb_strip_nulls(jsonb_build_object(
    'status', nullif(v_row->>'status',''),
    'run_type', nullif(v_row->>'run_type',''),
    'repo_owner', nullif(v_row->>'repo_owner',''),
    'repo_name', nullif(v_row->>'repo_name',''),
    'branch', coalesce(nullif(v_row->>'active_branch',''), nullif(v_row->>'default_branch','')),
    'category', nullif(v_row->>'category',''),
    'event', nullif(v_row->>'event',''),
    'file_count', nullif(v_row->>'file_count','')::integer
  ));
  insert into public.platform_activity_events(user_id,action,entity_type,entity_id,entity_name,metadata)
  values(v_user_id,left(v_action,80),left(v_entity_type,60),left(v_entity_id,120),left(v_entity_name,180),v_metadata);
  return case when tg_op = 'DELETE' then old else new end;
end;
$function$;

do $$
declare t text;
begin
  foreach t in array array[
    'agent_projects','agent_project_runs','agent_project_deployments','project_repos',
    'auth_events','files','videos','community_posts','community_comments','community_likes',
    'community_stories','direct_messages','workspace_messages','project_requests','subscription_requests'
  ] loop
    execute format('drop trigger if exists platform_activity_capture on public.%I',t);
    execute format('create trigger platform_activity_capture after insert or update or delete on public.%I for each row execute function public.capture_platform_activity()',t);
  end loop;
end $$;
revoke all on function public.capture_platform_activity() from public,anon,authenticated;

create or replace function public.admin_list_platform_activity(
  p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 50
)
returns table(id uuid,user_id uuid,username text,display_name text,action text,entity_type text,entity_id text,entity_name text,metadata jsonb,created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $function$
begin
  if auth.uid() is null or not public.has_role(auth.uid(),'admin'::public.app_role) then
    raise exception 'Not authorized to view platform activity.' using errcode='42501';
  end if;
  return query
    select e.id,e.user_id,p.username,p.display_name,e.action,e.entity_type,e.entity_id,e.entity_name,e.metadata,e.created_at
    from public.platform_activity_events e left join public.profiles p on p.id=e.user_id
    where p_before is null or (e.created_at,e.id)<(p_before,p_before_id)
    order by e.created_at desc,e.id desc
    limit least(greatest(coalesce(p_limit,50),1),100);
end;
$function$;
revoke all on function public.admin_list_platform_activity(timestamptz,uuid,integer) from public,anon;
grant execute on function public.admin_list_platform_activity(timestamptz,uuid,integer) to authenticated;
notify pgrst,'reload schema';