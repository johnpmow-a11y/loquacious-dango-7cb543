-- Make lip-sync completion explicit on each generated scene.
alter table public.aam_drama_generation_jobs
  add column if not exists lip_sync_status text not null default 'not_configured';

alter table public.aam_drama_generation_jobs
  drop constraint if exists aam_drama_generation_jobs_lip_sync_status_check;

alter table public.aam_drama_generation_jobs
  add constraint aam_drama_generation_jobs_lip_sync_status_check
  check (lip_sync_status in ('not_configured', 'applied'));

comment on column public.aam_drama_generation_jobs.lip_sync_status is
  'Whether the optional local MuseTalk stage was applied to this generated scene. This is not a human quality approval.';
