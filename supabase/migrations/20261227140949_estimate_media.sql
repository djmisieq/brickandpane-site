-- Source illustrations are staff-only. Customers see the images embedded in the issued document.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('estimate-media', 'estimate-media', false, 5242880, array['image/png', 'image/jpeg']);

create policy "estimate media staff read" on storage.objects
  for select to authenticated using (bucket_id = 'estimate-media' and (select public.is_staff()));
create policy "estimate media staff upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'estimate-media' and (select public.is_staff()));
