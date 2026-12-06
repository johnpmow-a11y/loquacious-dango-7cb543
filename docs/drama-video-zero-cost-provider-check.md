# The Last Bus Home — zero-cost video generation feasibility
Date checked: 6 December 2026
Repository branch: add-drama-video-converter

## Objective
Find a legitimate way to produce real moving character footage and audible, synchronised dialogue without charging the user. Do not use Genflo. Do not enable paid fallback, automatic top-up, or subscriptions.

## Candidates requiring validation

### Agnes AI Video 2.5 / Video 2.5 Flash
The official Agnes website advertises Agnes Video 2.5 and Video 2.5 Flash, says it offers free API access, and describes cinematic video with synchronized audio. This is the most promising candidate to validate first because the synchronized-audio claim may reduce the separate dialogue/lip-sync burden.

Official website: https://agnes-ai.com/

Not yet verified:
- Exact official API endpoint, request/response schema and model identifiers.
- Whether the video models themselves are included in the free API allowance.
- Quota, rate limits, duration/resolution caps, regional/account eligibility.
- Whether the output can be used in this project and retained for editing.
- Character-reference consistency across multiple shots.

No key has been supplied or configured, and no generation request has been made. Do not claim this integration works until a real free test is completed.

### Zhipu BigModel CogVideoX-Flash
Provider references identify CogVideoX-Flash as a free text-to-video and image-to-video model. It is a possible short-shot generator, but it does not by itself prove character continuity or synchronized speech/audio.

Official provider portal: https://open.bigmodel.cn/
Official pricing page: https://bigmodel.cn/pricing
Model family documentation: https://github.com/zai-org/CogVideo

Not yet verified directly against current official docs:
- Exact generation task endpoint and request fields.
- Free quota and account verification requirements for this user's region.
- Whether outputs are licensed for the intended publication.
- Whether any audio is generated; do not assume it is.
- Character consistency and quality.

No key has been supplied or configured, and no generation request has been made.

### Local open-weight video models
Open models such as CogVideoX can avoid per-call API fees, but they still require local compute and a suitable GPU. The known deployment is a free Render service and is not a GPU workstation. Do not try to run diffusion video generation on the current free Render converter.

## Safe test procedure
1. Confirm official model ID, API schema, terms, free allowance, and account eligibility.
2. Configure only the exact free model; disable paid models and paid fallback.
3. Use a short non-canonical proof-of-performance scene, not an episode or unrecovered script passage.
4. Preserve original prompts, outputs and metadata.
5. Inspect real motion, facial/character stability, voice/audio, lip-sync, export and playback.
6. Only promote a provider to production after a successful test. Otherwise mark it blocked and retain all source assets.

## Production caveats
A free API listing does not mean unlimited usage, guaranteed availability, or zero verification requirements. A video model producing a short clip does not automatically produce a ten-minute episode. A ten-minute episode still requires many consistent shots, continuity control, dialogue/audio assembly, editing, storage, conversion, and playback verification.

Never put provider secrets in browser code, commit history, client logs, or public documentation. Never silently incur charges.
