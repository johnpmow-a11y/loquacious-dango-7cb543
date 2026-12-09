# All Ads Manager — Drama Video Converter

The converter is a standalone Docker web service for validating an uploaded ten-minute source video, encoding a compatible H.264/yuv420p MP4 master, then packaging it as private HLS transport-stream segments and a VOD playlist. Supabase remains the default storage; this segmented output keeps every individual object below the current Supabase Free 50 MB per-file ceiling without pretending the full MP4 fits. Cloudflare R2 remains optional when `DRAMA_STORAGE_PROVIDER=r2` and the required server-side S3 credentials are configured.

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
- HLS segments (`video/mp2t`) and the playlist (`application/vnd.apple.mpegurl`) are stored in the existing private `aam-social-media` Supabase bucket under `admin/episodes/<media-id>/` by default, or in the configured private R2 bucket under the same object prefix when R2 is enabled. The dashboard and ChatGPT bridge rewrite playlists with individually signed segment URLs. A full MP4 is not stored in Supabase; when a user requests a download, the converter temporarily remuxes the private HLS segments into an MP4 and streams it directly to the browser. The temporary download does not create another Supabase Storage object.
- Publishing creates an admin video post in `aam_social_posts` and links it back to the episode. Signed playback URLs are generated for the private media.

## Endpoints and media limits

- `GET /_healthz` — health check.
- `POST /internal/drama-video-convert` — requires the short-lived HMAC-SHA256 bearer ticket created by the authenticated Netlify function.
- `GET /internal/drama-video-download?ticket=...` — verifies a short-lived HMAC ticket, downloads private HLS segments, remuxes a temporary 600-second MP4, validates it, and streams it as an attachment without storing the MP4 in Supabase.

The converter accepts only signed tickets for the expected private staging path, expiring within six minutes. The conversion is launched by a Netlify Background Function (up to 15 minutes), so the browser does not have to keep a long synchronous request open. Source uploads are limited to 50 MB on the current Supabase Free plan and must already be exactly 600 seconds (10 minutes); shorter and longer files are rejected. Source dimensions are limited to 1920 pixels in either dimension. The converter requires an audio track, encodes H.264/yuv420p video and AAC audio, verifies the full MP4 decode, and checks the exact 600-second output before segmenting it. Each HLS segment is independently checked against the 50 MB per-object ceiling, the complete HLS package and temporary MP4 download are capped at 500 MiB, and playlist segment durations must total 600 seconds. The original staging upload is deliberately retained as a recoverable source copy; cleanup is a separate, explicit retention task. HLS solves the per-object upload limit, not the 1 GB total Free storage quota or monthly bandwidth allowance. Supabase must also allow `video/mp2t`, `application/vnd.apple.mpegurl`, and `text/vtt` in the private bucket's MIME allow-list; the matching SQL migration is included in this branch and must be applied before HLS uploads can succeed.

## Deployment status

The existing Render service is already created at `https://aam-drama-video-converter.onrender.com` and its public health endpoint responds successfully. Do **not** create a second service. The latest repository branch now includes the Render Blueprint and a health endpoint that reads the remote GPU worker heartbeat from the existing Supabase table. The currently observed live endpoint still reports that no generation worker is responding and ComfyUI is not configured, so a healthy converter web process must not be mistaken for a working GPU renderer. The existing service must be synced/deployed from the `add-drama-video-converter` branch before the new heartbeat reporting is live; no deployment is performed by this repository change. Keep the existing Free plan and do not upgrade. R2 is not live until its bucket, S3 credentials, runtime secrets, and CORS are configured and tested. The user's Netlify deployment remains separate.
