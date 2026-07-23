# spotify-now-playing-api

A tiny Vercel serverless API that returns what you're currently listening to on
Spotify, shaped for direct consumption by a portfolio site.

## Endpoint

```
GET /api/now-playing     (also served at /)
```

Response `200`:

```json
{
  "isPlaying": true,
  "title": "Weird Fishes / Arpeggi",
  "artist": "Radiohead",
  "album": "In Rainbows",
  "albumImageUrl": "https://i.scdn.co/image/...",
  "progressMs": 84231,
  "durationMs": 318493,
  "songUrl": "https://open.spotify.com/track/..."
}
```

When nothing is playing (Spotify returns `204`/`404`), the same shape comes back
with `isPlaying: false` and empty values. On failure the response carries an
extra `error` string plus the same empty shape, so the UI never has to handle a
missing field.

Successful responses are cached at the edge for 30s
(`s-maxage=30, stale-while-revalidate=60`) to stay well inside Spotify's rate
limits.

## Environment variables

| Variable                 | Required | Notes                                                              |
| ------------------------ | -------- | ------------------------------------------------------------------ |
| `SPOTIFY_CLIENT_ID`      | yes      | From the Spotify developer dashboard                               |
| `SPOTIFY_CLIENT_SECRET`  | yes      | From the Spotify developer dashboard                               |
| `SPOTIFY_REFRESH_TOKEN`  | yes      | Must be scoped with `user-read-currently-playing`                  |
| `ALLOWED_ORIGINS`        | no       | Comma-separated origins for CORS. Unset means `*`.                 |

The refresh token needs the `user-read-currently-playing` scope (adding
`user-read-playback-state` also works). If yours was generated without it,
Spotify returns `403` and the API will surface that in the `error` field.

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
