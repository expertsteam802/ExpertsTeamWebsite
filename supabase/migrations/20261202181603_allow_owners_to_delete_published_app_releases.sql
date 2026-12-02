-- Allow authenticated owners to remove only their own published release objects.
-- Public read access remains unchanged; deletion is scoped by the user-id path prefix.
drop policy if exists "Published app owners can delete their releases" on storage.objects;
create policy "Published app owners can delete their releases"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'published-apps'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
