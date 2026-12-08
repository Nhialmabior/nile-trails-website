const { createClient } = require("@supabase/supabase-js");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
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
    const today = new Date().toISOString().slice(0, 10);
    const { data, error } = await supabase
      .from("events")
      .select("id,title,slug,destination,event_date,start_time,description,image_url,price_kes,capacity")
      .eq("published", true)
      .gte("event_date", today)
      .order("event_date", { ascending: true });

    if (error) throw error;
    return res.status(200).json({ events: data || [] });
  } catch (error) {
    console.error("Events endpoint:", error.message);
    return res.status(500).json({ error: "Unable to load events right now." });
  }
};
