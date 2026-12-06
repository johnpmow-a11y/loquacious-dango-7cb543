# AAM Drama Video Generator

This worker claims scene jobs from the durable Supabase queue, generates real video, validates the audio/video streams, and stores accepted MP4 scene assets privately. It never publishes episodes or deletes source footage.

## Deployment layout

The Render Docker service can run the Python worker beside the Node converter. The worker itself does **not** need a local GPU when using the public Lightricks LTX-2.5 ZeroGPU provider: the actual inference runs on the public Hugging Face GPU Space. The Render container handles queue polling, downloading, FFmpeg validation/normalization, and Supabase upload.

The Render Dockerfile installs Python, FFmpeg, and this worker's dependencies, then starts the worker loop and converter together. The Render Blueprint uses the repository root as its build context so it can copy both service directories. Queue submission calls the Render health endpoint to wake a sleeping free web service; the durable Supabase job remains queued if the cold-start health request times out, and the worker claims it after boot.

For sustained self-hosted ComfyUI generation, run the same worker on a machine that can reach the ComfyUI API and set `COMFYUI_URL`. That route still needs a compatible GPU and installed model weights.

## What it does

1. Atomically claims a queued scene from `aam_drama_generation_jobs`.
2. Uses the selected provider: public LTX-2.5 ZeroGPU for a tiny no-token proof clip, or a ComfyUI API workflow on a separately hosted GPU.
3. Waits for generated media and renews its database lease.
4. Rejects still images, silent video, invalid duration, and malformed outputs.
5. Normalizes accepted output to H.264/yuv420p MP4 with AAC audio.
6. Fully decodes the video and audio before upload.
7. Uploads each accepted scene to the private `aam-social-media` bucket and records its storage path.

## Environment

The Render service already requires these server-only values:

- `SUPABASE_URL`: existing Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY`: existing server-only service key. Never expose it in a browser or public notebook output.
- `DRAMA_VIDEO_CONVERTER_SECRET`: existing converter ticket secret.
- `DRAMA_VIDEO_CONVERTER_URL`: Netlify function environment variable pointing to the Render service; used to wake a sleeping worker after enqueue/retry.

Optional worker values:

- `HF_TOKEN`: optional Hugging Face read token. Public anonymous access is attempted when absent; a token does not guarantee extra quota.
- `COMFYUI_URL`: ComfyUI API base, default `http://127.0.0.1:8188`. Only needed for ComfyUI jobs.
- `DRAMA_MEDIA_BUCKET`: optional, defaults to `aam-social-media`.
- `DRAMA_POLL_SECONDS`: optional queue polling interval, defaults to 8 seconds.

## Workflow contract

For a best-effort no-token test, queue the special workflow value:

```json
{"provider":"hf_ltx25_zerogpu"}
```

The worker calls the public Lightricks LTX-2.5 Space for a 1-second portrait text-to-video-and-audio clip. No local GPU or Hugging Face token is required for the anonymous route. It is subject to shared ZeroGPU quota, queue availability, and remote Space changes. Hugging Face documents very small anonymous daily quota; xlarge allocation can consume about the full anonymous allowance in one minimum-length request. This is only a proof-of-generation clip, not a full episode or continuous production.

For ComfyUI jobs, each queued row must contain a valid **ComfyUI API-format workflow object** (object keyed by node ID with `class_type` and `inputs`). A normal ComfyUI canvas export containing a top-level `nodes` array is not accepted. Put the exact text `{{DRAMA_PROMPT}}` in the positive text-prompt input and, where supported, `{{DRAMA_NEGATIVE_PROMPT}}` in the negative text-prompt input. The worker replaces these placeholders with the scene row's prompt fields and refuses to run if the positive placeholder is missing.

The worker requires both video and audio streams. That technical check does not prove dialogue is intelligible or lip-sync is correct. Human playback review remains required before an episode can be marked production-complete.

## Database

The generation queue migration adds a private queue and a service-role-only atomic claim function. It does not change the existing episode table or storage objects.

## Important limitations

- No free GPU provider guarantees continuous or unlimited compute. The public route may allow only one tiny clip per day and can be unavailable or rate-limited.
- The Render Free service can spin down after inactivity. Enqueue/retry attempts to wake it; cold starts and public GPU queue delays can still fail.
- The worker creates scene assets only. It does not automatically assemble, approve, publish, or claim a ten-minute episode is complete.
- A completed short test clip is not the full drama. Sustained production needs a reliable generation allowance and a full scene-by-scene production run.
- No deployment is performed by this change.
