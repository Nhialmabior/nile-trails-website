const { createClient } = require("@supabase/supabase-js");

function darajaTimestamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + values.month + values.day + values.hour + values.minute + values.second;
}

const clean = (value, max = 160) => String(value || "").trim().slice(0, max);
const normalizePhone = value => {
  let phone = String(value || "").replace(/[\s()+-]/g, "");
  if (phone.startsWith("0")) phone = "254" + phone.slice(1);
  if (phone.startsWith("7") || phone.startsWith("1")) phone = "254" + phone;
  return /^254[17]\d{8}$/.test(phone) ? phone : null;
};

const MAX_CALLBACK_BYTES = 16 * 1024;
const SAFE_ID = /^[A-Za-z0-9_-]{1,120}$/;

function sanitizeCallbackPayload(body, checkoutId, merchantId, resultCode, resultDescription) {
  const callback = body?.Body?.stkCallback;
  const rawItems = callback?.CallbackMetadata?.Item;
  if (rawItems !== undefined && (!Array.isArray(rawItems) || rawItems.length > 20)) {
    return null;
  }
  const items = (rawItems || []).map(entry => {
    if (!entry || typeof entry.Name !== "string" || entry.Name.length > 64 ||
        !(typeof entry.Value === "string" || typeof entry.Value === "number") ||
        String(entry.Value).length > 128) return null;
    return { Name: entry.Name, Value: entry.Value };
  });
  if (items.some(item => item === null)) return null;
  const safeCallback = {
    CheckoutRequestID: checkoutId,
    MerchantRequestID: merchantId,
    ResultCode: resultCode,
    ResultDesc: resultDescription
  };
  if (rawItems !== undefined) safeCallback.CallbackMetadata = { Item: items };
  return { Body: { stkCallback: safeCallback } };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error("M-Pesa callback received but Supabase server configuration is missing.");
    return res.status(503).json({ ResultCode: 1, ResultDesc: "Callback service unavailable." });
  }

  try {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({ ResultCode: 1, ResultDesc: "Invalid callback payload." });
    }
    const bodyBytes = Buffer.byteLength(JSON.stringify(req.body), "utf8");
    if (bodyBytes > MAX_CALLBACK_BYTES) {
      return res.status(413).json({ ResultCode: 1, ResultDesc: "Callback payload is too large." });
    }
    const callback = req.body?.Body?.stkCallback;
    const checkoutId = clean(callback?.CheckoutRequestID, 120);
    const merchantId = clean(callback?.MerchantRequestID, 120);
    const rawResultCode = callback?.ResultCode;
    const resultCode = Number(rawResultCode);
    const resultDescription = clean(callback?.ResultDesc, 500);
    if (!SAFE_ID.test(checkoutId) || !SAFE_ID.test(merchantId) ||
        rawResultCode === undefined || rawResultCode === null ||
        !Number.isInteger(resultCode) || resultCode < 0) {
      return res.status(400).json({ ResultCode: 1, ResultDesc: "Invalid callback payload." });
    }
    const safePayload = sanitizeCallbackPayload(req.body, checkoutId, merchantId, resultCode, resultDescription);
    if (!safePayload) {
      return res.status(400).json({ ResultCode: 1, ResultDesc: "Invalid callback metadata." });
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const { data: payment, error } = await supabase
      .from("booking_payments")
      .select("id,booking_id,amount_kes,phone_number,status,checkout_request_id,merchant_request_id")
      .eq("checkout_request_id", checkoutId)
      .eq("merchant_request_id", merchantId)
      .maybeSingle();
    if (error) throw error;
    if (!payment) {
      // Daraja can respond before the initiation request has persisted its
      // CheckoutRequestID. Save the callback privately so reconciliation can
      // match it after the initiation record is committed.
      const { error: inboxError } = await supabase.from("mpesa_callback_inbox").upsert({
        checkout_request_id: checkoutId,
        merchant_request_id: merchantId,
        callback_payload: safePayload
      }, { onConflict: "checkout_request_id", ignoreDuplicates: true });
      if (inboxError) throw inboxError;
      console.warn("M-Pesa callback was saved to the private inbox pending checkout matching.");
      return res.status(200).json({ ResultCode: 0, ResultDesc: "Callback safely received." });
    }
    if (payment.status === "paid") return res.status(200).json({ ResultCode: 0, ResultDesc: "Already processed." });

    // Persist every matched callback before attempting remote verification.
    // This gives the admin reconciliation endpoint the original receipt and
    // phone metadata if Daraja or Supabase is temporarily unavailable.
    const { error: callbackSaveError } = await supabase.from("booking_payments").update({
      result_code: resultCode,
      result_description: resultDescription,
      callback_payload: safePayload,
      updated_at: new Date().toISOString()
    }).eq("id", payment.id).neq("status", "paid");
    if (callbackSaveError) throw callbackSaveError;

    // Never let an unauthenticated callback change payment state by itself.
    // Independently query Daraja for BOTH success and failure callbacks, and
    // require the final result and transaction identifiers to match.
    const {
      MPESA_ENVIRONMENT, MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET,
      MPESA_SHORTCODE, MPESA_PASSKEY
    } = process.env;
    if (!["sandbox", "production"].includes(MPESA_ENVIRONMENT) ||
        !MPESA_CONSUMER_KEY || !MPESA_CONSUMER_SECRET || !MPESA_SHORTCODE || !MPESA_PASSKEY) {
      console.error("Daraja query configuration is missing or invalid; payment remains pending.");
      return res.status(200).json({ ResultCode: 0, ResultDesc: "Callback received for verification." });
    }
    const host = MPESA_ENVIRONMENT === "production"
      ? "https://api.safaricom.co.ke"
      : "https://sandbox.safaricom.co.ke";
    const auth = Buffer.from(MPESA_CONSUMER_KEY + ":" + MPESA_CONSUMER_SECRET).toString("base64");
    const tokenResponse = await fetch(host + "/oauth/v1/generate?grant_type=client_credentials", {
      headers: { Authorization: "Basic " + auth, Accept: "application/json" }
    });
    const tokenPayload = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || !tokenPayload.access_token) {
      console.error("Daraja token request failed; payment remains pending.");
      return res.status(200).json({ ResultCode: 0, ResultDesc: "Callback received for verification." });
    }
    const shortcode = String(MPESA_SHORTCODE);
    const timestamp = darajaTimestamp();
    const password = Buffer.from(shortcode + MPESA_PASSKEY + timestamp).toString("base64");
    const queryResponse = await fetch(host + "/mpesa/stkpushquery/v1/query", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + tokenPayload.access_token,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: checkoutId
      })
    });
    const queryResult = await queryResponse.json().catch(() => ({}));
    const verifiedResultCode = Number(queryResult.ResultCode);
    if (!queryResponse.ok || String(queryResult.ResponseCode) !== "0" ||
        queryResult.ResultCode === undefined || queryResult.ResultCode === null ||
        !Number.isInteger(verifiedResultCode) || verifiedResultCode !== resultCode ||
        String(queryResult.CheckoutRequestID || "") !== checkoutId ||
        String(queryResult.MerchantRequestID || "") !== merchantId) {
      console.warn("Daraja STK Query did not independently confirm the callback result; payment remains pending.");
      return res.status(200).json({ ResultCode: 0, ResultDesc: "Payment is awaiting verification." });
    }

    const items = callback?.CallbackMetadata?.Item || [];
    const item = name => items.find(entry => entry.Name === name)?.Value;
    if (resultCode === 0) {
      const amount = Number(item("Amount"));
      const receipt = clean(item("MpesaReceiptNumber"), 32).toUpperCase();
      const callbackPhone = normalizePhone(item("PhoneNumber"));
      if (amount !== Number(payment.amount_kes) || !receipt || !callbackPhone || callbackPhone !== payment.phone_number) {
        console.error("M-Pesa success callback failed amount, receipt or phone validation.");
        return res.status(200).json({ ResultCode: 0, ResultDesc: "Callback received for manual verification." });
      }
      // Update the booking first. If the payment-row write then fails,
      // a repeated callback can safely retry both writes.
      const { error: bookingUpdateError } = await supabase.from("bookings").update({
        payment_status: "paid",
        payment_reference: receipt,
        updated_at: new Date().toISOString()
      }).eq("id", payment.booking_id);
      if (bookingUpdateError) throw bookingUpdateError;

      const { error: paymentUpdateError } = await supabase.from("booking_payments").update({
        status: "paid",
        mpesa_receipt_number: receipt,
        result_code: resultCode,
        result_description: resultDescription,
        callback_payload: safePayload,
        paid_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }).eq("id", payment.id).neq("status", "paid");
      if (paymentUpdateError) throw paymentUpdateError;
    } else {
      const { error: paymentUpdateError } = await supabase.from("booking_payments").update({
        status: "failed",
        result_code: resultCode,
        result_description: resultDescription,
        callback_payload: safePayload,
        updated_at: new Date().toISOString()
      }).eq("id", payment.id).neq("status", "paid");
      if (paymentUpdateError) throw paymentUpdateError;
      // A delayed duplicate failure callback from an older attempt must not
      // overwrite the state of a newer payment attempt for this booking.
      const { data: latestAttempt, error: latestAttemptError } = await supabase
        .from("booking_payments")
        .select("id")
        .eq("booking_id", payment.booking_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latestAttemptError) throw latestAttemptError;
      if (latestAttempt?.id === payment.id) {
        const { error: bookingFailureUpdateError } = await supabase.from("bookings").update({
          payment_status: "failed",
          updated_at: new Date().toISOString()
        }).eq("id", payment.booking_id).neq("payment_status", "paid");
        if (bookingFailureUpdateError) throw bookingFailureUpdateError;
      }
    }
    return res.status(200).json({ ResultCode: 0, ResultDesc: "Callback processed." });
  } catch (error) {
    console.error("M-Pesa callback processing error:", error.message);
    // Acknowledge the callback; an operational reconciliation check is needed
    // for any callback that could not be processed.
    return res.status(200).json({ ResultCode: 0, ResultDesc: "Callback received for review." });
  }
};
