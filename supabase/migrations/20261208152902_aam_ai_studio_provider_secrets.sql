-- Private encrypted credentials for All Ads Manager AI Studio providers.
-- Ciphertext is unusable without AAM_STUDIO_SECRETS_ENCRYPTION_KEY in Netlify.
begin;

create table if not exists public.aam_ai_studio_provider_secrets (
  provider text primary key check (provider in ('genflo','fal','openai')),
  ciphertext text not null,
  iv text not null,
  auth_tag text not null,
  key_last_four text not null check (length(key_last_four) = 4),
  updated_at timestamptz not null default now()
);

alter table public.aam_ai_studio_provider_secrets enable row level security;
revoke all on public.aam_ai_studio_provider_secrets from public, anon, authenticated;
grant all on public.aam_ai_studio_provider_secrets to service_role;

commit;
