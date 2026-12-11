-- Let the verified creator manage project metadata without allowing ownership transfer.
create or replace function public.prevent_agent_project_owner_reassignment()
returns trigger language plpgsql set search_path = ''
as $function$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'Project ownership cannot be changed.';
  end if;
  return new;
end;
$function$;

drop trigger if exists prevent_agent_project_owner_reassignment on public.agent_projects;
create trigger prevent_agent_project_owner_reassignment
before update of user_id on public.agent_projects
for each row execute function public.prevent_agent_project_owner_reassignment();

drop policy if exists "Owners update apps" on public.agent_projects;
create policy "Owners update apps" on public.agent_projects for update to authenticated
using (
  (select auth.uid()) = user_id
  or (select public.has_role((select auth.uid()), 'creator'::public.app_role))
)
with check (
  (select auth.uid()) = user_id
  or (select public.has_role((select auth.uid()), 'creator'::public.app_role))
);
