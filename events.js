document.addEventListener("DOMContentLoaded", async () => {
  const list = document.getElementById("live-events");
  if (!list) return;
  try {
    const response = await fetch("/api/events");
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Events are being updated.");
    const events = payload.events || [];
    if (!events.length) return;
    list.innerHTML = events.map(event => {
      const date = new Date(event.event_date + "T00:00:00").toLocaleDateString("en-KE", { day: "numeric", month: "long", year: "numeric" });
      const image = event.image_url ? '<img src="' + escapeHtml(event.image_url) + '" alt="' + escapeHtml(event.title) + '" loading="lazy">' : '<div class="event-card-placeholder">Nile Trails Co.</div>';
      const price = Number(event.price_kes) === 0 ? "Price to be confirmed" : "From KES " + Number(event.price_kes).toLocaleString("en-KE");
      return '<article class="event-card">' + image + '<div class="event-card-copy"><p class="eyebrow">' + escapeHtml(date) + ' · ' + escapeHtml(event.destination) + '</p><h3>' + escapeHtml(event.title) + '</h3><p>' + escapeHtml(event.description) + '</p><div class="event-card-bottom"><strong>' + price + '</strong><a class="btn" href="booking.html?event=' + encodeURIComponent(event.id) + '">Request a place ↗</a></div></div></article>';
    }).join("");
    const empty = document.getElementById("event-empty-state");
    if (empty) empty.hidden = true;
    list.hidden = false;
  } catch (error) {
    const status = document.getElementById("events-status");
    if (status) status.textContent = "Event listings are being connected. Please check back soon.";
  }
});

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}
