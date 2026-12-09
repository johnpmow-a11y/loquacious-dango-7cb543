# All Ads Manager — self-hosted drama video engine

This worker is the production bridge for a video-generation engine that runs on hardware controlled by the project owner. It does not call a public video-generation API, a hosted demo, a credit-based provider, or an external account.

## Ownership boundary

- The application, scene queue, prompts, character references, job records, output storage, validation, and episode assembly belong to this project.
- Video inference runs on a GPU host that the project owner controls, using locally installed open-weight models through ComfyUI's API.
- Render is only the lightweight queue/converter host. It is not a video-generation GPU and cannot create the footage itself.
- No generation is possible until a compatible GPU host, ComfyUI, model weights, and an API-format workflow are actually running.

## Multiple movie projects

The Admin Movie Studio stores each film or series as its own `aam_movie_studio_projects` record. The episode library filters by the selected project, and episode numbering starts at 001 independently within each project. Existing legacy episodes without a project remain in the legacy library and are not silently assigned to a new project.

## International screenplay and voice profiles

The episode planner accepts a top-level `production_profile` and requires a `production_bible` in the screenplay JSON. The production bible records `setting_country`, `setting_region_or_city`, `time_period`, `cultural_grounding`, `language_and_register`, `visual_rules`, and `avoid_stereotypes_notes`. The AI must infer sensible defaults from a short brief, honor an explicitly requested country, and keep Nigerian, American, or other settings geographically distinct. Cultural uncertainty must be handled conservatively rather than invented as fact.

The Admin Movie Studio accepts a structured screenplay JSON with:
- `production_profile`: country, dialogue language, locale/accent, subtitle language, and visual style.
- `production_bible`: required country, region/city, time period, cultural grounding, language/register, visual rules, and anti-stereotype notes.
- `character_bible.characters`: one entry per character with appearance, stable age, hair style/length/texture/colour, skin tone, build, wardrobe palette/items, identity anchor, and a stable Kokoro `voice` preset.
- `scenes`: consecutive `scene_number` values, `duration_seconds` values, culturally plausible location, action, character names, continuity notes, and dialogue.

The importer injects the production bible and each on-screen character's identity anchor and detailed appearance into that scene's positive video prompt. It rejects incomplete production bibles or character locks before queueing.

The Admin importer validates a total runtime of 600 seconds (±1 second), exactly 111 consecutive scene numbers, the installed workflow's 5.4-second shot duration, character identity descriptions, and stable voice assignments. Each scene prompt repeats the character bible's approved appearance, wardrobe and any supplied fixed age, hair, skin-tone, build and distinguishing-feature traits; the exact identity-lock data is also stored in each queued job for audit. The screenplay endpoint rejects missing production bibles or incomplete hair/wardrobe identity anchors before any scene can be queued. This is text-based prompt conditioning only: the bundled Wan text-to-video workflow does not accept reference portraits or guarantee the same generated face across shots. Multiple speakers may converse within a scene; every speaker must be listed in that scene and retain the voice assigned in the character bible. It then submits scenes to the private queue in order. If a request fails part-way through, it stops and reports how many scenes were queued; check the scene queue before retrying.

The bundled offline Kokoro voice presets include language families for English (American/British), Spanish, French, Hindi, Italian, Japanese, Brazilian Portuguese, and Mandarin Chinese. A preset is not a voice clone or a guarantee of a particular regional accent. The selected language/accent is included in production metadata, but actual pronunciation quality must be checked in generated audio. The dialogue stage creates timed SRT subtitles from synthesized speech and embeds them as selectable MP4 subtitle tracks. It does not automatically translate: provide `subtitle_text` for each line when translated captions are required.

## Processing flow

1. The admin application creates scene jobs in the private Supabase queue.
2. This worker claims a job with a lease and injects its positive and negative prompts into the saved ComfyUI API workflow.
3. The worker submits the workflow to the owner's ComfyUI host.
4. It downloads the generated video and always requires an ordered `dialogue` array in the queue job. The local Kokoro finalizer creates the dialogue track and mixes it with any source-video audio at reduced volume, plus optional supplied ambience, music and timed effects when a valid local audio-layer manifest is provided. It then normalizes the finished scene to H.264/yuv420p MP4 with AAC audio, fully decodes it, and uploads the result to the private project bucket.
5. The episode is not considered finished merely because individual scene jobs are ready. Editing, stitching, dialogue review, full playback, and publication remain separate steps.

## Studio AI screenplay generation

The Movie Studio includes a server-side natural-language screenplay endpoint at
`/.netlify/functions/drama-screenplay-ai`. It authenticates the administrator
session, sends the user's story idea and production settings to the OpenAI
Responses API, requests JSON output, and rejects responses that do not contain
a character bible, exactly 111 consecutive scenes, and approximately 600
seconds of total scene duration. The admin UI then passes the generated
screenplay through the existing voice, character, subtitle and queue
validation before enqueueing scenes.

Configure `OPENAI_API_KEY` as a private Netlify environment variable and,
optionally, `DRAMA_SCREENPLAY_MODEL` to select the API model. The default
model is `gpt-6.2-astra`. Never expose the API key in browser code or commit it
to the repository. API usage is billed separately by the model provider.
The endpoint does not silently fall back to a pretend local AI if the key is
missing; it returns a clear configuration error.

The one-prompt flow currently expects an episode draft to have been created
and selected before screenplay generation. It generates and queues scene jobs;
it does not make a completed movie appear instantly. Actual video creation
still depends on an online GPU worker, a working ComfyUI model host, and
successful assembly. Review the resulting episode before approval or release.

## Cultural bible and character identity in the offline planner

The standalone `plan-drama-episode.py` path enforces the same production-bible
contract as the Movie Studio screenplay route. An approved script must include
country, region/city, time period, cultural grounding, language/register,
visual rules and anti-stereotype notes. Every character used in a scene must
also include age, hairstyle, hair length, hair texture, hair colour, skin tone,
build, wardrobe palette, wardrobe items and an identity anchor. The planner
copies the production bible and full identity locks into each scene job and
repeats the setting and character details in that scene's prompt. This keeps
the offline planning path from silently dropping cultural context or detailed
character design. These are still text-conditioning constraints: the bundled
Wan 1.3B text-to-video graph does not guarantee the same face between shots.

## Worker sound-design layer integration

A queued scene may include an optional `audio_layers` array. Each item uses
`asset` as a path relative to the worker's trusted
`DRAMA_AUDIO_ASSET_ROOT`, plus `kind` (`ambience`, `music`, or `sfx`),
`start_seconds`, `volume`, and `loop`. The worker resolves each asset,
rejects missing files and path traversal outside the configured asset root,
writes a local manifest, and passes it to the existing FFmpeg scene mixer.
The mixer independently enforces per-kind volume limits and timing rules.
If layers are queued without an asset root or an asset is missing, the scene
fails rather than silently dropping requested sound design.

This connects pre-provisioned local audio assets to the render pipeline; it
does not generate original music, ambience, or effects, nor does it download
licensed assets. Operators must provision and license the files on the GPU
worker and set `DRAMA_AUDIO_ASSET_ROOT`. Scenes without `audio_layers`
continue through the existing dialogue-only path.

## Private media storage

Supabase Storage remains the default and continues to serve existing episode and social media. On the current Supabase Free plan, one Storage object is limited to 50 MB and the project has 1 GB total Storage. A ten-minute master MP4 can exceed the per-object limit, so the automatic finalizer now keeps the validated master MP4 local and uploads short HLS transport-stream segments plus a private playlist instead. The bridge signs each segment and creates a short-lived playlist for playback; the embedded player supports iPhone Safari HLS playback and a separate WebVTT caption sidecar when the source episode has subtitles. HLS solves the single-object ceiling, not the total Storage quota or monthly bandwidth allowance. The authenticated Movie Studio download action asks the converter to remux the private HLS segments into a temporary MP4 and stream it as an attachment; the MP4 is not stored as another Supabase object. The download path validates the complete 600-second playlist and every segment before remuxing. The worker and assembly scripts can still write new media to Cloudflare R2 when `DRAMA_STORAGE_PROVIDER=r2` is selected with complete server-side R2 S3 credentials. R2 references use `r2://<bucket>/<object-key>` and are privately signed. R2 has not been live-tested; keep Supabase selected unless the owner explicitly configures it and a full storage/playback test succeeds.

## Required owner-controlled compute and model choice

The GPU host must run a compatible NVIDIA/CUDA stack, ComfyUI, the selected open-weight video model and its required custom nodes. The starter Wan 1.3B workflow targets at least 12 GiB VRAM; this is a conservative preflight threshold, not a guarantee that every GPU/runtime will render successfully. It must expose the ComfyUI HTTP API privately to this worker. Set COMFYUI_URL to that host's API address. Do not expose ComfyUI or Supabase service credentials publicly.

The starter local model is Wan 2.1 T2V 1.3B. Its ComfyUI-repackaged checkpoint is published under Apache-2.0 and can be downloaded without a gated-model approval or provider API key. The installer downloads the diffusion model, FP8 text encoder, and VAE into ComfyUI's model folders. The repository now includes `wan21-t2v-1.3b-api.json`, a self-hosted ComfyUI API graph built from ComfyUI's published Wan 2.1 node structure. It uses a portrait 480×832 latent, 81 frames (5.4 seconds at 15 fps), and explicit positive/negative prompt placeholders. This workflow has passed repository structure and prompt-injection tests, but it has not yet been executed on a real GPU; actual render compatibility and speed remain unverified. Wan 2.1 creates silent video, so the worker adds the locally synthesized dialogue track, preserves the generated SRT through final scene normalization, and rejects a scene if its required subtitle stream is missing.

LTX-2.5 remains the higher-capability path because its native workflow supports synchronized audio, but it needs a larger GPU (32 GB+ VRAM recommended) and its model repository has gated access terms. For the isolated Wan 2.1 smoke test, reserve at least 20 GiB free scratch space: the three selected checkpoints total about 9.8 GB before ComfyUI dependencies, generated media, and temporary files. For repeated production rendering, retain around 100 GB or more for model files, caches, scene outputs, and working space. A real GPU test render and audio validation are mandatory before production scenes are queued. The bundled workflow is now the default for both the episode planner and single-scene enqueue command; an alternate API-format workflow can still be supplied explicitly. The Wan starter graph uses 81 frames at 15 fps (5.4 seconds per generated shot), so 111 approved shots total 599.4 seconds before the final assembler pads the final frame/audio to exactly 600.000 seconds. The workflow is not claimed to be GPU-tested until an actual render succeeds.

### Character-reference video path: Wan 2.2 TI2V-5B

The project now contains an alternate ComfyUI API graph,
`wan22-ti2v-5b-i2v-api.json`, based on Comfy-Org's public Wan 2.2 TI2V-5B
workflow. It uses `Wan22ImageToVideoLatent` with a `LoadImage` start-frame
input, plus the Wan 2.2 VAE, UMT5 text encoder, video decoder and SaveVideo
nodes. The positive and negative prompts and reference-image filename are
explicit placeholders. The worker's duration setter recognizes this Wan 2.2
latent node as well as the existing Hunyuan latent node.

The guarded installer is `download-wan22-ti2v-models.py`. It downloads the
public diffusion checkpoint, text encoder and VAE into ComfyUI's model
folders, checks for at least 28 GiB of free disk space before downloading,
and does not start a GPU session. The accompanying tests validate the model
file names, image input connection, prompt placeholders and duration control.

Important: this is an alternate workflow and model installer, not the active
production default. The Kaggle notebook now installs both the existing Wan 2.1 T2V 1.3B model
and the alternate Wan 2.2 TI2V-5B files. The ordinary scene workflow remains
Wan 2.1 T2V; scenes with a saved reference for a character use the Wan 2.2
I2V graph. The queue carries one project-scoped lead-character reference;
the worker downloads it from the private bucket, verifies the movie-project
path and image signature, uploads it to ComfyUI's input folder and replaces
the LoadImage placeholder. If a scene contains multiple referenced characters,
only the first character in that scene's screenplay character list is used as
the start-frame reference for now. Other characters remain locked by the
detailed text prompt, not by separate image conditioning. The reference upload,
queue validation, worker handoff and workflow structure have automated tests,
but the I2V graph has not yet been executed on the project's actual GPU host.
The official Wan 2.2 model card's own inference instructions call for at least
24 GB VRAM; ComfyUI's offloading workflow may behave differently, but the
actual Kaggle GPU, VRAM and render speed must be measured before production
adoption. Model files total roughly 17 GB before ComfyUI, temporary downloads,
caches and outputs, which is why the installer uses a 28 GiB free-space
preflight.

Official references:
- Wan 2.2 TI2V-5B model card: https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B
- Comfy-Org Wan 2.2 TI2V-5B workflow template:
  https://github.com/Comfy-Org/workflow_templates/blob/main/templates/video_wan2_2_5B_ti2v.json

### Variable-length individual clips

The Individual Scene Writer accepts a requested shot duration from 1 to 30
seconds. The worker applies that duration to the Wan latent video node before
submitting the workflow: it reads the workflow FPS and chooses the nearest
supported Wan temporal frame count (4n+1), rather than always rendering the
bundled 81-frame/approximately 5.4-second default. The output is checked
against the requested duration (±0.75 seconds). Common 2-, 3-, 4-, 5- and
10-second requests are covered by worker regression tests. Because Wan's
frame-count structure is discrete, the delivered duration may differ by a
small fraction of a second. This individual-scene workflow still requires an
existing episode draft and stores the clip as a scene job; it is not yet a
separate standalone-clip library. The full episode rule remains exactly 111
scenes and 600 seconds.


## Offline character dialogue (Kokoro-82M)

The separate Kokoro speech engine creates local character dialogue WAV files without a paid speech API or a dedicated video GPU. Its upstream model is Apache-2.0 licensed. The standalone installer is `install-local-tts.sh`; it creates its own environment, installs the speech dependencies, and pre-downloads the model and voice presets into a local Hugging Face cache. It does not depend on the Wan video GPU installer.

Run `bash services/drama-video-generator/install-local-tts.sh` to install and pre-cache the CPU-capable speech engine independently of the GPU video host. The dialogue generator is `generate-dialogue-audio.py`. It accepts a JSON file containing a scene ID and ordered dialogue entries (speaker, text, optional voice and speed). Recurring characters have stable default preset casting: Stanley, Michael, Amara, Emeka, Peter, Mr Adeyemi, Daniel, and Lillian Nwosu. Other characters must be assigned an explicit voice ID. It writes one WAV per line, a combined scene WAV, a JSON timing manifest, and an SRT subtitle file whose cue times come from the actual synthesized speech timings. Dialogue entries may include an optional `subtitle_text` containing an approved translation; if it is absent, captions repeat the spoken text verbatim. The system does not claim to translate automatically. The scene finalizer embeds the SRT as a selectable MP4 subtitle track, and the episode assembler preserves those tracks into the final ten-minute MP4. The mixer checks that speech fits inside the shot and refuses to cut off words or fake longer footage by freezing/looping a frame. It then fully decodes the resulting MP4. Audio timing metadata is not proof of mouth synchronization.

Kokoro's released English voices are American and British English; they are not Nigerian-accent-specific and are not voice clones of actors. The voice presets should be auditioned and approved before final episode use. Very short dialogue lines may sound less natural; upstream guidance recommends care with utterances shorter than roughly 10–20 tokens. This engine supplies dialogue and timed subtitle tracks. The mixer supports supplied music, ambience, and timed sound-effect files through a manifest, but the worker does not yet automatically retrieve or generate those assets for queued scenes. Automatic music/effects generation and fully automated lip-sync are not verified.

### Public starter model files (automatically downloaded by installer)

The installer runs `download-wan21-models.py` and downloads these public Apache-2.0 files from `Comfy-Org/Wan_2.1_ComfyUI_repackaged`:

- `split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors`
- `split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors`
- `split_files/vae/wan_2.1_vae.safetensors`

The downloader skips files already installed. It does not need a model-provider API key. This starter model produces silent video only. The current worker adds a separately synthesized Kokoro dialogue track to every generated shot before accepting it; jobs without a non-empty dialogue array are rejected. This creates an audible scene, but it does not by itself provide lip-synchronization, Nigerian-accent voice acting, music, ambience, or sound effects.

## Current official LTX-2.5 template model files

Use the exact filenames from the official `video_ltx2_5_t2v.json` template (the prompt-enhancer model is optional and can remain disabled):

- `models/diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors`
- `models/text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors`
- `models/vae/ltx-2.5-video-vae-bf16.safetensors`
- `models/vae/ltx-2.5-audio-vae-bf16.safetensors`
- `models/latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors`

The optional prompt enhancer uses `gemma4_e2b_it_int8_convrot.safetensors` under `models/text_encoders/`; keep prompt enhancement disabled unless that file is installed.

### Bundled queue workflow

The default workflow is `wan21-t2v-1.3b-api.json`. It uses the standard ComfyUI Wan 2.1 nodes (UNETLoader, CLIPLoader, VAELoader, CLIPTextEncode, EmptyHunyuanLatentVideo, ModelSamplingSD3, KSampler, VAEDecode, CreateVideo and SaveVideo). The worker injects each scene's prompt into `{{DRAMA_PROMPT}}` and the negative prompt into `{{DRAMA_NEGATIVE_PROMPT}}`. Both the episode planner and the single-scene enqueue command use this file automatically; pass `--workflow` only when intentionally overriding it.

This is a self-hosted local ComfyUI workflow, not the paid Wan API node or Comfy Cloud. A passing static test confirms the JSON structure and prompt injection only. It does not prove the model loads on a particular GPU, that ComfyUI's installed version accepts every node, or that a scene has rendered. The first GPU render must still be run and fully decoded before production can begin.


Official references:
- ComfyUI Wan 2.1 workflow template: https://github.com/Comfy-Org/workflow_templates/blob/main/templates/text_to_video_wan.json
- ComfyUI API workflow format: https://docs.comfy.org/development/core-concepts/workflow
- LTX ComfyUI integration and hardware guidance: https://docs.ltx.io/open-source-model/integration-tools/comfy-ui/
- LTX-2.5 ComfyUI nodes and workflows: https://github.com/Lightricks/ComfyUI-LTXVideo
- ComfyUI documentation: https://docs.comfy.org/


## Local dialogue lip-sync (MuseTalk 1.5)

The optional adapter `run-musetalk-lipsync.py` calls the upstream MuseTalk 1.5 inference CLI against an already-generated video shot and a Kokoro dialogue WAV. MuseTalk modifies the visible face region using the audio; it does not generate the actor, body movement, scene, or original dialogue.

Install the official MuseTalk repository and its dependencies in a separate Python 3.10/CUDA 11.7-compatible environment on the GPU host, following the upstream instructions. Download the MuseTalk 1.5 model assets and their supporting models into that checkout. Do not run the MuseTalk installer inside the ComfyUI/Kokoro environments: their Python/CUDA dependency sets are different. The upstream project recommends 25 fps input; its README reports 30+ fps on a Tesla V100 for its realtime path and a tested 4 GB RTX 3050 Ti laptop configuration for an 8-second fp16 demo, but those figures are not a guarantee for every shot or setup.

Example (run inside the MuseTalk Python environment):

```bash
python services/drama-video-generator/run-musetalk-lipsync.py \\
  --musetalk-root /opt/MuseTalk \\
  --python /opt/musetalk-venv/bin/python \\
  --video /path/to/generated-shot.mp4 \\
  --audio /path/to/scene-dialogue.wav \\
  --unet-model /opt/MuseTalk/models/musetalkV15/unet.pth \\
  --unet-config /opt/MuseTalk/models/musetalkV15/musetalk.json \\
  --output-dir /path/to/lipsync-output
```

Before inference, the adapter checks the Kokoro timing manifest against the actual WAV and shot duration. It refuses multi-speaker shots because one audio track must not animate the wrong visible actor; split dialogue into separate single-speaker shots first. The adapter writes a one-task YAML config, invokes MuseTalk's official `scripts.inference` module, locates the newly generated MP4, and checks for both audio/video streams plus a complete FFmpeg decode. It fails if inference produces no new playable MP4. A successful technical check is not a visual quality score: inspect mouth movement, identity preservation, face framing and timing before approving a scene. MuseTalk documents known limitations including 256×256 face-region processing, some identity-detail loss and frame-to-frame jitter. Other bundled model components retain their own licenses; review those before commercial use.

Official project and installation instructions: https://github.com/TMElyralab/MuseTalk

## Collect completed scenes for episode assembly

After every queued scene for an episode is `ready`, run:

```bash
python services/drama-video-generator/collect-ready-episode-scenes.py \
  --episode-id <existing-episode-uuid> \
  --output-dir /path/to/episode-001
```

The collector uses the existing server-side Supabase credentials, reads the episode number/title/release date from the episode row, verifies that every scene job is ready and numbered contiguously from Scene 001, downloads each private MP4 into a local `scenes/` folder, and writes `episode-manifest.json`. It never changes statuses or publishes. It refuses partial scene sets and does not overwrite an existing manifest or scene file. Then pass that manifest to `assemble-drama-episode.py`; the assembler independently checks every file, full-decodes all clips, and enforces the 600-second episode runtime.

## Register the assembled episode for review

After scene collection and successful local assembly, register the final MP4:

```bash
python services/drama-video-generator/register-assembled-episode.py \
  --episode-id <existing-episode-uuid> \
  --video /path/to/episode-001.mp4 \
  --manifest /path/to/episode-001/episode-manifest.json
```

The automatic finalizer now performs a fourth packaging stage after the validated master MP4 is assembled: it creates six-second HLS transport-stream segments and a VOD playlist, extracts the first embedded subtitle track to WebVTT when present, then calls the registrar with `--hls-dir`. The registrar verifies the playlist is complete, its segment references are safe, every segment is below the active per-object ceiling, and the playlist durations total 600 seconds before uploading segments and playlist. The playlist is registered as the episode media path and the episode enters `quality_check` only after the upload and database update are confirmed. The MP4 master is not uploaded as one object on Supabase Free. Legacy single-MP4 registration remains available only when no `--hls-dir` is supplied and the file fits the active single-object limit. HLS storage does not approve or publish an episode.

## Episode and scene marking

Apply `supabase/migrations/202612060007_drama_episode_production_marking.sql` and `supabase/migrations/202612060008_unique_drama_episode_numbers.sql` before using the production approval flow. Apply `supabase/migrations/202612060009_drama_engine_pause_resume.sql` to enable the persistent admin pause/resume buttons. Pausing prevents new jobs from being claimed; a scene already in progress is allowed to finish and keep its lease safely. The unique-number migration deliberately stops if legacy duplicate episode numbers exist; it does not silently rename or delete episodes. Each episode keeps its existing episode number, title and release date, and gains a separate production lifecycle: queued, rendering, assembling, quality_check, approved, published, failed or paused. Scene jobs expose a generated label such as `Scene 001` alongside their existing queue status.

The episode conversion background task moves production status to rendering and then quality_check (or failed). The scene-job database trigger also moves an episode to rendering when a worker claims a scene and to failed when a scene fails; it deliberately does not mark the episode quality-check-ready merely because individual scenes finish. The final assembly-and-registration handoff alone moves a generated episode into quality_check. The queue worker now checks the just-completed episode after each scene and periodically scans for interrupted completed batches; once all 111 scene jobs are ready and total 600 seconds, it atomically claims the episode, collects the private clips, assembles the exact 10-minute MP4 and registers it for Admin quality review. Failed assembly releases the claim for retry; stale claims older than three hours are recovered. This pipeline never approves or publishes the episode. The admin episode endpoint now accepts `action: "approve"` only when the administrator confirms `playback_verified: true`, `quality_check_passed: true`, and `visual_reviewed: true`; it records the review timestamps and approved state. The publish action independently requires a fresh `playback_verified: true` confirmation plus the complete approval record, and changes production status to published only after the social post and episode update succeed. A planned release date never auto-publishes an episode.

The admin Episode Library now displays padded episode numbers, planned release dates and production states. It requires full playback with sound before showing the review/approval action, then requires another full playback before publication. The API independently enforces the approval record, so bypassing the screen does not bypass the publish guard. The assembly manifest must also contain `episode_number` (positive integer), `title`, `release_date` (`YYYY-MM-DD`) and the ordered `scenes` array. The final MP4 receives container metadata for `Episode NNN — title`, episode number, release date and series name; the assembler validates these fields before writing the deliverable.

## Environment

Required:
- SUPABASE_URL: existing project URL.
- SUPABASE_SERVICE_ROLE_KEY: server-only service key.
- COMFYUI_URL: private URL of the owner's self-hosted ComfyUI API. Without this setting, the Render container deliberately runs only the converter/health service and does not claim generation jobs.
- DRAMA_VIDEO_CONVERTER_SECRET: existing server-only converter ticket secret.

Optional:
- DRAMA_MEDIA_BUCKET: defaults to aam-social-media.
- DRAMA_POLL_SECONDS: queue polling interval, defaults to 8 seconds.
- DRAMA_WORKER_ID: stable worker identifier.
- DRAMA_WORK_DIR: local scratch directory.
- DRAMA_MAX_SOURCE_BYTES: maximum ComfyUI source download size before normalization; defaults to 512 MiB to protect worker scratch storage.
- DRAMA_TTS_PYTHON: optional Python executable for the local Kokoro environment when it is separate from the worker environment; defaults to the worker's Python.
- DRAMA_MUSETALK_ROOT, DRAMA_MUSETALK_UNET_MODEL, DRAMA_MUSETALK_UNET_CONFIG: set all three to enable the worker's local MuseTalk lip-sync stage. If any is absent, the scene remains explicitly logged as `LIP_SYNC_STATUS=not_configured`; it is not represented as lip-synced. Apply `202612060006_drama_scene_lipsync_status.sql` so the worker can persist `applied` or `not_configured` on the job row.
- DRAMA_MUSETALK_PYTHON: optional Python executable for the separate MuseTalk environment; defaults to the worker Python.
- DRAMA_MUSETALK_TIMEOUT_SECONDS: MuseTalk inference timeout, defaults to 3600 seconds.
- DRAMA_MIN_VRAM_MIB: defaults to 12288 MiB (12 GiB) for the Wan 2.1 1.3B starter preflight. Override only when deliberately testing a smaller compatible model.
- DRAMA_MIN_FREE_GIB: override the default 100 GiB scratch-disk threshold when deliberately testing a smaller workflow.

## Workflow contract

Each job must contain a ComfyUI API-format workflow object (node IDs mapped to class_type and inputs). A ComfyUI canvas export with a top-level nodes array is rejected. Include {{DRAMA_PROMPT}} in the positive prompt input and optionally {{DRAMA_NEGATIVE_PROMPT}} in the negative prompt input. The worker injects the scene-specific text and refuses to run if the positive placeholder is missing. It also refuses image-only graphs unless they contain a recognized video saver (SaveVideo, VHS_VideoCombine, or LTXVSaveVideo), so a still-image workflow cannot enter the scene queue as if it could produce footage.

## Visual identity and reference-image limitations

The currently bundled `wan21-t2v-1.3b-api.json` workflow is text-to-video only. It contains a text prompt encoder, empty video latent, sampler, decoder and video saver; it does not load a character reference image, use image-to-video conditioning, or guarantee the same actor's face across separate shots. Repeating the character identity anchor, hair and wardrobe in every scene prompt improves instruction consistency but is not identity-preserving reference conditioning.

Do not describe the current workflow as supporting reference-character images, face locking, or guaranteed actor continuity. Those capabilities require a separately validated image-conditioned workflow and a real multi-shot identity test before being enabled. Until then, character appearance consistency is prompt-guided and must be visually reviewed.

## Honest production gates

- The Render Free container has no suitable video-generation GPU.
- A worker heartbeat only proves the queue process is alive; it does not prove a GPU is connected or a scene has rendered.
- The worker now publishes its first remote heartbeat synchronously before its first queue poll, then refreshes it every 10 seconds. If the initial network request fails, the background heartbeat loop continues retrying. The Admin Studio treats a heartbeat as live only while it is no more than 35 seconds old and reports ComfyUI reachability separately.
- A ready scene proves a valid video and audio stream decoded successfully; it does not prove dialogue accuracy, lip-sync, actor continuity, or a complete episode.
- A ten-minute episode requires many scenes plus dialogue/voice production and final editing. No episode is labelled complete until the final MP4 is rendered and played through.
- This repository change does not deploy anything or generate footage by itself.

## GPU host preflight

Run `bash services/drama-video-generator/host-preflight.sh` on the machine that will host ComfyUI. By default it checks for at least 12 GiB of NVIDIA VRAM for the Wan 2.1 1.3B starter model, 100 GiB of free scratch disk, FFmpeg tools, and a reachable ComfyUI API. The thresholds can be overridden only for a deliberately selected smaller model. Passing preflight does not prove model/workflow compatibility; a real test render is still required. Do not queue production scenes until that test render has video and audio and passes full decoding.

## Install on an owner-controlled Ubuntu/NVIDIA machine

Run `bash services/drama-video-generator/install-self-hosted.sh` from this repository checkout. The script checks for NVIDIA GPU memory and free disk, installs the official ComfyUI source plus the worker's Python dependencies, and can start both services locally. ComfyUI binds to loopback only; it is not exposed to the public internet.

The installer downloads the public Wan 2.1 1.3B starter model files and installs the worker dependencies. It does not accept third-party API credentials or automatically install optional custom nodes. The bundled `wan21-t2v-1.3b-api.json` workflow still requires an actual ComfyUI test render on the target GPU before real scenes can be generated.

If the Supabase environment variables are absent, the script installs the software and exits without starting the queue worker. Keep the Supabase service-role key private; never commit it to GitHub or paste it into public chat.


## Local episode assembly (approved scene files only)

Use `assemble-drama-episode.py` after all scene files have been rendered, dialogue-mixed, lip-sync reviewed, and approved. It reads a JSON manifest whose scene entries are ordered exactly as they should appear. Paths are local files relative to the manifest; the script does not download, generate, or publish media.

Example manifest:

```json
{
  "episode": "The Last Bus Home — Episode 106",
  "scenes": [
    {"scene": 1, "file": "approved/scene-001.mp4"},
    {"scene": 2, "file": "approved/scene-002.mp4"}
  ]
}
```

Run:

```bash
python services/drama-video-generator/assemble-drama-episode.py \
  --manifest episode-manifest.json \
  --output The-Last-Bus-Home-Episode-106.mp4
```

Every input must exist and pass a full audio/video decode. The assembler preserves the full source image inside a 1080×1920 portrait frame (letterboxing where necessary rather than stretching or silently cropping faces), normalizes scene audio/video, joins scenes in manifest order, and verifies the final H.264/AAC MP4 by decoding it fully. It does not invent missing scenes, dialogue, or story continuity. A technically valid assembly still requires a human playback and story/character continuity review before an episode can be marked finished.


## Temporary Kaggle GPU sessions (no-cost experiment path)

Kaggle is the first no-payment GPU experiment target. Its GPU availability and session quota are controlled by Kaggle and are not guaranteed. A notebook session is temporary; it is not a permanent GPU server or a guarantee that a ten-minute episode can be rendered in one session.

Before installing anything, run this read-only check in a Kaggle notebook after enabling its GPU accelerator:

```python
!python services/drama-video-generator/kaggle-runtime-preflight.py
```

The Kaggle preflight checks for an NVIDIA GPU with at least 12 GiB VRAM, PyTorch CUDA availability, FFmpeg/ffprobe, and at least 20 GiB free scratch space. These higher limits reduce the risk of starting a model download or render that cannot fit the available GPU or disk. It does not install packages, download weights, read secrets, contact Supabase, or start ComfyUI. A failed check means stop; do not try to force the install.

The existing `install-self-hosted.sh` is NOT a Kaggle installer. It creates a separate Python 3.13 environment, replaces PyTorch with a CUDA 13.0 build, expects 100 GiB free disk, and installs additional nodes. Do not run it in Kaggle.

For a controlled single-job smoke test, use:

```bash
python worker.py --max-jobs 1 --stop-after-seconds 3600
```

The production Kaggle notebook is configured differently after its model smoke tests pass: it processes multiple queued jobs sequentially, up to the ten-hour session claim deadline, and stops after ten minutes with an empty queue. `DRAMA_MAX_JOBS=0` means no artificial one-job limit; the ten-hour session deadline remains the upper bound. The idle timeout prevents a notebook from wasting the remaining GPU session quota while no scenes are queued. Both deadlines are checked between jobs; a job already claimed is allowed to finish. If Kaggle terminates the notebook during a job, the queue lease must expire before another worker can reclaim it.

If queue access is later enabled, store `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` only in Kaggle's private notebook Secrets and inject them into the process environment at runtime. Never put secrets in notebook cells, notebook output, datasets, GitHub, or generated media. The service-role key must never be printed. No secret is required for the preflight.

The notebook now installs both the Wan 2.1 T2V 1.3B model and the Wan 2.2 TI2V-5B hybrid model. It runs a short T2V smoke test and a separate reference-image I2V smoke test, fully decodes both outputs, and only then starts the queue worker. The normal scene route uses Wan 2.1 when no character image is saved and Wan 2.2 TI2V when a scene has a saved lead-character reference. Wan video models produce silent footage; the worker only accepts a scene when the claimed job includes non-empty dialogue and local Kokoro synthesis plus the FFmpeg audio finalizer complete successfully. Jobs without dialogue fail safely. Apply migrations `202612060004_drama_scene_dialogue_payload.sql`, `202612060005_drama_scene_expected_duration.sql`, and `202612060006_drama_scene_lipsync_status.sql` before using the updated worker. The queue/RPC returns the full row, including dialogue, approved duration and lip-sync status. Kokoro must be installed in the worker environment or configured through `DRAMA_TTS_PYTHON`. The notebook has not been run on an allocated GPU, so no real render, speed benchmark or successful I2V result is claimed.


## Kaggle quota planning

See [KAGGLE-LIMITS-AND-BATCH-PLAN.md](./KAGGLE-LIMITS-AND-BATCH-PLAN.md) for the published session, weekly-quota, storage and GPU-availability constraints. After the first real render benchmark, use `kaggle-compute-budget.py` with the measured seconds per frame and the remaining GPU hours displayed in the account. The calculator intentionally requires a measured speed; it does not invent a render-rate estimate.


## Kaggle ComfyUI bootstrap (preserve the preinstalled GPU stack)

After the read-only `kaggle-runtime-preflight.py` passes, the next controlled step is:

```bash
python services/drama-video-generator/kaggle-comfyui-bootstrap.py
```

This bootstrap clones ComfyUI into temporary scratch storage and installs its Python requirements in an isolated virtual environment with access to Kaggle's preinstalled packages. It pins the exact installed versions of PyTorch, torchvision, torchaudio, Triton and xformers where present. If pip cannot satisfy ComfyUI's requirements without changing those protected packages, installation aborts rather than replacing the GPU stack. It checks CUDA again after installation and prints the exact ComfyUI commit and launch command.

It deliberately does not download Wan/LTX model weights, install custom nodes, start the server, read Supabase secrets, or queue jobs. The model files and a model-compatible API workflow are separate later steps. This is a guarded bootstrap script, not a claim that Kaggle installation has been run or verified on an allocated user GPU.

ComfyUI's current official installation guidance recommends Python 3.12–3.14 and PyTorch 2.7 or newer; it also instructs users to install the PyTorch build appropriate to the GPU. This bootstrap does not replace the existing Kaggle PyTorch build, so a mismatch causes a safe failure instead of a forced upgrade. See the official [ComfyUI installation guidance](https://github.com/Comfy-Org/ComfyUI/blob/master/docs/installation.md).


## Scene sound mix: dialogue, ambience, music and effects

`mix-scene-audio.py` is the scene-level audio post-production stage. It takes a generated video shot and the WAV created by `generate-dialogue-audio.py`, then optionally mixes a JSON manifest of location ambience, background music and timed sound effects. Dialogue remains the foreground track; ambience and music have conservative volume ceilings; one-shot effects have explicit start times and cannot be configured to loop. The result is normalized to H.264/AAC and fully decoded before it is accepted.

Example audio-layer manifest:

```json
{
  "layers": [
    {"file": "audio/port-harcourt-street.wav", "kind": "ambience", "start_seconds": 0, "volume": 0.18, "loop": true},
    {"file": "audio/tense-score.wav", "kind": "music", "start_seconds": 0, "volume": 0.12, "loop": true},
    {"file": "audio/door-knock.wav", "kind": "sfx", "start_seconds": 14.5, "volume": 0.8, "loop": false}
  ]
}
```

Run:

```bash
python services/drama-video-generator/mix-scene-audio.py \\
  --video generated-shot.mp4 \\
  --dialogue scene-dialogue.wav \\
  --layers scene-audio-layers.json \\
  --output approved-scene.mp4
```

This mixer uses supplied sound files; it does not compose music or synthesize effects by itself. It does not perform lip-sync. MuseTalk remains a separate face-animation stage and needs shot-level active-speaker timing to avoid animating the wrong character during multi-speaker dialogue. The mixer is a new utility and has not yet been run against a real GPU-generated scene.


For one-command local scene audio finalization, use `finalize-dialogue-scene.py`. It runs Kokoro dialogue synthesis and then the scene mixer, writing a validated MP4 plus the dialogue timing manifest. Example:

```bash
python services/drama-video-generator/finalize-dialogue-scene.py \\
  --video generated-shot.mp4 \\
  --dialogue-json scene-dialogue.json \\
  --layers scene-audio-layers.json \\
  --output-dir finalized-scene
```

Omit `--layers` when no ambience/music/effects assets are ready. The command reports `lip_sync_applied: false` because this stage does not animate mouths; the separate MuseTalk step must be applied and reviewed where appropriate.


### Silent-video to dialogue integration contract

For a silent ComfyUI video job, the claimed row returned by `aam_claim_drama_generation_job` must include a JSON array named `dialogue`, for example:

```json
[
  {"speaker": "Stanley", "text": "We need to find the original page."},
  {"speaker": "Amara", "text": "Then we keep looking."}
]
```

The worker writes this array to a temporary per-job manifest, invokes `finalize-dialogue-scene.py`, validates that the result contains both video and AAC audio, fully decodes it, and only then uploads it. Set `DRAMA_TTS_PYTHON` to the Python executable in the separate Kokoro environment if the worker's Python environment does not contain Kokoro. No dialogue means a silent shot is rejected. This bridge synthesizes speech and can now invoke the separate MuseTalk adapter automatically when all three private MuseTalk model settings are configured. If they are absent, the worker logs `LIP_SYNC_STATUS=not_configured`; it does not claim lip-sync. The optional adapter validates the single-speaker timing manifest and fully decodes its output. It still does not automatically create ambience, music, or effects.

## Queueing an episode scene with dialogue

The scene hand-off is implemented by `enqueue-drama-scene.py`. It accepts an
existing episode UUID, scene number, per-scene prompt, ComfyUI **API-format**
workflow JSON, and dialogue JSON. It validates the workflow's video-save node,
the prompt placeholder, dialogue lines, and optional Kokoro voice/speed values
before inserting a job into `aam_drama_generation_jobs`.

The helper checks for an existing row with the same episode and scene and
refuses to overwrite it. Pass `--duration-seconds` when queueing a scene directly;
the episode planner supplies this value automatically. The queue table needs the
`202612060005_drama_scene_expected_duration.sql` migration for this field. It requires the worker's server-side
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment variables; never
put the service-role key in a notebook shared publicly, browser bundle, or
client-side application.

Example dialogue JSON:

```json
{
  "scene_id": "episode-106-scene-001",
  "dialogue": [
    {"speaker": "Stanley", "text": "We have to keep going."},
    {"speaker": "Amara", "text": "I know. I am with you."}
  ]
}
```

Example invocation:

```bash
python enqueue-drama-scene.py \
  --episode-id EXISTING_EPISODE_UUID \
  --scene-number 1 \
  --prompt "Stanley enters the market and looks across the quiet shop." \
  --workflow comfyui-api-workflow.json \
  --dialogue episode-106-scene-001.dialogue.json
```

This queues one scene only. It does not create the episode row, write the
episode screenplay, generate video, publish an episode, or guarantee GPU
availability. The episode-to-scene planner must supply the approved script,
character continuity prompt, workflow, and episode UUID before bulk scheduling
can safely be enabled.

## Approved episode screenplay to scene plan

`plan-drama-episode.py` converts an already approved episode script into
one validated queue-payload JSON file per scene. It does not write dialogue,
invent plot events, or contact Supabase. This separation is intentional: the
episode screenplay and character bible must be reviewed before GPU time is
used.

The script input contains an `episode_number` and ordered `scenes`. Each
scene requires a contiguous `scene_number`, `location`, `action`,
`characters`, and non-empty ordered `dialogue` array. Each named character
must have approved `appearance` and stable Kokoro `voice` entries in the
character bible; the planner assigns that voice automatically and rejects
conflicting per-line voices. Each queued scene is one camera shot and must contain dialogue from exactly one
speaking character; split conversations into alternating single-speaker shots
with consecutive scene numbers. This prevents one speaker's audio from being
applied to another actor's visible face during lip-sync. Optional fields include `time_of_day`, `continuity_notes`, and `negative_prompt`.
The character bible can also define a series-wide `visual_style`.

Example character-bible shape:

```json
{
  "visual_style": "Grounded Nigerian drama, natural cinematic lighting.",
  "characters": {
    "Stanley": {
      "appearance": "Seven-year-old Nigerian boy, short black hair, faded blue shirt.",
      "voice": "am_michael"
    },
    "Amara": {
      "appearance": "Adult Nigerian woman, braided hair, patterned dress.",
      "voice": "af_heart"
    }
  }
}
```

Example scene shape:

```json
{
  "episode_number": 106,
  "scenes": [
    {
      "scene_number": 1,
      "duration_seconds": 5,
      "location": "A modest family home in the village",
      "action": "Stanley listens quietly as Amara speaks to him.",
      "characters": ["Stanley", "Amara"],
      "time_of_day": "Early morning",
      "continuity_notes": "Continue directly from the approved preceding scene.",
      "dialogue": [
        {"speaker": "Stanley", "text": "I am listening."},
      ]
    }
  ]
}
```

Before planning or queueing, validate the complete episode's runtime.
Every camera shot needs a `duration_seconds` value from 1 to 30. The planner carries that approved value into `expected_duration_seconds` on the queue row; the worker rejects a rendered shot more than 0.75 seconds away from its target. Apply `supabase/migrations/202612060005_drama_scene_expected_duration.sql` before queueing duration-enforced jobs. Older jobs without this optional field remain processable without that duration check. The normal
episode target is exactly ten minutes (600 seconds) across exactly 111 scenes;
the Wan starter workflow produces approximately 5.405 seconds per planned
scene, and the final assembler normalizes the finished MP4 to 600.000 seconds.
The validator refuses any other scene count, missing time, scene-number gaps,
or an episode outside the one-second rounding tolerance:

```bash
python services/drama-video-generator/validate-episode-runtime.py \
  --script episode-106-approved.json
```

Run this against the complete episode script, not the one-scene illustrative
example below.

Run the planner:

```bash
python services/drama-video-generator/plan-drama-episode.py \
  --episode-id EXISTING_EPISODE_UUID \
  --script episode-106-approved.json \
  --character-bible character-bible.json \
  --workflow tested-comfyui-api-workflow.json \
  --output-dir planned/episode-106
```

The planner refuses gaps, duplicate scene numbers, unknown characters,
missing dialogue, invalid workflow payloads, missing or overlong shot durations,
and any episode that does not total 600 seconds (±1 second by default). The
planner repeats the runtime gate itself, so an incomplete script cannot be
queued merely because the separate runtime-check command was skipped. Use
`--target-seconds` and `--tolerance-seconds` only for controlled tests. It writes
job JSON files without overwriting existing files. The output is a plan, not proof that a
GPU is available or that a scene has rendered. Queue insertion remains a
separate explicit operation using the validated queue helper.

After generating the plan, validate the complete batch without inserting jobs:

```bash
python services/drama-video-generator/enqueue-planned-scenes.py \
  --plan-dir planned/episode-106 --dry-run
```

Only after that dry-run is correct, submit the plan using the worker's private
Supabase environment:

```bash
python services/drama-video-generator/enqueue-planned-scenes.py \
  --plan-dir planned/episode-106
```

The batch helper validates every file and contiguous scene number before the
first insert, then refuses duplicate episode/scene rows. Supabase inserts are
individual requests rather than a transaction; if a later insert fails, it
reports the already queued scene IDs so the operator can resume safely without
blindly resubmitting the batch.


## One-notebook Kaggle GPU runner

The repository includes [`kaggle-drama-gpu-runner.ipynb`](./kaggle-drama-gpu-runner.ipynb), a guided temporary-GPU setup for Kaggle. It runs the read-only NVIDIA/CUDA preflight, installs ComfyUI without replacing Kaggle's PyTorch stack, downloads the public Wan 2.1 starter checkpoints, starts the local API, and submits one short Wan smoke render. The notebook downloads the MP4 and fully decodes its video stream, prepares Kokoro, synthesizes a two-character dialogue sample, then muxes that dialogue onto the Wan test clip and fully decodes both streams in the resulting audiovisual MP4. This is a stronger end-to-end media smoke test, but it is still a technical sample rather than a story episode. Queue processing remains opt-in and is capped at one already-queued scene per notebook session; it requires private Kaggle Secrets named `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

A second notebook, [`colab-drama-gpu-runner.ipynb`](./colab-drama-gpu-runner.ipynb), runs the same isolated audiovisual smoke test on Google Colab. It does not connect to Supabase or claim queue jobs. Colab's free GPU access is dynamic and not guaranteed; download its temporary MP4 before the runtime ends.

This notebook is not an active GPU session: Kaggle must allocate the accelerator when the notebook is run, and Kaggle controls availability and quota. The smoke-test clip is not a story episode. The first full story scene still needs an approved episode scene payload, and the queue worker must only be enabled after the notebook's render and audio setup cells complete successfully.

## Cloudflare R2 storage (optional, server-side)

The worker can now write newly generated scene files to the existing Cloudflare
R2 account when `DRAMA_STORAGE_PROVIDER=r2` and the R2 S3 credentials are
configured. It stores an explicit `r2://<bucket>/<object-key>` reference in the
scene job record. The scene collector understands both R2 references and the
legacy relative Supabase Storage paths, so older jobs remain readable. The
assembled-episode registration script can also upload the completed MP4 to R2.

Configure these variables only in the private runtime environment of the GPU
worker: `DRAMA_STORAGE_PROVIDER=r2`, `R2_ACCOUNT_ID` (or
`CLOUDFLARE_ACCOUNT_ID`), `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, and
`R2_SECRET_ACCESS_KEY`. `R2_ENDPOINT` is optional and defaults to the account's
S3 endpoint. The Cloudflare account API token is not an S3 credential and is not
used for object uploads. Install dependencies from `requirements.txt`.

The converter can likewise write its completed MP4 to R2 when the same provider
and credentials are configured in its private host environment. Netlify's
Episode Library can generate short-lived signed R2 playback URLs when the R2
settings are configured in Netlify Functions. Supabase remains the default
storage provider; existing Supabase objects are not migrated or deleted.

The Episode Library now supports direct browser uploads to short-lived signed
R2 PUT URLs when R2 is selected, as well as the existing Supabase signed-upload
path when Supabase is selected. The converter can read either staging source,
then stores the normalized MP4 in the selected provider. The social-feed media
resolver and Episode Library playback both recognize R2 references.

R2 is not live-verified yet. It requires a bucket, scoped S3 credentials in
Netlify Functions, the converter host, and the GPU worker, plus a bucket CORS
rule allowing the exact Admin Dashboard origin for PUT uploads (and GET/HEAD
playback as needed). Keep Supabase selected until a disposable-object end-to-end
test confirms upload, conversion, signed playback, and safe deletion.

### R2 playback in the social feed

The Netlify `social-feed` function now recognizes `r2://<bucket>/<object-key>` media references and creates a short-lived private R2 playback URL. The Episode Library uses the same R2 signer for its preview URLs. Existing relative `aam-social-media` Supabase paths continue to use Supabase signed URLs. This keeps old posts playable while allowing approved R2-backed episodes to be published to the social feed. R2 credentials remain server-side; the feed returns only temporary signed URLs.

### Admin storage controls

The Admin Drama Studio includes a private R2 usage panel. It reports total object count and total bytes under the `admin/` prefix, while displaying up to 250 object entries for inspection. The deletion picker is limited to generated episode media under `admin/episodes/` and `admin/drama-generated/`. The server requires an administrator session, verifies the object belongs to the configured bucket, and refuses deletion while an episode, social post, or post thumbnail still references the exact `r2://` path. No automatic cleanup or migration is performed. Supabase remains the default and existing media is not migrated or deleted.


## Qwen multi-character opening-frame runner (opt-in; not yet smoke-tested)

The `qwen_opening_frame_runner.py` command prepares **one still opening frame** for a selected episode scene using one to three saved project character references. It is not a video renderer. The command validates the graph against the live ComfyUI `/object_info` schema before it uploads references or submits a Qwen job. It then validates the returned PNG, stores it under the private `aam-social-media` bucket, and registers it as `pending` for administrator visual review. Only a later explicit approval allows a matching Wan scene to consume it.

**Do not run this command until all of these prerequisites are true:**

1. The opening-frame approval migration `202612080001_aam_drama_opening_frame_approvals.sql` has been applied to the existing Supabase project `ftwhcqrtmfxdzokmudvu`; the table, RLS, service-role grants and private bucket have been verified.
2. The latest `drama-episodes` Netlify function containing `opening_frame_register` has been deployed by the owner.
3. The selected project has a saved character bible and a private reference image for every character passed to the command (one to three characters).
4. A GPU host is already available with ComfyUI, the Qwen-Image-Edit-2509 node classes and all three model files installed. Run the read-only `preflight-qwen-multiref.py` and `validate-qwen-api-graph-live.py` first.
5. The private runtime environment contains `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `COMFYUI_URL`, `DRAMA_EPISODES_FUNCTION_URL` (the deployed `/.netlify/functions/drama-episodes` endpoint), and a current `DRAMA_ADMIN_TOKEN`. Never paste these secrets into a notebook cell, GitHub file, chat, or log.

Example invocation after prerequisites are met:

```bash
python qwen_opening_frame_runner.py \\
  --project-id "<saved-project-uuid>" \\
  --episode-id "<saved-episode-uuid>" \\
  --scene-number 3 \\
  --characters "Stanley" "Amara" \\
  --prompt "Stanley and Amara stand together outside the family home at dawn; preserve their individual faces, clothing and proportions." \\
  --negative-prompt "No collage, no split screen, no duplicated people, no merged faces." \\
  --seed 362225868152841
```

The command creates only one pending still frame. It does not approve it, queue a Wan job, render a video, publish an episode, or deploy anything. The administrator must inspect the pending frame in the Studio and explicitly approve or reject it. A matching approved frame is then selected by the existing scene queue path. The latest GitHub branch has passed its three CI workflows, and the Supabase approval table is applied. The latest Netlify function deployment and a live GPU/ComfyUI host are still unverified. The first live run still needs a visual quality check and a separate short Wan video smoke test; successful API submission alone does not prove character consistency in motion.

No model downloads, GPU startup, database migration, or generation is performed by installing or importing this script.
