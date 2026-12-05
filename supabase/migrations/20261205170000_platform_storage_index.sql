create table if not exists public.platform_storage_objects (
  id uuid primary key default gen_random_uuid(),
  storage_class text not null check (storage_class in ('drive','supabase')),
  owner_user_id uuid,
  project_id uuid,
  category text not null,
  object_path text not null,
  drive_file_id text,
  fallback_bucket text,
  fallback_path text,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  sha256 text,
  visibility text not null default 'private' check (visibility in ('private','shared','public')),
  sync_status text not null default 'ready' check (sync_status in ('ready','fallback','pending','error')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (storage_class, object_path)
);
create index if not exists platform_storage_objects_owner_idx on public.platform_storage_objects(owner_user_id, category);
create index if not exists platform_storage_objects_project_idx on public.platform_storage_objects(project_id) where project_id is not null;
create index if not exists platform_storage_objects_drive_file_idx on public.platform_storage_objects(drive_file_id) where drive_file_id is not null;
alter table public.platform_storage_objects enable row level security;
revoke all on public.platform_storage_objects from anon, authenticated;
grant all on public.platform_storage_objects to service_role;
comment on table public.platform_storage_objects is 'Server-managed index for ExpertsTeam central Drive and Supabase fallback objects.';

alter table public.platform_storage_objects add column if not exists upload_session_url text;
comment on column public.platform_storage_objects.upload_session_url is 'Private Drive resumable upload URL; cleared when upload completes.';
