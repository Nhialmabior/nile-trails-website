# Nile Trails Co. booking setup

The website is being prepared for online event reservations. M-Pesa is intentionally not connected yet.

## 1. Create the database

1. Create a Supabase project for Nile Trails Co.
2. Open **SQL Editor** in the Supabase dashboard.
3. Run the complete contents of `schema.sql`.

## 2. Configure Vercel environment variables

In the Vercel project settings, add these variables for Preview and Production:

- `SUPABASE_URL` — Project URL from Supabase API settings.
- `SUPABASE_ANON_KEY` — Publishable/anon key from Supabase API settings. This key is intended for browser use and is restricted by Row Level Security.
- `SUPABASE_SERVICE_ROLE_KEY` — Secret service-role key. Server-side only; never add it to HTML, browser JavaScript, GitHub, or chat.

Redeploy after adding or changing environment variables.

## 3. Configure event-poster storage

1. Open **SQL Editor** in the same Supabase project.
2. Run the complete contents of `event-posters-storage.sql` from this folder.
3. Confirm that the `event-posters` bucket exists and is public for poster viewing.
4. The script restricts uploads, updates, and deletes to authenticated users listed in `admin_users`. Do not add broad write policies for `anon` or all authenticated users.

If the bucket and policies were already configured, review them rather than rerunning changes unnecessarily.

## 4. Enable the financial dashboard

1. Open the SQL Editor in the existing Supabase project connected to this website.
2. Run the complete contents of `finance-management.sql`.
3. Confirm that `finance_income_records` and `finance_expense_records` exist.
4. The tables use Row Level Security and the existing `is_nile_trails_admin()` check. Do not add public or anonymous access policies.

The admin dashboard calculates booking revenue from records marked `paid`, deducts records marked `refunded`, adds manually recorded other income, then subtracts manually recorded expenses to show estimated net profit. Pending and approved bookings are not counted as received revenue.

## 5. Create the first administrator

1. In Supabase, open **Authentication → Users** and create the administrator account with the agreed team email.
2. Copy that user's UUID.
3. In the SQL Editor, run the following statement, replacing the UUID with the actual user ID:

```sql
insert into public.admin_users (user_id)
values ('PASTE-AUTH-USER-UUID-HERE');
```

Only users listed in `admin_users` can manage events or view customer booking records.

## 6. Booking workflow

- Public event listings show only published events.
- Add the event poster image URL and, when available, an official HTTPS ticket checkout link in the team dashboard.
- If no checkout link is configured, visitors can submit a booking request instead.
- Customers submit a booking request; the API calculates the total using the event's saved price.
- New requests are marked `pending_review` and payment status `not_started`.
- The team must review availability and contact the customer.
- No booking is represented as paid, and no admission ticket is issued, until a payment provider and ticket validation workflow are configured.

## 7. M-Pesa later

Daraja credentials will be added as Vercel server-side environment variables only after the Safaricom developer account is ready. Payment callbacks must be verified before marking a booking as paid or issuing a ticket.
