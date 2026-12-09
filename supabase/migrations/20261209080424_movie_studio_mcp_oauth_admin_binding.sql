-- Bind ChatGPT MCP OAuth grants to the existing All Ads Manager administrator session.
-- The OAuth user must sign in to Supabase Auth AND prove the existing admin password.
-- This does not grant admin privileges to arbitrary Supabase users.

begin;

alter table public.admin_sessions
  add column if not exists auth_user_id uuid references auth.users(id) on delete cascade;

create index if not exists admin_sessions_auth_user_expiry_idx
  on public.admin_sessions (auth_user_id, expires_at)
  where auth_user_id is not null;

create or replace function public.admin_session_bind_auth_user(p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Sign in is required to bind an administrator session.';
  end if;

  update public.admin_sessions
     set auth_user_id = auth.uid()
   where token = p_token
     and expires_at > now()
     and (auth_user_id is null or auth_user_id = auth.uid());

  return found;
end;
$function$;

revoke all on function public.admin_session_bind_auth_user(uuid) from public, anon;
grant execute on function public.admin_session_bind_auth_user(uuid) to authenticated;

commit;
