alter table public.agent_projects
  add column if not exists daytona_deployment_account text;
alter table public.agent_projects
  drop constraint if exists agent_projects_daytona_deployment_account_check;
alter table public.agent_projects
  add constraint agent_projects_daytona_deployment_account_check
  check (daytona_deployment_account is null or daytona_deployment_account in ('daytona1','daytona2'));
