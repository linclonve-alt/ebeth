-- Lets the chat download only messages that are new or changed.
-- Run once in the Supabase SQL editor. Safe to run again.
alter table public.messages add column if not exists updated_at timestamptz not null default now();

create or replace function public.touch_message() returns trigger
language plpgsql as $$
begin
  -- push_sent is internal bookkeeping, not a change anyone needs to download.
  if (to_jsonb(new) - 'push_sent' - 'updated_at') is distinct from (to_jsonb(old) - 'push_sent' - 'updated_at') then
    new.updated_at = clock_timestamp();
  end if;
  return new;
end $$;
drop trigger if exists messages_touch on public.messages;
create trigger messages_touch before update on public.messages
  for each row execute function public.touch_message();
