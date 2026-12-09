-- Remote GPU worker heartbeat. This lets the admin dashboard see Kaggle/remote
-- workers without incorrectly checking for a process on the Render converter host.
create table if not exists public.aam_drama_worker_heartbeats (
  worker_id text primary key,
  status text not null check (status in ('active', 'stopped')),
  last_seen_at timestamptz not null,
  comfyui_reachable boolean not null default false,
  host_name text
);
alter table public.aam_drama_worker_heartbeats enable row level security;
revoke all on public.aam_drama_worker_heartbeats from public, anon, authenticated;
grant select, insert, update, delete on public.aam_drama_worker_heartbeats to service_role;
create index if not exists aam_drama_worker_heartbeats_last_seen_idx
  on public.aam_drama_worker_heartbeats (last_seen_at desc);
comment on table public.aam_drama_worker_heartbeats is
  'Private liveness records published by remote GPU workers such as Kaggle; never expose host details to regular users.';