const { createClient } = require("@supabase/supabase-js");
const { randomBytes, createHash } = require("crypto");
const { isIP } = require("net");
const { Redis } = require("@upstash/redis");
const { Ratelimit } = require("@upstash/ratelimit");

const clean = (value, max) => String(value || "").trim().slice(0, max);

const redisUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const bookingRateLimiter = redisUrl && redisToken
  ? new Ratelimit({
      redis: new Redis({ url: redisUrl, token: redisToken }),
      limiter: Ratelimit.slidingWindow(30, "10 m"),
      prefix: "nile-trails:booking-api",
      timeout: 1500,
      analytics: false
    })
  : null;

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  // Vercel overwrites these client-IP headers at its edge. Do not trust
  // arbitrary client-supplied headers such as X-Client-IP.
  const rawClientIp = req.headers["x-real-ip"];
  const clientIp = Array.isArray(rawClientIp) ? rawClientIp[0] : String(rawClientIp || "").trim();

  // Never put unidentified clients into one shared rate-limit bucket.
  if (!clientIp || !isIP(clientIp)) {
    console.error("Booking rate limiter could not identify a valid client IP.");
    return res.status(503).json({ error: "Online booking is temporarily unavailable. Please try again later." });
  }

  if (!bookingRateLimiter) {
    console.error("Booking rate limiter is not configured.");
    return res.status(503).json({ error: "Online booking is temporarily unavailable. Please try again later." });
  }

  try {
    const identifier = createHash("sha256").update(clientIp).digest("hex");
    const rate = await bookingRateLimiter.limit(identifier);
    const resetAt = Number(rate.reset) || Date.now();
    const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));

    res.setHeader("RateLimit-Limit", String(rate.limit));
    res.setHeader("RateLimit-Remaining", String(rate.remaining));
    res.setHeader("RateLimit-Reset", String(Math.ceil(resetAt / 1000)));

    if (!rate.success) {
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        error: "Too many booking attempts from this network. Please wait a little before trying again."
      });
    }
  } catch (error) {
    // Fail closed: do not bypass protection if Redis is unavailable.
    console.error("Booking rate-limit check failed:", error.message);
    return res.status(503).json({ error: "Online booking is temporarily unavailable. Please try again later." });
  }

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ error: "Online booking is not configured yet. Please contact Nile Trails Co. directly." });
  }

  const body = req.body || {};
  if (Buffer.byteLength(JSON.stringify(body) || "", "utf8") > 12000) return res.status(413).json({ error: "The booking request is too large." });
  if (typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ error: "Please submit a valid booking request." });
  }
  const eventId = clean(body.eventId, 64);
  const idempotencyKey = clean(body.idempotencyKey, 36);
  const customerName = clean(body.customerName, 100);
  const email = clean(body.email, 160).toLowerCase();
  const phone = clean(body.phone, 20).replace(/[\s()-]/g, "");
  const quantity = Number(body.quantity);
  const notes = clean(body.notes, 500);
  const contactConsent = body.contactConsent === true;

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey) || customerName.length < 2 || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) === false) {
    return res.status(400).json({ error: "Please provide a valid event, full name and email address." });
  }
  if (!/^\+?\d{9,15}$/.test(phone)) {
    return res.status(400).json({ error: "Please enter a valid phone number, including country code if needed." });
  }
  if (!contactConsent) {
    return res.status(400).json({ error: "Please confirm that Nile Trails Co. may contact you about this booking request." });
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
    return res.status(400).json({ error: "You can request between 1 and 10 places per booking." });
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const { data: priorBooking, error: priorError } = await supabase.from("bookings").select("reference,quantity,total_kes,booking_status,payment_status,created_at").eq("idempotency_key", idempotencyKey).maybeSingle();
    if (priorError) throw priorError;
    if (priorBooking) return res.status(200).json({ message: "Your booking request has already been received.", booking: priorBooking });

    const { data: event, error: eventError } = await supabase
      .from("events")
      .select("id,title,event_date,price_kes,capacity,published")
      .eq("id", eventId)
      .eq("published", true)
      .single();

    if (eventError || !event) {
      return res.status(404).json({ error: "This event is not available for booking." });
    }
    const todayNairobi = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    if (event.event_date < todayNairobi) {
      return res.status(400).json({ error: "Bookings for this event have closed." });
    }

    const reference = "NT-" + randomBytes(4).toString("hex").toUpperCase();
    const total = Number(event.price_kes) * quantity;
    const { data: booking, error } = await supabase
      .from("bookings")
      .insert({
        reference,
        idempotency_key: idempotencyKey,
        event_id: event.id,
        customer_name: customerName,
        email,
        phone,
        quantity,
        unit_price_kes: event.price_kes,
        total_kes: total,
        customer_notes: notes || null,
        contact_consent: true,
        booking_status: "pending_review",
        payment_status: "not_started"
      })
      .select("reference,quantity,total_kes,booking_status,payment_status,created_at")
      .single();

    if (error && error.code === "23505") {
      const { data: duplicate } = await supabase.from("bookings").select("reference,quantity,total_kes,booking_status,payment_status,created_at").eq("idempotency_key", idempotencyKey).maybeSingle();
      if (duplicate) return res.status(200).json({ message: "Your booking request has already been received.", booking: duplicate });
    }
    if (error) {
      if (String(error.message || "").toLowerCase().includes("not enough places")) {
        const { data: retryDuplicate } = await supabase.from("bookings").select("reference,quantity,total_kes,booking_status,payment_status,created_at").eq("idempotency_key", idempotencyKey).maybeSingle();
        if (retryDuplicate) return res.status(200).json({ message: "Your booking request has already been received.", booking: retryDuplicate });
        return res.status(409).json({ error: "There are not enough places currently available for this request. Please reduce the number of places or contact the team." });
      }
      throw error;
    }
    return res.status(201).json({
      message: "Your booking request has been received. The Nile Trails team will contact you to confirm availability and payment arrangements.",
      eventName: event.title,
      booking
    });
  } catch (error) {
    console.error("Booking endpoint:", error.message);
    return res.status(500).json({ error: "We could not submit your request. Please try again." });
  }
};
