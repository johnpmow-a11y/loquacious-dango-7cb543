-- Correct the fully qualified built-in trim call used by the secure queue claim RPC.
create or replace function public.aam_claim_drama_generation_job(p_worker_id text)
returns setof public.aam_drama_generation_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job_id uuid;
begin
  if p_worker_id is null
     or pg_catalog.length(pg_catalog.btrim(p_worker_id)) < 8
     or pg_catalog.length(p_worker_id) > 120 then
    raise exception 'Invalid worker identity';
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
