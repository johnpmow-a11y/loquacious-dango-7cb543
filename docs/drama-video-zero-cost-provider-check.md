# The Last Bus Home — zero-cost video generation feasibility
Date checked: 6 December 2026

Correction: Agnes's official developer catalog reviewed on this date documents `agnes-video-v2.0`; do not assume a 2.5 video model or a guaranteed free daily video allowance. The free/default published limit is 1 actual video request per minute; the 500-second daily quota is shown for subscription plans.
Repository branch: add-drama-video-converter

## Objective
Find a legitimate way to produce real moving character footage and audible, synchronised dialogue without charging the user. Do not use Genflo. Do not enable paid fallback, automatic top-up, or subscriptions.

## Candidates requiring validation

### Agnes AI video API
The official Agnes AI model catalog documents asynchronous video generation through `POST /v1/videos`, followed by polling with the returned `video_id` and model name. The official catalog currently lists `agnes-video-v2.0`; newer public skill/catalog material also lists `agnes-video-2.5` and `agnes-video-2.5-flash`, so model IDs must be checked against the live account docs before implementation. The documented 500-second daily quota belongs to paid Token Plan subscription tiers, not a guaranteed free allowance. A separate official catalog page lists a limited-time $0/sec promotion for the Flash model; a promotion is not a durable zero-cost guarantee. The base 2.5 model is listed at $0.025/sec at 720p and higher rates for larger output. Never submit a production job until the account UI confirms a $0 charge for the exact model and request.

Official developer documentation: https://agnes-ai.com/doc/overview
Official API platform: https://platform.agnes-ai.com/

Not yet verified:
- Whether this user's account has video-model access and a genuinely free usable quota.
- Current exact model identifier and request schema exposed to this account (public model references have changed).
- Whether the current model generates usable synchronized dialogue/audio; a video endpoint and visual motion alone do not establish this.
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


## Durable conversion architecture decision (6 December 2026)
The current Render Free web service is not a safe long-running worker: free services spin down after 15 minutes without inbound traffic, can restart at any time, and have an ephemeral filesystem. Temporary files and in-memory job flags therefore cannot be the source of truth. See the official [Render free service limits](https://render.com/docs/free).

Supabase Storage supports TUS resumable uploads, which is appropriate for large episode-source files and unstable mobile networks. See the official [Supabase resumable upload guide](https://supabase.com/docs/guides/storage/uploads/resumable-uploads).

An additive migration has been prepared at `supabase/migrations/202612060001_drama_conversion_jobs.sql`. It creates a durable job ledger with a lease, heartbeat, attempts, source/output paths, and a unique active-job constraint. It has NOT been applied to the database. The three episode metadata columns already added in the live project are separate and were verified. The migration is not yet wired into a worker; do not claim resumable 10-minute conversion is implemented until the worker claims jobs transactionally, heartbeats leases, writes intermediate/output objects to Storage, and recovers expired leases after restart.

A full-length episode target requires a separate production pipeline: resumable source upload, durable job queue, segment-based or streaming FFmpeg processing, persisted intermediate segments, final remux, codec/duration/size validation, then actual complete playback with sound. Do not merely increase the current 180-second cap or 240-second FFmpeg timeout.


## Playback gate hardening (6 December 2026)
The Episode Library browser gate now requires a real uninterrupted playback run from beginning to end, with the player unmuted and volume above zero. It detects seeking/skipping, playback gaps, mute changes, and media errors; any such event prevents the Publish button from unlocking. This is a client-side operational safeguard, not cryptographic proof against a deliberately forged API request. The converted MP4 still requires H.264/yuv420p video and an AAC audio stream at server-side FFprobe validation. The playback-verifier JavaScript snippet was isolated and syntax-checked after the change. No production playback was claimed because there is no generated episode media to test yet.
