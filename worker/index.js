import configHandler from "../api/config.js";
import eventsHandler from "../api/events.js";
import bookingsHandler from "../api/bookings.js";
import bookingStatusHandler from "../api/booking-status.js";
import stkPushHandler from "../api/mpesa/stk-push.js";
import mpesaCallbackHandler from "../api/mpesa/callback.js";
import mpesaReconcileHandler from "../api/mpesa/reconcile.js";

const routes = new Map([
  ["/api/config", configHandler],
  ["/api/events", eventsHandler],
  ["/api/bookings", bookingsHandler],
  ["/api/booking-status", bookingStatusHandler],
  ["/api/mpesa/stk-push", stkPushHandler],
  ["/api/mpesa/callback", mpesaCallbackHandler],
  ["/api/mpesa/reconcile", mpesaReconcileHandler]
]);

function createVercelResponse() {
  const headers = new Headers();
  let statusCode = 200;

  return {
    setHeader(name, value) {
      headers.set(name, String(value));
    },
    status(code) {
      statusCode = Number(code) || 200;
      return this;
    },
    json(payload) {
      if (!headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json; charset=utf-8");
      }
      return new Response(JSON.stringify(payload), {
        status: statusCode,
        headers
      });
    }
  };
}

async function invokeLegacyHandler(handler, request, url) {
  let body = {};
  if (request.method !== "GET" && request.method !== "HEAD") {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 20_000) {
      return Response.json({ error: "Request body is too large." }, { status: 413 });
    }
    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return Response.json({ error: "Please submit valid JSON." }, { status: 400 });
      }
    }
  }

  const headers = Object.fromEntries(request.headers.entries());
  // Cloudflare supplies this edge-controlled address header. The existing
  // Vercel handlers expect the equivalent trusted x-real-ip header.
  headers["x-real-ip"] = request.headers.get("CF-Connecting-IP") || "";

  const req = {
    method: request.method,
    headers,
    body,
    query: Object.fromEntries(url.searchParams.entries())
  };

  return handler(req, createVercelResponse());
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const handler = routes.get(url.pathname);
      if (!handler) {
        return Response.json({ error: "API route not found." }, {
          status: 404,
          headers: { "Cache-Control": "no-store" }
        });
      }

      try {
        return await invokeLegacyHandler(handler, request, url);
      } catch (error) {
        console.error("Cloudflare API adapter error:", error);
        return Response.json({ error: "The service is temporarily unavailable." }, {
          status: 500,
          headers: { "Cache-Control": "no-store" }
        });
      }
    }

    return env.ASSETS.fetch(request);
  }
};
