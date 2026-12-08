document.addEventListener("DOMContentLoaded", async () => {
  const params = new URLSearchParams(window.location.search);
  const eventId = params.get("event");
  const title = document.getElementById("selected-event-title");
  const details = document.getElementById("selected-event-details");
  const total = document.getElementById("booking-total");
  const form = document.getElementById("booking-form");
  const message = document.getElementById("form-message");
  const submit = document.getElementById("booking-submit");
  const quantity = document.getElementById("quantity");
  let selectedEvent = null;

  const money = value => new Intl.NumberFormat("en-KE", {
    style: "currency", currency: "KES", maximumFractionDigits: 0
  }).format(value);

  if (!eventId) {
    title.textContent = "Choose an event first";
    details.textContent = "Visit Events & tickets to select an available event.";
    form.hidden = true;
    return;
  }

  try {
    const response = await fetch("/api/events");
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Could not load events.");
    selectedEvent = (payload.events || []).find(event => event.id === eventId);
    if (!selectedEvent) throw new Error("This event is not currently available for booking.");
    title.textContent = selectedEvent.title;
    details.textContent = [selectedEvent.destination, new Date(selectedEvent.event_date + "T00:00:00").toLocaleDateString("en-KE", { dateStyle: "long" }), selectedEvent.start_time ? selectedEvent.start_time.slice(0,5) : ""].filter(Boolean).join(" · ");
    const updateTotal = () => { total.textContent = "Estimated total: " + money(selectedEvent.price_kes * Number(quantity.value)); };
    quantity.addEventListener("change", updateTotal);
    updateTotal();
  } catch (error) {
    title.textContent = "Booking unavailable";
    details.textContent = error.message;
    form.hidden = true;
    return;
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    message.textContent = "";
    submit.disabled = true;
    submit.textContent = "Sending request…";
    const data = new FormData(form);
    const request = {
      eventId: selectedEvent.id,
      customerName: data.get("customerName"),
      email: data.get("email"),
      phone: data.get("phone"),
      quantity: Number(data.get("quantity")),
      notes: data.get("notes"),\n      contactConsent: data.get("contactConsent") === "on"
    };
    try {
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request)
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Your request could not be sent.");
      form.innerHTML = '<div class="booking-success"><p class="eyebrow">Request received</p><h2>Thank you for<br><em>getting outside.</em></h2><p>' + payload.message + '</p><p class="booking-reference">Booking reference: <strong>' + payload.booking.reference + '</strong></p><p>Places requested: ' + payload.booking.quantity + ' · Estimated total: ' + money(payload.booking.total_kes) + '</p><p class="booking-disclaimer">Status: Pending team review. This is not a paid ticket or admission pass.</p><a class="btn" href="events.html">Back to events</a></div>';
    } catch (error) {
      message.textContent = error.message;
      submit.disabled = false;
      submit.textContent = "Send booking request ↗";
    }
  });
});
