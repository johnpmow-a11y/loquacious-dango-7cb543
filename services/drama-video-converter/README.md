# All Ads Manager — Drama Video Converter

The converter is a standalone Fly.io service for turning uploaded MP4, MOV or WebM episodes into broadly compatible H.264/yuv420p MP4 files. It works with the existing All Ads Manager Supabase project and the existing private Episode Library table; it does not create a second project.

## Netlify integration

- `netlify/functions/drama-episodes.mjs` is the authenticated episode-management API.\n- `netlify/functions/drama-episodes-background.mjs` performs long conversions asynchronously using Netlify Background Functions; the admin screen polls the episode row for completion.
- The administrator dashboard includes **Drama Video Converter & Episode Library** controls in `public/index.html`.
- The API validates the existing `admin_sessions` token before allowing episode creation, signed upload, conversion, playback links or publishing.
- Episode metadata is stored in the existing `public.aam_drama_episodes` table.
- Converted MP4 files are stored in the existing private `aam-social-media` bucket under `admin/episodes/`.
- Publishing creates an admin video post in `aam_social_posts` and links it back to the episode. Signed playback URLs are generated for the private media.

## Converter service setup

Deploy this directory only when ready. From this directory, use Fly CLI: `fly launch --no-deploy --copy-config` if creating the app for the first time, then `fly deploy`. The configured app slug is `aam-drama-converter-20261206`; if Fly reports that the name is unavailable, choose another unique slug and update `fly.toml` before launch. The service is configured for Johannesburg (`jnb`).

Set these Fly secrets (never commit values):

- `SUPABASE_URL` — HTTPS URL of the existing All Ads Manager Supabase project.
- `SUPABASE_SERVICE_ROLE_KEY` — existing server-only Supabase service-role/secret key.
- `DRAMA_VIDEO_CONVERTER_SECRET` — random secret of at least 32 bytes.

The Netlify site must also have `DRAMA_VIDEO_CONVERTER_URL=https://<your-app>.fly.dev` and the exact same `DRAMA_VIDEO_CONVERTER_SECRET`. Keep both values server-side; never use `NEXT_PUBLIC_`.

## Endpoints and media limits

- `GET /_healthz` — health check.
- `POST /internal/drama-video-convert` — requires the short-lived HMAC-SHA256 bearer ticket created by the authenticated Netlify function.

The converter accepts only signed tickets for the expected private staging path, expiring within six minutes. The conversion is launched by a Netlify Background Function (up to 15 minutes), so the browser does not have to keep a long synchronous request open. Input videos are limited to 180 seconds, 100 MB and 1920 pixels in either dimension. It preserves an available audio track, converts video to H.264/yuv420p and audio to AAC, then verifies the output with ffprobe before storing it. The output MP4 is limited to 100 MB. The original staging upload is deleted after successful conversion.

## Current deployment status

The repository now contains the Netlify API and administrator controls, and the existing Supabase episode table and private media bucket have been verified. The Fly converter is source code only until it is deployed and its three secrets are configured. Netlify deployment is also still the user's choice; no deployment is performed by these changes.
