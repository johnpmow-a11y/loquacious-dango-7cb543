import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from './social-chat.mjs';

const TOKEN = '11111111-1111-4111-8111-111111111111';
async function withMockFetch(callback) {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ target, options });
    if (target.includes('/rest/v1/customer_sessions')) {
      return new Response(JSON.stringify([{ customer_id: '33333333-3333-4333-8333-333333333333' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_social_profiles')) {
      return new Response(JSON.stringify([{ adult_confirmed_at: '2026-01-01T00:00:00Z' }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    await callback(calls);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
}

test('ordinary platform chat messages do not include Movie Studio delivery state', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const customerId = '33333333-3333-4333-8333-333333333333';
  const conversationId = '44444444-4444-4444-8444-444444444444';
  const messageId = '55555555-5555-4555-8555-555555555555';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/customer_sessions')) {
      return new Response(JSON.stringify([{ customer_id: customerId }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_social_profiles')) {
      return new Response(JSON.stringify([{ adult_confirmed_at: '2026-01-01T00:00:00Z' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_chat_participants?select=conversation_id&')) {
      return new Response(JSON.stringify([{ conversation_id: conversationId }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_chat_conversations?select=id,conversation_type,title')) {
      return new Response(JSON.stringify([{
        id: conversationId, conversation_type: 'platform', title: 'All Ads Manager'
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_chat_group_members')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_chat_participants?select=customer_id&')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_chat_messages?select=')) {
      return new Response(JSON.stringify([{
        id: messageId, sender_id: null, sender_role: 'platform_manager',
        sender_label: 'All Ads Manager', message_type: 'video',
        body: 'A normal platform message.',
        media_path: null, shared_post_id: null, created_at: '2026-12-09T04:00:00Z'
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_chat_message_reads?')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.includes('/rest/v1/rpc/aam_chat_mark_read')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'GET',
      queryStringParameters: { token: TOKEN, conversation_id: conversationId }
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.conversation.conversation_type, 'platform');
    assert.equal(result.messages.length, 1);
    assert.equal(result.messages[0].sender_role, 'platform_manager');
    assert.equal(result.messages[0].creator.display_name, 'All Ads Manager');
    assert.equal(result.messages[0].message_type, 'video');
    assert.equal('episode_delivery' in result.messages[0], false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});
