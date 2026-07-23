import type { VercelRequest, VercelResponse } from "@vercel/node";

/**
 * Comma-separated list of origins allowed to call this API, e.g.
 * "https://my-portfolio.vercel.app,http://localhost:3000".
 * Falls back to "*" when unset so the API is usable before it is locked down.
 */
function allowedOrigins(): string[] {
  return (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/** Returns true when the request was a preflight and has already been answered. */
export function applyCors(req: VercelRequest, res: VercelResponse): boolean {
  const origins = allowedOrigins();
  const requestOrigin = req.headers.origin;

  if (origins.length === 0) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  } else if (requestOrigin && origins.includes(requestOrigin)) {
    res.setHeader("Access-Control-Allow-Origin", requestOrigin);
    res.setHeader("Vary", "Origin");
  }

  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return true;
  }
  return false;
}
