# All Ads Manager — Drama Video Converter

The converter is a standalone Docker web service for turning uploaded MP4, MOV, WebM or M4V episodes into broadly compatible H.264/yuv420p MP4 files. It works with the existing All Ads Manager Supabase project and Episode Library table; it does not create a second project. Supabase remains the default storage. Cloudflare R2 is supported when `DRAMA_STORAGE_PROVIDER=r2` and the required server-side S3 credentials are configured.

## Free hosting configuration (Render)

The repository root contains `render.yaml`, which defines a Render **Free** Docker web service:

- Service name: `aam-drama-video-converter`
- Region: Singapore
- Docker build context: repository root (`dockerContext: .` in `render.yaml`), so the image can copy both converter and drama-generator worker files.
- Health check: `/_healthz`
- The service uses the existing `Dockerfile` and runs FFmpeg/FFprobe.
- Render Free services sleep after inactivity, can restart, have limited resources, and are intended for testing/hobby use rather than production. The first request after sleep can be delayed. Video conversion may fail for demanding or unusually large files under the free 512 MB memory limit.

To create it, open the Render dashboard, choose **New → Blueprint**, connect this repository, and select the `add-drama-video-converter` branch containing `render.yaml`. Render will ask for the two secret values below. Choose the **Free** plan if the dashboard asks you to confirm the plan. Do not upgrade or add a paid instance.

Set these Render secrets (never commit values):

- `SUPABASE_SERVICE_ROLE_KEY` — the existing server-only Supabase service-role/secret key for the All Ads Manager project.
- `DRAMA_VIDEO_CONVERTER_SECRET` — the same random secret used in Netlify; at least 32 bytes.

`SUPABASE_URL` is already set in the Blueprint to the existing project URL. Do not create another Supabase project.

After Render finishes creating the service, copy its public `onrender.com` URL. In the Netlify site environment variables, set:

- `DRAMA_VIDEO_CONVERTER_URL` — the Render service URL, without a trailing slash.
- `DRAMA_VIDEO_CONVERTER_SECRET` — exactly the same value configured in Render.

Keep both values server-side; never use `NEXT_PUBLIC_`. The existing Netlify functions already read `DRAMA_VIDEO_CONVERTER_URL` and `DRAMA_VIDEO_CONVERTER_SECRET`, so no provider-specific code change is required.

## Netlify integration

- `netlify/functions/drama-episodes.mjs` is the authenticated episode-management API.
- `netlify/functions/drama-episodes-background.mjs` performs long conversions asynchronously using Netlify Background Functions; the admin screen polls the episode row for completion.
- The administrator dashboard includes **Drama Video Converter & Episode Library** controls in `public/index.html`.
- The API validates the existing `admin_sessions` token before allowing episode creation, signed upload, conversion, playback links or publishing.
- Episode metadata is stored in the existing `public.aam_drama_episodes` table.
- Converted MP4 files are stored in the existing private `aam-social-media` Supabase bucket under `admin/episodes/` by default, or in the configured private R2 bucket under the same object prefix when R2 is enabled.
- Publishing creates an admin video post in `aam_social_posts` and links it back to the episode. Signed playback URLs are generated for the private media.

## Endpoints and media limits

- `GET /_healthz` — health check.
- `POST /internal/drama-video-convert` — requires the short-lived HMAC-SHA256 bearer ticket created by the authenticated Netlify function.

The converter accepts only signed tickets for the expected private staging path, expiring within six minutes. The conversion is launched by a Netlify Background Function (up to 15 minutes), so the browser does not have to keep a long synchronous request open. Input videos are limited to 180 seconds, 100 MB and 1920 pixels in either dimension. It preserves an available audio track, converts video to H.264/yuv420p and audio to AAC, then verifies the output with ffprobe before storing it. The output MP4 is limited to 100 MB. The original staging upload is deliberately retained as a recoverable source copy; cleanup is a separate, explicit retention task.

## Deployment status

The GitHub branch contains the Netlify API, administrator controls, converter Dockerfile, Render Blueprint, and optional Python generation worker. The Render service is **not deployed yet**; it must be created from the Render dashboard and its secrets supplied there. R2 is not live until its bucket, S3 credentials, runtime secrets, and CORS are configured and tested. The user's Netlify deployment remains separate and is not performed by this repository change.
