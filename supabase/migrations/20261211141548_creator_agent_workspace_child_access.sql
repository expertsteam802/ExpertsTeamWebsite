-- Creator-only access to Agent Studio child records.
-- Project ownership remains unchanged: every row must still match its owning
-- agent_projects.user_id. Existing owner policies remain in place.

do $migration$
declare
  v_table text;
begin
  foreach v_table in array array[
    'agent_project_asset_staging',
    'agent_project_checkpoints',
    'agent_project_env_vars',
    'agent_project_runs',
    'project_repos'
  ] loop
    execute format(
      'create policy "Creators manage project records" on public.%I for all to authenticated
       using (
         (select public.has_role((select auth.uid()), ''creator''::public.app_role))
         and exists (
           select 1 from public.agent_projects p
           where p.id = %I.project_id and p.user_id = %I.user_id
         )
       )
       with check (
         (select public.has_role((select auth.uid()), ''creator''::public.app_role))
         and exists (
           select 1 from public.agent_projects p
           where p.id = %I.project_id and p.user_id = %I.user_id
         )
       )',
      v_table, v_table, v_table, v_table, v_table
    );
  end loop;

  foreach v_table in array array[
    'agent_project_build_logs',
    'agent_project_deployments',
    'agent_project_domains',
    'agent_project_staging_access',
    'agent_project_uptime_alerts',
    'agent_project_uptime_checks',
    'agent_project_uptime_settings'
  ] loop
    execute format(
      'create policy "Creators view project records" on public.%I for select to authenticated
       using (
         (select public.has_role((select auth.uid()), ''creator''::public.app_role))
         and exists (
           select 1 from public.agent_projects p
           where p.id = %I.project_id and p.user_id = %I.user_id
         )
       )',
      v_table, v_table, v_table
    );
  end loop;
end
$migration$;

create policy "Creators view project analytics"
on public.agent_project_analytics_daily for select to authenticated
using (
  (select public.has_role((select auth.uid()), 'creator'::public.app_role))
  and exists (
    select 1 from public.agent_projects p
    where p.id = agent_project_analytics_daily.project_id
  )
);
