-- Idempotent scheduled screenplay handoff for the existing Movie Studio job registry.
-- Null keys preserve the existing manual photo/movie job behavior.
begin;

alter table public.aam_ai_studio_jobs
  add column if not exists idempotency_key text;

create unique index if not exists aam_ai_studio_jobs_idempotency_key_uidx
  on public.aam_ai_studio_jobs(idempotency_key)
  where idempotency_key is not null;

comment on column public.aam_ai_studio_jobs.idempotency_key is
  'Optional server-generated key used to prevent duplicate scheduled Movie Studio jobs.';

commit;
