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


test('returns authenticated studio engine and queue diagnostics without implying generation success', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.DRAMA_VIDEO_CONVERTER_URL = 'https://converter.example';
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
    if (target.includes('/_healthz')) {
      return new Response(JSON.stringify({ ok: true, generation_worker: 'not_responding', worker_heartbeat_age_seconds: 120, comfyui_engine: 'unreachable' }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs')) {
      return new Response(JSON.stringify([{ id: 'job-1', scene_number: 1, status: 'queued' }]), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
    if (target.includes('/rest/v1/aam_drama_engine_control')) {
      return new Response(JSON.stringify([{ is_paused: true, pause_reason: 'Paused for maintenance' }]), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({ token: '11111111-1111-4111-8111-111111111111', action: 'status' })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.engine.reachable, true);
    assert.equal(result.engine.generation_worker, 'not_responding');
    assert.equal(result.engine.comfyui_engine, 'unreachable');
    assert.equal(result.counts.queued, 1);
    assert.equal(result.jobs.length, 1);
    assert.equal(result.engine_control.is_paused, true);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  }
});


test('admin can pause generation through the database control row', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let patchBody = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_engine_control') && options.method === 'PATCH') {
      patchBody = JSON.parse(options.body);
      return new Response(JSON.stringify([patchBody]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'pause',
        reason: 'Owner requested pause'
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(patchBody.is_paused, true);
    assert.equal(result.engine_control.is_paused, true);
    assert.match(result.message, /no new scene jobs/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('admin can resume generation through the database control row', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let patchBody = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_engine_control') && options.method === 'PATCH') {
      patchBody = JSON.parse(options.body);
      return new Response(JSON.stringify([patchBody]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'resume'
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(patchBody.is_paused, false);
    assert.equal(patchBody.pause_reason, null);
    assert.equal(result.engine_control.is_paused, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
