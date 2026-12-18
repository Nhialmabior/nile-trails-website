# Nile Trails Co. booking setup

The website supports online event reservations and an approval-first M-Pesa payment workflow. Configure payment services only in an isolated staging environment until the client approves production activation.

## 1. Create the database

1. Create a Supabase project for Nile Trails Co.
2. Open **SQL Editor** in the Supabase dashboard.
3. Run the complete contents of `schema.sql`.

## 2. Configure Vercel environment variables

In the Vercel project settings, add these variables for Preview and Production:

- `SUPABASE_URL` — Project URL from Supabase API settings.
- `SUPABASE_ANON_KEY` — Publishable/anon key from Supabase API settings. This key is intended for browser use and is restricted by Row Level Security.
- `SUPABASE_SERVICE_ROLE_KEY` — Secret service-role key. Server-side only; never add it to HTML, browser JavaScript, GitHub, or chat.

M-Pesa Daraja sandbox variables (Preview environment only):
- `MPESA_ENVIRONMENT=sandbox`
- `MPESA_CONSUMER_KEY`
- `MPESA_CONSUMER_SECRET`
- `MPESA_SHORTCODE` and `MPESA_PASSKEY` supplied by the Daraja sandbox app
- `MPESA_CALLBACK_URL` — public HTTPS URL ending in `/api/mpesa/callback`
- `MPESA_TRANSACTION_TYPE=CustomerPayBillOnline` when matching the sandbox shortcode configuration

Keep `MPESA_LIVE_PAYMENTS_ENABLED` unset or false. Configure Upstash rate limiting using either `KV_REST_API_URL` + `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`. Never store credentials in GitHub or browser code.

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

## 7. Approval-first M-Pesa workflow

1. A customer submits a booking request. It starts as `pending_review` with payment status `not_started`.
2. An administrator reviews availability and approves the booking.
3. The customer opens **Booking status & payment** and supplies the booking reference and booking email.
4. Only an approved booking can request STK Push. The phone number must match the number saved with the booking.
5. The server calculates the amount from the saved booking; the browser cannot choose the amount.
6. Daraja sends the result to `/api/mpesa/callback`. The callback is independently checked against Daraja's STK Query result and the stored checkout and merchant request IDs before a payment can be updated.
7. If a callback is incomplete or verification cannot be completed, the payment remains pending. An authorised administrator can use **Reconcile M-Pesa** to query Daraja directly.

An STK initiation response or browser message is not proof of payment. Ambiguous outcomes remain pending and must be reconciled before another attempt. A successful payment does not yet automatically issue an admission ticket; ticket issuance and refunds remain separate follow-up work.

## 8. Isolated staging setup (required before M-Pesa testing)

Create a second Supabase project dedicated to staging. Do not reuse the Supabase project currently serving the public website.

Apply database scripts to the staging project in this order:

1. Run `schema.sql` to create the base events, bookings and administrator tables, policies and triggers.
2. Run `event-posters-storage.sql` only if staging needs event poster uploads.
3. Run `finance-management.sql` only if staging needs the finance dashboard.
4. Review and then run `mpesa-stk-push.sql` to add the private payment records, callback inbox and booking-cancellation guard.

After each script, inspect the SQL Editor result for errors and verify the expected tables, policies and triggers in the staging project. Do not run the M-Pesa migration against the production project.

In Vercel, configure the Preview environment with the staging project's `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Keep the Production environment variables pointed at the existing production project. Do not copy staging credentials into Production or production credentials into Preview. Add Daraja sandbox credentials to Preview only; leave live-payment activation disabled.

## 9. Sandbox-only testing and production handover

- Use only Daraja sandbox credentials, sandbox shortcode/passkey and sandbox test numbers during development.
- Use a separate Supabase staging project for the M-Pesa migration and Preview environment. Do not run `mpesa-stk-push.sql` or sandbox transactions against the Production database.
- Keep Production Supabase settings unchanged while staging tests are underway. Preview and Production may share environment variables unless configured separately; verify the Preview values point to staging.
- Before live payments, the client must supply and control their own production Daraja application and merchant credentials. Confirm the merchant's Lipa Na M-Pesa Online capability and settlement arrangement with Safaricom.
- Keep live payments disabled until the client explicitly authorises activation and production configuration has been independently verified.
