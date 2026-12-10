-- Nile Trails Co. financial records
-- Apply once in the SQL Editor of the existing Supabase project connected to this website.
-- This migration adds finance records without changing bookings, payments, events or authentication.

create table if not exists public.finance_income_records (
  id uuid primary key default gen_random_uuid(),
  description text not null check (char_length(trim(description)) between 2 and 160),
  category text not null check (category in ('sponsorship','partnership','merchandise','other')),
  amount_kes integer not null check (amount_kes > 0),
  received_on date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.finance_expense_records (
  id uuid primary key default gen_random_uuid(),
  description text not null check (char_length(trim(description)) between 2 and 160),
  category text not null check (category in ('transport','accommodation','park_fees','equipment','marketing','operations','other')),
  amount_kes integer not null check (amount_kes > 0),
  expense_date date not null,
  created_at timestamptz not null default now()
);

create index if not exists finance_income_received_idx on public.finance_income_records (received_on desc);
create index if not exists finance_expense_date_idx on public.finance_expense_records (expense_date desc);

alter table public.finance_income_records enable row level security;
alter table public.finance_expense_records enable row level security;

drop policy if exists "Nile Trails admins manage finance income" on public.finance_income_records;
create policy "Nile Trails admins manage finance income"
  on public.finance_income_records for all
  using (public.is_nile_trails_admin())
  with check (public.is_nile_trails_admin());

drop policy if exists "Nile Trails admins manage finance expenses" on public.finance_expense_records;
create policy "Nile Trails admins manage finance expenses"
  on public.finance_expense_records for all
  using (public.is_nile_trails_admin())
  with check (public.is_nile_trails_admin());

-- No public or anonymous policies are created. The existing admin_users
-- membership check controls every read, insert, update and delete.
