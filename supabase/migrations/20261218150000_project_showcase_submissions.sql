create table if not exists public.showcase_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 2 and 100),
  pitch text not null check (char_length(pitch) between 10 and 700),
  project_url text not null check (project_url ~* '^https?://'),
  thumbnail_url text not null check (thumbnail_url ~* '^https?://'),
  category text,
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists showcase_submissions_public_created_idx
  on public.showcase_submissions (is_public, created_at desc);
create index if not exists showcase_submissions_owner_created_idx
  on public.showcase_submissions (user_id, created_at desc);

alter table public.showcase_submissions enable row level security;

-- Supabase projects created with Data API exposure disabled require explicit grants.
grant select on public.showcase_submissions to anon, authenticated;
grant insert, update, delete on public.showcase_submissions to authenticated;

drop policy if exists "Anyone can view public showcase submissions" on public.showcase_submissions;
create policy "Anyone can view public showcase submissions"
  on public.showcase_submissions for select
  to anon, authenticated
  using (is_public = true or (select auth.uid()) = user_id);

drop policy if exists "Users can submit showcase projects" on public.showcase_submissions;
create policy "Users can submit showcase projects"
  on public.showcase_submissions for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their showcase projects" on public.showcase_submissions;
create policy "Users can update their showcase projects"
  on public.showcase_submissions for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their showcase projects" on public.showcase_submissions;
create policy "Users can delete their showcase projects"
  on public.showcase_submissions for delete
  to authenticated
  using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('showcase-thumbnails', 'showcase-thumbnails', true, 5242880, array['image/jpeg','image/png','image/webp','image/gif','image/avif'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view showcase thumbnails" on storage.objects;
create policy "Public can view showcase thumbnails"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'showcase-thumbnails');

drop policy if exists "Users can upload own showcase thumbnails" on storage.objects;
create policy "Users can upload own showcase thumbnails"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'showcase-thumbnails'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can update own showcase thumbnails" on storage.objects;
create policy "Users can update own showcase thumbnails"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'showcase-thumbnails'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'showcase-thumbnails'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can delete own showcase thumbnails" on storage.objects;
create policy "Users can delete own showcase thumbnails"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'showcase-thumbnails'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
