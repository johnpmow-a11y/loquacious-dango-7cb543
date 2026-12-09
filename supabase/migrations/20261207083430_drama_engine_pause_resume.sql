-- Persistent pause/resume control for the self-hosted scene-generation queue.
-- Pausing prevents new claims; an already-running scene is allowed to finish safely.
create table if not exists public.aam_drama_engine_control (
  id smallint primary key default 1 check (id = 1),
  is_paused boolean not null default false,
  pause_reason text,
  updated_at timestamptz not null default pg_catalog.now()
);

insert into public.aam_drama_engine_control (id, is_paused)
values (1, false)
on conflict (id) do nothing;

alter table public.aam_drama_engine_control enable row level security;
revoke all on public.aam_drama_engine_control from public, anon, authenticated;
grant select, insert, update on public.aam_drama_engine_control to service_role;

-- Replace the claim RPC so pause is enforced at the database boundary.
create or replace function public.aam_claim_drama_generation_job(p_worker_id text)
returns setof public.aam_drama_generation_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job_id uuid;
  v_paused boolean;
begin
  if p_worker_id is null
     or pg_catalog.length(pg_catalog.btrim(p_worker_id)) < 8
     or pg_catalog.length(p_worker_id) > 120 then
    raise exception 'Invalid worker identity';
  end if;

  select is_paused into v_paused
    from public.aam_drama_engine_control
   where id = 1;

  if coalesce(v_paused, false) then
    return;
  end if;

  update public.aam_drama_generation_jobs
     set status = case when attempt_count >= max_attempts then 'failed' else 'queued' end,
         worker_id = null,
         lease_expires_at = null,
         last_error = case when attempt_count >= max_attempts
                           then coalesce(last_error, 'Worker lease expired; retry limit reached.')
                           else coalesce(last_error, 'Worker lease expired; returned to queue.') end,
         updated_at = pg_catalog.now()
   where status = 'running' and lease_expires_at < pg_catalog.now();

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
         started_at = coalesce(started_at, pg_catalog.now()),
         heartbeat_at = pg_catalog.now(),
         lease_expires_at = pg_catalog.now() + interval '8 minutes',
         updated_at = pg_catalog.now()
   where id = v_job_id
  returning *;
end;
$$;

revoke all on function public.aam_claim_drama_generation_job(text) from public, anon, authenticated;
grant execute on function public.aam_claim_drama_generation_job(text) to service_role;

comment on table public.aam_drama_engine_control is
  'Singleton admin control row for pausing/resuming new AI scene-generation claims.';
