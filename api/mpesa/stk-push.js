const { createClient } = require("@supabase/supabase-js");
const { Redis } = require("@upstash/redis");
const { Ratelimit } = require("@upstash/ratelimit");
const { createHash } = require("crypto");
const { isIP } = require("net");

const redisUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const limiter = redisUrl && redisToken ? new Ratelimit({
  redis: new Redis({ url: redisUrl, token: redisToken }),
  limiter: Ratelimit.slidingWindow(10, "10 m"),
  prefix: "nile-trails:mpesa-stk",
  timeout: 1500,
  analytics: false
}) : null;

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
const json = (res, status, body) => res.status(status).json(body);
const normalizePhone = value => {
  let phone = String(value || "").replace(/[\s()+-]/g, "");
  if (phone.startsWith("0")) phone = "254" + phone.slice(1);
  if (phone.startsWith("7") || phone.startsWith("1")) phone = "254" + phone;
  return /^254[17]\d{8}$/.test(phone) ? phone : null;
};

async function getAccessToken(environment, key, secret) {
  const host = environment === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
  const auth = Buffer.from(key + ":" + secret).toString("base64");
  const response = await fetch(host + "/oauth/v1/generate?grant_type=client_credentials", {
    headers: { Authorization: "Basic " + auth, Accept: "application/json" }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) throw new Error("Daraja authentication failed.");
  return { token: payload.access_token, host };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { error: "Method not allowed." });
  }

  const ipHeader = req.headers["x-real-ip"];
  const ip = Array.isArray(ipHeader) ? ipHeader[0] : String(ipHeader || "").trim();
  if (!ip || !isIP(ip) || !limiter) return json(res, 503, { error: "Payment service is temporarily unavailable." });
  try {
    const rate = await limiter.limit(createHash("sha256").update(ip).digest("hex"));
    if (!rate.success) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil((rate.reset - Date.now()) / 1000))));
      return json(res, 429, { error: "Too many payment attempts. Please wait before trying again." });
    }
  } catch (error) {
    console.error("M-Pesa rate-limit check failed:", error.message);
    return json(res, 503, { error: "Payment service is temporarily unavailable." });
  }

  const {
    SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
    MPESA_ENVIRONMENT, MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET,
    MPESA_SHORTCODE, MPESA_PASSKEY, MPESA_CALLBACK_URL
  } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY ||
      !MPESA_ENVIRONMENT || !MPESA_CONSUMER_KEY || !MPESA_CONSUMER_SECRET ||
      !MPESA_SHORTCODE || !MPESA_PASSKEY || !MPESA_CALLBACK_URL) {
    return json(res, 503, { error: "M-Pesa sandbox is not fully configured yet." });
  }
  if (!["sandbox", "production"].includes(MPESA_ENVIRONMENT)) {
    return json(res, 503, { error: "Invalid M-Pesa environment configuration." });
  }
  // Until the client explicitly supplies production merchant details, reject
  // live mode. This feature branch is intended for sandbox integration.
  if (MPESA_ENVIRONMENT !== "sandbox" && process.env.MPESA_LIVE_PAYMENTS_ENABLED !== "true") {
    return json(res, 503, { error: "Live M-Pesa payments have not been enabled by the site owner." });
  }

  const body = req.body || {};
  if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "Invalid payment request." });
  const reference = clean(body.reference, 40).toUpperCase();
  const email = clean(body.email, 160).toLowerCase();
  const phone = normalizePhone(body.phone);
  if (!/^NT-[A-F0-9]{8}$/.test(reference) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !phone) {
    return json(res, 400, { error: "Enter a valid booking reference, booking email and Kenyan M-Pesa phone number." });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  let paymentRecord = null;
  let bookingRecord = null;
  let darajaRequestSubmitted = false;
  let darajaCheckoutRequestId = null;
  let darajaMerchantRequestId = null;

  try {
    const { data: booking, error: bookingError } = await supabase
      .from("bookings")
      .select("id,reference,email,phone,total_kes,booking_status,payment_status")
      .eq("reference", reference)
      .eq("email", email)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking) return json(res, 404, { error: "We could not find a booking matching those details." });
    bookingRecord = booking;
    if (booking.booking_status !== "approved") return json(res, 409, { error: "Your booking must be approved by the Nile Trails team before payment." });
    if (booking.payment_status === "paid") return json(res, 409, { error: "This booking has already been paid." });
    if (booking.payment_status === "pending") return json(res, 409, { error: "A payment attempt is already pending. Check the booking status or contact the team before requesting another prompt." });
    if (!Number.isInteger(Number(booking.total_kes)) || Number(booking.total_kes) < 1) {
      return json(res, 400, { error: "This booking does not have a payable amount. Please contact the team." });
    }
    const bookingPhone = normalizePhone(booking.phone);
    if (!bookingPhone || bookingPhone !== phone) return json(res, 400, { error: "Use the phone number saved with this booking." });

    const { data: existing, error: existingError } = await supabase
      .from("booking_payments")
      .select("id,status,checkout_request_id")
      .eq("booking_id", booking.id)
      .in("status", ["initiating", "pending", "paid"])
      .limit(1)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing?.status === "paid") return json(res, 409, { error: "This booking has already been paid." });
    if (existing?.status === "pending" || existing?.status === "initiating") {
      return json(res, 409, { error: "A payment request is already being processed. Check your phone or contact the team before trying again." });
    }

    const { data: payment, error: insertError } = await supabase
      .from("booking_payments")
      .insert({
        booking_id: booking.id,
        amount_kes: Number(booking.total_kes),
        phone_number: phone,
        status: "initiating"
      })
      .select("id")
      .single();
    if (insertError) {
      if (insertError.code === "23505") return json(res, 409, { error: "A payment attempt is already active for this booking. Please check your phone or contact the team." });
      throw insertError;
    }
    paymentRecord = payment;

    // Mark the booking pending before contacting Daraja. A very fast callback
    // must never be overwritten by a later "pending" write from this request.
    const { error: bookingPendingError } = await supabase.from("bookings").update({
      payment_status: "pending",
      updated_at: new Date().toISOString()
    }).eq("id", booking.id);
    if (bookingPendingError) {
      await supabase.from("booking_payments").update({
        status: "failed",
        result_description: "Could not safely set the booking to pending before contacting Daraja.",
        updated_at: new Date().toISOString()
      }).eq("id", payment.id);
      throw bookingPendingError;
    }

    const { token, host } = await getAccessToken(MPESA_ENVIRONMENT, MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET);
    const shortcode = String(MPESA_SHORTCODE);
    const timestamp = darajaTimestamp();
    const password = Buffer.from(shortcode + MPESA_PASSKEY + timestamp).toString("base64");
    const transactionType = process.env.MPESA_TRANSACTION_TYPE || "CustomerPayBillOnline";
    if (!["CustomerPayBillOnline", "CustomerBuyGoodsOnline"].includes(transactionType)) {
      throw new Error("Invalid M-Pesa transaction type.");
    }
    const requestBody = {
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: transactionType,
      Amount: Number(booking.total_kes),
      PartyA: phone,
      PartyB: shortcode,
      PhoneNumber: phone,
      CallBackURL: MPESA_CALLBACK_URL,
      AccountReference: booking.reference,
      TransactionDesc: "NileTrails"
    };
    // From this point onward, a network failure is ambiguous: Safaricom may
    // have accepted the request even if this server never receives the reply.
    darajaRequestSubmitted = true;
    const response = await fetch(host + "/mpesa/stkpush/v1/processrequest", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(requestBody)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ResponseCode !== "0" || !result.CheckoutRequestID || !result.MerchantRequestID) {
      // Only a structured Daraja rejection is definitive. A timeout, HTTP
      // error, or incomplete response may mean Safaricom accepted the prompt;
      // keep the attempt active and prevent a duplicate charge.
      const definitiveRejection = result.ResponseCode !== undefined &&
        result.ResponseCode !== null && String(result.ResponseCode) !== "0" &&
        !result.CheckoutRequestID;
      if (definitiveRejection) {
        const description = clean(result.errorMessage || result.ResponseDescription || "Daraja rejected the STK Push request.", 500);
        const { error: paymentFailureError } = await supabase.from("booking_payments").update({
          status: "failed", result_description: description, updated_at: new Date().toISOString()
        }).eq("id", payment.id);
        if (paymentFailureError) throw paymentFailureError;
        const { error: bookingFailureError } = await supabase.from("bookings").update({
          payment_status: "failed", updated_at: new Date().toISOString()
        }).eq("id", booking.id).neq("payment_status", "paid");
        if (bookingFailureError) throw bookingFailureError;
        return json(res, 502, { error: "Safaricom rejected the payment request. You may check the booking status before trying again." });
      }
      return json(res, 502, { error: "Safaricom's response was inconclusive. Do not request another prompt; contact the team to verify the transaction." });
    }

    darajaCheckoutRequestId = result.CheckoutRequestID;
    darajaMerchantRequestId = result.MerchantRequestID;
    const { error: updateError } = await supabase.from("booking_payments").update({
      status: "pending",
      checkout_request_id: darajaCheckoutRequestId,
      merchant_request_id: darajaMerchantRequestId,
      updated_at: new Date().toISOString()
    }).eq("id", payment.id);
    if (updateError) throw updateError;


    return json(res, 200, {
      message: "Payment prompt sent. Check your phone and enter your M-Pesa PIN to complete the payment.",
      payment: { status: "pending", amount_kes: Number(booking.total_kes), reference: booking.reference }
    });
  } catch (error) {
    console.error("M-Pesa STK Push error:", error.message);
    // If Daraja returned transaction IDs but the first database write failed,
    // make one best-effort persistence retry. This preserves a deterministic
    // reconciliation path for a callback already waiting in the private inbox.
    if (darajaRequestSubmitted && paymentRecord?.id && darajaCheckoutRequestId && darajaMerchantRequestId) {
      try {
        const { error: retryPersistenceError } = await supabase.from("booking_payments").update({
          status: "pending",
          checkout_request_id: darajaCheckoutRequestId,
          merchant_request_id: darajaMerchantRequestId,
          updated_at: new Date().toISOString()
        }).eq("id", paymentRecord.id).in("status", ["initiating", "pending"]);
        if (retryPersistenceError) {
          console.error("M-Pesa transaction ID persistence retry failed; manual recovery may be required:", retryPersistenceError.message);
        }
      } catch (retryError) {
        console.error("M-Pesa transaction ID persistence retry failed; manual recovery may be required:", retryError.message);
      }
    }
    // Fail safely only when the request was never sent to Daraja. Once the
    // request is submitted, its outcome is unknown until reconciliation.
    if (!darajaRequestSubmitted && paymentRecord?.id && bookingRecord?.id) {
      const { error: paymentFailureError } = await supabase.from("booking_payments").update({
        status: "failed",
        result_description: "The payment request could not be sent to Daraja.",
        updated_at: new Date().toISOString()
      }).eq("id", paymentRecord.id).eq("status", "initiating");
      if (!paymentFailureError) {
        await supabase.from("bookings").update({
          payment_status: "failed", updated_at: new Date().toISOString()
        }).eq("id", bookingRecord.id).eq("payment_status", "pending");
      }
    }
    return json(res, 502, { error: "We could not confirm the payment request. If you received an M-Pesa prompt, do not retry; contact the team to verify its status." });
  }
};
