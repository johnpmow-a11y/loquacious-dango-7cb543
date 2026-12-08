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
- Customer AI Studio entry with a local-only Movie brief workspace and a Photo Editor handoff into the existing paid editing-order workflow.

## Important implementation distinctions

- The customer AI Studio's Movie mode saves a brief locally and does not submit a movie-generation job. Its Photo mode is connected to the existing paid Photo Editor order flow: it securely uploads the source photo, opens the existing Paystack payment step, and stores the instruction and preservation notes with the paid service order.
- Existing customer authentication is Supabase RPC-based: `bt_customer_login` / `create_customer` create `customer_sessions` tokens, and `bt_customer_get` validates the token and current account-access state. The customer page's `sessionStorage` check is only a UI guard; any future server-side Studio endpoint must validate the token against `customer_sessions` and enforce `bt_customer_access` server-side.
- The Movie Studio screenplay endpoint is server-side and uses the configured OpenAI environment key. Scene rendering is a separate local/remote ComfyUI GPU queue.
- The provider-key panel stores Genflo/Fal credentials encrypted at rest. `media-edit-orders.mjs` decrypts and consumes the Genflo key for paid AI Photo Editor jobs (`qwen-0925-image`) and the existing picture-to-video service. The Movie Studio scene worker does not consume those saved keys; it uses its existing ComfyUI workflow and worker configuration. Fal credentials are stored but are not consumed by these two production paths.
- The generic job registry and the Movie Studio scene queue remain separate database tables. The admin monitor now displays both without duplicating or replacing either queue.
- Customer photo editing is a real, admin-triggered paid Genflo workflow, not an instant customer-side generation. After Paystack confirms payment, an administrator opens Photo & Video Editing Orders, starts one Genflo task, refreshes its status, reviews the result, and uploads it to private storage/customer History. A saved brief or paid order alone is not a completed edit.

## Database migrations added to this branch

1. `20261208090000_aam_ai_studio_job_registry.sql`
2. `20261208120000_aam_ai_studio_provider_secrets.sql`
3. `20261208160000_aam_drama_queue_counts_and_permissions.sql`

These migrations are source-controlled. A later direct verification pass applied the AI Studio job-registry and provider-secret migrations, as well as the queue-count/permissions migration, to the existing live Supabase project. Both AI Studio tables were verified with RLS enabled and no direct browser-role access. The job registry and provider-secret table currently contain zero rows; no provider key is stored in either table.

## Live Supabase observations from the inspection

- The Movie Studio tables and prior migrations existed in the connected Supabase project.
- No movie projects, episodes, scene jobs, worker heartbeat records, or customer episode deliveries were present at inspection time.
- The engine pause control was not paused.
- The private `aam-social-media` bucket existed and contained 8 objects (approximately 15.25 MB).
- The generic AI Studio job registry and provider-secret tables are now present in the live database with RLS enabled. Both currently contain zero rows.

## Production blockers still requiring real verification

1. No live GPU worker heartbeat was present. The notebook's production worker path remains opt-in and must be deliberately started on a supported GPU host.
2. No real scene render or complete assembled episode was recorded in the live database at inspection time.
3. Capacity remains unmeasured until successful real 10-second renders exist.
4. The current Kokoro voice allow-list covers English, Spanish, French, Hindi, Italian, Japanese, Mandarin Chinese, and Brazilian Portuguese. Igbo, Yoruba, Hausa, Nigerian Pidgin, and other unsupported speech languages need a compatible voice model and validation before they can be promised as spoken output.
5. Automatic subtitle translation is not enabled; translated `subtitle_text` must currently be supplied.
6. The customer-side Photo Editor is wired to the existing paid Genflo endpoint and private result workflow. No successful Genflo task or customer output has been recorded in the live database.
7. The Genflo key is consumed by the paid photo/video editing endpoint when configured; the Movie Studio ComfyUI worker remains independent. Fal is stored but is not currently consumed by these paths.
8. The Admin Studio registry/provider migrations and Movie Studio queue-count/permissions migration have since been applied and verified in Supabase.

## Safety and deployment state

- No paid image/video provider generation was started.
- No customer coins were charged.
- No GPU worker was started.
- The two AI Studio migrations and the queue-count/permissions migration were applied directly to the existing Supabase project after schema review; no data rows were inserted.
- No PR was merged.
- No Netlify or Render deployment was performed.

The branch remains a draft for review. A successful static test suite is not proof of a live GPU render; a real end-to-end render and playback check remain necessary.
