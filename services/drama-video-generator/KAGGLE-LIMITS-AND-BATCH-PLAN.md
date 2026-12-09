# Kaggle GPU limits and scene-batch plan

Checked against Kaggle's published Notebook documentation on 2026-12-06.

## Published limits and what they mean

| Resource | Published information | Engineering consequence |
| --- | --- | --- |
| GPU session duration | Up to 12 hours for CPU/GPU notebook sessions; TPU sessions are up to 9 hours. | Never design an episode render as one uninterruptible session. |
| Weekly GPU quota | Kaggle's current official notebook documentation does not state one universal weekly GPU-hour allowance. The actual remaining quota shown in the user's Kaggle account is authoritative and may vary by account/policy. | Do not assume 30 hours per week. Enter only the quota actually displayed in the account into the budget calculator. |
| Saved notebook output | Up to 20 GB in `/kaggle/working`. | Do not store model checkpoints or a growing episode archive in saved output. |
| Scratch storage | Additional scratch space exists outside `/kaggle/working`, but it is not saved after the session. | Use scratch only for temporary model caches and intermediate files; persist validated scene outputs separately. |
| GPU hardware | Kaggle documents P100 and T4 x2 configurations; available accelerator options can vary. | Preflight the actual GPU and VRAM. Never assume a specific card. |
| Availability | Free GPU access is limited and can queue during busy periods. | A notebook may not receive a GPU immediately. No guaranteed start time. |
| Interactive idle | Kaggle documents an idle timeout for interactive sessions. | Prefer a deliberate bounded batch after setup; stop unused sessions. |

## Recommended operating policy

1. Run the read-only preflight first. If GPU, CUDA, FFmpeg or scratch checks fail, stop without installing models.
2. Do not run `install-self-hosted.sh` on Kaggle. It assumes a separate Python 3.13 environment, a CUDA 13.0 PyTorch installation and 100 GiB free disk.
3. Keep saved output below the 20 GB limit. Keep transient model/cache files in session scratch and expect them to disappear when the session ends.
4. Run the notebook's separate short Wan 2.1 T2V and Wan 2.2 TI2V image-to-video smoke tests. Record actual GPU type, VRAM, resolution, frames, generation time, peak memory and output size.
5. Use the measured speed with `kaggle-compute-budget.py` to estimate scene batches and weekly requirements. Do not estimate ten-minute episode duration from marketing claims or a different GPU.
6. Save each validated scene to the private project storage before the session ends. Never mark a scene ready until its audio/video streams decode and it passes review.
7. Stop the session when the batch is complete. Do not leave a GPU enabled while idle.
8. Process jobs sequentially (one active render at a time) within a bounded ten-hour notebook session. The production notebook allows multiple queued jobs and stops after ten minutes with an empty queue. A forced session shutdown may interrupt a render; queue leases must expire safely and retries must be idempotent.

## Current notebook session policy

The Kaggle notebook is configured to claim multiple queued jobs sequentially,
with a ten-hour session deadline and a ten-minute empty-queue idle shutdown.
It is not limited to one scene per session. The worker still runs only one
ComfyUI render at a time; this is not parallel GPU throughput. The daily
capacity dashboard will calculate a real 10-second clip rate only after
successful 9.25–10.75 second jobs have recorded start and finish timestamps.
Annual estimates assume one full ten-hour session every day and are not a
promise of Kaggle quota availability.

The Wan 2.2 TI2V-5B installer requires at least 28 GiB free after the existing
Wan 2.1 model files are present. The model's upstream inference guide calls
for at least 24 GiB VRAM; ComfyUI offloading may differ, so the actual Kaggle
GPU must pass the notebook's image-to-video smoke test before the worker
starts.

## Limits that are not guaranteed

- The account's remaining weekly GPU quota.
- Which GPU model will be allocated to a particular session.
- Queue wait time or GPU availability.
- Render speed or whether a particular model fits the available VRAM.
- That one session will finish a long scene before the 12-hour cap.
- Any fixed weekly GPU-hour allowance unless it is explicitly shown in the user's current account quota.

## Official references

- Kaggle notebook documentation: https://www.kaggle.com/docs/notebooks
- Kaggle GPU usage tips: https://www.kaggle.com/page/GPU-tips-and-tricks (supplemental guidance; check account quota UI for current allowance)
- Kaggle notebook GPU availability is limited and may queue; the account UI is the authority for the current remaining quota.

## Current project status

This document records platform constraints and the engineering plan. It does not mean a Kaggle GPU has been allocated, ComfyUI has been installed, a test render has run, or an episode has been produced. The current notebook prepares Wan 2.1 T2V and Wan 2.2 TI2V-5B. It gates queue startup on separate video smoke tests, then adds Kokoro dialogue audio to silent video through the FFmpeg finalizer. Character reference images are routed to the Wan 2.2 start-image input for the first referenced character in each scene. The image-conditioned graph, worker handoff and installer have automated tests but have not yet been run on an allocated GPU; lip-sync is not guaranteed.
