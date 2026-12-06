-- Durable conversion-job ledger for The Last Bus Home / AAM Drama.
-- Additive only: does not alter or delete existing episode rows or media objects.
create table if not exists public.aam_drama_conversion_jobs (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null references public.aam_drama_episodes(id) on delete restrict,
  source_media_path text not null,
  output_media_path text,
  status text not null default 'queued'
    check (status in ('queued','running','ready','failed','cancelled')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  lease_owner text,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists aam_drama_conversion_jobs_queue_idx
  on public.aam_drama_conversion_jobs (created_at)
  where status = 'queued';

create index if not exists aam_drama_conversion_jobs_lease_idx
  on public.aam_drama_conversion_jobs (lease_expires_at)
  where status = 'running';

create unique index if not exists aam_drama_conversion_jobs_one_active_episode_idx
  on public.aam_drama_conversion_jobs (episode_id)
  where status in ('queued','running');

alter table public.aam_drama_conversion_jobs enable row level security;

-- No client-facing policies are created. Server-side service-role operations
-- are required to read or mutate this internal job ledger.
