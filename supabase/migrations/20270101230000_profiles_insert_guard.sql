-- Profiles are created by the sign-up trigger, which runs as the database owner.
-- Members must not create one themselves, because they could choose its credits.
create function public.guard_profile_insert()
returns trigger language plpgsql set search_path to '' as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin')
     or public.has_role(auth.uid(), 'admin'::public.app_role) then
    return new;
  end if;
  raise exception 'Profiles are created by the platform.' using errcode = '42501';
end;
$$;
revoke all on function public.guard_profile_insert() from public, anon, authenticated;
create trigger profiles_guard_insert
  before insert on public.profiles
  for each row execute function public.guard_profile_insert();
