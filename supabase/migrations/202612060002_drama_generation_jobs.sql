-- Durable queue for AI-generated drama scenes. Additive only; preserves all existing media.
create table if not exists public.aam_drama_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null references public.aam_drama_episodes(id) on delete restrict,
  scene_number integer not null check (scene_number > 0),
  prompt text not null check (length(prompt) between 10 and 12000),
  negative_prompt text not null default '',
  workflow jsonb not null,
  status text not null default 'queued'
    check (status in ('queued','running','ready','failed','cancelled')),
  output_media_path text,
  output_mime_type text,
  output_duration_seconds numeric(10,3),
  worker_id text,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 8),
  last_error text,
  created_at timestamptz not null default pg_catalog.now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (episode_id, scene_number)
);

create index if not exists aam_drama_generation_queue_idx
  on public.aam_drama_generation_jobs (created_at)
  where status = 'queued';
create index if not exists aam_drama_generation_lease_idx
  on public.aam_drama_generation_jobs (lease_expires_at)
  where status = 'running';

alter table public.aam_drama_generation_jobs enable row level security;

-- Claim one job atomically. Only the service_role may execute this function.
create or replace function public.aam_claim_drama_generation_job(p_worker_id text)
returns setof public.aam_drama_generation_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job_id uuid;
begin
  if p_worker_id is null or pg_catalog.length(pg_catalog.btrim(p_worker_id)) < 8 or pg_catalog.length(p_worker_id) > 120 then
    raise exception 'Invalid worker identity';
  end if;

  update public.aam_drama_generation_jobs
     set status = case when attempt_count >= max_attempts then 'failed' else 'queued' end,
         worker_id = null,
         lease_expires_at = null,
         last_error = case when attempt_count >= max_attempts
                           then coalesce(last_error, 'Worker lease expired; retry limit reached.')
                           else coalesce(last_error, 'Worker lease expired; returned to queue.') end,
         updated_at = now()
   where status = 'running' and lease_expires_at < now();

  select id into v_job_id
    from public.aam_drama_generation_jobs
   where status = 'queued' and attempt_count < max_attempts
   order by created_at
   for update skip locked
   limit 1;

  if v_job_id is null then return; end if;

  return query
  update public.aam_drama_generation_jobs
     set status = 'running',
         worker_id = p_worker_id,
         attempt_count = attempt_count + 1,
         started_at = coalesce(started_at, now()),
         heartbeat_at = now(),
         lease_expires_at = now() + interval '8 minutes',
         updated_at = now()
   where id = v_job_id
  returning *;
end;
$$;

revoke all on function public.aam_claim_drama_generation_job(text) from public, anon, authenticated;
grant execute on function public.aam_claim_drama_generation_job(text) to service_role;

-- No client policies: this is an internal server/worker queue.

-- Explicit Data API privileges for the trusted worker role only.
grant select, insert, update on table public.aam_drama_generation_jobs to service_role;
