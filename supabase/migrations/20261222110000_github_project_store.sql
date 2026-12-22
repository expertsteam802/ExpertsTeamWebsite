-- GitHub becomes the durable source of truth for projects that have completed an initial push.
-- Legacy projects remain on their existing storage until the owner explicitly moves them.
alter table public.project_repos
  add column if not exists storage_provider text not null default 'supabase';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'project_repos_storage_provider_check'
      and conrelid = 'public.project_repos'::regclass
  ) then
    alter table public.project_repos
      add constraint project_repos_storage_provider_check
      check (storage_provider in ('supabase', 'github'));
  end if;
end $$;

comment on column public.project_repos.storage_provider is
  'Durable project source of truth. github means source files are loaded/saved from the linked GitHub repository; supabase preserves legacy storage.';
