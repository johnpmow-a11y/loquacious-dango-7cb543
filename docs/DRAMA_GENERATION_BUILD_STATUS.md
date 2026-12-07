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
- The Supabase queue migrations are present in this repository. Their current applied state in the owner's Supabase project has not been re-verified in this work session.
- R2 support is source-complete but not live-tested. It still requires a bucket, S3 Access Key ID, S3 Secret Access Key, matching server-side environment variables on every R2 reader/writer, and bucket CORS for browser uploads. The Cloudflare account API token is not a substitute for the S3 credential pair.
- The Netlify functions and converter have not been deployed. No deployment is performed by these source changes.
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
