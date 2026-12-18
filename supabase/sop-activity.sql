-- Group chat: SOP activity lines in General.
--   1. "📘 Makru reviewed the SOP 55 times today"  (one line per person per day, updated in place as the count grows)
--   2. "💬 Makru commented on “Body Deformation”"   (with a "View it now" button that opens that comment)
-- Run once in the Supabase SQL editor, after review-sections.sql. Safe to run again.

-- 1. Columns the lines need -------------------------------------------------------------------------
alter table public.messages add column if not exists system boolean not null default false;
alter table public.messages add column if not exists updated_at timestamptz not null default now();
alter table public.messages add column if not exists system_key text;   -- lets one line be updated instead of repeated
alter table public.messages add column if not exists ref text;          -- e.g. 'comment:<id>', what "View it now" opens
create unique index if not exists messages_system_key_idx on public.messages (room, system_key) where system_key is not null;
create index if not exists messages_ref_idx on public.messages (room, ref) where ref is not null;

-- 2. Every counted review, so "today" can be worked out ---------------------------------------------------
create table if not exists public.review_log (
  id        bigint generated always as identity primary key,
  section_id uuid not null,
  uid       uuid not null,
  room      uuid not null,
  viewed_at timestamptz not null default now()
);
create index if not exists review_log_day_idx on public.review_log (room, uid, viewed_at);
alter table public.review_log enable row level security;   -- no policies: only record_review() writes or reads it
grant select, insert, update, delete on public.review_log to service_role;

-- 3. record_review: same counting rules as before (a re-open within 10 minutes doesn't count),
--    plus the daily line in General. "Today" follows the team's time zone, set here:
create or replace function public.record_review(p_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  r uuid; n int; counted boolean := false; nm text; today int; day_start timestamptz; k text;
  tz constant text := 'Asia/Manila';
begin
  select room into r from public.review_sections where id = p_id;
  if r is null or not public.is_room_member(r) then return null; end if;

  insert into public.review_views (section_id, uid, room, views, last_viewed_at)
  values (p_id, auth.uid(), r, 1, now())
  on conflict (section_id, uid) do nothing;
  if found then
    counted := true; n := 1;
  else
    update public.review_views set views = views + 1, last_viewed_at = now()
    where section_id = p_id and uid = auth.uid() and last_viewed_at < now() - interval '10 minutes'
    returning views into n;
    if found then counted := true;
    else select views into n from public.review_views where section_id = p_id and uid = auth.uid();
    end if;
  end if;

  if counted then
    insert into public.review_log (section_id, uid, room) values (p_id, auth.uid(), r);
    -- The chat line must never stop a review from being counted.
    begin
      day_start := date_trunc('day', now() at time zone tz) at time zone tz;
      select count(*) into today from public.review_log where room = r and uid = auth.uid() and viewed_at >= day_start;
      select left(btrim(regexp_replace(coalesce(name, ''), '[@[:cntrl:]]', '', 'g')), 40) into nm from public.members where room = r and uid = auth.uid();
      if coalesce(nm, '') <> '' then
        k := 'sop-review:' || auth.uid() || ':' || to_char(now() at time zone tz, 'YYYY-MM-DD');
        insert into public.messages (id, room, topic, uid, name, body, system, system_key)
        values (gen_random_uuid(), r, r, auth.uid(), nm,
                '📘 ' || nm || ' reviewed the SOP ' || today || case when today = 1 then ' time' else ' times' end || ' today', true, k)
        on conflict (room, system_key) where system_key is not null
        do update set body = excluded.body, created_at = now(), updated_at = now();
      end if;
    exception when others then
      raise notice 'SOP review line skipped: %', sqlerrm;
    end;
  end if;
  return n;
end $$;
revoke all on function public.record_review(uuid) from public, anon;
grant execute on function public.record_review(uuid) to authenticated;

-- 4. add_review_comment: same rules as before, plus the line in General ----------------------------------------
create or replace function public.add_review_comment(p_section uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r uuid; n uuid; nm text; t text;
begin
  select room, title into r, t from public.review_sections where id = p_section;
  if r is null or not public.is_room_member(r) then raise exception 'Not allowed'; end if;
  if btrim(coalesce(p_body, '')) = '' then raise exception 'Write a comment first'; end if;
  -- light spam guard: at most 20 comments a minute per person
  if (select count(*) from public.review_comments where uid = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Slow down a little';
  end if;
  insert into public.review_comments (section_id, room, uid, body) values (p_section, r, auth.uid(), btrim(p_body)) returning id into n;
  begin
    select left(btrim(regexp_replace(coalesce(name, ''), '[@[:cntrl:]]', '', 'g')), 40) into nm from public.members where room = r and uid = auth.uid();
    t := left(btrim(regexp_replace(coalesce(t, ''), '[“”[:cntrl:]]', '', 'g')), 60);
    if coalesce(nm, '') <> '' and t <> '' then
      insert into public.messages (id, room, topic, uid, name, body, system, ref)
      values (gen_random_uuid(), r, r, auth.uid(), nm, '💬 ' || nm || ' commented on “' || t || '”', true, 'comment:' || n);
    end if;
  exception when others then
    raise notice 'Comment line skipped: %', sqlerrm;
  end;
  return n;
end $$;
revoke all on function public.add_review_comment(uuid, text) from public, anon;
grant execute on function public.add_review_comment(uuid, text) to authenticated;

-- 5. delete_review_comment: also removes that comment's line from General ------------------------------------------
create or replace function public.delete_review_comment(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r uuid; u uuid;
begin
  select room, uid into r, u from public.review_comments where id = p_id;
  if r is null then return; end if;
  if u <> auth.uid() and not public.is_room_admin(r) then raise exception 'You can only delete your own comments'; end if;
  delete from public.review_comments where id = p_id;
  delete from public.messages where room = r and ref = 'comment:' || p_id;
end $$;
revoke all on function public.delete_review_comment(uuid) from public, anon;
grant execute on function public.delete_review_comment(uuid) to authenticated;

notify pgrst, 'reload schema';
