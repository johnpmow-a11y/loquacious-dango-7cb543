-- Optional per-scene dialogue payload for local TTS finalization of silent video models.
-- The queue claim RPC returns the full row, so the worker receives this JSONB field
-- without changing the RPC signature or exposing it to client roles.
alter table public.aam_drama_generation_jobs
  add column if not exists dialogue jsonb;

alter table public.aam_drama_generation_jobs
  drop constraint if exists aam_drama_generation_jobs_dialogue_array_check;

alter table public.aam_drama_generation_jobs
  add constraint aam_drama_generation_jobs_dialogue_array_check
  check (dialogue is null or pg_catalog.jsonb_typeof(dialogue) = 'array');

comment on column public.aam_drama_generation_jobs.dialogue is
  'Optional ordered Kokoro dialogue lines for silent video jobs. Each item requires speaker and text; optional voice and speed are validated by the local TTS stage.';
