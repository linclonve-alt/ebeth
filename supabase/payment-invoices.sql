-- Payment details + year-end invoices for the bell counter.
-- Run this once in the Supabase SQL editor.
--
-- Schedule: every Dec 31 at 10:00 PM Philippine time the cut-off runs and an invoice is
-- generated for each worker. The invoice is due at 11:00 PM the same night.
-- Earnings are worked out exactly like the app does: 600-case bonus carry-over from 2026-12-13,
-- $0.016 per case, $3.10 per bonus, plus admin "bonus" and "training" pay_adjustments.

-- Needs your main setup SQL (workers, daily_counts, _canon_name, is_admin) and the pay_adjustments
-- table the admin page already uses.
-- 0. needed for the schedule (Database > Extensions > pg_cron also works)
create extension if not exists pg_cron;

-- 1. tables ---------------------------------------------------------------------------------
create table if not exists public.worker_payment (
  worker         text primary key references public.workers(name) on update cascade on delete cascade,
  method         text not null check (method in ('gcash','maya','bank','paypal','other')),
  account_name   text not null check (char_length(account_name) between 2 and 80),
  account_number text not null check (char_length(account_number) between 4 and 60),
  bank_name      text check (bank_name is null or char_length(bank_name) <= 60),
  updated_at     timestamptz not null default now()
);

create table if not exists public.worker_invoices (
  id           bigserial primary key,
  worker       text not null,
  no           text not null,
  period_start date not null,
  period_end   date not null,
  cutoff_at    timestamptz not null,
  due_at       timestamptz not null,
  lines        jsonb not null,           -- [{day,tasks,base,auto,bonus,training,total}] in thousandths of a USD
  total_milli  bigint not null,          -- thousandths of a USD
  pay_to       jsonb,                    -- payment details as they were when the invoice was made
  created_at   timestamptz not null default now(),
  unique (worker, period_end)
);

-- workers never touch these tables directly; they go through the functions below.
alter table public.worker_payment  enable row level security;
alter table public.worker_invoices enable row level security;
drop policy if exists admin_read_payment  on public.worker_payment;
drop policy if exists admin_read_invoices on public.worker_invoices;
create policy admin_read_payment  on public.worker_payment  for select to authenticated using (public.is_admin());
create policy admin_read_invoices on public.worker_invoices for select to authenticated using (public.is_admin());

-- 2. who is calling? -------------------------------------------------------------------------
-- Uses your existing _canon_name(): it checks the x-worker-token session (SQLSTATE 28000 when it
-- doesn't match) and returns the worker's exact name as stored in public.workers.

-- 3. worker-facing functions -----------------------------------------------------------------
create or replace function public.get_payment_info(p_worker text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w text := public._canon_name(p_worker);
begin
  return (select to_jsonb(x) - 'worker' from public.worker_payment x where x.worker = w);
end $$;

create or replace function public.save_payment_info(
  p_worker text, p_method text, p_name text, p_number text, p_bank text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w text := public._canon_name(p_worker);
        nm text := btrim(coalesce(p_name,'')); num text := btrim(coalesce(p_number,'')); bk text := nullif(btrim(coalesce(p_bank,'')),'');
begin
  if p_method not in ('gcash','maya','bank','paypal','other') then return jsonb_build_object('ok',false,'error','Pick how you want to be paid.'); end if;
  if char_length(nm) < 2 or char_length(nm) > 80 then return jsonb_build_object('ok',false,'error','Type the account holder name.'); end if;
  if char_length(num) < 4 or char_length(num) > 60 then return jsonb_build_object('ok',false,'error','Type your account number, mobile number or email.'); end if;
  if p_method = 'bank' and bk is null then return jsonb_build_object('ok',false,'error','Type the bank name.'); end if;
  insert into public.worker_payment(worker, method, account_name, account_number, bank_name, updated_at)
  values (w, p_method, nm, num, case when p_method = 'bank' then bk end, now())
  on conflict (worker) do update
    set method = excluded.method, account_name = excluded.account_name, account_number = excluded.account_number,
        bank_name = excluded.bank_name, updated_at = now();
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.get_invoices(p_worker text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w text := public._canon_name(p_worker);
begin
  return coalesce((
    select jsonb_agg(to_jsonb(i) - 'worker' order by i.period_end desc)
    from public.worker_invoices i where i.worker = w), '[]'::jsonb);
end $$;

revoke all on function public.get_payment_info(text), public.save_payment_info(text,text,text,text,text), public.get_invoices(text) from public, anon, authenticated;
grant execute on function public.get_payment_info(text), public.save_payment_info(text,text,text,text,text),
                          public.get_invoices(text) to anon, authenticated;

-- 4. the invoice run -------------------------------------------------------------------------
-- Builds one invoice per worker for the period after their previous invoice up to Dec 31.
-- Safe to run twice: a worker who already has that year's invoice is skipped.
create or replace function public.generate_invoices(p_year int default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  tz       constant text := 'Asia/Manila';
  carry    constant date := date '2026-12-13';   -- same as CARRY_FROM in js/counter/bonus.js
  y        int  := coalesce(p_year, extract(year from (now() at time zone tz))::int);
  cutoff   timestamptz := make_timestamptz(y,12,31,22,0,0,tz);   -- 10:00 PM
  due      timestamptz := make_timestamptz(y,12,31,23,0,0,tz);   -- 11:00 PM
  pend     date := make_date(y,12,31);
  w        record; prev date; pstart date; ln jsonb; tot bigint; made int := 0;
begin
  for w in select distinct worker from (select worker from public.daily_counts union select worker from public.pay_adjustments) s loop
    if exists (select 1 from public.worker_invoices where worker = w.worker and period_end = pend) then continue; end if;
    select max(period_end) into prev from public.worker_invoices where worker = w.worker and period_end < pend;

    with c as (
      select day, count,
             sum(count) filter (where day >= carry) over (partition by worker order by day) as cum
      from public.daily_counts where worker = w.worker and day <= pend
    ), t as (
      select day, count as tasks,
             case when day >= carry then (cum / 600) - ((cum - count) / 600) else count / 600 end as bon
      from c
    ), a as (
      select day,
             round(sum(amount) filter (where kind = 'bonus')    * 1000)::bigint as adm,
             round(sum(amount) filter (where kind = 'training') * 1000)::bigint as trn
      from public.pay_adjustments where worker = w.worker and day <= pend group by day
    ), d as (
      select coalesce(t.day, a.day) as day,
             coalesce(t.tasks,0)::bigint as tasks,
             coalesce(t.tasks,0)::bigint * 16 as base,
             coalesce(t.bon,0)::bigint * 3100 as auto,
             coalesce(a.adm,0) as bonus, coalesce(a.trn,0) as training
      from t full join a on a.day = t.day
      where coalesce(t.day, a.day) > coalesce(prev, date '-infinity')
    )
    select jsonb_agg(jsonb_build_object('day',day,'tasks',tasks,'base',base,'auto',auto,'bonus',bonus,'training',training,
                                        'total',base+auto+bonus+training) order by day),
           sum(base+auto+bonus+training), min(day)
      into ln, tot, pstart
    from d where base+auto+bonus+training > 0;

    if coalesce(tot,0) > 0 then
      insert into public.worker_invoices(worker,no,period_start,period_end,cutoff_at,due_at,lines,total_milli,pay_to)
      values (w.worker,
              'INV-' || to_char(pend,'YYYYMMDD') || '-' || upper(left(regexp_replace(w.worker,'[^[:alnum:]]+','','g'),8)),
              pstart, pend, cutoff, due, ln, tot,
              (select to_jsonb(p) - 'worker' from public.worker_payment p where lower(p.worker) = lower(w.worker)));
      made := made + 1;
    end if;
  end loop;
  return made;
end $$;

-- only the database itself (pg_cron) and the SQL editor may run it, never the app
revoke execute on function public.generate_invoices(int) from public, anon, authenticated;

-- 5. schedule: pg_cron runs in UTC, and 22:00 Philippine time (UTC+8, no daylight saving) = 14:00 UTC
select cron.unschedule('year-end-invoices') where exists (select 1 from cron.job where jobname = 'year-end-invoices');
select cron.schedule('year-end-invoices', '0 14 31 12 *', $$select public.generate_invoices()$$);

-- to test without waiting:  select public.generate_invoices(2026);
