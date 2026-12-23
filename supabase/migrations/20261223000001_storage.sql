-- Original files (PDFs, images, Excel, Word, PowerPoint) are kept in a private bucket.
-- Object names start with the project id: {project_id}/{doc_id}/{file name}
insert into storage.buckets (id, name, public) values ('files', 'files', false) on conflict (id) do nothing;

create policy "read files of projects you can view" on storage.objects for select
  using (bucket_id = 'files' and public.can_view(split_part(name, '/', 1)));
create policy "admin uploads files" on storage.objects for insert
  with check (bucket_id = 'files' and public.is_admin());
create policy "admin changes files" on storage.objects for update
  using (bucket_id = 'files' and public.is_admin());
create policy "admin deletes files" on storage.objects for delete
  using (bucket_id = 'files' and public.is_admin());
