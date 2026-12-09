-- Nile Trails Co. event poster storage
-- Run once in the Supabase SQL Editor for the website's Supabase project.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('event-posters','event-posters',true,8388608,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "Public can view Nile Trails event posters" on storage.objects;
create policy "Public can view Nile Trails event posters" on storage.objects for select using (bucket_id='event-posters');

drop policy if exists "Nile Trails admins can upload event posters" on storage.objects;
create policy "Nile Trails admins can upload event posters" on storage.objects for insert to authenticated
with check (bucket_id='event-posters' and public.is_nile_trails_admin());

drop policy if exists "Nile Trails admins can update event posters" on storage.objects;
create policy "Nile Trails admins can update event posters" on storage.objects for update to authenticated
using (bucket_id='event-posters' and public.is_nile_trails_admin())
with check (bucket_id='event-posters' and public.is_nile_trails_admin());

drop policy if exists "Nile Trails admins can delete event posters" on storage.objects;
create policy "Nile Trails admins can delete event posters" on storage.objects for delete to authenticated
using (bucket_id='event-posters' and public.is_nile_trails_admin());
