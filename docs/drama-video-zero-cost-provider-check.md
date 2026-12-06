# The Last Bus Home — zero-cost video generation feasibility
Date checked: 6 December 2026

Correction: Agnes's official developer catalog reviewed on this date documents `agnes-video-v2.0`; do not assume a 2.5 video model or a guaranteed free daily video allowance. The free/default published limit is 1 actual video request per minute; the 500-second daily quota is shown for subscription plans.
Repository branch: add-drama-video-converter

## Objective
Find a legitimate way to produce real moving character footage and audible, synchronised dialogue without charging the user. Do not use Genflo. Do not enable paid fallback, automatic top-up, or subscriptions.

## Candidates requiring validation

### Agnes AI video API
The official Agnes AI developer repository documents asynchronous video generation through `POST /v1/videos`, followed by polling with the returned `video_id`. Its published catalog currently lists `agnes-video-v2.0` as the documented video model. The public plan table lists a free/default video request rate of 1 actual request per minute; the 500-second daily quota is listed under subscription plans, not as a guaranteed free allowance. Model availability, billing and account permissions must be checked in the account before use.

Official developer documentation: https://agnes-ai.com/doc/overview
Official API platform: https://platform.agnes-ai.com/

Not yet verified:
- Whether this user's account has video-model access and a genuinely free usable quota.
- Current exact model identifier and request schema exposed to this account (public model references have changed).
- Whether generated video includes synchronized dialogue/audio; the official catalog reviewed does not establish that requirement.
- Duration/resolution caps, regional eligibility, retention and publication rights.
- Character-reference consistency across multiple shots.

No key has been supplied or configured, and no generation request has been made. Do not claim this integration works until a real free test is completed.

### Zhipu BigModel video generation
Third-party model directories list a CogVideoX-Flash option, but I did not find an authoritative current BigModel API reference confirming its model ID, task endpoint, or free quota. It is not approved for integration until the official provider documentation confirms those details.

Official provider portal: https://open.bigmodel.cn/
Official pricing page: https://bigmodel.cn/pricing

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
