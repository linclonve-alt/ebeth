-- Group chat: admin-only pinning + push notifications.
-- Run this once in the Supabase SQL editor. It is safe to run again.
-- It only ADDS things (two tables, one column, a few functions and triggers); it doesn't change your existing policies.

-- 1. Admins ---------------------------------------------------------------------------------
create table if not exists public.room_admins (
  room uuid not null,
  uid  uuid not null,
  primary key (room, uid)
);
alter table public.room_admins enable row level security;

create or replace function public.is_room_member(p_room uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.members where room = p_room and uid = auth.uid())
$$;
drop policy if exists room_admins_read on public.room_admins;
create policy room_admins_read on public.room_admins for select to authenticated
  using (public.is_room_member(room));
-- No insert/update/delete policies on purpose: admins are only changed through the functions below.

-- The first person to join a room becomes its admin.
create or replace function public.first_member_is_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.room_admins where room = new.room) then
    insert into public.room_admins (room, uid) values (new.room, new.uid) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists members_first_admin on public.members;
create trigger members_first_admin after insert on public.members
  for each row execute function public.first_member_is_admin();

-- Existing rooms: the person who posted first becomes admin (only for rooms that have none yet).
insert into public.room_admins (room, uid)
select distinct on (room) room, uid from public.messages
where uid is not null and room not in (select room from public.room_admins)
order by room, created_at
on conflict do nothing;

-- Admins can make or remove other admins. The last admin can't be removed.
create or replace function public.set_room_admin(p_room uuid, p_uid uuid, p_admin boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.room_admins where room = p_room and uid = auth.uid()) then
    raise exception 'Only admins can do that';
  end if;
  if p_admin then
    insert into public.room_admins (room, uid) values (p_room, p_uid) on conflict do nothing;
  else
    if (select count(*) from public.room_admins where room = p_room) <= 1 then
      raise exception 'A room needs at least one admin';
    end if;
    delete from public.room_admins where room = p_room and uid = p_uid;
  end if;
end $$;
revoke all on function public.set_room_admin(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_room_admin(uuid, uuid, boolean) to authenticated;

-- Only admins may pin or unpin (this is what really enforces it; the app also hides the button).
create or replace function public.only_admin_pins() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and coalesce(new.pinned, false))
     or (tg_op = 'UPDATE' and new.pinned is distinct from old.pinned) then
    if not exists (select 1 from public.room_admins where room = new.room and uid = auth.uid()) then
      raise exception 'Only admins can pin messages';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists messages_only_admin_pins on public.messages;
create trigger messages_only_admin_pins before insert or update on public.messages
  for each row execute function public.only_admin_pins();

-- 2. Push notifications ---------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  room       uuid not null,
  endpoint   text not null,
  uid        uuid not null default auth.uid(),
  p256dh     text not null,
  auth       text not null,
  name       text,
  created_at timestamptz not null default now(),
  primary key (room, endpoint)
);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_own_insert on public.push_subscriptions;
drop policy if exists push_own_update on public.push_subscriptions;
drop policy if exists push_own_delete on public.push_subscriptions;
drop policy if exists push_own_select on public.push_subscriptions;
create policy push_own_insert on public.push_subscriptions for insert to authenticated with check (uid = auth.uid());
create policy push_own_update on public.push_subscriptions for update to authenticated using (uid = auth.uid()) with check (uid = auth.uid());
create policy push_own_delete on public.push_subscriptions for delete to authenticated using (uid = auth.uid());
create policy push_own_select on public.push_subscriptions for select to authenticated using (uid = auth.uid());
-- The send-push function reads this table with the service role key, which bypasses these policies.

-- Table permissions. Newer Supabase projects no longer grant these automatically, which shows up as
-- "permission denied for table ..." (and an empty admin list). Row level security above still limits the rows.
grant select on public.room_admins to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.room_admins, public.push_subscriptions to service_role;

-- Lets the function make sure each message is pushed only once.
alter table public.messages add column if not exists push_sent boolean not null default false;

-- 3. Call the send-push function on every new message (no dashboard webhook needed) ----------
create extension if not exists pg_net;
create or replace function public.notify_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url     := 'https://xhkgmiulwqelefrcqmcl.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', 'ebeth-beta-push'),
    body    := jsonb_build_object('record', jsonb_build_object('id', new.id))
  );
  return new;
end $$;
drop trigger if exists messages_push on public.messages;
create trigger messages_push after insert on public.messages
  for each row execute function public.notify_push();

-- 4. Solved Cases ---------------------------------------------------------------------------
-- A solved message keeps its topic but is flagged; the app shows flagged messages in the built-in
-- read-only "Solved Cases" topic and hides them from their original topic.
alter table public.messages add column if not exists solved    boolean not null default false;
alter table public.messages add column if not exists solved_by uuid;
alter table public.messages add column if not exists solved_at timestamptz;
create index if not exists messages_solved_idx on public.messages (room, solved_at) where solved;

-- Only admins can mark a message solved (with a "why" and a "how") or reopen it.
alter table public.messages add column if not exists solved_why text;
alter table public.messages add column if not exists solved_how text;
drop function if exists public.set_solved(uuid, boolean);
create or replace function public.set_solved(p_id uuid, p_solved boolean, p_why text default null, p_how text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m public.messages;
begin
  select * into m from public.messages where id = p_id;
  if not found or not exists (select 1 from public.room_admins where room = m.room and uid = auth.uid()) then
    raise exception 'Only admins can mark messages as solved';
  end if;
  perform set_config('app.solving', '1', true);
  if p_solved then
    if coalesce(btrim(p_why), '') = '' or coalesce(btrim(p_how), '') = '' then
      raise exception 'Please say why it happened and how it was solved';
    end if;
    update public.messages set solved = true, solved_by = auth.uid(), solved_at = now(),
      solved_why = btrim(p_why), solved_how = btrim(p_how) where id = p_id;
  else
    update public.messages set solved = false, solved_by = null, solved_at = null, solved_why = null, solved_how = null where id = p_id;
  end if;
end $$;
revoke all on function public.set_solved(uuid, boolean, text, text) from public, anon;
grant execute on function public.set_solved(uuid, boolean, text, text) to authenticated;

-- Nobody can post into Solved Cases or flip the flag directly; only set_solved above can.
create or replace function public.solved_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' and new.solved then
    raise exception 'Solved Cases is read-only';
  end if;
  if tg_op = 'UPDATE' and (new.solved is distinct from old.solved or new.solved_by is distinct from old.solved_by or new.solved_at is distinct from old.solved_at
         or new.solved_why is distinct from old.solved_why or new.solved_how is distinct from old.solved_how)
     and coalesce(current_setting('app.solving', true), '') <> '1' then
    raise exception 'Use Mark as solved';
  end if;
  return new;
end $$;
drop trigger if exists messages_solved_guard on public.messages;
create trigger messages_solved_guard before insert or update on public.messages
  for each row execute function public.solved_guard();

-- 5. Profile pictures -----------------------------------------------------------------------
-- The picture itself is stored in the existing private "chat" storage bucket; this is just its path.
alter table public.members add column if not exists avatar text;

-- 6. Built-in admins: anyone using the name "makru" or "beth" is an admin ---------------------
-- (names are matched ignoring case and spaces at the ends). To change the list, edit the array below.
-- Note: the chat has no passwords, so anybody who types one of these names gets admin.
create or replace function public.builtin_admin_names() returns text[]
language sql immutable as $$ select array['makru', 'beth'] $$;

create or replace function public.first_member_is_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if lower(btrim(new.name)) = any (public.builtin_admin_names()) then
    insert into public.room_admins (room, uid) values (new.room, new.uid) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists members_first_admin on public.members;
create trigger members_first_admin after insert or update of name on public.members
  for each row execute function public.first_member_is_admin();

insert into public.room_admins (room, uid)
select room, uid from public.members where lower(btrim(name)) = any (public.builtin_admin_names())
on conflict do nothing;

-- Built-in admins can't be removed from the member list.
create or replace function public.set_room_admin(p_room uuid, p_uid uuid, p_admin boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.room_admins where room = p_room and uid = auth.uid()) then
    raise exception 'Only admins can do that';
  end if;
  if p_admin then
    insert into public.room_admins (room, uid) values (p_room, p_uid) on conflict do nothing;
  else
    if exists (select 1 from public.members where room = p_room and uid = p_uid and lower(btrim(name)) = any (public.builtin_admin_names())) then
      raise exception 'This admin is built in and can''t be removed';
    end if;
    if (select count(*) from public.room_admins where room = p_room) <= 1 then
      raise exception 'A room needs at least one admin';
    end if;
    delete from public.room_admins where room = p_room and uid = p_uid;
  end if;
end $$;

-- 7. Bell counter -> group chat status lines -------------------------------------------------
-- The bell counter lives in a different Supabase project, so it calls this function over the web.
-- It builds the text itself from a fixed list of events, so it can't be used to post anything else.
alter table public.messages add column if not exists system boolean not null default false;

create or replace function public.post_bell_event(p_worker text, p_event text, p_count int default null, p_room uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare r uuid := p_room; a uuid; nm text; txt text;
begin
  nm := left(btrim(regexp_replace(coalesce(p_worker, ''), '[@[:cntrl:]]', '', 'g')), 40);
  if nm = '' then return; end if;
  txt := case p_event
    when 'time_in'     then '🟢 ' || nm || ' timed in'
    when 'break_start' then '☕ ' || nm || ' is on break'
    when 'break_end'   then '▶️ ' || nm || ' is back from break'
    when 'time_out'    then '🔴 ' || nm || ' timed out'
    when 'milestone'   then case when p_count between 100 and 100000 and p_count % 100 = 0 then '🎯 ' || nm || ' reached ' || p_count || ' tasks' end
    when 'bonus'       then '🎉 ' || nm || ' reached the 600 task bonus'
  end;
  if txt is null then return; end if;
  -- No room given: use the room that was active most recently.
  if r is null then select room into r from public.messages order by created_at desc limit 1; end if;
  if r is null then return; end if;
  select uid into a from public.room_admins where room = r limit 1;
  if a is null then return; end if;
  -- Light spam guard: no identical line within 20 s, and at most 20 status lines a minute.
  if exists (select 1 from public.messages where room = r and system and body = txt and created_at > now() - interval '20 seconds') then return; end if;
  if (select count(*) from public.messages where room = r and system and created_at > now() - interval '1 minute') >= 20 then return; end if;
  insert into public.messages (id, room, topic, uid, name, body, system)
  values (gen_random_uuid(), r, r, a, 'Bell counter', txt, true);
end $$;
revoke all on function public.post_bell_event(text, text, int, uuid) from public;
grant execute on function public.post_bell_event(text, text, int, uuid) to anon, authenticated;


-- 8. Archived topics ---------------------------------------------------------------------------
-- Admins can archive a topic (it moves to an "Archived" list in the chat) and unarchive it again.
alter table public.topics add column if not exists archived boolean not null default false;
create or replace function public.set_topic_archived(p_id uuid, p_archived boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r uuid;
begin
  select room into r from public.topics where id = p_id;
  if r is null then raise exception 'Topic not found'; end if;
  if p_id = r then raise exception 'General cannot be archived'; end if;
  if not exists (select 1 from public.room_admins where room = r and uid = auth.uid()) then
    raise exception 'Only admins can archive topics';
  end if;
  update public.topics set archived = p_archived where id = p_id;
end $$;
revoke all on function public.set_topic_archived(uuid, boolean) from public, anon;
grant execute on function public.set_topic_archived(uuid, boolean) to authenticated;
