import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from './social-chat.mjs';

const TOKEN = '11111111-1111-4111-8111-111111111111';
const DELIVERY = '22222222-2222-4222-8222-222222222222';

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
    if (target.includes('/rest/v1/rpc/aam_customer_record_drama_episode_playback')) {
      return new Response(JSON.stringify({ ok: true, playback_completed: false, watched_seconds: 5, max_position_seconds: 5 }), { status: 200 });
    }
    if (target.includes('/rest/v1/rpc/aam_customer_decide_drama_episode_delivery')) {
      return new Response(JSON.stringify({ ok: true, delivery_id: DELIVERY, decision: 'approved' }), { status: 200 });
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

test('customer can submit an episode delivery decision through authenticated chat', async () => {
  await withMockFetch(async calls => {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'episode_delivery_decision',
        delivery_id: DELIVERY,
        decision: 'approved',
        note: 'The episode looks good.'
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.decision, 'approved');
    const rpcCall = calls.find(call => call.target.includes('/rpc/aam_customer_decide_drama_episode_delivery'));
    assert.ok(rpcCall);
    assert.deepEqual(JSON.parse(rpcCall.options.body), {
      p_token: TOKEN,
      p_delivery_id: DELIVERY,
      p_decision: 'approved',
      p_note: 'The episode looks good.'
    });
  });
});

test('chat rejects invalid episode review decisions before calling the database', async () => {
  await withMockFetch(async calls => {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'episode_delivery_decision',
        delivery_id: DELIVERY,
        decision: 'publish',
        note: ''
      })
    });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /valid episode review response/i);
    assert.equal(calls.some(call => call.target.includes('/rpc/aam_customer_decide_drama_episode_delivery')), false);
  });
});


test('customer playback progress is recorded by the server through authenticated chat', async () => {
  await withMockFetch(async calls => {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'episode_delivery_playback',
        delivery_id: DELIVERY,
        position_seconds: 5.1
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.playback_completed, false);
    const rpcCall = calls.find(call => call.target.includes('/rpc/aam_customer_record_drama_episode_playback'));
    assert.ok(rpcCall);
    assert.deepEqual(JSON.parse(rpcCall.options.body), {
      p_token: TOKEN,
      p_delivery_id: DELIVERY,
      p_position_seconds: 5.1
    });
  });
});

test('chat rejects invalid playback positions before database access', async () => {
  await withMockFetch(async calls => {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'episode_delivery_playback',
        delivery_id: DELIVERY,
        position_seconds: 601
      })
    });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /valid episode playback position/i);
    assert.equal(calls.some(call => call.target.includes('/rpc/aam_customer_record_drama_episode_playback')), false);
  });
});
