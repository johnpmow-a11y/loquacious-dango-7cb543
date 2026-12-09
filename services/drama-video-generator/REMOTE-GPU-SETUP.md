# Remote GPU host for the private drama studio

## Purpose

Use a temporary remote NVIDIA GPU to run the project's own ComfyUI + Wan starter model. The Android phone is only the control device; it does not render the video. This is not a physical GPU and it is not an unlimited service.

## Candidate: Lightning AI

Lightning AI currently advertises up to 80 introductory GPU hours for eligible new accounts. Its pricing page lists T4 (16 GB) and L4 (24 GB) options and says free GPU credits depend on eligibility/verification. Phone verification is required. Credit grants, availability, machine prices, and terms can change. Check the account's live credit balance and machine estimate before starting any GPU machine. Do not add a payment method or start a paid machine for this project.

Official pages:
- https://support.lightning.ai/pricing/
- https://platform.lightning.ai/studio

A free CPU Studio is not a GPU. Confirm the selected Studio actually has an NVIDIA GPU using `nvidia-smi`. If the GPU option is unavailable or the account has no GPU credits, stop; do not switch to a paid instance.

## Hardware gate

The current Wan 2.1 1.3B production preflight target is at least 12 GiB VRAM and 100 GiB free disk. The 12 GiB threshold is a conservative project gate, not a guarantee that a particular GPU/runtime will render successfully. T4 16 GB or L4 24 GB meet the VRAM target on paper, but the complete install still needs adequate free disk, compatible drivers, Python/CUDA dependencies, and a successful test render. Do not assume a notebook's GPU label guarantees that every dependency will work.

## Private environment variables

Set these only in the remote Studio's private environment/secrets UI. Never put them in a notebook cell, Git commit, browser JavaScript, public URL, or screenshot:

- `SUPABASE_URL`: the existing project URL.
- `SUPABASE_SERVICE_ROLE_KEY`: the existing service-role key (server-side secret only).
- `DRAMA_VIDEO_CONVERTER_SECRET`: the worker's existing server-side secret if required by the deployment contract.
- Optional Cloudflare R2: `DRAMA_STORAGE_PROVIDER=r2`, `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. Add the same R2 settings to Netlify so the app can create signed playback URLs. Keep the bucket private.

The project can use its existing private Supabase storage bucket or an existing private Cloudflare R2 bucket. Do not create a second Supabase project or make either bucket public.

## Start procedure

1. Create a Lightning AI account and complete its required verification. This step cannot be performed by this repository or by the assistant without account access.
2. In a Studio, select a GPU only if the interface explicitly shows that the GPU time is covered by free credits. Check the balance and estimated cost first.
3. Confirm the machine is a Linux environment with NVIDIA drivers, `nvidia-smi`, at least 12 GiB VRAM, and at least 100 GiB free disk.
4. Clone this repository's `add-drama-video-converter` branch into the Studio.
5. Add the three private environment variables above through the Studio's secret/environment settings.
6. Run the existing installer from the repository root:
   `bash services/drama-video-generator/install-self-hosted.sh`
7. The installer first verifies that the host's existing PyTorch can access CUDA. It preserves that driver-matched PyTorch/CUDA stack rather than replacing it with a guessed wheel, then installs ComfyUI dependencies under version constraints and downloads the public Wan 2.1 1.3B model files. When Supabase secrets are present, it also installs and verifies the separate offline Kokoro dialogue/audio environment, starts ComfyUI locally, and starts the queue worker with `DRAMA_TTS_PYTHON` pointed at that environment. It does not publish ComfyUI to the public internet.
8. Export a valid ComfyUI **API-format** workflow containing the `{{DRAMA_PROMPT}}` placeholder. A workflow is not ready until an actual video+audio test render succeeds.
9. Stop the Studio when the free allocation is exhausted or before any paid usage could begin. Save output files to the configured private Supabase or R2 bucket, not only temporary Studio disk.

## Important limitations

- The advertised introductory allowance is finite and eligibility-dependent. It is not a permanent personal GPU, and it may not cover all setup, model download, debugging, and episode rendering.
- Studio restarts, interruptions, storage limits, and GPU availability can interrupt work. The worker's database lease protects queue state; it does not make the cloud machine persistent.
- The starter Wan model generates silent short video. A valid production workflow must add audio and dialogue/lip-sync stages before the worker accepts a scene.
- A GPU heartbeat or successful installation is not proof that a playable drama scene exists.
- No episode is complete until all approved scenes are assembled and the final MP4 has been fully decoded and played through.
- Never put Supabase service credentials into GitHub or expose ComfyUI's API publicly.

## No-cost stop rule

If the account shows no free GPU allocation, or if any step displays a price, stop without launching the machine. Do not enter payment details or authorize billing just to continue this experiment.
