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

  // Keep one request key per event in this tab. A refresh or retry after a
  // lost response reuses the key; a confirmed success clears it.
  const idempotencyStorageKey = eventId
    ? "nile-trails:booking-idempotency:" + eventId
    : null;
  let idempotencyKey;
  try {
    idempotencyKey = idempotencyStorageKey
      ? sessionStorage.getItem(idempotencyStorageKey)
      : null;
    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID();
      if (idempotencyStorageKey) {
        sessionStorage.setItem(idempotencyStorageKey, idempotencyKey);
      }
    }
  } catch {
    // Continue with an in-memory key if browser storage is unavailable.
    idempotencyKey = crypto.randomUUID();
  }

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
      idempotencyKey,
      customerName: data.get("customerName"),
      email: data.get("email"),
      phone: data.get("phone"),
      quantity: Number(data.get("quantity")),
      notes: data.get("notes"),
      contactConsent: data.get("contactConsent") === "on"
    };
    try {
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request)
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Your request could not be sent.");

      // The server confirmed receipt. Clear the key so a later intentional
      // booking for this event can create a fresh request.
      try {
        if (idempotencyStorageKey &&
            sessionStorage.getItem(idempotencyStorageKey) === idempotencyKey) {
          sessionStorage.removeItem(idempotencyStorageKey);
        }
      } catch {
        // Storage cleanup is best-effort; the confirmed booking remains valid.
      }

      const success = document.createElement("div");
      success.className = "booking-success";

      const eyebrow = document.createElement("p");
      eyebrow.className = "eyebrow";
      eyebrow.textContent = "Request received";

      const heading = document.createElement("h2");
      heading.append("Thank you for");
      heading.append(document.createElement("br"));
      const headingEmphasis = document.createElement("em");
      headingEmphasis.textContent = "getting outside.";
      heading.append(headingEmphasis);

      const confirmation = document.createElement("p");
      confirmation.textContent = payload.message || "Your booking request has been received.";

      const reference = document.createElement("p");
      reference.className = "booking-reference";
      reference.append("Booking reference: ");
      const referenceValue = document.createElement("strong");
      referenceValue.textContent = payload.booking.reference;
      reference.append(referenceValue);

      const summary = document.createElement("p");
      summary.textContent = "Places requested: " + payload.booking.quantity + " · Estimated total: " + money(payload.booking.total_kes);

      const disclaimer = document.createElement("p");
      disclaimer.className = "booking-disclaimer";
      disclaimer.textContent = "Status: Pending team review. This is not a paid ticket or admission pass.";

      const paymentLink = document.createElement("a");
      paymentLink.className = "btn";
      paymentLink.href = "payment.html";
      paymentLink.textContent = "Check booking status & payment ↗";

      const backLink = document.createElement("a");
      backLink.className = "text-action";
      backLink.href = "events.html";
      backLink.textContent = "Back to events";

      success.append(eyebrow, heading, confirmation, reference, summary, disclaimer, paymentLink, backLink);
      form.replaceChildren(success);
    } catch (error) {
      message.textContent = error.message;
      submit.disabled = false;
      submit.textContent = "Send booking request ↗";
    }
  });
});
