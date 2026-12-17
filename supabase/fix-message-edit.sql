-- Fixes "permission denied for table messages" when editing (also affects pinning).
-- Run once in the Supabase SQL editor, after chat-admin-push.sql. Safe to run again.

-- Signed-in users may change only these two columns, never the author, name or room.
grant update (body, pinned) on public.messages to authenticated;
-- The send-push function marks messages as sent.
grant select, update on public.messages to service_role;

-- Which rows may be updated: your own (edit), or any in the room if you're an admin (pin).
drop policy if exists messages_edit on public.messages;
create policy messages_edit on public.messages for update to authenticated
  using (public.is_room_member(room) and (uid = auth.uid()
    or exists (select 1 from public.room_admins a where a.room = messages.room and a.uid = auth.uid())))
  with check (public.is_room_member(room));

-- Even admins can't rewrite someone else's words, and solved cases stay as they are.
create or replace function public.only_author_edits() returns trigger
language plpgsql as $$
begin
  if new.body is distinct from old.body and auth.uid() is not null
     and (old.uid is distinct from auth.uid() or old.solved) then
    raise exception 'You can only edit your own unsolved messages';
  end if;
  return new;
end $$;
drop trigger if exists messages_only_author_edits on public.messages;
create trigger messages_only_author_edits before update on public.messages
  for each row execute function public.only_author_edits();
