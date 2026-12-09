-- Align existing Studio provider registry with the admin key manager.
-- The Movie Studio screenplay endpoint decrypts the OpenAI key from this table.
begin;

alter table public.aam_ai_studio_provider_secrets
  drop constraint if exists aam_ai_studio_provider_secrets_provider_check;

alter table public.aam_ai_studio_provider_secrets
  add constraint aam_ai_studio_provider_secrets_provider_check
  check (provider in ('genflo', 'fal', 'openai'));

commit;
