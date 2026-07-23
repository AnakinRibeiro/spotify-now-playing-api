# spotify-now-playing-api

A tiny Vercel serverless API that returns what you're currently listening to on
Spotify — falling back to your last played track when nothing is on — shaped for
direct consumption by a portfolio site.

## Endpoint

```
GET /api/now-playing     (also served at /)
```

Response `200`:

```json
{
  "isPlaying": true,
  "source": "now-playing",
  "playedAt": null,
  "title": "Weird Fishes / Arpeggi",
  "artist": "Radiohead",
  "album": "In Rainbows",
  "albumImageUrl": "https://i.scdn.co/image/...",
  "progressMs": 84231,
  "durationMs": 318493,
  "songUrl": "https://open.spotify.com/track/..."
}
```

`source` tells the UI what it got, so it can label the track without inferring
from `isPlaying`:

| `source`           | Meaning                                                     |
| ------------------ | ----------------------------------------------------------- |
| `now-playing`      | A track is playing right now. `playedAt` is `null`.          |
| `recently-played`  | Nothing is playing; this is the last track from history. `isPlaying` is `false`, `progressMs` is `0`, and `playedAt` is the ISO time it was played. |
| `none`             | Nothing playing and no usable history. All fields empty.     |

Nothing playing means Spotify returned `204`/`404`, the player is paused, or the
current item isn't a track (a podcast episode). In each of those cases the API
makes a second call to `/v1/me/player/recently-played?limit=1` using the same
access token. If that call fails — most likely a missing scope — the response
falls back to `source: "none"` rather than erroring.

On failure the response carries an extra `error` string plus the empty shape, so
the UI never has to handle a missing field.

Successful responses are cached at the edge: 30s while a track is playing
(`s-maxage=30, stale-while-revalidate=60`), 300s otherwise
(`s-maxage=300, stale-while-revalidate=600`) since a last-played result is
stable for much longer.

## Environment variables

| Variable                 | Required | Notes                                                              |
| ------------------------ | -------- | ------------------------------------------------------------------ |
| `SPOTIFY_CLIENT_ID`      | yes      | From the Spotify developer dashboard                               |
| `SPOTIFY_CLIENT_SECRET`  | yes      | From the Spotify developer dashboard                               |
| `SPOTIFY_REFRESH_TOKEN`  | yes      | Scoped with `user-read-currently-playing user-read-recently-played` |
| `ALLOWED_ORIGINS`        | no       | Comma-separated origins for CORS. Unset means `*`.                 |

The refresh token needs two scopes:

- `user-read-currently-playing` — the live track (`user-read-playback-state`
  also works). Missing it makes Spotify return `403`, surfaced in the `error`
  field.
- `user-read-recently-played` — the last-played fallback. Missing it is not
  fatal: the fallback is skipped and you get `source: "none"` whenever nothing
  is playing.

Scopes are baked into the refresh token at authorization time, so **if your
token predates this feature you must re-run the OAuth flow** with both scopes to
get the fallback working.

## Local development

```bash
npm install
cp .env.example .env.local   # fill in your three secrets
npx vercel dev               # http://localhost:3000/api/now-playing
```

## Deploy

```bash
npx vercel link
npx vercel env add SPOTIFY_CLIENT_ID       # repeat for SECRET / REFRESH_TOKEN / ALLOWED_ORIGINS
npx vercel --prod
```

Set each env var for the Production, Preview, and Development environments when
prompted (or run the command once per environment).

## Using it from the portfolio

```tsx
"use client";

import { useEffect, useState } from "react";

type NowPlaying = {
  isPlaying: boolean;
  source: "now-playing" | "recently-played" | "none";
  playedAt: string | null;
  title: string;
  artist: string;
  album: string;
  albumImageUrl: string | null;
  progressMs: number;
  durationMs: number;
  songUrl: string | null;
};

export function useNowPlaying(pollMs = 30_000) {
  const [track, setTrack] = useState<NowPlaying | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    const load = async () => {
      try {
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_SPOTIFY_API_URL}/api/now-playing`,
          { signal: controller.signal },
        );
        setTrack(await res.json());
      } catch {
        /* keep the last known track on a transient failure */
      }
    };

    load();
    const id = setInterval(load, pollMs);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [pollMs]);

  return track;
}
```

Set `NEXT_PUBLIC_SPOTIFY_API_URL` on the portfolio to this project's deployment
URL, and add that portfolio origin to `ALLOWED_ORIGINS` here.
