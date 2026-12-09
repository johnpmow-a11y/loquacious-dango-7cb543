-- Private episode production queue. A row cannot be marked ready without a
-- completed MP4 path; only the server-side admin function can change state.
create table if not exists public.aam_drama_episodes (
  id uuid primary key default gen_random_uuid(),
  episode_number integer not null unique check (episode_number between 1 and 10000),
  title text not null check (char_length(title) between 1 and 160),
  synopsis text not null default '' check (char_length(synopsis) <= 3000),
  release_at timestamptz not null,
  status text not null default 'draft' check (status in ('draft','ready','publishing','published','failed')),
  media_path text,
  social_post_id uuid references public.aam_social_posts(id) on delete set null,
  published_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint aam_drama_episode_mp4_path check (media_path is null or (media_path like 'admin/episodes/%' and media_path ilike '%.mp4' and media_path not like '%..%')),
  constraint aam_drama_ready_requires_video check (status not in ('ready','publishing','published') or media_path is not null)
);
create index if not exists aam_drama_episodes_release_idx on public.aam_drama_episodes(status, release_at);
alter table public.aam_drama_episodes enable row level security;
revoke all on public.aam_drama_episodes from anon, authenticated;
