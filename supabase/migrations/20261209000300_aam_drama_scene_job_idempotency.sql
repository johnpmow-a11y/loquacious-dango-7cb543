-- Prevent duplicate scene jobs when a screenplay import is resumed or retried.
-- Existing jobs retain NULL keys and are adopted by episode/scene lookup in the
-- enqueue endpoint; no existing production jobs are deleted or rewritten.
begin;

alter table public.aam_drama_generation_jobs
  add column if not exists idempotency_key text;

create unique index if not exists aam_drama_generation_jobs_idempotency_key_uidx
  on public.aam_drama_generation_jobs(idempotency_key);

comment on column public.aam_drama_generation_jobs.idempotency_key is
  'Optional server-generated key identifying one logical Movie Studio scene job.';

commit;
