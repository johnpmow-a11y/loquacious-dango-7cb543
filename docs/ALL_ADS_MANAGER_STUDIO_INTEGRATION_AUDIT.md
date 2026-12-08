# All Ads Manager Studio Integration Audit

**Checked:** 8 December 2026  
**Repository:** `johnpmow-a11y/loquacious-dango-7cb543`  
**Working branch:** `safety/kaggle-worker-opt-in`  
**Pull request:** #7

## Scope

This audit joins the existing Movie Studio production engine with the earlier All Ads Manager AI Studio admin monitor, encrypted provider settings, and customer workspace. It does not create a second movie-generation pipeline.

## What is now present together on this branch

- Existing International Movie Studio inside the All Ads Manager Admin Dashboard.
- Existing project/episode library, screenplay generation and revision, character bibles, scene queue, opening-frame approval, audio mix, episode assembly, quality review, customer chat delivery, and playback attestation.
- Existing remote GPU worker heartbeat and ComfyUI status monitoring.
- Exact all-time scene-job counts via a service-role-only database function.
- An admin queue distribution chart based on those exact counts, plus the existing measured-capacity panel.
- AI Studio admin job monitor that includes both generic Movie/Photo Studio registry jobs and the existing Movie Studio scene queue.
- Admin-only encrypted Genflo/Fal provider-key management.
- Customer AI Studio entry and its existing Movie/Photo brief workspace.

## Important implementation distinctions

- The customer AI Studio page currently saves briefs in the browser. It does not yet submit a customer movie-generation job or perform a photo edit.
- Existing customer authentication is Supabase RPC-based: `bt_customer_login` / `create_customer` create `customer_sessions` tokens, and `bt_customer_get` validates the token and current account-access state. The customer page's `sessionStorage` check is only a UI guard; any future server-side Studio endpoint must validate the token against `customer_sessions` and enforce `bt_customer_access` server-side.
- The Movie Studio screenplay endpoint is server-side and uses the configured OpenAI environment key. Scene rendering is a separate local/remote ComfyUI GPU queue.
- The provider-key panel stores Genflo/Fal credentials encrypted at rest. The current Movie Studio scene worker does not consume those saved keys; it uses its existing ComfyUI workflow and worker configuration.
- The generic job registry and the Movie Studio scene queue remain separate database tables. The admin monitor now displays both without duplicating or replacing either queue.
- Customer photo editing is not yet a live generation service. Do not represent saved photo briefs as completed edits.

## Database migrations added to this branch

1. `20261208090000_aam_ai_studio_job_registry.sql`
2. `20261208120000_aam_ai_studio_provider_secrets.sql`
3. `20261208160000_aam_drama_queue_counts_and_permissions.sql`

These migrations are source-controlled but have **not** been applied to the live Supabase project by this work. The queue-count RPC and registry/provider settings will not be available in production until the branch is reviewed/merged and the migrations are applied.

## Live Supabase observations from the inspection

- The Movie Studio tables and prior migrations existed in the connected Supabase project.
- No movie projects, episodes, scene jobs, worker heartbeat records, or customer episode deliveries were present at inspection time.
- The engine pause control was not paused.
- The private `aam-social-media` bucket existed and contained 8 objects (approximately 15.25 MB).
- The new generic AI Studio job registry and provider-secret tables were not present in the live database at inspection time because their migrations had not been applied.

## Production blockers still requiring real verification

1. No live GPU worker heartbeat was present. The notebook's production worker path remains opt-in and must be deliberately started on a supported GPU host.
2. No real scene render or complete assembled episode was recorded in the live database at inspection time.
3. Capacity remains unmeasured until successful real 10-second renders exist.
4. The current Kokoro voice allow-list covers English, Spanish, French, Hindi, Italian, Japanese, Mandarin Chinese, and Brazilian Portuguese. Igbo, Yoruba, Hausa, Nigerian Pidgin, and other unsupported speech languages need a compatible voice model and validation before they can be promised as spoken output.
5. Automatic subtitle translation is not enabled; translated `subtitle_text` must currently be supplied.
6. The customer-side Photo Editor has no connected image-editing endpoint or output pipeline.
7. Saved Genflo/Fal keys are not yet consumed by the Movie Studio or Photo Editor generation endpoints.
8. The Admin Studio registry/provider migrations and the Movie Studio queue-count/permissions migration still need to be applied to Supabase after review.

## Safety and deployment state

- No paid image/video provider generation was started.
- No customer coins were charged.
- No GPU worker was started.
- No Supabase production migration was applied.
- No PR was merged.
- No Netlify or Render deployment was performed.

The branch remains a draft for review. A successful static test suite is not proof of a live GPU render; a real end-to-end render and playback check remain necessary.
