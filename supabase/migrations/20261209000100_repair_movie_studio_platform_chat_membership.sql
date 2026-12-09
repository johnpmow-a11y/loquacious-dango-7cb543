-- Repair platform-chat membership whenever a Movie Studio episode is delivered.
-- Existing platform conversations must always have the recipient as a participant,
-- even if an earlier creation path left the conversation row without membership.
begin;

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
  end if;

  -- Enforce recipient membership for both new and pre-existing platform threads.
  insert into public.aam_chat_participants(conversation_id, customer_id)
  values (v_conversation, p_customer_id)
  on conflict (conversation_id, customer_id) do nothing;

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
  set conversation_id = v_conversation,
      message_id = v_message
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

revoke all on function public.aam_platform_deliver_drama_episode(uuid,uuid) from public, anon, authenticated;
grant execute on function public.aam_platform_deliver_drama_episode(uuid,uuid) to service_role;

commit;
