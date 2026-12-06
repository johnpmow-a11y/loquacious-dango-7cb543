# All Ads Manager — Drama Video Converter

This is a standalone Fly.io service for converting browser-rendered WebM episodes into broadly compatible H.264/yuv420p MP4 files. It is isolated under `services/drama-video-converter/` and does not replace the Netlify-hosted All Ads Manager application.

## Deploy this directory only

From this directory, use Fly CLI: `fly launch --no-deploy --copy-config` if creating the app for the first time, then `fly deploy`. The configured app slug is `aam-drama-converter-20261206`; if Fly reports that the name is unavailable, choose another unique slug and update `fly.toml` before launch. The service is in Johannesburg (`jnb`).

## Required Fly secrets

Set these with `fly secrets set` (never commit values):

- `SUPABASE_URL` — HTTPS URL of the existing All Ads Manager Supabase project.
- `SUPABASE_SERVICE_ROLE_KEY` — existing server-only Supabase service-role/secret key.
- `DRAMA_VIDEO_CONVERTER_SECRET` — random secret of at least 32 bytes.

The Netlify site must also have `DRAMA_VIDEO_CONVERTER_URL=https://<your-app>.fly.dev` and the exact same `DRAMA_VIDEO_CONVERTER_SECRET`. Keep these server-side; do not use `NEXT_PUBLIC_`.

## Endpoints

- `GET /_healthz` — health check.
- `POST /internal/drama-video-convert` — requires the short-lived HMAC-SHA256 bearer ticket created by the authenticated Netlify `drama-episodes` function.

The converter accepts only the expected private staging path, tickets expiring within six minutes, source clips up to 180 seconds / 150 MB / 1920 pixels, and only stores output after ffprobe verifies H.264/yuv420p with AAC when audio is present. A successful conversion stores the MP4 in the existing private `aam-social-media` bucket under `admin/episodes/` and deletes the staging WebM.

No Supabase project, schema migration, or Netlify deployment is performed by adding these files. This branch only prepares the service source; it is not a live Fly deployment.
