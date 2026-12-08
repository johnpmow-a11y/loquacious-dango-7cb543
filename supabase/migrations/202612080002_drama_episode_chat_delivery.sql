-- Deliver a private Movie Studio episode into one customer's existing chat experience.
-- Customer review is recorded separately from administrator release approval.
begin;

alter table public.aam_chat_conversations
  add column if not exists platform_customer_id uuid references public.customers(id) on delete cascade;

alter table public.aam_chat_conversations
  drop constraint if exists aam_chat_conversations_conversation_type_check;
alter table public.aam_chat_conversations
  add constraint aam_chat_conversations_conversation_type_check
  check (conversation_type in ('direct','group','platform'));

create unique index if not exists aam_chat_platform_customer_unique
  on public.aam_chat_conversations(platform_customer_id)
  where conversation_type = 'platform' and platform_customer_id is not null;

alter table public.aam_chat_messages
  alter column sender_id drop not null,
  add column if not exists sender_role text not null default 'customer',
  add column if not exists sender_label text;

alter table public.aam_chat_messages
  drop constraint if exists aam_chat_messages_sender_role_check;
alter table public.aam_chat_messages
  add constraint aam_chat_messages_sender_role_check
  check (sender_role in ('customer','platform_manager'));

create table if not exists public.aam_drama_episode_deliveries (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null references public.aam_drama_episodes(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  conversation_id uuid not null references public.aam_chat_conversations(id) on delete cascade,
  message_id uuid unique references public.aam_chat_messages(id) on delete set null,
  decision text not null default 'pending'
    check (decision in ('pending','approved','changes_requested')),
  decision_note text not null default '' check (char_length(decision_note) <= 2000),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (episode_id, customer_id)
);

create index if not exists aam_drama_episode_deliveries_customer_idx
  on public.aam_drama_episode_deliveries(customer_id, created_at desc);

alter table public.aam_drama_episode_deliveries enable row level security;
revoke all on public.aam_drama_episode_deliveries from public, anon, authenticated;
grant all on public.aam_drama_episode_deliveries to service_role;

create or replace function public.aam_platform_deliver_drama_episode(
  p_episode_id uuid,
  p_customer_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_episode public.aam_drama_episodes%rowtype;
  v_conversation uuid;
  v_delivery public.aam_drama_episode_deliveries%rowtype;
  v_message uuid;
begin
  select * into v_episode
  from public.aam_drama_episodes
  where id = p_episode_id
  for share;
  if not found then raise exception 'Episode not found'; end if;
  if v_episode.status <> 'ready' or v_episode.media_path is null
     or v_episode.production_status not in ('quality_check','approved') then
    raise exception 'Only a fully assembled episode awaiting review or already approved can be delivered';
  end if;
  if not exists(select 1 from public.customers where id = p_customer_id) then
    raise exception 'Customer not found';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('aam-platform-chat:' || p_customer_id::text, 0)
  );

  select id into v_conversation
  from public.aam_chat_conversations
  where conversation_type = 'platform' and platform_customer_id = p_customer_id
  limit 1;

  if v_conversation is null then
    insert into public.aam_chat_conversations(
      conversation_type, title, owner_kind, owner_customer_id, platform_customer_id
    ) values (
      'platform', 'All Ads Manager', 'platform_manager', null, p_customer_id
    ) returning id into v_conversation;

    insert into public.aam_chat_participants(conversation_id, customer_id)
    values (v_conversation, p_customer_id)
    on conflict (conversation_id, customer_id) do nothing;
  end if;

  select * into v_delivery
  from public.aam_drama_episode_deliveries
  where episode_id = p_episode_id and customer_id = p_customer_id
  for update;

  if found then
    if v_delivery.decision <> 'pending' then
      raise exception 'This customer has already responded to this episode';
    end if;
    if v_delivery.message_id is not null then
      return jsonb_build_object(
        'ok', true, 'already_delivered', true,
        'conversation_id', v_delivery.conversation_id,
        'delivery_id', v_delivery.id,
        'message_id', v_delivery.message_id
      );
    end if;
  else
    insert into public.aam_drama_episode_deliveries(
      episode_id, customer_id, conversation_id
    ) values (p_episode_id, p_customer_id, v_conversation)
    returning * into v_delivery;
  end if;

  insert into public.aam_chat_messages(
    conversation_id, sender_id, sender_role, sender_label,
    message_type, body, media_path
  ) values (
    v_conversation, null, 'platform_manager', 'All Ads Manager',
    'video',
    'Your Movie Studio episode is ready to review. Watch the full video, save it if you wish, then approve it or request changes.',
    v_episode.media_path
  ) returning id into v_message;

  update public.aam_drama_episode_deliveries
  set message_id = v_message
  where id = v_delivery.id;

  update public.aam_chat_conversations
  set updated_at = pg_catalog.now()
  where id = v_conversation;

  return jsonb_build_object(
    'ok', true, 'already_delivered', false,
    'conversation_id', v_conversation,
    'delivery_id', v_delivery.id,
    'message_id', v_message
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

  update public.aam_drama_episode_deliveries
  set decision = p_decision,
      decision_note = v_note,
      decided_at = pg_catalog.now()
  where id = p_delivery_id
    and customer_id = v_customer
    and decision = 'pending'
  returning * into v_row;

  if not found then
    if exists(select 1 from public.aam_drama_episode_deliveries where id=p_delivery_id and customer_id=v_customer) then
      raise exception 'You have already responded to this episode';
    end if;
    raise exception 'Episode review was not found';
  end if;

  return jsonb_build_object(
    'ok', true, 'delivery_id', v_row.id,
    'decision', v_row.decision, 'decided_at', v_row.decided_at
  );
end;
$$;

-- Platform messages have no customer sender_id; they still count as unread for the recipient.
create or replace function public.aam_chat_mark_read(p_token uuid,p_conversation uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer uuid;
  v_count integer;
begin
  select customer_id into v_customer
  from public.customer_sessions
  where token = p_token and expires_at > pg_catalog.now();
  if v_customer is null then raise exception 'Session expired'; end if;
  if not exists(
    select 1 from public.aam_chat_participants
    where conversation_id = p_conversation and customer_id = v_customer
  ) then raise exception 'Conversation not found'; end if;

  insert into public.aam_chat_message_reads(message_id, customer_id)
  select m.id, v_customer
  from public.aam_chat_messages m
  where m.conversation_id = p_conversation
    and m.sender_id is distinct from v_customer
  on conflict (message_id, customer_id) do nothing;
  get diagnostics v_count = row_count;

  update public.aam_chat_participants
  set last_seen_at = pg_catalog.now()
  where conversation_id = p_conversation and customer_id = v_customer;

  return jsonb_build_object('ok', true, 'marked_read', v_count);
end;
$$;

revoke all on function public.aam_chat_mark_read(uuid,uuid) from public, anon, authenticated;
grant execute on function public.aam_chat_mark_read(uuid,uuid) to service_role;

revoke all on function public.aam_platform_deliver_drama_episode(uuid,uuid) from public, anon, authenticated;
revoke all on function public.aam_customer_decide_drama_episode_delivery(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.aam_platform_deliver_drama_episode(uuid,uuid) to service_role;
grant execute on function public.aam_customer_decide_drama_episode_delivery(uuid,uuid,text,text) to service_role;

commit;
