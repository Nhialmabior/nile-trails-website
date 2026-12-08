const { createClient } = require("@supabase/supabase-js");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ error: "Event listings are being configured. Please check back soon." });
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const period = req.query && req.query.period === "past" ? "past" : "upcoming";
    let query = supabase.from("events")
      .select("id,title,slug,destination,event_date,start_time,description,image_url,ticket_url,price_kes,capacity")
      .eq("published", true);
    query = period === "past"
      ? query.lt("event_date", today).order("event_date", { ascending: false })
      : query.gte("event_date", today).order("event_date", { ascending: true });
    const { data, error } = await query;

    if (error) throw error;
    return res.status(200).json({ events: data || [], period });
  } catch (error) {
    console.error("Events endpoint:", error.message);
    return res.status(500).json({ error: "Unable to load events right now." });
  }
};
