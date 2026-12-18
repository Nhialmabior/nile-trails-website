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

console.log("M-Pesa callback safety regression checks passed.");
