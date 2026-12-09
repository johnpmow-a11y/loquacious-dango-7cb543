-- Record plausible, continuous customer playback before allowing an episode approval.
-- The server, not the browser, decides when a full 600-second episode has been watched.
begin;

alter table public.aam_drama_episode_deliveries
  add column if not exists playback_watched_seconds numeric(8,3) not null default 0,
  add column if not exists playback_last_position_seconds numeric(8,3) not null default 0,
  add column if not exists playback_max_position_seconds numeric(8,3) not null default 0,
  add column if not exists playback_last_reported_at timestamptz,
  add column if not exists playback_started_at timestamptz,
  add column if not exists playback_completed_at timestamptz;

alter table public.aam_drama_episode_deliveries
  drop constraint if exists aam_drama_episode_deliveries_playback_bounds_check;
alter table public.aam_drama_episode_deliveries
  add constraint aam_drama_episode_deliveries_playback_bounds_check
  check (
    playback_watched_seconds between 0 and 600
    and playback_last_position_seconds between 0 and 600.5
    and playback_max_position_seconds between 0 and 600.5
  );

create or replace function public.aam_customer_record_drama_episode_playback(
  p_token uuid,
  p_delivery_id uuid,
  p_position_seconds numeric
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer uuid;
  v_row public.aam_drama_episode_deliveries%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_elapsed numeric := 0;
  v_delta numeric := 0;
  v_added numeric := 0;
  v_watched numeric := 0;
  v_max numeric := 0;
  v_completed boolean := false;
begin
  select customer_id into v_customer
  from public.customer_sessions
  where token = p_token and expires_at > v_now;
  if v_customer is null then raise exception 'Session expired'; end if;

  if p_position_seconds is null
     or p_position_seconds::text in ('NaN','Infinity','-Infinity')
     or p_position_seconds < 0 or p_position_seconds > 600.5 then
    raise exception 'Invalid episode playback position';
  end if;

  select * into v_row
  from public.aam_drama_episode_deliveries
  where id = p_delivery_id
    and customer_id = v_customer
    and decision = 'pending'
  for update;
  if not found then raise exception 'Pending episode review was not found'; end if;

  if v_row.playback_completed_at is not null then
    return jsonb_build_object(
      'ok', true, 'playback_completed', true,
      'watched_seconds', v_row.playback_watched_seconds,
      'max_position_seconds', v_row.playback_max_position_seconds
    );
  end if;

  if v_row.playback_started_at is null then
    if p_position_seconds > 1.5 then
      raise exception 'Episode playback must start from the beginning';
    end if;
    update public.aam_drama_episode_deliveries
    set playback_started_at = v_now,
        playback_last_reported_at = v_now,
        playback_last_position_seconds = p_position_seconds,
        playback_max_position_seconds = greatest(playback_max_position_seconds, p_position_seconds)
    where id = v_row.id
    returning * into v_row;
  else
    v_elapsed := greatest(0, pg_catalog.date_part('epoch', (v_now - v_row.playback_last_reported_at)));
    v_delta := p_position_seconds - v_row.playback_last_position_seconds;
    if v_delta > v_elapsed + 2.0 then
      raise exception 'Episode playback cannot skip ahead';
    end if;

    -- Count only short, regularly reported forward playback intervals. Long
    -- gaps (paused/background tabs) establish a new baseline but add no watch time.
    if v_elapsed between 0.5 and 12.0 and v_delta > 0 then
      v_added := least(v_delta, v_elapsed);
    end if;
    v_watched := least(600, v_row.playback_watched_seconds + v_added);
    v_max := greatest(v_row.playback_max_position_seconds, p_position_seconds);
    v_completed := v_watched >= 598
      and v_max >= 598.5
      and p_position_seconds >= 598.5;

    update public.aam_drama_episode_deliveries
    set playback_watched_seconds = v_watched,
        playback_last_position_seconds = p_position_seconds,
        playback_max_position_seconds = v_max,
        playback_last_reported_at = v_now,
        playback_completed_at = case when v_completed then v_now else playback_completed_at end
    where id = v_row.id
    returning * into v_row;
  end if;

  return jsonb_build_object(
    'ok', true,
    'playback_completed', v_row.playback_completed_at is not null,
    'watched_seconds', v_row.playback_watched_seconds,
    'max_position_seconds', v_row.playback_max_position_seconds
  );
end;
$$;

create or replace function public.aam_customer_decide_drama_episode_delivery(
  p_token uuid,
  p_delivery_id uuid,
  p_decision text,
  p_note text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer uuid;
  v_row public.aam_drama_episode_deliveries%rowtype;
  v_note text := pg_catalog.btrim(coalesce(p_note,''));
begin
  select customer_id into v_customer
  from public.customer_sessions
  where token = p_token and expires_at > pg_catalog.now();
  if v_customer is null then raise exception 'Session expired'; end if;
  if p_decision is null or p_decision not in ('approved','changes_requested') then
    raise exception 'Choose approve or request changes';
  end if;
  if pg_catalog.char_length(v_note) > 2000 then raise exception 'Review note is too long'; end if;

  select * into v_row
  from public.aam_drama_episode_deliveries
  where id = p_delivery_id and customer_id = v_customer
  for update;
  if not found then raise exception 'Episode review was not found'; end if;
  if v_row.decision <> 'pending' then raise exception 'You have already responded to this episode'; end if;
  if p_decision = 'approved' and v_row.playback_completed_at is null then
    raise exception 'Watch the complete episode before approving it';
  end if;

  update public.aam_drama_episode_deliveries
  set decision = p_decision,
      decision_note = v_note,
      decided_at = pg_catalog.now()
  where id = p_delivery_id and customer_id = v_customer and decision = 'pending'
  returning * into v_row;

  if not found then raise exception 'Episode review was not found'; end if;
  return jsonb_build_object(
    'ok', true, 'delivery_id', v_row.id,
    'decision', v_row.decision, 'decided_at', v_row.decided_at
  );
end;
$$;

revoke all on function public.aam_customer_record_drama_episode_playback(uuid,uuid,numeric) from public, anon, authenticated;
revoke all on function public.aam_customer_decide_drama_episode_delivery(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.aam_customer_record_drama_episode_playback(uuid,uuid,numeric) to service_role;
grant execute on function public.aam_customer_decide_drama_episode_delivery(uuid,uuid,text,text) to service_role;

commit;
