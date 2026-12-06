# AAM Drama Video Generator

This is the generation side of the drama pipeline. The existing Render service remains a **converter**, not a video generator. This worker connects a GPU-hosted ComfyUI instance to the durable Supabase scene queue.

## What it does

1. Atomically claims a queued scene from `aam_drama_generation_jobs`.
2. Sends the stored ComfyUI API workflow to a GPU worker, or uses the optional public Lightricks LTX-2.5 ZeroGPU route for a very short test scene.
3. Waits for generated media and renews its database lease.
4. Rejects still images, silent video, invalid duration, and malformed outputs.
5. Uploads each accepted scene to the private `aam-social-media` bucket.
6. Records the storage path and status. It never publishes an episode or deletes source footage.

## GPU runtime

Run this process on the same GPU machine as ComfyUI. It is compatible with a self-hosted ComfyUI API server and does not require a paid inference API. A temporary free GPU notebook can be used as a best-effort worker, but free sessions can disconnect, have quotas, and may not have enough VRAM for a chosen model. The queue and lease recovery protect jobs from being permanently stuck when a worker disconnects.

Install FFmpeg and Python 3.10+, then:

```bash
pip install -r requirements.txt
```

Set these environment variables in the GPU runtime (never commit secrets):

- `SUPABASE_URL`: existing Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY`: existing server-only service key. Never expose it in a browser or public notebook output.
- `COMFYUI_URL`: ComfyUI API base, default `http://127.0.0.1:8188`.
- `DRAMA_MEDIA_BUCKET`: optional, defaults to `aam-social-media`.

Start ComfyUI with its API enabled, then run:

```bash
python worker.py
```

## Workflow contract

Each queued row normally contains a valid **ComfyUI API-format workflow object** in its `workflow` column (the object keyed by node ID with `class_type` and `inputs` on each node). For a best-effort no-token test, the special workflow value `{"provider":"hf_ltx25_zerogpu"}` routes a 1-second text-to-video-and-audio request to the public Lightricks Space; no HF token is required for public access. This public route is subject to anonymous ZeroGPU quota (about two GPU minutes daily), queue availability, and remote Space changes. It is suitable only for a tiny proof-of-generation clip, not a full episode or continuous production. It may be exhausted after one minimum-length request. A normal ComfyUI canvas export containing a top-level `nodes` array is not accepted; the worker now detects and rejects that format before submission. Put the exact text `{{DRAMA_PROMPT}}` in the positive text-prompt input and, where supported, `{{DRAMA_NEGATIVE_PROMPT}}` in the negative text-prompt input. The worker replaces these placeholders with the scene row's prompt fields and refuses to run if the positive placeholder is missing. The workflow must produce a video file with an audio stream. The worker does not accept a still image or silent clip as completed drama footage. It also verifies that the queued scene prompt is actually inserted into the workflow, rather than silently running a generic prompt.

Use a workflow/model that supports synchronized audio-video generation if dialogue and sound are expected in the same pass. The worker validates the presence of an audio stream, but that technical check alone does not prove that dialogue is intelligible, lip-sync is correct, or the scene is artistically acceptable. Human playback review remains required before an episode can be marked production-complete.

## Database

Apply `supabase/migrations/202612060002_drama_generation_jobs.sql` to the existing Supabase project once reviewed. It adds a private queue and a service-role-only atomic claim function. It does not change the existing episode table or storage objects.

## Important limitations

- This repository does not include model weights. Model weights are large and must be downloaded into the GPU runtime under their own license terms.
- No free GPU provider guarantees continuous or unlimited compute. The worker is designed to resume after temporary sessions end, not to manufacture compute where none exists.
- This worker creates scene assets only. It does not automatically assemble, approve, publish, or claim a ten-minute episode is complete.
- No deployment is performed by this change.
