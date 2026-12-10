document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("status-form");
  const referenceInput = document.getElementById("booking-reference");
  const emailInput = document.getElementById("booking-email");
  const result = document.getElementById("booking-result");
  const panel = document.getElementById("payment-panel");
  const details = document.getElementById("payment-details");
  const title = document.getElementById("payment-title");
  const phone = document.getElementById("payment-phone");
  const checkButton = document.getElementById("check-status");
  const payButton = document.getElementById("stk-submit");
  const paymentMessage = document.getElementById("payment-message");
  let currentBooking = null;

  const money = value => new Intl.NumberFormat("en-KE", {
    style: "currency", currency: "KES", maximumFractionDigits: 0
  }).format(Number(value) || 0);

  function showStatus(booking) {
    currentBooking = booking;
    panel.hidden = true;
    const eventName = booking.event?.title || "Nile Trails event";
    const status = booking.booking_status.replaceAll("_", " ");
    const payment = booking.payment_status.replaceAll("_", " ");
    result.textContent = eventName + " · " + booking.reference + " · " +
      booking.quantity + " place(s) · " + money(booking.total_kes) +
      ". Booking: " + status + ". Payment: " + payment + ".";
    if (booking.payment_status === "paid") {
      title.textContent = "Payment received";
      panel.hidden = false;
      phone.hidden = true;
      payButton.hidden = true;
      paymentMessage.textContent = booking.payment_reference
        ? "M-Pesa receipt: " + booking.payment_reference
        : "Your payment has been confirmed.";
      return;
    }
    phone.hidden = false;
    payButton.hidden = false;
    payButton.textContent = "Pay with M-Pesa ↗";
    payButton.disabled = false;
    paymentMessage.textContent = "";
    if (booking.booking_status === "approved" && Number(booking.total_kes) === 0) {
      panel.hidden = false;
      title.textContent = "Your booking is approved";
      details.textContent = "This is a complimentary booking. No payment is required. Event: " + eventName + ".";
      phone.hidden = true;
      payButton.hidden = true;
      paymentMessage.textContent = "Your place is confirmed without an M-Pesa payment.";
    } else if (booking.booking_status === "approved" &&
        ["not_started", "failed"].includes(booking.payment_status)) {
      panel.hidden = false;
      title.textContent = "Your booking is approved";
      details.textContent = "Amount due: " + money(booking.total_kes) +
        ". Event: " + eventName + ".";
      payButton.disabled = false;
    } else if (booking.payment_status === "pending") {
      panel.hidden = false;
      title.textContent = "Payment request in progress";
      details.textContent = "Check your phone for the M-Pesa prompt. Do not request another prompt while this payment is being processed.";
      payButton.disabled = true;
      payButton.textContent = "Payment processing…";
      paymentMessage.textContent = "After completing or dismissing the prompt, check this page again for the confirmed result.";
    } else {
      panel.hidden = true;
      if (booking.booking_status === "pending_review") {
        result.textContent += " The Nile Trails team will review your request. Payment is not available yet.";
      } else if (booking.booking_status === "cancelled") {
        result.textContent += " This booking has been cancelled. Contact the team if you need help.";
      }
    }
  }

  async function checkStatus() {
    result.textContent = "Checking booking status…";
    panel.hidden = true;
    const response = await fetch("/api/booking-status", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ reference: referenceInput.value.trim(), email: emailInput.value.trim() })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Could not check this booking.");
    showStatus(payload.booking);
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    checkButton.disabled = true;
    try {
      await checkStatus();
    } catch (error) {
      result.textContent = error.message;
    } finally {
      checkButton.disabled = false;
    }
  });

  payButton.addEventListener("click", async () => {
    if (!currentBooking || currentBooking.booking_status !== "approved") return;
    payButton.disabled = true;
    payButton.textContent = "Sending M-Pesa prompt…";
    paymentMessage.textContent = "";
    try {
      const response = await fetch("/api/mpesa/stk-push", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          reference: currentBooking.reference,
          email: emailInput.value.trim(),
          phone: phone.value.trim()
        })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not start M-Pesa payment.");
      paymentMessage.textContent = payload.message || "Payment prompt sent. Check your phone.";
      payButton.textContent = "Payment processing…";
      // Do not allow another prompt from this page. Callback confirmation is
      // the only event that marks the booking as paid.
    } catch (error) {
      paymentMessage.textContent = error.message;
      payButton.disabled = false;
      payButton.textContent = "Pay with M-Pesa ↗";
    }
  });

});
