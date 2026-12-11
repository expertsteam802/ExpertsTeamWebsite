-- Cover Agent Studio foreign keys that were reported as unindexed by Supabase.
create index if not exists agent_project_build_logs_user_id_idx on public.agent_project_build_logs(user_id);
create index if not exists agent_project_deployments_user_id_idx on public.agent_project_deployments(user_id);
create index if not exists agent_project_deployments_created_by_idx on public.agent_project_deployments(created_by);
create index if not exists agent_project_domains_user_id_idx on public.agent_project_domains(user_id);
create index if not exists agent_project_env_vars_user_id_idx on public.agent_project_env_vars(user_id);
create index if not exists agent_project_staging_access_user_id_idx on public.agent_project_staging_access(user_id);
create index if not exists agent_project_uptime_alerts_user_id_idx on public.agent_project_uptime_alerts(user_id);
create index if not exists agent_project_uptime_checks_user_id_idx on public.agent_project_uptime_checks(user_id);
create index if not exists agent_project_uptime_checks_deployment_id_idx on public.agent_project_uptime_checks(deployment_id);
create index if not exists agent_project_uptime_settings_user_id_idx on public.agent_project_uptime_settings(user_id);
create index if not exists agent_projects_cloud_connection_owner_user_id_idx on public.agent_projects(cloud_connection_id,user_id);
create index if not exists project_github_webhooks_user_id_idx on public.project_github_webhooks(user_id);
create index if not exists project_netlify_links_connection_id_idx on public.project_netlify_links(connection_id);
create index if not exists project_supabase_links_plugin_connection_id_idx on public.project_supabase_links(plugin_connection_id);
create index if not exists project_supabase_links_user_id_idx on public.project_supabase_links(user_id);
create index if not exists project_vercel_links_connection_id_idx on public.project_vercel_links(connection_id);
create index if not exists project_vercel_links_user_id_idx on public.project_vercel_links(user_id);
