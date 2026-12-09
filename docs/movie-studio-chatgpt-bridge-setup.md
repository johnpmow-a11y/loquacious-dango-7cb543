# ChatGPT Movie Studio bridge setup

This bridge is a server-side entry point to the existing Movie Studio screenplay job system. It is not the All Ads Manager customer-chat delivery feature.

## What this version does

- Accepts a natural-language movie brief from an authenticated ChatGPT Action.
- Creates a screenplay job in the existing `aam_ai_studio_jobs` registry.
- Dispatches it through the existing private `drama-screenplay-ai-background` worker.
- Returns a job ID and exposes a status endpoint that returns the completed screenplay.

The screenplay target is 111 scenes / 600 seconds. The bridge can list existing projects and episodes, retrieve project continuity, and—after an explicit confirmation—validate and submit all 111 scenes to the existing private GPU scene queue. It reuses the Admin Studio's WAN 2.1/WAN 2.2 workflows, voice assignments, character identity locks and administrator-approved multi-character opening frames. It does not approve or publish episodes. Final assembly, exact 600-second verification and signed playback retrieval remain separate steps.

## Server configuration

After the code is deployed by the repository owner, configure this Netlify environment variable:

- `DRAMA_CHATGPT_API_KEY`: a randomly generated secret of at least 32 characters. Store it only in Netlify's server-side environment variables and in the ChatGPT Action's Bearer API-key authentication settings. Never put it in the OpenAPI document, browser JavaScript, a URL, or a request body.

The existing server-side `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are also required by the existing Movie Studio job registry. The background dispatcher uses the existing internal scheduler authentication helper and Netlify's `URL` environment variable. Do not expose any of these server secrets to ChatGPT.

## ChatGPT Action

Use `docs/movie-studio-chatgpt-openapi.json` as the Action schema. Replace the example server URL with the deployed site's function base:

`https://YOUR-NETLIFY-SITE/.netlify/functions`

Configure Bearer API-key authentication with the value of `DRAMA_CHATGPT_API_KEY`.

### Start a screenplay

Send `POST /drama-chatgpt-bridge` with:

- `story_idea` (required): natural-language brief.
- `production_profile` (optional): country, language, accent, subtitle language and visual direction.
- `continuity_context` (optional): project bible, character bible and previous-episode continuity.

A successful response is HTTP 202 and includes `job_id`. A 202 means the screenplay job was accepted by the existing background worker; it does not mean the screenplay is finished or that GPU rendering has begun.

### Check a screenplay

Call `GET /drama-chatgpt-bridge?job_id=<job_id>` until the status is `completed` or `failed`. A completed response includes the screenplay JSON.

### Queue an episode for GPU production

First retrieve the existing project and episode lists, then check that the screenplay job is `completed`. Call `POST /drama-chatgpt-bridge` with `action: "preflight_production"` to run the complete read-only scene, voice, reference and workflow validation without starting GPU work. Only after preflight passes and the user explicitly approves starting GPU rendering, send `POST /drama-chatgpt-bridge` with `action: "queue_production"`, the `job_id`, `project_id`, `episode_id`, and `confirm_gpu_generation: true`. The server revalidates all 111 scenes, exact 600-second timing, project/episode match, character identity fields, voice assignments, workflows and approved multi-character opening frames before submitting any scene. The action is consequential because it can start GPU work. A partial response reports the number of accepted scenes; retries use the existing durable scene idempotency keys. Queueing never approves or publishes the episode.

For an existing episode, call `GET /drama-chatgpt-bridge?episode_id=<episode_id>` to retrieve scene-job counts and current production status. A signed private `video_url` is returned only after the episode status is `ready`; it expires after one hour. This URL is a playback/download link, not a guarantee that ChatGPT renders the MP4 as a native inline video attachment. Keep the API key in the Authorization header.

## Verification boundary

CI tests validate authentication, job registration, private background dispatch, project discovery and the explicit GPU-confirmation guard. They do not verify live Netlify environment configuration, a live OpenAI call, live GPU queue acceptance, the finalizer, exact 600-second MP4 output, or MP4 playback inside a ChatGPT conversation. Do not describe the complete movie-to-video workflow as operational until those stages are separately implemented and end-to-end tested.
