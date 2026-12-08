-- Persist optional ambience, music and sound-effect assignments with each scene job.
-- Asset files remain on the trusted worker host; the database stores only relative asset names and mix settings.
alter table public.aam_drama_generation_jobs
  add column if not exists audio_layers jsonb not null default '[]'::jsonb;

alter table public.aam_drama_generation_jobs
  drop constraint if exists aam_drama_generation_jobs_audio_layers_check;

alter table public.aam_drama_generation_jobs
  add constraint aam_drama_generation_jobs_audio_layers_check
  check (
    pg_catalog.jsonb_typeof(audio_layers) = 'array'
    and pg_catalog.jsonb_array_length(audio_layers) <= 20
  );

comment on column public.aam_drama_generation_jobs.audio_layers is
  'Optional sound-design layers. Stores relative trusted-worker asset paths and bounded mix settings; never public URLs or arbitrary filesystem paths.';
