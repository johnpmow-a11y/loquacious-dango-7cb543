-- Store each movie or series as an independent project.
create table if not exists public.aam_movie_studio_projects (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  genre text not null default 'Drama' check (char_length(genre) between 1 and 80),
  logline text not null default '' check (char_length(logline) <= 2000),
  project_data jsonb not null default '{"episodes": [], "characters": [], "continuity_notes": ""}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists aam_movie_studio_projects_updated_idx
  on public.aam_movie_studio_projects (updated_at desc);

comment on table public.aam_movie_studio_projects is
  'Independent movie and series projects managed by the All Ads Manager Movie Studio.';
