-- Notes and feature requests page.
-- Rows live in public.docs at requests/{id} (no project). Admins and users with
-- can_requests may read, add and edit them; admins delete any, users their own.

alter table public.profiles add column if not exists can_requests boolean not null default false;

create or replace function public.perm(p_perm text) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select case p_perm when 'actions' then can_edit_actions when 'notes' then can_add_notes when 'requests' then can_requests end from profiles where id = auth.uid()), false) $$;

create or replace function public.is_request_path(p text) returns boolean language sql immutable as
$$ select p ~ '^requests/[^/]+$' $$;

create or replace function public.docs_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare k text := public.path_kind(new.path);
begin
  new.parent := public.path_parent(new.path);
  new.project_id := public.path_project(new.path);
  new.updated_at := now();
  new.updated_by := auth.uid();
  if auth.uid() is null or public.is_admin() then return new; end if;  -- service role or admin
  if public.is_request_path(new.path) then
    if public.perm('requests') then return new; end if;
    raise exception 'not allowed to change requests';
  end if;
  if not public.can_view(new.project_id) then raise exception 'no access to this project'; end if;
  if tg_op = 'UPDATE' and k = 'actions' then
    if public.perm('actions') then return new; end if;
    if public.perm('notes') and (new.data - 'notes' - 'dateUpdated') = (old.data - 'notes' - 'dateUpdated') then return new; end if;
    raise exception 'not allowed to change action items';
  elsif tg_op = 'INSERT' and k = 'actions' then
    if public.perm('actions') then return new; end if;
    raise exception 'not allowed to add action items';
  elsif tg_op = 'UPDATE' and k = 'meetings' then
    if public.perm('actions') and (new.data #- '{summary,proposals,applied}') = (old.data #- '{summary,proposals,applied}') then return new; end if;
    raise exception 'not allowed to change meetings';
  elsif k = 'docs' then
    if public.perm('notes') and new.data->>'kind' = 'note' and (tg_op = 'INSERT' or old.data->>'kind' = 'note') then return new; end if;
    raise exception 'not allowed to change files';
  elsif k = 'pages' then
    if public.perm('notes') and public.is_note_doc(new.path) then return new; end if;
    raise exception 'not allowed to change files';
  end if;
  raise exception 'not allowed';
end $$;

drop policy if exists "read projects you can view" on public.docs;
create policy "read projects you can view" on public.docs for select
  using (public.is_admin() or (project_id is not null and public.can_view(project_id)) or (public.is_request_path(path) and public.perm('requests')));
drop policy if exists "write within your rights" on public.docs;
create policy "write within your rights" on public.docs for insert
  with check (public.is_admin() or (project_id is not null and public.can_view(project_id)) or (public.is_request_path(path) and public.perm('requests')));
drop policy if exists "update within your rights" on public.docs;
create policy "update within your rights" on public.docs for update
  using (public.is_admin() or (project_id is not null and public.can_view(project_id)) or (public.is_request_path(path) and public.perm('requests')))
  with check (public.is_admin() or (project_id is not null and public.can_view(project_id)) or (public.is_request_path(path) and public.perm('requests')));
drop policy if exists "admin deletes" on public.docs;
create policy "admin deletes" on public.docs for delete
  using (public.is_admin() or (public.is_request_path(path) and public.perm('requests') and data->>'createdById' = auth.uid()::text));
