-- OperatorIQ hosted schema.
-- All app data lives in one "docs" table keyed by a path such as
--   projects/{pid}, projects/{pid}/meetings/{mid}, projects/{pid}/actions/{aid},
--   projects/{pid}/docs/{did}, projects/{pid}/docs/{did}/pages/{n}
-- Permissions are enforced here with row level security, not in the page.

create extension if not exists pgcrypto;

-- ---------- people ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text not null default '',
  is_admin boolean not null default false,
  must_change_password boolean not null default true,
  can_edit_actions boolean not null default true,
  can_add_notes boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen timestamptz
);

create table public.project_access (
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, project_id)
);

-- ---------- data ----------
create table public.docs (
  path text primary key,
  parent text not null,
  project_id text,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create index docs_parent_idx on public.docs(parent);
create index docs_project_idx on public.docs(project_id);

-- path helpers: parent = path without its last segment; project = 2nd segment under projects/
create or replace function public.path_parent(p text) returns text language sql immutable as
$$ select regexp_replace(p, '/[^/]+$', '') $$;
create or replace function public.path_project(p text) returns text language sql immutable as
$$ select case when p like 'projects/%' then split_part(p, '/', 2) end $$;
-- kind of a project path: project | meetings | actions | docs | pages | orig | other
create or replace function public.path_kind(p text) returns text language sql immutable as $$
  select case
    when p ~ '^projects/[^/]+$' then 'project'
    when p ~ '^projects/[^/]+/meetings/[^/]+$' then 'meetings'
    when p ~ '^projects/[^/]+/actions/[^/]+$' then 'actions'
    when p ~ '^projects/[^/]+/docs/[^/]+$' then 'docs'
    when p ~ '^projects/[^/]+/docs/[^/]+/(pages|orig)/[^/]+$' then 'pages'
    else 'other' end $$;

-- ---------- permission checks (security definer so they can read profiles) ----------
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select is_admin from profiles where id = auth.uid()), false) $$;
create or replace function public.can_view(pid text) returns boolean language sql stable security definer set search_path = public as
$$ select public.is_admin() or exists(select 1 from project_access where user_id = auth.uid() and project_id = pid) $$;
create or replace function public.perm(p_perm text) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select case p_perm when 'actions' then can_edit_actions when 'notes' then can_add_notes end from profiles where id = auth.uid()), false) $$;
-- is the file doc that owns this path a note added from a meeting?
create or replace function public.is_note_doc(p text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select data->>'kind' = 'note' from docs where path = substring(p from '^(projects/[^/]+/docs/[^/]+)')), false) $$;

-- deep merge, the way the app's update() expects (nested objects merge, other values replace)
create or replace function public.jsonb_deep_merge(a jsonb, b jsonb) returns jsonb language sql immutable as $$
  select case
    when jsonb_typeof(a) = 'object' and jsonb_typeof(b) = 'object' then (
      select coalesce(jsonb_object_agg(k, case
        when a ? k and b ? k then public.jsonb_deep_merge(a->k, b->k)
        when b ? k then b->k else a->k end), '{}'::jsonb)
      from (select jsonb_object_keys(a) k union select jsonb_object_keys(b)) keys)
    else b end $$;

-- fill parent/project on write; members may only change what their rights allow
create or replace function public.docs_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare k text := public.path_kind(new.path);
begin
  new.parent := public.path_parent(new.path);
  new.project_id := public.path_project(new.path);
  new.updated_at := now();
  new.updated_by := auth.uid();
  if auth.uid() is null or public.is_admin() then return new; end if;  -- service role or admin
  if not public.can_view(new.project_id) then raise exception 'no access to this project'; end if;
  if tg_op = 'UPDATE' and k = 'actions' then
    if public.perm('actions') then return new; end if;
    if public.perm('notes') and (new.data - 'notes' - 'dateUpdated') = (old.data - 'notes' - 'dateUpdated') then return new; end if;
    raise exception 'not allowed to change action items';
  elsif tg_op = 'INSERT' and k = 'actions' then
    if public.perm('actions') then return new; end if;
    raise exception 'not allowed to add action items';
  elsif tg_op = 'UPDATE' and k = 'meetings' then
    -- saving suggested action items only flips summary.proposals.applied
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
create trigger docs_guard before insert or update on public.docs for each row execute function public.docs_guard();

-- ---------- row level security ----------
alter table public.profiles enable row level security;
alter table public.project_access enable row level security;
alter table public.docs enable row level security;

create policy "own profile or admin" on public.profiles for select using (id = auth.uid() or public.is_admin());
create policy "admin manages profiles" on public.profiles for all using (public.is_admin()) with check (public.is_admin());

create policy "own access or admin" on public.project_access for select using (user_id = auth.uid() or public.is_admin());
create policy "admin manages access" on public.project_access for all using (public.is_admin()) with check (public.is_admin());

create policy "read projects you can view" on public.docs for select
  using (public.is_admin() or (project_id is not null and public.can_view(project_id)));
create policy "write within your rights" on public.docs for insert
  with check (public.is_admin() or (project_id is not null and public.can_view(project_id)));  -- docs_guard checks the details
create policy "update within your rights" on public.docs for update
  using (public.is_admin() or (project_id is not null and public.can_view(project_id)))
  with check (public.is_admin() or (project_id is not null and public.can_view(project_id)));
create policy "admin deletes" on public.docs for delete using (public.is_admin());

-- ---------- functions the page calls ----------
-- merge a patch into a document (create it if missing)
create or replace function public.doc_merge(p_path text, p_patch jsonb) returns void language plpgsql security invoker set search_path = public as $$
begin
  update docs set data = public.jsonb_deep_merge(data, p_patch) where path = p_path;
  if not found then insert into docs(path, parent, data) values (p_path, public.path_parent(p_path), p_patch); end if;
end $$;
-- replace a whole document (create it if missing)
create or replace function public.doc_set(p_path text, p_data jsonb) returns void language plpgsql security invoker set search_path = public as $$
begin
  update docs set data = p_data where path = p_path;
  if not found then insert into docs(path, parent, data) values (p_path, public.path_parent(p_path), p_data); end if;
end $$;

-- the signed-in person's own record, and marking a password change done
create or replace function public.me() returns public.profiles language sql stable security definer set search_path = public as
$$ select * from profiles where id = auth.uid() $$;
create or replace function public.password_changed() returns void language sql security definer set search_path = public as
$$ update profiles set must_change_password = false where id = auth.uid() $$;
create or replace function public.touch_seen() returns void language sql security definer set search_path = public as
$$ update profiles set last_seen = now() where id = auth.uid() $$;

grant execute on function public.doc_merge(text, jsonb), public.doc_set(text, jsonb), public.me(), public.password_changed(), public.touch_seen() to authenticated;
grant select, insert, update, delete on public.docs, public.profiles, public.project_access to authenticated;

-- live updates for open pages
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.docs;
  end if;
end $$;

-- every new sign-in account gets a profile; the very first one is the admin
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, email, name, is_admin, must_change_password)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'name', ''),
          not exists(select 1 from profiles where is_admin),
          exists(select 1 from profiles where is_admin))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
