-- Nile Trails Co. event booking foundation
-- Run this file in the Supabase SQL Editor for the project connected to this website.

create extension if not exists pgcrypto;

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  slug text not null unique,
  destination text not null,
  event_date date not null,
  start_time time,
  description text not null,
  image_url text,
  ticket_url text,
  price_kes integer not null default 0 check (price_kes >= 0),
  capacity integer not null default 1 check (capacity > 0),
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.events add column if not exists ticket_url text;

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  event_id uuid not null references public.events(id) on delete restrict,
  customer_name text not null,
  email text not null,
  phone text not null,
  quantity integer not null check (quantity between 1 and 10),
  unit_price_kes integer not null check (unit_price_kes >= 0),
  total_kes integer not null check (total_kes >= 0),
  customer_notes text,
  contact_consent boolean not null default false,
  booking_status text not null default 'pending_review'
    check (booking_status in ('pending_review','approved','cancelled')),
  payment_status text not null default 'not_started'
    check (payment_status in ('not_started','pending','paid','failed','refunded')),
  payment_reference text,
  ticket_code text unique,
  idempotency_key uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists events_public_date_idx on public.events (published, event_date);
create index if not exists bookings_event_idx on public.bookings (event_id);
create index if not exists bookings_created_idx on public.bookings (created_at desc);
alter table public.bookings add column if not exists idempotency_key uuid unique;

create or replace function public.is_nile_trails_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admin_users
    where user_id = auth.uid()
  );
$$;

alter table public.events enable row level security;
alter table public.bookings enable row level security;
alter table public.admin_users enable row level security;

drop policy if exists "Public can view published future events" on public.events;
create policy "Public can view published future events"
  on public.events for select
  using (published = true and event_date >= current_date);

drop policy if exists "Admins can manage events" on public.events;
create policy "Admins can manage events"
  on public.events for all
  using (public.is_nile_trails_admin())
  with check (public.is_nile_trails_admin());

drop policy if exists "Admins can view bookings" on public.bookings;
create policy "Admins can view bookings"
  on public.bookings for select
  using (public.is_nile_trails_admin());

drop policy if exists "Admins can update bookings" on public.bookings;
create policy "Admins can update bookings"
  on public.bookings for update
  using (public.is_nile_trails_admin())
  with check (public.is_nile_trails_admin());

drop policy if exists "Admins can view their own admin record" on public.admin_users;
create policy "Admins can view their own admin record"
  on public.admin_users for select
  using (user_id = auth.uid());

-- Booking requests are inserted only by the serverless API using the
-- Supabase service-role key. Never expose that key in browser code.


-- Enforce capacity for pending and approved requests atomically.
-- Locking the event row serializes concurrent inserts and status changes.
create or replace function public.check_event_booking_capacity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  event_capacity integer;
  active_places integer;
begin
  if new.booking_status in ('pending_review','approved') then
    select capacity into event_capacity
      from public.events
      where id = new.event_id
      for update;

    if event_capacity is null then
      raise exception 'The selected event no longer exists.';
    end if;

    select coalesce(sum(quantity), 0)::integer into active_places
      from public.bookings
      where event_id = new.event_id
        and booking_status in ('pending_review','approved')
        and id is distinct from new.id;

    if active_places + new.quantity > event_capacity then
      raise exception 'There are not enough places remaining for this event.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_capacity_guard on public.bookings;
create trigger bookings_capacity_guard
  before insert or update of booking_status, quantity, event_id
  on public.bookings
  for each row execute function public.check_event_booking_capacity();

-- Event capacity cannot be reduced below all active requests.
-- Updating an event row also serializes against booking inserts.
create or replace function public.check_event_capacity_not_below_approved()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  active_places integer;
begin
  if new.capacity < old.capacity then
    select coalesce(sum(quantity), 0)::integer into active_places
      from public.bookings
      where event_id = old.id
        and booking_status in ('pending_review','approved');
    if new.capacity < active_places then
      raise exception 'Capacity cannot be lower than active booking requests (% places).', active_places;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists events_capacity_guard on public.events;
create trigger events_capacity_guard
  before update of capacity on public.events
  for each row execute function public.check_event_capacity_not_below_approved();

-- Protect booking financial and payment fields from browser-side admin edits.
-- Payment integrations will use the service-role key from server-side API routes.
create or replace function public.prevent_client_booking_payment_edits()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and (
       new.unit_price_kes is distinct from old.unit_price_kes
       or new.total_kes is distinct from old.total_kes
       or new.payment_status is distinct from old.payment_status
       or new.payment_reference is distinct from old.payment_reference
       or new.ticket_code is distinct from old.ticket_code
     ) then
    raise exception 'Booking payment and financial fields can only be changed by the secure server.';
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_payment_fields_guard on public.bookings;
create trigger bookings_payment_fields_guard
  before update on public.bookings
  for each row execute function public.prevent_client_booking_payment_edits();

