const { createClient } = require("@supabase/supabase-js");
const { Redis } = require("@upstash/redis");
const { Ratelimit } = require("@upstash/ratelimit");
const { createHash } = require("crypto");
const { isIP } = require("net");

const redisUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const limiter = redisUrl && redisToken ? new Ratelimit({
  redis: new Redis({ url: redisUrl, token: redisToken }),
  limiter: Ratelimit.slidingWindow(20, "10 m"),
  prefix: "nile-trails:booking-status",
  timeout: 1500,
  analytics: false
}) : null;

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }
  const rawIp = req.headers["x-real-ip"];
  const ip = Array.isArray(rawIp) ? rawIp[0] : String(rawIp || "").trim();
  if (!ip || !isIP(ip) || !limiter) return res.status(503).json({ error: "Booking status is temporarily unavailable." });
  try {
    const rate = await limiter.limit(createHash("sha256").update(ip).digest("hex"));
    if (!rate.success) return res.status(429).json({ error: "Too many status checks. Please wait and try again." });
  } catch {
    return res.status(503).json({ error: "Booking status is temporarily unavailable." });
  }

  const body = req.body || {};
  const reference = String(body.reference || "").trim().toUpperCase();
  const email = String(body.email || "").trim().toLowerCase();
  if (!/^NT-[A-F0-9]{8}$/.test(reference) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid booking reference and email address." });
  }
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({ error: "Booking status is not configured." });
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const { data, error } = await supabase.from("bookings")
      .select("reference,email,quantity,total_kes,booking_status,payment_status,payment_reference,events(title,event_date)")
      .eq("reference", reference).eq("email", email).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: "We could not find a booking matching those details." });
    return res.status(200).json({
      booking: {
        reference: data.reference,
        quantity: data.quantity,
        total_kes: data.total_kes,
        booking_status: data.booking_status,
        payment_status: data.payment_status,
        payment_reference: data.payment_reference,
        event: data.events
      }
    });
  } catch (error) {
    console.error("Booking status lookup failed:", error.message);
    return res.status(500).json({ error: "Could not retrieve this booking status. Please try again." });
  }
};
