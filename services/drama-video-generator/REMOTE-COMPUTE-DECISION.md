# Remote compute decision for The Last Bus Home

Checked against provider documentation on 2026-12-06.

## Decision

For a strict no-payment experiment, test Kaggle Notebooks before Lightning AI. Do not treat either service as a permanent, privately owned GPU.

Why Kaggle is the safer first experiment:
- Kaggle's official notebook documentation says a free NVIDIA Tesla P100 can be selected, and also documents a T4 x2 option.
- Officially documented notebook session limit: up to 12 hours for CPU/GPU, with 9 hours for TPU.
- Officially documented saved working disk: 20 GB; scratch space does not persist after the session.
- Free GPU availability is limited and may queue. A GPU can be unavailable when a session starts.
- The official docs describe interactive notebook sessions, not an always-on production worker. Therefore use it only as a temporary batch-render/test host, not as the permanent queue server.

Official source: https://www.kaggle.com/docs/notebooks

## Google Colab free-tier restriction

Do not use the free Colab managed runtime to run this project's AI video-generation workload. Google's current Colab FAQ explicitly lists content generation among activities that may be terminated on free managed runtimes, and also prohibits distributed workers and bypassing the notebook UI. The Colab notebook in this repository is retained as a code reference/compatibility artifact only; it is not an approved free production route for generating drama footage. Do not launch it for Wan video generation on the free tier.

Official source: https://research.google.com/colaboratory/intl/en-GB/faq.html

## Why Lightning AI is not the default yet

Lightning's Studio page advertises up to 80 free GPU hours after phone verification for eligible users, but also says service is not available in every country. Its billing FAQ says GPU machines are billed unless covered by promotional credits, and that promotional grants/eligibility can change. The same documentation explains that storage beyond the first 10 GB is billed. Therefore the advertised allowance is not a guarantee of 80 free hours for this user, and launching a GPU Studio without confirming the account's exact free credit coverage could incur charges.

Official sources:
- https://platform.lightning.ai/studio
- https://lightning.ai/docs/platform/overview/faq/billing

Lightning may become the better option only if the account itself explicitly shows a usable free GPU grant, the user's country is supported, and the selected machine plus storage are fully covered without a payment method or charge.

## Other candidates considered

- Hugging Face ZeroGPU: shared accelerator, but free daily quota is too small for sustained episode production. Paid dedicated GPU options are hourly.
  Official pricing: https://huggingface.co/pricing
- Runpod: suitable for a controlled dedicated GPU host and persistent ComfyUI workflow, but its GPU Pods are paid hourly. Not suitable for a no-money requirement.
  Official pricing: https://www.runpod.io/pricing
- Google Colab: GPU availability and usage limits are dynamic and not guaranteed on the free tier; not selected as the dependable production host.
  Official FAQ: https://research.google.com/colaboratory/faq.html

## Engineering changes required before a Kaggle test

The current production installer is designed for an owner-controlled Linux GPU machine with at least 100 GiB free disk, Python 3.13, and a CUDA 13.0 PyTorch install. Kaggle's notebook runtime has a different preinstalled environment, a 20 GB saved working area, ephemeral scratch storage, and a maximum 12-hour session. Do not run the existing installer unchanged in Kaggle.

A safe Kaggle adapter must:
1. Check that the actual allocated GPU is NVIDIA and inspect VRAM using `nvidia-smi`.
2. Check free disk before downloading any model; never assume Kaggle's scratch is persistent.
3. Reuse compatible preinstalled PyTorch/CUDA rather than blindly replacing Kaggle's torch stack.
4. Install only the minimal ComfyUI and worker dependencies needed for the selected workflow.
5. Keep all credentials in Kaggle Secrets, never notebook source or Git.
6. Pull jobs in bounded batches; never assume an always-on worker or public inbound ComfyUI endpoint.
7. Upload completed media directly to the existing private Supabase bucket, with strict size limits; do not save secrets or private footage in public Kaggle datasets/notebook outputs.
8. Stop when the session quota is near its limit, preserve queue leases, and mark interrupted jobs retryable.
9. Require an actual video+audio render and full decode before marking a scene ready.

## No-charge safety rule

Never attach a payment method, buy credits, enable a paid accelerator, or launch a paid machine for this project. If a provider's dashboard does not clearly show that the chosen GPU and storage are covered by a free grant, do not start it.

## Reality check

Kaggle is the best currently documented no-card option for an initial GPU experiment, not a permanent personal GPU and not a promise of full 10-minute episodes. A ten-minute episode needs many successful scene renders, voice/dialogue, lip-sync, editing, and full playback. No completed scene or episode is claimed by this decision document.

## Existing project infrastructure checked on 2026-12-06

The earlier project resources were inspected before selecting another compute route:

- Render service `aam-drama-video-converter` (service ID `srv-dcaoqq2vcj2c73an9rl0`, Blueprint ID `exs-dcaomd0jo6nc73c4t46g`) is configured in `render.yaml` with the `free` plan. Its Dockerfile runs Node.js and FFmpeg for queue orchestration and MP4 conversion only. It does not contain a GPU runtime or run Wan inference. Render's free web plan is CPU/RAM compute, not a GPU accelerator.
- Fly configuration `services/drama-video-converter/fly.toml` names app `aam-drama-converter-20261206` and requests one shared CPU with 512 MB RAM. This is also not a GPU machine; a deployment was not confirmed by the repository configuration.
- The existing Supabase project is healthy and contains `aam_drama_episodes` and `aam_drama_generation_jobs`, but both tables had zero rows when checked. There was no queued scene job for a worker to claim.
- The converter CI test creates a four-second FFmpeg test pattern plus a sine-wave audio track, converts/inspects it, and fully decodes it. That validates the MP4 conversion path only. It is not a Wan-generated AI scene and is not an episode.
- Therefore none of the already-configured Render, Fly, or Supabase resources is itself the missing AI video-generation GPU host. Do not describe the converter's CI test as an AI-generated video.

Official Render compute documentation: https://render.com/docs/compute-plans
