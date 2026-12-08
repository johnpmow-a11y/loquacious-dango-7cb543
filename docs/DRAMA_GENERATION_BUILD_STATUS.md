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
- All 17 Movie Studio migrations are applied, including project/episode linkage, scene audio layers, chat delivery and playback attestation.
- The `aam-social-media` Storage bucket exists and is private.
- The engine control row exists and is not paused.
- Current live row counts: 0 movie projects, 0 episodes, 0 scene jobs, 0 worker heartbeats, 0 opening frames and 0 customer episode deliveries.

The zero counts mean the production database has not yet recorded a Movie Studio run. The Kaggle notebook intentionally defaults to preflight-only: `ENABLE_GPU_SETUP_AND_SMOKE_TESTS = False` and `ENABLE_DRAMA_QUEUE_WORKER = False`. It must not be treated as a running GPU worker until an owner-authorized notebook session completes the smoke tests and publishes a live heartbeat.

The Render configuration describes the lightweight FFmpeg/conversion service only. It is not the AI video-generation GPU. The actual Wan/ComfyUI inference worker runs separately on an owner-controlled or explicitly opted-in temporary GPU host.

The admin capacity panel is data-driven and reports measured 10-second render capacity only after successful jobs exist. At this audit there are no successful jobs, so capacity is correctly reported as unmeasured. The current Admin Movie Studio UI uses status/stat cards; no separate chart-rendering library or chart component was found in the inspected app files.

This audit does not claim that a real scene, full episode, dialogue mix, lip-sync result, final MP4, or iPhone playback has been generated and verified.


The Admin Movie Studio now also includes a project-scoped release-plan editor and calendar preview. It saves the first release date, initial batch size, daily batch size and optional final episode number in the existing movie project's `project_data`. The end episode remains blank unless the owner sets it. This is a preview/control foundation only; it does not automatically create drafts, generate scenes, or run a daily scheduler.
