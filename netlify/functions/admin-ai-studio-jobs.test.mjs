import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from './admin-ai-studio-jobs.mjs';

const token = '11111111-1111-4111-8111-111111111111';

test('admin monitor combines customer Studio jobs with Movie Studio scene jobs', async () => {
  const originalFetch = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const calls = [];
  globalThis.fetch = async (url) => {
    const target = String(url);
    calls.push(target);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_ai_studio_jobs')) {
      return new Response(JSON.stringify([
        {
          id: 'photo-job-1', customer_id: 'customer-1', studio_type: 'photo', status: 'queued',
          prompt: 'Remove the background.', created_at: '2026-12-08T10:00:00Z'
        },
        {
          id: 'screenplay-job-1', customer_id: null, studio_type: 'movie', status: 'processing',
          prompt: 'A Lagos family comedy.', provider: 'openai', model: 'gpt-6.2-astra',
          metadata: { kind: 'screenplay', mode: 'generation', request_body: { private_input: true }, result: { screenplay: { scenes: [1] } } },
          created_at: '2026-12-08T10:30:00Z'
        }
      ]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs')) {
      return new Response(JSON.stringify([{
        id: 'scene-job-1', episode_id: 'episode-1', scene_number: 4, scene_label: 'Market arrival',
        status: 'ready', prompt: 'A cinematic Lagos market.', output_media_path: 'admin/scenes/scene-1.mp4',
        worker_id: 'gpu-worker-1', attempt_count: 1, max_attempts: 3, lip_sync_status: 'applied',
        created_at: '2026-12-08T11:00:00Z', started_at: '2026-12-08T11:01:00Z',
        finished_at: '2026-12-08T11:02:00Z', updated_at: '2026-12-08T11:02:00Z'
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes')) {
      return new Response(JSON.stringify([{ id: 'episode-1', episode_number: 2, title: 'The Return' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_ai_studio_provider_secrets')) {
      return new Response(JSON.stringify([
        { provider: 'genflo', key_last_four: '9876', updated_at: '2026-12-08T12:00:00Z' },
        { provider: 'openai', key_last_four: '4321', updated_at: '2026-12-08T12:05:00Z' }
      ]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_provider_api_keys')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.includes('/rest/v1/customers')) {
      return new Response(JSON.stringify([{ id: 'customer-1', name: 'Customer One' }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'GET',
      queryStringParameters: { token }
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.movie_scene_queue_included, true);
    assert.equal(result.jobs.length, 3);
    const scene = result.jobs.find(job => job.id === 'scene-job-1');
    assert.equal(scene.studio_type, 'movie');
    assert.equal(scene.status, 'completed');
    assert.match(scene.customer_name, /Episode 002.*The Return.*Scene 004/);
    assert.equal(scene.metadata.worker_id, 'gpu-worker-1');
    assert.equal(result.jobs.find(job => job.id === 'photo-job-1').customer_name, 'Customer One');
    assert.equal(result.photo_generation_pipeline_integrated, true);
    assert.equal(result.photo_generation_provider_configured, true);
    assert.equal(result.provider_status.genflo.key_last_four, '9876');
    assert.equal(result.provider_status.openai.configured, true);
    assert.equal(result.provider_status.openai.key_last_four, '4321');
    const screenplayJob = result.jobs.find(job => job.id === 'screenplay-job-1');
    assert.equal(screenplayJob.customer_name, 'Admin screenplay');
    assert.equal(screenplayJob.metadata.request_body, undefined);
    assert.equal(screenplayJob.metadata.result, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = oldKey;
  }
});

test('photo-only monitor filter does not query or include movie scene jobs', async () => {
  const originalFetch = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const calls = [];
  globalThis.fetch = async (url) => {
    const target = String(url);
    calls.push(target);
    if (target.includes('/rest/v1/admin_sessions')) return new Response(JSON.stringify([{ token }]), { status: 200 });
    if (target.includes('/rest/v1/aam_ai_studio_jobs')) return new Response(JSON.stringify([]), { status: 200 });
    if (target.includes('/rest/v1/aam_ai_studio_provider_secrets')) return new Response(JSON.stringify([]), { status: 200 });
    if (target.includes('/rest/v1/aam_provider_api_keys')) return new Response(JSON.stringify([]), { status: 200 });
    if (target.includes('/rest/v1/customers')) return new Response(JSON.stringify([]), { status: 200 });
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({ httpMethod: 'GET', queryStringParameters: { token, type: 'photo' } });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(result.jobs, []);
    assert.equal(calls.some(url => url.includes('/rest/v1/aam_drama_generation_jobs')), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = oldKey;
  }
});
