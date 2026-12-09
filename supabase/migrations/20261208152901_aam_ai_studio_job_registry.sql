-- All Ads Manager AI Studio job registry.
-- This is an operational registry only: generation endpoints must write jobs before
-- the admin monitor can show them. It does not charge coins or call paid providers.
begin;

create table if not exists public.aam_ai_studio_jobs (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers(id) on delete set null,
  studio_type text not null check (studio_type in ('movie','photo')),
  status text not null default 'queued'
    check (status in ('queued','processing','completed','failed','cancelled')),
  prompt text not null default '',
  provider text,
  model text,
  provider_job_id text,
  input_media_path text,
  output_media_path text,
  output_media_url text,
  error_message text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint aam_ai_studio_prompt_length check (length(prompt) <= 12000),
  constraint aam_ai_studio_error_length check (length(coalesce(error_message,'')) <= 2000)
);
create index if not exists aam_ai_studio_jobs_created_idx
  on public.aam_ai_studio_jobs(created_at desc);
create index if not exists aam_ai_studio_jobs_customer_idx
  on public.aam_ai_studio_jobs(customer_id,created_at desc);
create index if not exists aam_ai_studio_jobs_status_idx
  on public.aam_ai_studio_jobs(status,updated_at desc);

alter table public.aam_ai_studio_jobs enable row level security;
revoke all on public.aam_ai_studio_jobs from public, anon, authenticated;
grant all on public.aam_ai_studio_jobs to service_role;

create or replace function public.aam_ai_studio_jobs_touch_updated_at()
returns trigger language plpgsql set search_path=''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists aam_ai_studio_jobs_updated_at on public.aam_ai_studio_jobs;
create trigger aam_ai_studio_jobs_updated_at
before update on public.aam_ai_studio_jobs
for each row execute function public.aam_ai_studio_jobs_touch_updated_at();
revoke all on function public.aam_ai_studio_jobs_touch_updated_at() from public,anon,authenticated;
grant execute on function public.aam_ai_studio_jobs_touch_updated_at() to service_role;

commit;
