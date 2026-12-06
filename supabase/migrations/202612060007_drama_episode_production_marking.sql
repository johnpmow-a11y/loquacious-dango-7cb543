-- Explicit production lifecycle and scene labels for the drama studio.
-- Existing Episode Library status remains intact for upload/conversion compatibility.
alter table public.aam_drama_episodes
  add column if not exists production_status text not null default 'queued',
  add column if not exists quality_check_passed_at timestamptz,
  add column if not exists visual_reviewed_at timestamptz,
  add column if not exists approved_at timestamptz;

alter table public.aam_drama_episodes
  drop constraint if exists aam_drama_episodes_production_status_check;
alter table public.aam_drama_episodes
  add constraint aam_drama_episodes_production_status_check
  check (production_status in ('queued','rendering','quality_check','approved','published','failed','paused'));

-- Preserve the true state of records that were already converted or published.
update public.aam_drama_episodes
set production_status = case
  when status = 'published' then 'published'
  when status = 'publishing' then 'rendering'
  when status = 'ready' then 'quality_check'
  when status = 'failed' then 'failed'
  else production_status
end
where production_status = 'queued';

alter table public.aam_drama_generation_jobs
  add column if not exists scene_label text
  generated always as ('Scene ' || lpad(scene_number::text, 3, '0')) stored;

comment on column public.aam_drama_episodes.production_status is
  'Drama production lifecycle, separate from legacy Episode Library upload/conversion status.';
comment on column public.aam_drama_episodes.quality_check_passed_at is
  'Set only after technical media checks and complete playback validation pass.';
comment on column public.aam_drama_episodes.visual_reviewed_at is
  'Set only after a human visually reviews the complete episode.';
comment on column public.aam_drama_episodes.approved_at is
  'Set only by the admin approval action after both quality and visual review.';
comment on column public.aam_drama_generation_jobs.scene_label is
  'Stable human-readable scene number, e.g. Scene 001.';
