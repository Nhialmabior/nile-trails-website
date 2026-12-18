const fs = require("node:fs");
const assert = require("node:assert/strict");

const source = fs.readFileSync("api/mpesa/callback.js", "utf8");
const queryStart = source.indexOf('host + "/mpesa/stkpushquery/v1/query"');
const verification = source.indexOf("verifiedResultCode !== resultCode");
const checkoutMatch = source.indexOf('String(queryResult.CheckoutRequestID || "") !== checkoutId');
const merchantMatch = source.indexOf('String(queryResult.MerchantRequestID || "") !== merchantId');
const failedState = source.indexOf('status: "failed"');

assert(queryStart !== -1, "Callback must query Daraja STK Query.");
assert(verification !== -1, "Callback must compare Daraja's final result with the callback result.");
assert(checkoutMatch !== -1, "Callback must verify the checkout request ID.");
assert(merchantMatch !== -1, "Callback must verify the merchant request ID.");
assert(failedState !== -1, "Callback failure-state handling must remain present.");
assert(queryStart < failedState, "Daraja verification must happen before any failed payment state is written.");
assert(verification < failedState, "Result-code verification must happen before any failed payment state is written.");
assert(source.includes("const MAX_CALLBACK_BYTES = 16 * 1024"), "Callback payloads must have a strict size limit.");
assert(source.includes("const SAFE_ID = /^[A-Za-z0-9_-]{1,120}$/"), "Callback request IDs must use a constrained format.");
assert(source.includes("sanitizeCallbackPayload"), "Callback data must be sanitized before storage.");
assert(source.includes("callback_payload: safePayload"), "Only sanitized callback data may be stored.");

const stkSource = fs.readFileSync("api/mpesa/stk-push.js", "utf8");
assert(stkSource.includes("darajaCheckoutRequestId = result.CheckoutRequestID"), "Retain the checkout ID returned by Daraja before persistence.");
assert(stkSource.includes("darajaMerchantRequestId = result.MerchantRequestID"), "Retain the merchant ID returned by Daraja before persistence.");
assert(stkSource.includes("persistence retry failed; manual recovery may be required"), "Attempt a best-effort persistence retry when Daraja IDs are known.");

const reconcileSource = fs.readFileSync("api/mpesa/reconcile.js", "utf8");
const bookingPaidEarlyReturn = reconcileSource.indexOf('if (booking.payment_status === "paid") return');
const paymentLookup = reconcileSource.indexOf('.from("booking_payments")');
assert(bookingPaidEarlyReturn === -1 || bookingPaidEarlyReturn > paymentLookup, "A partially reconciled booking must still allow payment-row recovery.");
assert(reconcileSource.includes('if (payment?.status === "paid") return'), "Reconciliation should stop only when the payment record itself is already paid.");
assert(!reconcileSource.includes('.in("status", ["initiating", "pending"])'), "Reconciliation must load the latest payment row so an already-paid record can be recognised.");
assert(reconcileSource.includes('!["initiating", "pending"].includes(payment.status)'), "Only the latest initiating or pending payment may be reconciled.");

console.log("M-Pesa callback safety regression checks passed.");
