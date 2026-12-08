-- Private, administrator-reviewed Qwen opening frames.
-- This migration is committed only; it has NOT been applied to Supabase.
create table if not exists public.aam_drama_opening_frames (
  id uuid primary key default gen_random_uuid(),
  movie_project_id uuid not null references public.aam_movie_studio_projects(id) on delete cascade,
  episode_id uuid null references public.aam_drama_episodes(id) on delete cascade,
  scene_number integer not null check (scene_number between 1 and 111),
  opening_frame_path text not null,
  reference_manifest jsonb not null,
  scene_prompt text not null,
  negative_prompt text not null default '',
  workflow_version text not null default 'qwen-image-edit-2509-api-v1',
  generation_seed bigint null check (generation_seed is null or generation_seed >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  reviewed_at timestamptz null,
  reviewer_label text null,
  rejection_reason text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint aam_drama_opening_frames_path_project_scope
    check (opening_frame_path like ('admin/drama-opening-frames/' || movie_project_id::text || '/%')),
  constraint aam_drama_opening_frames_manifest_count
    check (case
      when jsonb_typeof(reference_manifest) = 'array'
        then jsonb_array_length(reference_manifest) between 1 and 3
      else false
    end),
  constraint aam_drama_opening_frames_review_state
    check (
      (status = 'pending' and reviewed_at is null and reviewer_label is null and rejection_reason is null)
      or
      (status = 'approved' and reviewed_at is not null and reviewer_label is not null and rejection_reason is null)
      or
      (status = 'rejected' and reviewed_at is not null and reviewer_label is not null
        and rejection_reason is not null and length(btrim(rejection_reason)) > 0)
    )
);

create index if not exists aam_drama_opening_frames_project_status_idx
  on public.aam_drama_opening_frames (movie_project_id, status, created_at desc);
create index if not exists aam_drama_opening_frames_episode_scene_idx
  on public.aam_drama_opening_frames (episode_id, scene_number, created_at desc);

alter table public.aam_drama_opening_frames enable row level security;
revoke all on public.aam_drama_opening_frames from anon, authenticated;
grant all on public.aam_drama_opening_frames to service_role;

comment on table public.aam_drama_opening_frames is
  'Private Qwen-generated scene opening frames. Only service-role server functions may access rows; Wan handoff must require status=approved.';
