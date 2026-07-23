import type { VercelRequest, VercelResponse } from "@vercel/node";
import { applyCors } from "./_lib/cors.js";
import { getNowPlaying, NOT_PLAYING, SpotifyError } from "./_lib/spotify.js";

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
) {
  if (applyCors(req, res)) return;

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, OPTIONS");
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    const nowPlaying = await getNowPlaying();

    // Short cache while a track is live: it changes often, but this keeps a
    // busy portfolio page from burning through Spotify's rate limit. A
    // last-played result is stable for much longer, and caching it harder also
    // caps how often the extra recently-played call fires while idle.
    res.setHeader(
      "Cache-Control",
      nowPlaying.source === "now-playing"
        ? "public, s-maxage=30, stale-while-revalidate=60"
        : "public, s-maxage=300, stale-while-revalidate=600",
    );
    res.status(200).json(nowPlaying);
  } catch (error) {
    const status = error instanceof SpotifyError ? error.status : 500;
    console.error("now-playing failed:", error);

    // Never break the portfolio UI: hand back the "nothing playing" shape
    // alongside an error field the client can ignore.
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({
      ...NOT_PLAYING,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
}
