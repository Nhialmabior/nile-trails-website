-- Nile Trails Co. M-Pesa STK Push payment tracking
-- Review and run once in the connected Supabase SQL Editor.
-- Existing bookings are preserved. This migration does not issue payments.

create table if not exists public.booking_payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete restrict,
  amount_kes integer not null check (amount_kes > 0),
  phone_number text not null,
  status text not null default 'initiating'
    check (status in ('initiating','pending','paid','failed')),
  checkout_request_id text unique,
  merchant_request_id text,
  mpesa_receipt_number text unique,
  result_code integer,
  result_description text,
  callback_payload jsonb,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists booking_payments_booking_idx
  on public.booking_payments (booking_id, created_at desc);

-- A booking can have only one active or completed STK transaction.
-- A failed attempt can be retried after the team confirms its outcome.
create unique index if not exists booking_payments_one_active_per_booking
  on public.booking_payments (booking_id)
  where status in ('initiating','pending','paid');

alter table public.booking_payments enable row level security;

-- No anon/authenticated policies or grants: only server-side service-role
-- endpoints may read or update payment transaction records.
revoke all on table public.booking_payments from anon, authenticated;
grant all on table public.booking_payments to service_role;

-- Prevent browser/admin sessions from editing booking payment state.
-- The existing bookings trigger already protects payment_status,
-- payment_reference, ticket_code and financial fields.
