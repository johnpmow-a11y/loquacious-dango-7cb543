-- Keep the internal scene queue inaccessible to browser roles and expose exact
-- all-time status totals only through a service-role-only aggregate function.
revoke all on table public.aam_drama_generation_jobs from public, anon, authenticated;
grant select, insert, update on table public.aam_drama_generation_jobs to service_role;

create or replace function public.aam_drama_generation_job_counts()
returns table(job_status text, job_count bigint)
language sql
security definer
set search_path = ''
as $$
  select status::text, count(*)::bigint
  from public.aam_drama_generation_jobs
  group by status
$$;

revoke all on function public.aam_drama_generation_job_counts() from public, anon, authenticated;
grant execute on function public.aam_drama_generation_job_counts() to service_role;

comment on function public.aam_drama_generation_job_counts() is
  'Returns exact all-time scene queue counts for the trusted Movie Studio admin monitor; callable only by service_role.';
