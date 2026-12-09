-- Persist the screenplay-approved target for each generated shot.
alter table public.aam_drama_generation_jobs
  add column if not exists expected_duration_seconds numeric(6,3);

alter table public.aam_drama_generation_jobs
  drop constraint if exists aam_drama_generation_jobs_expected_duration_check;

alter table public.aam_drama_generation_jobs
  add constraint aam_drama_generation_jobs_expected_duration_check
  check (
    expected_duration_seconds is null
    or expected_duration_seconds between 1 and 30
  );

comment on column public.aam_drama_generation_jobs.expected_duration_seconds is
  'Approved screenplay shot duration. Worker rejects generated output outside ±0.75 seconds.';
