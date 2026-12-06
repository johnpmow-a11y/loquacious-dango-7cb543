# Drama generation build status

## Implemented in source

- Existing converter remains responsible for MP4 normalization, H.264/AAC encoding and storage.
- Added a separate durable AI scene-generation queue migration.
- Added an atomic `SKIP LOCKED` claim function with worker leases and retry recovery.
- Added a ComfyUI GPU worker that polls the queue, submits stored workflows, renews leases, downloads video, checks for both video and audio streams, and uploads scene clips to the existing private storage bucket.
- Original uploads remain untouched. Scene jobs never publish episodes.

## Not yet activated or verified

- The new SQL migration has not been applied to Supabase.
- No GPU worker is running.
- No ComfyUI model/workflow has been installed or configured.
- No scene has been generated, uploaded, or playback-verified by this worker.
- The worker's media validation checks that an audio stream exists; it does not verify intelligible speech or lip synchronization.
- A ten-minute episode render has not been completed.

## Free compute reality

The code is designed to use an open-source model through a GPU runtime controlled by the project owner. Free notebook GPUs are temporary and quota-limited. They may be insufficient for large video models. This design avoids paid inference APIs, but cannot promise unlimited free compute.

## Safety

Do not place Supabase service-role credentials in client-side code, public GitHub files, notebook output, or browser storage. Do not mark an episode ready or published solely because a worker produced a file. Require a full playback and audio review.
