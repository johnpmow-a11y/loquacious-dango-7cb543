# Drama generation build status

## Implemented in source

- Existing Node service still handles authenticated episode MP4 conversion and private storage.
- Added a durable Supabase scene-generation queue with atomic SKIP LOCKED claims, leases, retries, and service-role-only access.
- Added a Python worker that claims jobs, calls the selected video provider, validates both audio and video, normalizes to H.264/yuv420p + AAC, fully decodes the result, and uploads accepted scene clips to private Supabase Storage by default, or Cloudflare R2 when `DRAMA_STORAGE_PROVIDER=r2` and the complete server-side S3 credentials are configured.
- Added Cloudflare R2 storage support for generated scenes, staged episode uploads, assembled episodes, signed playback, social-feed media, storage usage listing, and guarded deletion. Existing Supabase media remains readable; Supabase stays the default unless R2 is explicitly configured.\n- R2 account/endpoint validation is enforced in the Node, Python, converter, and Netlify paths. The Cloudflare account API token is not treated as an S3 access-key pair.\n- Original uploads remain untouched. Scene jobs never publish episodes.
- Added the public Lightricks LTX-2.5 ZeroGPU provider for a tiny text-to-video-with-audio proof clip. This route performs inference on the public Hugging Face GPU Space; the Render worker itself needs CPU/FFmpeg, not a local GPU.
- Updated the Render Docker build to include the Python worker and its dependencies alongside the Node converter. It starts the worker loop and HTTP service in the same container.
- Updated the Render Blueprint to use repository-root Docker build context, so the Docker image can copy both the converter and generator folders.
- Updated the Netlify generation queue endpoint to ping the Render health endpoint after enqueue/retry, waking a sleeping free service. A cold-start timeout does not remove the durable queued job; the worker claims it after boot.
- The worker still supports the original ComfyUI API workflow route when a separate GPU host is available.

## Not yet activated or verified

- The generation queue and secure claim function migrations have previously been applied to the existing Supabase project and verified: RLS enabled, service-role table access granted, service-role claim permission granted, anonymous claim permission denied. The last recorded queue count was zero jobs.\n- R2 support is source-complete but not live-tested. The R2 bucket, S3 Access Key ID, S3 Secret Access Key, server-side environment variables for Netlify/converter/worker, and bucket CORS still need configuration. The Cloudflare account API token previously supplied is not a substitute for the S3 credentials.
- The latest Render Docker image and worker-start changes are committed but have NOT been deployed. The live Render service therefore cannot yet be assumed to run the worker.
- The public LTX-2.5 route has not yet been executed end-to-end from this project. It depends on the public Space remaining available, anonymous quota, Gradio API compatibility, and a running worker.
- No real drama scene has been generated, uploaded, or playback-verified by this worker.
- The public fallback is limited to a very short test clip. It cannot produce a ten-minute episode or continuous production within anonymous daily quota.
- The worker's media validation checks that an audio stream exists; it does not verify intelligible speech or lip synchronization. Human playback review remains required.
- A ten-minute episode render has not been completed.
- Earlier GitHub Actions runs verified Python compilation, worker unit tests, Netlify function syntax, and synthetic MP4 generation/full decode. Those checks do not count as generated drama footage.

## Free compute reality

- The official public LTX-2.5 Space uses shared ZeroGPU compute. Anonymous daily quota is very small; the xlarge request may consume approximately the entire anonymous allowance in one minimum-length clip. This is suitable only for a proof-of-generation clip.
- A reliable multi-scene production requires more free GPU allowance or a compatible self-hosted GPU. No free provider guarantees continuous or unlimited compute.
- The current assistant execution environment has no NVIDIA GPU and cannot run ComfyUI locally. It can inspect and change source code but cannot itself host the model.

## Safety and playback requirements

- Never put Supabase service-role credentials in client-side code, public GitHub files, notebook output, or browser storage.
- Do not mark an episode ready or published solely because a worker produced a file.
- Require full playback and audio review on the target iPhone browser before calling any scene or episode complete.
- No deployment is performed by these source changes.
