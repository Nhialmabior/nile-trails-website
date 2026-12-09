# Nile Trails Co. booking and M-Pesa setup

## 1. Database

1. Create the Supabase project for Nile Trails Co.
2. Run `schema.sql` if the base schema has not already been installed.
3. Run `mpesa-stk-push.sql` once to add the private payment transaction table and callback inbox.

The payment table has RLS enabled and is accessible only to the server-side service role. Do not add public or browser access policies.

## 2. Vercel environment variables

Configure these in Vercel Project Settings → Environment Variables. Keep secrets out of GitHub, browser JavaScript, and chat.

Existing Supabase variables:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only)

Daraja sandbox variables:
- `MPESA_ENVIRONMENT=sandbox`
- `MPESA_CONSUMER_KEY`
- `MPESA_CONSUMER_SECRET`
- `MPESA_SHORTCODE` (Daraja sandbox test shortcode supplied by Safaricom)
- `MPESA_PASSKEY` (matching sandbox Lipa Na M-Pesa passkey)
- `MPESA_CALLBACK_URL=https://YOUR-VERCEL-DOMAIN/api/mpesa/callback`
- `MPESA_TRANSACTION_TYPE=CustomerPayBillOnline` (must match the shortcode configuration)

Do not set `MPESA_LIVE_PAYMENTS_ENABLED=true` during sandbox development. The API rejects live mode unless the site owner explicitly enables it.

The Upstash rate-limit variables already used by booking endpoints must also be configured:
- `KV_REST_API_URL` and `KV_REST_API_TOKEN`, or
- `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`

Redeploy the Preview environment after setting variables. Never paste credentials into GitHub or this chat.

## 3. Approval-first payment workflow

1. Customer submits a booking request. It is saved as `pending_review` with payment status `not_started`.
2. A Nile Trails administrator reviews availability and changes the booking to `approved`.
3. Customer opens **Booking status & payment** from the booking confirmation page (or visits `payment.html`).
4. Customer enters the booking reference and email address used for the request.
5. Only an approved booking can request STK Push. The M-Pesa phone number must match the number saved with the booking.
6. The server calculates the amount from the saved booking; the browser cannot set the amount.
7. Daraja sends the result to `/api/mpesa/callback`.
8. The callback is matched to the stored checkout and merchant request IDs, and amount, receipt and phone are checked before a booking is marked paid. If a callback arrives before the checkout ID is saved, it is held in a private inbox for administrator reconciliation.
9. If callback processing is interrupted, an authorised administrator can use **Reconcile M-Pesa** on the pending booking. Reconciliation checks Daraja directly and only updates the booking when the saved callback details also match.

A successful STK initiation or browser message is not proof of payment. If Safaricom returns an ambiguous response or the network times out after submission, the booking stays pending and the customer must not retry until an administrator checks Daraja. Only a definitive Daraja rejection allows a retry. Complimentary bookings (KES 0) do not request M-Pesa payment. Ticket issuance and refund handling remain separate follow-up work; this integration does not yet issue tickets automatically.

## 4. Sandbox-only testing

Use your Daraja developer app's sandbox credentials and the sandbox shortcode/passkey supplied in the Daraja test app. Use only sandbox test phone numbers and test transactions. Do not configure real merchant credentials or run live payments during this phase.

The callback URL must be a publicly reachable HTTPS Vercel Preview URL. The Preview and Production deployments currently share the same Supabase database, so avoid end-to-end tests that create or update bookings in the shared database unless the site owner has approved that impact. A separate staging Supabase project is recommended.

## 5. Production handover

Before enabling live payments, replace sandbox values with the client's own production Daraja application, merchant shortcode, passkey and callback URL. Confirm the client's Lipa Na M-Pesa Online capability and settlement account with Safaricom. The client's production credentials must be supplied and controlled by the client. Live mode remains disabled until the client authorizes it and the production configuration has been independently verified.
