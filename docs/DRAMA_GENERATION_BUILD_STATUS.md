# Drama generation build status

## Implemented in source

- The admin studio creates private episode and scene records in the existing Supabase project. Database migrations for the scene queue, lease-based claims, dialogue payloads, production marking, and pause/resume controls are included in this branch.
- The Python generation worker claims scene jobs through the service-role-only database RPC, maintains a renewable lease, submits the saved ComfyUI API workflow to the configured GPU host, and records failures rather than silently marking scenes complete.
- The bundled Wan 2.1 1.3B workflow is the self-hosted starter path. It produces silent video; the worker adds locally synthesized Kokoro dialogue/audio before accepting a scene. The GPU installer now installs and verifies the separate Kokoro environment and configures `DRAMA_TTS_PYTHON` automatically when the worker is started.
- Generated scene media is validated for video/audio streams, normalized to H.264/yuv420p + AAC, fully decoded, and stored in private Supabase Storage by default. Optional Cloudflare R2 support is implemented for staged uploads, generated scenes, assembled episodes, signed playback, social-feed media, usage listing, and guarded deletion.
- The episode converter is a separate lightweight Node/FFmpeg service. Its Docker image installs its Node runtime dependencies, starts the HTTP converter, and does not attempt to run the GPU worker. The GPU worker runs on the separately controlled GPU host.
- Converter requests use short-lived HMAC-signed tickets, enforce source-path and file-size limits, require audio and video, fully decode the converted MP4, and use a single-job lock. The internal converter endpoint has no permissive browser CORS access.
- Original staged uploads are preserved. Scene generation and conversion do not publish episodes. Episode approval, full playback review, and publication remain separate steps.

## Not yet activated or verified

- No real drama scene or complete episode has been generated, uploaded, assembled, or playback-verified in this work session.
- The self-hosted GPU host, NVIDIA/CUDA runtime, ComfyUI server, Wan model files, and actual API-workflow render have not been activated or tested on the owner's GPU.
- Live Supabase verification on 2026-12-08 confirms all 17 Movie Studio migrations are applied through `20261208111658_aam_drama_episode_playback_attestation`.
- R2 support is source-complete but not live-tested. It still requires a bucket, S3 Access Key ID, S3 Secret Access Key, matching server-side environment variables on every R2 reader/writer, and bucket CORS for browser uploads. The Cloudflare account API token is not a substitute for the S3 credential pair.
- Netlify and Render deployment state was not independently inspected during the 2026-12-08 audit. This source update does not deploy either service.
- A successful Docker build or synthetic MP4 test does not prove that the remote GPU can render a real scene. Real render compatibility, speech quality, lip synchronization, assembly, and target-device playback still require verification.
- Human review remains required before any episode is approved or published.

## Compute and storage boundaries

- Render runs the lightweight converter and queue-facing HTTP service; it is not the AI video-generation GPU.
- Video inference requires an owner-controlled GPU host with a compatible NVIDIA/CUDA stack, ComfyUI, model weights, and a tested API-format workflow.
- The GPU installer enforces a 12 GiB VRAM and 100 GiB free-disk preflight target for the current starter configuration. Passing the preflight is not a guarantee of successful inference.
- Supabase remains the default private storage. R2 is optional and must not be selected until its credentials, CORS, upload/download, signed playback, range playback, and deletion have been tested with disposable media.
- Free GPU availability is limited and provider-dependent. Do not start a paid machine or authorize billing just to continue this project.

## Security and release requirements

- Never place Supabase service-role credentials, R2 S3 secrets, or converter HMAC secrets in client-side code, public GitHub files, notebook output, or browser storage.
- Keep ComfyUI private; expose only the authenticated application workflows.
- Do not mark an episode ready or published solely because a worker produced a file.
- Require complete playback and audio review on the target iPhone browser before calling a scene or episode complete.
- The owner performs deployment and runtime credential configuration; this branch contains source changes only.


## All Ads Manager integration audit — 2026-12-08

The Movie Studio is part of the existing authenticated All Ads Manager Admin Dashboard. It is not a separate customer-facing Studio. The admin workflow includes prompt-first project/episode creation, AI screenplay generation, continuity-safe revisions, character reference images, opening-frame review, scene queue controls, worker status, measured render-capacity reporting, episode review/approval, social-feed publishing, private delivery through the existing customer Chat, and customer review tracking.

The live project audit used the existing Supabase project `ftwhcqrtmfxdzokmudvu` and confirmed:

- Project status: `ACTIVE_HEALTHY`.
- All 17 core Movie Studio migrations are applied, including project/episode linkage, scene audio layers, chat delivery and playback attestation. The later AI Studio job-registry, AI Studio provider-secrets, and queue-count/permissions migrations have also been applied and verified.
- The `aam-social-media` Storage bucket exists and is private.
- The engine control row exists and is not paused.
- Current live row counts: 0 movie projects, 0 episodes, 0 scene jobs, 0 worker heartbeats, 0 opening frames and 0 customer episode deliveries.

The zero counts mean the production database has not yet recorded a Movie Studio run. The Kaggle notebook intentionally defaults to preflight-only: `ENABLE_GPU_SETUP_AND_SMOKE_TESTS = False` and `ENABLE_DRAMA_QUEUE_WORKER = False`. It must not be treated as a running GPU worker until an owner-authorized notebook session completes the smoke tests and publishes a live heartbeat.

The Render configuration describes the lightweight FFmpeg/conversion service only. It is not the AI video-generation GPU. The actual Wan/ComfyUI inference worker runs separately on an owner-controlled or explicitly opted-in temporary GPU host.

The admin capacity panel is data-driven and reports measured 10-second render capacity only after successful jobs exist. At this audit there are no successful jobs, so capacity is correctly reported as unmeasured. The current Admin Movie Studio UI uses status/stat cards; no separate chart-rendering library or chart component was found in the inspected app files.

This audit does not claim that a real scene, full episode, dialogue mix, lip-sync result, final MP4, or iPhone playback has been generated and verified.


The Admin Movie Studio now also includes a project-scoped release-plan editor and calendar preview. It saves the first release date, initial batch size, daily batch size and optional final episode number in the existing movie project's `project_data`. The end episode remains blank unless the owner sets it. This is a preview/control foundation only; it does not automatically create drafts, generate scenes, or run a daily scheduler.


## Photo Editor integration clarification — 2026-12-08

The customer-facing Photo Editor is not the same as the customer Movie brief workspace. The Movie brief is saved locally and does not create a movie-generation job. The Photo Editor does have an existing paid fulfilment path:

1. The customer photo is compressed in the browser and uploaded to the private `ads-manager-private` bucket through `consignment-photo-upload.mjs`.
2. The app creates an `AI Photo Editor` service-payment order containing the private photo path, edit instruction and preservation requirements.
3. After Paystack confirms the order as paid, an administrator can start one Genflo task from Photo & Video Editing Orders.
4. `media-edit-orders.mjs` decrypts the saved Genflo key, submits the `qwen-0925-image` edit request, records the provider task in `aam_ai_studio_jobs`, and polls the provider status.
5. The administrator reviews the output and uploads the result to private storage, which then appears in the customer's History.

This path is implemented in source, but no live paid order, Genflo task, generated result, or customer delivery was present in the live database during the latest inspection. The Genflo provider key was absent from the encrypted Studio settings and legacy provider-key table. Netlify environment values were not independently readable in this inspection, so an environment-stored key is not ruled out. The Fal key slot is stored separately but is not consumed by this Photo Editor path.

The latest code correction also preserves the customer's pending photo request if the service price is not configured or the private upload fails. After a successful upload, the private storage path is retained for a retry so the same photo is not uploaded again.


## OpenAI key management — 8 December 2026

The Admin AI Studio Provider Keys panel now includes an OpenAI slot for the Movie Studio screenplay endpoint. Keys are verified with the non-generative OpenAI models-list endpoint, encrypted server-side using the existing AES-256-GCM Studio secret store, and displayed only as a configured state plus the last four characters. The screenplay endpoint prefers the encrypted OpenAI key and retains `OPENAI_API_KEY` as a backward-compatible server-environment fallback. No screenplay-generation request was made during this change.

Migration `20261208170000_aam_ai_studio_openai_provider.sql` extends the provider allow-list to include `openai`; it was applied and verified in the existing Supabase project. The encrypted provider table remains empty until an administrator saves a key. Existing environment-based deployments continue to work.


## Long-running screenplay generation — 8 December 2026

The 111-scene screenplay request is now queued through the existing `aam_ai_studio_jobs` registry instead of holding the browser on a synchronous Netlify request. The short start endpoint creates a private job row; the Netlify background function claims it once and runs the existing validated screenplay handler; the status endpoint returns the result to the Admin Dashboard. The browser polls the job and keeps the job ID in local storage while waiting. The primary OpenAI request is bounded to eight minutes, the single structural repair pass to four minutes, the browser polls for up to thirteen minutes, and the status endpoint marks a worker that has exceeded the fifteen-minute background limit as failed after a sixteen-minute safety window. The job monitor omits the stored request body and full screenplay result to avoid sending large private payloads to the dashboard list response.

This change addresses Netlify's documented 60-second synchronous function limit by using its background execution mode (up to 15 minutes). The underlying screenplay handler still has bounded OpenAI request timeouts and one structural repair pass. No OpenAI screenplay request was run during this code change; the new flow is covered by Node tests for job creation, private payload handling, status retrieval, and duplicate-worker protection.
