/**
 * Cloudflare Worker entry point for Nile Trails Co.
 *
 * Static pages are served through the ASSETS binding.
 * API routes are deliberately fail-closed until each Vercel endpoint
 * has been ported and tested against the Cloudflare runtime.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return Response.json(
        {
          error: "This API endpoint has not yet been migrated to Cloudflare.",
          code: "API_MIGRATION_IN_PROGRESS"
        },
        {
          status: 503,
          headers: {
            "Cache-Control": "no-store",
            "Retry-After": "60"
          }
        }
      );
    }

    return env.ASSETS.fetch(request);
  }
};
