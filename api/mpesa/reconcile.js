const { createClient } = require("@supabase/supabase-js");

function darajaTimestamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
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

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }
  const authHeader = req.headers.authorization || "";
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!bearer) return res.status(401).json({ error: "Administrator sign-in is required." });

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MPESA_ENVIRONMENT,
    MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, MPESA_PASSKEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({ error: "Reconciliation service is not configured." });
  if (!["sandbox", "production"].includes(MPESA_ENVIRONMENT) || !MPESA_CONSUMER_KEY ||
      !MPESA_CONSUMER_SECRET || !MPESA_SHORTCODE || !MPESA_PASSKEY) {
    return res.status(503).json({ error: "Daraja verification is not configured." });
  }
  if (MPESA_ENVIRONMENT === "production" && process.env.MPESA_LIVE_PAYMENTS_ENABLED !== "true") {
    return res.status(503).json({ error: "Live payment reconciliation is disabled." });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  try {
    const { data: authData, error: authError } = await supabase.auth.getUser(bearer[1]);
    if (authError || !authData?.user) return res.status(401).json({ error: "Your administrator session is invalid or expired." });
    const { data: admin, error: adminError } = await supabase.from("admin_users")
      .select("user_id").eq("user_id", authData.user.id).maybeSingle();
    if (adminError) throw adminError;
    if (!admin) return res.status(403).json({ error: "This account is not authorised to reconcile payments." });

    const reference = clean(req.body?.reference, 40).toUpperCase();
    if (!/^NT-[A-F0-9]{8}$/.test(reference)) return res.status(400).json({ error: "Enter a valid booking reference." });

    const { data: booking, error: bookingError } = await supabase.from("bookings")
      .select("id,reference,payment_status").eq("reference", reference).maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking) return res.status(404).json({ error: "Booking not found." });
    const { data: payment, error: paymentError } = await supabase.from("booking_payments")
      .select("id,booking_id,amount_kes,phone_number,status,checkout_request_id,merchant_request_id,callback_payload")
      .eq("booking_id", booking.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (paymentError) throw paymentError;
    if (payment?.status === "paid") return res.status(200).json({ message: "This payment is already reconciled." });
    if (!payment || !["initiating", "pending"].includes(payment.status) ||
        !payment.checkout_request_id || !payment.merchant_request_id) {
      return res.status(409).json({ error: "There is no complete pending Daraja transaction to reconcile." });
    }
    let callbackPayload = payment.callback_payload;
    if (!callbackPayload) {
      const { data: inbox, error: inboxError } = await supabase.from("mpesa_callback_inbox")
        .select("callback_payload,merchant_request_id")
        .eq("checkout_request_id", payment.checkout_request_id)
        .eq("merchant_request_id", payment.merchant_request_id)
        .maybeSingle();
      if (inboxError) throw inboxError;
      callbackPayload = inbox?.callback_payload || null;
    }
    const callback = callbackPayload?.Body?.stkCallback;
    if (!callback) return res.status(409).json({ error: "No callback metadata has been received yet. Keep this payment pending and check again later." });

    const host = MPESA_ENVIRONMENT === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
    const auth = Buffer.from(MPESA_CONSUMER_KEY + ":" + MPESA_CONSUMER_SECRET).toString("base64");
    const tokenResponse = await fetch(host + "/oauth/v1/generate?grant_type=client_credentials", {
      headers: { Authorization: "Basic " + auth, Accept: "application/json" }
    });
    const tokenPayload = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || !tokenPayload.access_token) throw new Error("Daraja authentication failed during reconciliation.");

    const shortcode = String(MPESA_SHORTCODE);
    const timestamp = darajaTimestamp();
    const password = Buffer.from(shortcode + MPESA_PASSKEY + timestamp).toString("base64");
    const queryResponse = await fetch(host + "/mpesa/stkpushquery/v1/query", {
      method: "POST",
      headers: { Authorization: "Bearer " + tokenPayload.access_token, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ BusinessShortCode: shortcode, Password: password, Timestamp: timestamp, CheckoutRequestID: payment.checkout_request_id })
    });
    const query = await queryResponse.json().catch(() => ({}));
    if (!queryResponse.ok || String(query.ResponseCode) !== "0" || query.ResultCode === undefined || query.ResultCode === null || !Number.isInteger(Number(query.ResultCode)) ||
        String(query.CheckoutRequestID || "") !== payment.checkout_request_id ||
        String(query.MerchantRequestID || "") !== payment.merchant_request_id) {
      return res.status(409).json({ error: "Daraja has not yet provided a matching final transaction result. Payment remains pending.", daraja: clean(query.ResponseDescription || query.errorMessage, 180) });
    }

    if (Number(query.ResultCode) !== 0) {
      const { error: pErr } = await supabase.from("booking_payments").update({
        status: "failed", result_code: Number(query.ResultCode),
        result_description: clean(query.ResultDesc || "Daraja confirmed that the payment did not complete.", 500),
        updated_at: new Date().toISOString()
      }).eq("id", payment.id).neq("status", "paid");
      if (pErr) throw pErr;
      const { error: bErr } = await supabase.from("bookings").update({
        payment_status: "failed", updated_at: new Date().toISOString()
      }).eq("id", booking.id).neq("payment_status", "paid");
      if (bErr) throw bErr;
      return res.status(200).json({ message: "Daraja confirms that this payment did not complete. The customer may retry after checking with the team." });
    }

    const items = callback.CallbackMetadata?.Item || [];
    const value = name => items.find(entry => entry.Name === name)?.Value;
    const receipt = clean(value("MpesaReceiptNumber"), 32).toUpperCase();
    const amount = Number(value("Amount"));
    const phone = normalizePhone(value("PhoneNumber"));
    if (Number(callback.ResultCode) !== 0 || amount !== Number(payment.amount_kes) ||
        !receipt || !phone || phone !== payment.phone_number) {
      return res.status(409).json({ error: "Daraja confirms a successful transaction, but the saved callback details do not match the booking. No status was changed; escalate for manual review." });
    }

    const now = new Date().toISOString();
    const { error: bookingUpdateError } = await supabase.from("bookings").update({
      payment_status: "paid", payment_reference: receipt, updated_at: now
    }).eq("id", booking.id);
    if (bookingUpdateError) throw bookingUpdateError;
    const { error: paymentUpdateError } = await supabase.from("booking_payments").update({
      status: "paid", mpesa_receipt_number: receipt, result_code: 0,
      result_description: clean(callback.ResultDesc || "Payment reconciled by an authorised administrator.", 500),
      paid_at: now, updated_at: now
    }).eq("id", payment.id).neq("status", "paid");
    if (paymentUpdateError) throw paymentUpdateError;
    return res.status(200).json({ message: "Payment verified with Daraja and reconciled successfully.", receipt });
  } catch (error) {
    console.error("M-Pesa admin reconciliation error:", error.message);
    return res.status(500).json({ error: "Payment reconciliation could not be completed. The booking remains unchanged unless the operation had already completed." });
  }
};
