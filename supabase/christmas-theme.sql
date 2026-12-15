-- Group chat: Christmas theme shared by everyone in a room.
-- Run this once in the Supabase SQL editor. It is safe to run again.
-- It only adds one table (and a helper function the admin SQL already uses).

create table if not exists public.room_settings (
  room      uuid primary key,
  christmas boolean not null default false
);
alter table public.room_settings enable row level security;

create or replace function public.is_room_member(p_room uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.members where room = p_room and uid = auth.uid())
$$;

-- Anyone who has joined the room can see the theme and switch it on or off.
drop policy if exists room_settings_read on public.room_settings;
drop policy if exists room_settings_insert on public.room_settings;
drop policy if exists room_settings_update on public.room_settings;
create policy room_settings_read on public.room_settings for select to authenticated
  using (public.is_room_member(room));
create policy room_settings_insert on public.room_settings for insert to authenticated
  with check (public.is_room_member(room));
create policy room_settings_update on public.room_settings for update to authenticated
  using (public.is_room_member(room)) with check (public.is_room_member(room));

grant select, insert, update on public.room_settings to authenticated;
grant select, insert, update, delete on public.room_settings to service_role;
