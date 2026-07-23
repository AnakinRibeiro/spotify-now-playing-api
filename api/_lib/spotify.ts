const TOKEN_ENDPOINT = "https://accounts.spotify.com/api/token";
const NOW_PLAYING_ENDPOINT =
  "https://api.spotify.com/v1/me/player/currently-playing";

export type NowPlaying = {
  isPlaying: boolean;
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

type SpotifyCurrentlyPlaying = {
  is_playing?: boolean;
  progress_ms?: number | null;
  currently_playing_type?: string;
  item?: {
    name?: string;
    duration_ms?: number;
    external_urls?: { spotify?: string };
    artists?: Array<{ name?: string }>;
    album?: {
      name?: string;
      images?: Array<{ url?: string; width?: number; height?: number }>;
    };
  } | null;
};

export async function getNowPlaying(): Promise<NowPlaying> {
  const accessToken = await getAccessToken();

  const response = await fetch(NOW_PLAYING_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  // 204 = nothing playing; 404 = no active device.
  if (response.status === 204 || response.status === 404) {
    return NOT_PLAYING;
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

  // Podcasts/episodes come back without a track `item` shape we can map.
  if (!item) {
    return { ...NOT_PLAYING, isPlaying: body.is_playing ?? false };
  }

  const images = item.album?.images ?? [];
  const largestImage = images.reduce<{ url?: string; width?: number } | null>(
    (best, image) =>
      best && (best.width ?? 0) >= (image.width ?? 0) ? best : image,
    null,
  );

  return {
    isPlaying: body.is_playing ?? false,
    title: item.name ?? "",
    artist: (item.artists ?? [])
      .map((artist) => artist.name)
      .filter((name): name is string => Boolean(name))
      .join(", "),
    album: item.album?.name ?? "",
    albumImageUrl: largestImage?.url ?? null,
    progressMs: body.progress_ms ?? 0,
    durationMs: item.duration_ms ?? 0,
    songUrl: item.external_urls?.spotify ?? null,
  };
}
