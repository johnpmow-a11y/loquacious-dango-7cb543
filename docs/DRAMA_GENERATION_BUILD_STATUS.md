# Drama generation build status

## Implemented in source

- Existing converter remains responsible for MP4 normalization, H.264/AAC encoding and storage.
- Added a separate durable AI scene-generation queue migration.
- Added an atomic `SKIP LOCKED` claim function with worker leases and retry recovery.
- Added a ComfyUI GPU worker that polls the queue, submits stored workflows, renews leases, downloads video, checks for both video and audio streams, and uploads scene clips to the existing private storage bucket.
- Original uploads remain untouched. Scene jobs never publish episodes.

## Not yet activated or verified

- The generation queue and secure claim function migrations have been applied to the existing Supabase project and verified: RLS enabled, service-role table access granted, service-role claim permission granted, anonymous claim permission denied; queue currently contains zero jobs.
- No GPU worker is running. The worker process is committed but requires a running ComfyUI instance on a GPU host.
- No ComfyUI model/workflow has been installed or configured. The admin queue endpoint is committed; it accepts a ComfyUI API-format workflow for each scene. The public LTX-2.5 examples are UI-format graphs, not drop-in API prompts; a tested conversion/packaging step is still required before they can be submitted to this worker.
- No scene has been generated, uploaded, or playback-verified by this worker.
- The worker's media validation checks that an audio stream exists; it does not verify intelligible speech or lip synchronization. GIFs and still-image outputs are explicitly rejected. Before upload it now decodes the complete normalized video and audio streams with FFmpeg, so a valid-looking container with damaged frames or audio is rejected.
- A ten-minute episode render has not been completed.
- GitHub Actions run #11 (2026-12-06, commit `4be80c5`) completed successfully: Python compilation, ComfyUI API-workflow validation, prompt-injection unit tests, and Netlify drama-function syntax checks all passed.
- GitHub Actions run #64 (2026-12-06, commit `4be80c5`) completed successfully: the converter generated a synthetic MP4 with audio, inspected its streams, and fully decoded the video and audio. This is a technical integration test only; the test file was not saved as a drama scene and is not episode footage.
- The worker now renews its database lease in a background heartbeat while downloading, transcoding, decoding and uploading media. It refuses to upload or mark a scene ready if that heartbeat reports that the lease was lost.

## Free compute reality

The code is designed to use an open-source model through a GPU runtime controlled by the project owner. Free notebook GPUs are temporary and quota-limited. Kaggle's published notebook documentation describes free P100 GPU sessions, limited availability, 12-hour execution sessions and 20 GB saved working storage. LTX-2.5's official ComfyUI guide recommends a CUDA GPU with 32 GB+ VRAM and 100 GB+ disk; its lower-VRAM INT8 files do not remove the need for a substantial GPU. Therefore a standard free Kaggle P100 is not a verified compatible host for this production model. This design avoids paid inference APIs, but cannot promise unlimited free compute.

The current assistant execution environment was checked: FFmpeg is installed, but no NVIDIA GPU (`nvidia-smi` is unavailable). It can inspect and change the code, but cannot run ComfyUI or generate realistic actor footage here. No external GPU account can be created or activated on the user's behalf.

## Safety

Do not place Supabase service-role credentials in client-side code, public GitHub files, notebook output, or browser storage. Do not mark an episode ready or published solely because a worker produced a file. Require a full playback and audio review.


## Public free GPU fallback discovered — 2026-12-06

- The official Lightricks LTX-2.5 Hugging Face Space is running on ZeroGPU and exposes a Gradio `/run` endpoint for text-to-video with synchronized audio. Its published UI accepts 1–5 second clips, and its GPU decorator requests the xlarge ZeroGPU allocation.
- Hugging Face documents 2 minutes/day for unauthenticated ZeroGPU visitors and 5 minutes/day for free signed-in accounts. The LTX Space requests at least 60 seconds of GPU reservation and xlarge uses a 2× quota multiplier; therefore anonymous access may permit only one minimum-length ~1-second clip on a good day. This is a proof-of-generation route, not a route to generate a ten-minute episode or continuous production.
- Added an optional worker provider marker `{"provider":"hf_ltx25_zerogpu"}`. It calls the public Lightricks Space without a Hugging Face token, downloads the returned MP4, then runs the same audio/video validation, H.264/AAC normalization, full decode, 100 MB size check, and private Supabase upload as the self-hosted route.
- The public route has not yet been executed end-to-end from this project. It depends on the public Space remaining available, anonymous quota, Gradio API compatibility, and the worker being deployed/running. No generated scene is claimed.
- The worker still supports the original self-hosted ComfyUI GPU route for sustained production. The public ZeroGPU route is only a limited free fallback.
