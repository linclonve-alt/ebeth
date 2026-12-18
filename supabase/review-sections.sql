-- Group chat: "SOP files" section (admin-made subsections, attachments, per-person review counts, comments + reactions).
-- (Error reviews was removed from the app; the kind column still allows it so old rows are not lost.)
-- Run once in the Supabase SQL editor. Safe to run again.

-- 1. Retire Solved Cases -------------------------------------------------------------------------
-- Put every message that was marked solved back into its own topic, then remove the feature.
drop trigger if exists messages_solved_guard on public.messages;
drop function if exists public.solved_guard();
drop function if exists public.set_solved(uuid, boolean, text, text);
do $$
begin
  -- Only runs if the old Solved Cases columns exist, so a database that never had them doesn't error.
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'messages' and column_name = 'solved') then
    update public.messages set solved = false, solved_by = null, solved_at = null, solved_why = null, solved_how = null where solved;
  end if;
exception when others then
  raise notice 'Skipped un-solving old messages: %', sqlerrm;
end $$;
drop index if exists public.messages_solved_idx;
-- (the solved_* columns are left in place so old data isn't lost; the app no longer reads them)

-- Needed by the policies below (already created by chat-admin-push.sql; repeated here so this file runs on its own).
create or replace function public.is_room_member(p_room uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.members where room = p_room and uid = auth.uid())
$$;

-- 2. Subsections -------------------------------------------------------------------------------
-- kind = 'error_review' or 'sop'. Each row is one drop-down subsection, e.g. "Clothing Deformation".
create table if not exists public.review_sections (
  id         uuid primary key default gen_random_uuid(),
  room       uuid not null,
  kind       text not null check (kind in ('error_review', 'sop')),
  title      text not null check (char_length(btrim(title)) between 1 and 80),
  body       text not null default '' check (char_length(body) <= 8000),
  attachments jsonb not null default '[]'::jsonb,
  position   int  not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.review_sections add column if not exists attachments jsonb not null default '[]'::jsonb;
create index if not exists review_sections_room_idx on public.review_sections (room, kind, position, created_at);
alter table public.review_sections enable row level security;

drop policy if exists review_sections_read on public.review_sections;
create policy review_sections_read on public.review_sections for select to authenticated
  using (public.is_room_member(room));
-- No insert/update/delete policies on purpose: only the admin functions below can change subsections.

-- 3. Who reviewed what, and how many times ---------------------------------------------------------
create table if not exists public.review_views (
  section_id     uuid not null references public.review_sections(id) on delete cascade,
  uid            uuid not null,
  room           uuid not null,
  views          int  not null default 0,
  last_viewed_at timestamptz not null default now(),
  primary key (section_id, uid)
);
alter table public.review_views enable row level security;
drop policy if exists review_views_read on public.review_views;
create policy review_views_read on public.review_views for select to authenticated
  using (public.is_room_member(room));
-- Counts are only written by record_review() below, so nobody can edit their own number.

grant select on public.review_sections, public.review_views to authenticated;
grant select, insert, update, delete on public.review_sections, public.review_views to service_role;

-- 4. Admin-only functions ------------------------------------------------------------------------
create or replace function public.is_room_admin(p_room uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.room_admins where room = p_room and uid = auth.uid())
$$;

-- p_attachments: [{"path","name","type":"image"|"pdf","size"}]. null on an edit = leave the files as they are.
drop function if exists public.save_review_section(uuid, text, text, text, uuid);
create or replace function public.save_review_section(p_room uuid, p_kind text, p_title text, p_body text, p_id uuid default null, p_attachments jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare r uuid := p_id; a jsonb := p_attachments; x jsonb;
begin
  if not public.is_room_admin(p_room) then raise exception 'Only admins can add or edit subsections'; end if;
  if btrim(coalesce(p_title, '')) = '' then raise exception 'Please give the subsection a title'; end if;
  if a is not null then
    if jsonb_typeof(a) <> 'array' or jsonb_array_length(a) > 12 then raise exception 'Up to 12 attachments per subsection'; end if;
    for x in select * from jsonb_array_elements(a) loop
      if coalesce(x->>'type', '') not in ('image', 'pdf') or left(coalesce(x->>'path', ''), 37) <> p_room::text || '/' then
        raise exception 'Invalid attachment';
      end if;
    end loop;
  end if;
  if p_id is null then
    insert into public.review_sections (room, kind, title, body, attachments, created_by, position)
    values (p_room, p_kind, btrim(p_title), coalesce(p_body, ''), coalesce(a, '[]'::jsonb), auth.uid(),
            coalesce((select max(position) + 1 from public.review_sections where room = p_room and kind = p_kind), 0))
    returning id into r;
  else
    update public.review_sections set title = btrim(p_title), body = coalesce(p_body, ''), attachments = coalesce(a, attachments), updated_at = now()
    where id = p_id and room = p_room and kind = p_kind;
    if not found then raise exception 'Subsection not found'; end if;
  end if;
  return r;
end $$;
revoke all on function public.save_review_section(uuid, text, text, text, uuid, jsonb) from public, anon;
grant execute on function public.save_review_section(uuid, text, text, text, uuid, jsonb) to authenticated;

create or replace function public.delete_review_section(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r uuid;
begin
  select room into r from public.review_sections where id = p_id;
  if r is null then return; end if;
  if not public.is_room_admin(r) then raise exception 'Only admins can delete subsections'; end if;
  delete from public.review_sections where id = p_id;
end $$;
revoke all on function public.delete_review_section(uuid) from public, anon;
grant execute on function public.delete_review_section(uuid) to authenticated;

-- 5. Counting a review -----------------------------------------------------------------------------
-- Opening a subsection counts as one review. Re-opening it within 10 minutes doesn't count again,
-- so the number can't be pumped up by clicking the drop-down over and over.
create or replace function public.record_review(p_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r uuid; n int;
begin
  select room into r from public.review_sections where id = p_id;
  if r is null or not public.is_room_member(r) then return null; end if;
  insert into public.review_views (section_id, uid, room, views, last_viewed_at)
  values (p_id, auth.uid(), r, 1, now())
  on conflict (section_id, uid) do update
    set views = public.review_views.views + case when public.review_views.last_viewed_at < now() - interval '10 minutes' then 1 else 0 end,
        last_viewed_at = case when public.review_views.last_viewed_at < now() - interval '10 minutes' then now() else public.review_views.last_viewed_at end
  returning views into n;
  return n;
end $$;
revoke all on function public.record_review(uuid) from public, anon;
grant execute on function public.record_review(uuid) to authenticated;

-- 6. Comments and reactions on every subsection --------------------------------------------------------
create table if not exists public.review_comments (
  id         uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.review_sections(id) on delete cascade,
  room       uuid not null,
  uid        uuid not null,
  body       text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists review_comments_section_idx on public.review_comments (section_id, created_at);
create table if not exists public.review_comment_reactions (
  comment_id uuid not null references public.review_comments(id) on delete cascade,
  uid        uuid not null,
  room       uuid not null,
  emoji      text not null,
  primary key (comment_id, uid)
);
alter table public.review_comments enable row level security;
alter table public.review_comment_reactions enable row level security;
drop policy if exists review_comments_read on public.review_comments;
create policy review_comments_read on public.review_comments for select to authenticated using (public.is_room_member(room));
drop policy if exists review_comment_reactions_read on public.review_comment_reactions;
create policy review_comment_reactions_read on public.review_comment_reactions for select to authenticated using (public.is_room_member(room));
-- Writes only go through the functions below.
grant select on public.review_comments, public.review_comment_reactions to authenticated;
grant select, insert, update, delete on public.review_comments, public.review_comment_reactions to service_role;

create or replace function public.add_review_comment(p_section uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r uuid; n uuid;
begin
  select room into r from public.review_sections where id = p_section;
  if r is null or not public.is_room_member(r) then raise exception 'Not allowed'; end if;
  if btrim(coalesce(p_body, '')) = '' then raise exception 'Write a comment first'; end if;
  -- light spam guard: at most 20 comments a minute per person
  if (select count(*) from public.review_comments where uid = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Slow down a little';
  end if;
  insert into public.review_comments (section_id, room, uid, body) values (p_section, r, auth.uid(), btrim(p_body)) returning id into n;
  return n;
end $$;
revoke all on function public.add_review_comment(uuid, text) from public, anon;
grant execute on function public.add_review_comment(uuid, text) to authenticated;

-- You can delete your own comment; admins can delete any.
create or replace function public.delete_review_comment(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r uuid; u uuid;
begin
  select room, uid into r, u from public.review_comments where id = p_id;
  if r is null then return; end if;
  if u <> auth.uid() and not public.is_room_admin(r) then raise exception 'You can only delete your own comments'; end if;
  delete from public.review_comments where id = p_id;
end $$;
revoke all on function public.delete_review_comment(uuid) from public, anon;
grant execute on function public.delete_review_comment(uuid) to authenticated;

-- One reaction per person per comment. Same emoji again (or null) removes it.
create or replace function public.set_comment_reaction(p_comment uuid, p_emoji text) returns void
language plpgsql security definer set search_path = public as $$
declare r uuid; old text;
begin
  select room into r from public.review_comments where id = p_comment;
  if r is null or not public.is_room_member(r) then raise exception 'Not allowed'; end if;
  select emoji into old from public.review_comment_reactions where comment_id = p_comment and uid = auth.uid();
  if p_emoji is null or p_emoji = old then
    delete from public.review_comment_reactions where comment_id = p_comment and uid = auth.uid();
  else
    if p_emoji not in ('👍', '😂', '😢', '😡', '❤️') then raise exception 'Unknown reaction'; end if;
    insert into public.review_comment_reactions (comment_id, uid, room, emoji) values (p_comment, auth.uid(), r, p_emoji)
    on conflict (comment_id, uid) do update set emoji = excluded.emoji;
  end if;
end $$;
revoke all on function public.set_comment_reaction(uuid, text) from public, anon;
grant execute on function public.set_comment_reaction(uuid, text) to authenticated;

-- Live updates for the new tables (ignored if already added).
do $$ begin
  begin alter publication supabase_realtime add table public.review_comments; exception when others then null; end;
  begin alter publication supabase_realtime add table public.review_comment_reactions; exception when others then null; end;
end $$;

-- 7. Tell the API about the new tables right away ---------------------------------------------------
notify pgrst, 'reload schema';
