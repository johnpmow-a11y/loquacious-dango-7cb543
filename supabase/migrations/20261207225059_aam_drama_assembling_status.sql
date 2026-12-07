-- Separate the atomic final-MP4 assembly claim from ordinary scene rendering.
-- The scene-job trigger uses `rendering`; the finalizer claims `assembling` so
-- two workers cannot assemble/register the same episode at the same time.
alter table public.aam_drama_episodes
  drop constraint if exists aam_drama_episodes_production_status_check;

alter table public.aam_drama_episodes
  add constraint aam_drama_episodes_production_status_check
  check (production_status = any (array[
    'queued'::text,
    'rendering'::text,
    'assembling'::text,
    'quality_check'::text,
    'approved'::text,
    'published'::text,
    'failed'::text,
    'paused'::text
  ])) not valid;

alter table public.aam_drama_episodes
  validate constraint aam_drama_episodes_production_status_check;
