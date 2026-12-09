# ChatGPT Movie Studio bridge setup

This bridge is a server-side entry point to the existing Movie Studio screenplay job system. It is not the All Ads Manager customer-chat delivery feature.

## What this version does

- Accepts the complete screenplay that ChatGPT wrote in the current conversation.
- Validates the 111 numbered scenes and exact 600-second runtime, then stores the screenplay as a completed job in the existing `aam_ai_studio_jobs` registry.
- Does not call the OpenAI API to generate the screenplay and does not dispatch a background screenplay-generation job.
- Returns a job ID that the read-only preflight and existing GPU queue use.

The screenplay target is 111 scenes / 600 seconds. The bridge can list existing projects and episodes, retrieve project continuity, and—after an explicit confirmation—validate and submit all 111 scenes to the existing private GPU scene queue. It reuses the Admin Studio's WAN 2.1/WAN 2.2 workflows, voice assignments and character identity locks. Approved multi-character opening frames are optional; saved lead-character references or text-to-video fallback keep scenes queueable when no frame exists. It does not approve or publish episodes. Final assembly, exact 600-second verification and signed playback retrieval remain separate steps.

## Server configuration

After the code is deployed by the repository owner, configure this Netlify environment variable:

- `DRAMA_CHATGPT_API_KEY`: a randomly generated secret of at least 32 characters. Store it only in Netlify's server-side environment variables and in the ChatGPT Action's Bearer API-key authentication settings. Never put it in the OpenAPI document, browser JavaScript, a URL, or a request body.

The existing server-side `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are also required by the existing Movie Studio job registry. The private Movie Studio bridge uses the existing service-role database access only on the server. Do not expose any server secrets to ChatGPT.

## ChatGPT Action

Use `docs/movie-studio-chatgpt-openapi.json` as the Action schema. Replace the example server URL with the deployed site's function base:

`https://YOUR-NETLIFY-SITE/.netlify/functions`

Configure Bearer API-key authentication with the value of `DRAMA_CHATGPT_API_KEY`.

### Save a screenplay written in this conversation

ChatGPT must write the complete screenplay itself, using the selected project's continuity and character bible. Then send `POST /drama-chatgpt-bridge` with `action: "import_screenplay"`, `project_id`, `episode_id`, `story_idea`, and the complete `screenplay` object. The object must contain 111 consecutive scenes totalling exactly 600 seconds, a character bible and a production bible. A successful response is HTTP 201 with `job_id` and `status: "completed"`. This only saves the script; it does not call the OpenAI API or start GPU rendering.

### Validate a screenplay

Call `POST /drama-chatgpt-bridge` with `action: "preflight_production"`, the returned `job_id`, `project_id`, and `episode_id`. Preflight checks scene timing, continuity, characters, voices, sound design and ComfyUI workflows without starting GPU work. Approved opening frames are optional; saved lead-character references or the standard text-to-video workflow are used when no matching frame exists.

### Queue an episode for GPU production

First retrieve the existing project and episode lists, import the screenplay written in the conversation, then call `POST /drama-chatgpt-bridge` with `action: "preflight_production"` to run the complete read-only scene, voice, reference and workflow validation without starting GPU work. Only after preflight passes and the user explicitly approves starting GPU rendering, send `POST /drama-chatgpt-bridge` with `action: "queue_production"`, the `job_id`, `project_id`, `episode_id`, and `confirm_gpu_generation: true`. The server revalidates all 111 scenes, exact 600-second timing, project/episode match, character identity fields, voice assignments, workflows and any supplied approved opening-frame metadata before submitting scenes. Missing opening frames do not block production; the queue uses a saved lead-character reference or standard text-to-video workflow. The action is consequential because it can start GPU work. A partial response reports the number of accepted scenes; retries use the existing unique database index on `(episode_id, scene_number)`. Queueing never approves or publishes the episode.

For an existing episode, call `GET /drama-chatgpt-bridge?episode_id=<episode_id>` to retrieve scene-job counts and current production status. A signed private `video_url` is returned only after the episode status is `ready`; it expires after one hour. This URL is a playback/download link, not a guarantee that ChatGPT renders the MP4 as a native inline video attachment. Keep the API key in the Authorization header.

## Verification boundary

CI tests validate authentication, ChatGPT-authored screenplay import, job registration, project discovery and the explicit GPU-confirmation guard. They do not verify live Netlify environment configuration, live GPU queue acceptance, the finalizer, exact 600-second MP4 output, or MP4 playback inside a ChatGPT conversation. Do not describe the complete movie-to-video workflow as operational until those stages are separately implemented and end-to-end tested.
