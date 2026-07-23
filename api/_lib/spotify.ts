const TOKEN_ENDPOINT = "https://accounts.spotify.com/api/token";
const NOW_PLAYING_ENDPOINT =
  "https://api.spotify.com/v1/me/player/currently-playing";
const RECENTLY_PLAYED_ENDPOINT =
  "https://api.spotify.com/v1/me/player/recently-played";

/**
 * Where the returned track came from, so the UI can label it
 * ("Now playing" vs "Last played") without guessing from `isPlaying`.
 */
export type TrackSource = "now-playing" | "recently-played" | "none";

export type NowPlaying = {
  isPlaying: boolean;
  source: TrackSource;
  /** ISO timestamp; only set when `source` is "recently-played". */
  playedAt: string | null;
  title: string;
  artist: string;
  album: string;
  albumImageUrl: string | null;
  progressMs: number;
  durationMs: number;
  songUrl: string | null;
};

export const NOT_PLAYING: NowPlaying = {
  isPlaying: false,
  source: "none",
  playedAt: null,
  title: "",
  artist: "",
  album: "",
  albumImageUrl: null,
  progressMs: 0,
  durationMs: 0,
  songUrl: null,
};

export class SpotifyError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "SpotifyError";
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new SpotifyError(`Missing environment variable: ${name}`, 500);
  }
  return value;
}

/**
 * Exchanges the long-lived refresh token for a short-lived access token.
 * Spotify access tokens last 1h, so we just fetch a fresh one per invocation —
 * serverless instances are not a reliable cache anyway.
 */
async function getAccessToken(): Promise<string> {
  const clientId = requireEnv("SPOTIFY_CLIENT_ID");
  const clientSecret = requireEnv("SPOTIFY_CLIENT_SECRET");
  const refreshToken = requireEnv("SPOTIFY_REFRESH_TOKEN");

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new SpotifyError(
      `Failed to refresh access token (${response.status}): ${detail}`,
      502,
    );
  }

  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new SpotifyError("Token response did not include an access_token", 502);
  }
  return data.access_token;
}

type SpotifyTrack = {
  name?: string;
  duration_ms?: number;
  external_urls?: { spotify?: string };
  artists?: Array<{ name?: string }>;
  album?: {
    name?: string;
    images?: Array<{ url?: string; width?: number; height?: number }>;
  };
};

type SpotifyCurrentlyPlaying = {
  is_playing?: boolean;
  progress_ms?: number | null;
  currently_playing_type?: string;
  item?: SpotifyTrack | null;
};

type SpotifyRecentlyPlayed = {
  items?: Array<{
    track?: SpotifyTrack | null;
    played_at?: string;
  }>;
};

/** Maps the track fields shared by the currently-playing and recently-played payloads. */
function mapTrack(track: SpotifyTrack) {
  const images = track.album?.images ?? [];
  const largestImage = images.reduce<{ url?: string; width?: number } | null>(
    (best, image) =>
      best && (best.width ?? 0) >= (image.width ?? 0) ? best : image,
    null,
  );

  return {
    title: track.name ?? "",
    artist: (track.artists ?? [])
      .map((artist) => artist.name)
      .filter((name): name is string => Boolean(name))
      .join(", "),
    album: track.album?.name ?? "",
    albumImageUrl: largestImage?.url ?? null,
    durationMs: track.duration_ms ?? 0,
    songUrl: track.external_urls?.spotify ?? null,
  };
}

/**
 * Most recent track from the listening history.
 *
 * Returns `null` instead of throwing: this is a fallback for the
 * nothing-is-playing case, so a missing `user-read-recently-played` scope
 * should degrade to the empty shape rather than turn a fine response into an
 * error one.
 */
async function getLastPlayed(accessToken: string): Promise<NowPlaying | null> {
  const url = new URL(RECENTLY_PLAYED_ENDPOINT);
  url.searchParams.set("limit", "1");

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    console.error(
      `Spotify recently-played request failed (${response.status}): ${await response.text()}`,
    );
    return null;
  }

  const body = (await response.json()) as SpotifyRecentlyPlayed;
  const entry = body.items?.[0];
  if (!entry?.track) {
    return null;
  }

  return {
    ...NOT_PLAYING,
    source: "recently-played",
    playedAt: entry.played_at ?? null,
    // `progressMs` is meaningless for a finished track — leave it at 0.
    ...mapTrack(entry.track),
  };
}

export async function getNowPlaying(): Promise<NowPlaying> {
  const accessToken = await getAccessToken();

  const response = await fetch(NOW_PLAYING_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  // 204 = nothing playing; 404 = no active device.
  if (response.status === 204 || response.status === 404) {
    return (await getLastPlayed(accessToken)) ?? NOT_PLAYING;
  }

  if (!response.ok) {
    const detail = await response.text();
    throw new SpotifyError(
      `Spotify currently-playing request failed (${response.status}): ${detail}`,
      502,
    );
  }

  const body = (await response.json()) as SpotifyCurrentlyPlaying;
  const item = body.item;
  const isPlaying = body.is_playing ?? false;

  // Podcasts/episodes come back without a track `item` shape we can map, and a
  // paused player is treated the same as nothing playing.
  if (!item || !isPlaying) {
    return (await getLastPlayed(accessToken)) ?? NOT_PLAYING;
  }

  return {
    isPlaying: true,
    source: "now-playing",
    playedAt: null,
    progressMs: body.progress_ms ?? 0,
    ...mapTrack(item),
  };
}
