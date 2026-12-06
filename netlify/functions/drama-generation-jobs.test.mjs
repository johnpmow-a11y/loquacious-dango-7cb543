import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from './drama-generation-jobs.mjs';

test('rejects the removed hosted-provider shortcut', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  globalThis.fetch = async () => new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), {
    status: 200, headers: { 'content-type': 'application/json' }
  });
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 1,
        prompt: 'A detailed cinematic scene with dialogue and movement.',
        provider: 'hf_ltx25_zerogpu'
      })
    });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /ComfyUI API workflow/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
