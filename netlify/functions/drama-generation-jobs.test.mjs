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
    if (target.includes('/rest/v1/rpc/aam_drama_generation_job_counts')) {
      return new Response(JSON.stringify([
        { job_status: 'queued', job_count: 81 },
        { job_status: 'ready', job_count: 12 },
        { job_status: 'failed', job_count: 3 }
      ]), { status: 200, headers: { 'content-type': 'application/json' } });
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
    if (target.includes('/rest/v1/aam_drama_worker_heartbeats')) {
      return new Response(JSON.stringify([]), {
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
    assert.equal(result.engine.reachable, false);
    assert.equal(result.engine.converter_reachable, true);
    assert.equal(result.engine.generation_worker, 'not_responding');
    assert.equal(result.engine.comfyui_engine, 'not_running');
    assert.equal(result.counts.queued, 81);
    assert.equal(result.counts.ready, 12);
    assert.equal(result.counts.failed, 3);
    assert.equal(result.total_jobs, 96);
    assert.equal(result.recent_jobs_limit, 50);
    assert.equal(result.jobs.length, 1);
    assert.equal(result.engine_control.is_paused, true);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  }
});


test('reports measured 10-second video capacity only from successful timed renders', async () => {
  const originalFetch = globalThis.fetch;
  const originalConverterUrl = process.env.DRAMA_VIDEO_CONVERTER_URL;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.DRAMA_VIDEO_CONVERTER_URL = 'https://converter.example';
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/_healthz')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (target.includes('/rest/v1/rpc/aam_drama_generation_job_counts')) {
      return new Response(JSON.stringify([
        { job_status: 'queued', job_count: 2 },
        { job_status: 'ready', job_count: 4 }
      ]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && target.includes('expected_duration_seconds')) {
      return new Response(JSON.stringify([
        { id: 'job-a', expected_duration_seconds: 10, status: 'ready', started_at: '2026-12-08T00:00:00Z', finished_at: '2026-12-08T00:02:00Z' },
        { id: 'job-b', expected_duration_seconds: 10, status: 'ready', started_at: '2026-12-08T00:10:00Z', finished_at: '2026-12-08T00:11:00Z' }
      ]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_engine_control')) {
      return new Response(JSON.stringify([{ is_paused: false, pause_reason: null }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_worker_heartbeats')) {
      return new Response(JSON.stringify([]), { status: 200 });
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
    assert.equal(result.capacity.measured, true);
    assert.equal(result.capacity.sample_count, 2);
    assert.equal(result.capacity.average_render_seconds_for_10_second_clip, 90);
    assert.equal(result.capacity.estimated_10_second_videos_per_10_hour_session, 400);
    assert.equal(result.capacity.estimated_10_second_videos_per_year_if_one_full_session_per_day, 146000);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalConverterUrl === undefined) delete process.env.DRAMA_VIDEO_CONVERTER_URL;
    else process.env.DRAMA_VIDEO_CONVERTER_URL = originalConverterUrl;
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


test('admin queues a scene with ordered dialogue and an approved target duration', async () => {
  const originalFetch = globalThis.fetch;
  const originalConverterUrl = process.env.DRAMA_VIDEO_CONVERTER_URL;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  let inserted = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?')) {
      return new Response(JSON.stringify([{ id: '22222222-2222-4222-8222-222222222222', status: 'draft' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error')) return new Response('[]', { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') {
      inserted = JSON.parse(options.body)[0];
      return new Response(JSON.stringify([inserted]), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 1,
        prompt: 'A cinematic Nigerian family drama scene in a modest Lagos living room.',
        negative_prompt: 'No cartoon look or distorted faces.',
        expected_duration_seconds: 5.06,
        dialogue: [{ speaker: 'Stanley', text: 'We need to find the original register.', subtitle_text: 'We must find the original register.', voice: 'am_michael', speed: 1 }],
        workflow: {
          '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
          '2': { class_type: 'SaveVideo', inputs: { filename_prefix: 'aam-drama/test' } }
        }
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(inserted.expected_duration_seconds, 5.06);
    assert.deepEqual(inserted.dialogue, [{ speaker: 'Stanley', text: 'We need to find the original register.', subtitle_text: 'We must find the original register.', voice: 'am_michael', speed: 1 }]);
    assert.equal(result.job.scene_number, 1);
    assert.equal(result.converter_wake_confirmed, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalConverterUrl === undefined) delete process.env.DRAMA_VIDEO_CONVERTER_URL;
    else process.env.DRAMA_VIDEO_CONVERTER_URL = originalConverterUrl;
  }
});


test('queues a project-owned lead-character reference with a Wan 2.2 workflow', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const projectId = '33333333-3333-4333-8333-333333333333';
  let inserted = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?')) {
      return new Response(JSON.stringify([{
        id: '22222222-2222-4222-8222-222222222222',
        status: 'draft',
        movie_project_id: projectId
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error')) return new Response('[]', { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') {
      inserted = JSON.parse(options.body)[0];
      return new Response(JSON.stringify([inserted]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 1,
        prompt: 'A cinematic close-up of Stanley entering the Lagos market.',
        expected_duration_seconds: 5,
        dialogue: [{ speaker: 'Stanley', text: 'Good morning.' }],
        workflow: {
          '1': { class_type: 'LoadImage', inputs: { image: '{{DRAMA_REFERENCE_IMAGE}}' } },
          '2': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
          '3': { class_type: 'SaveVideo', inputs: { video: ['10', 0] } },
          __drama_character_references: [{
            character_name: 'Stanley',
            storage_path: 'admin/drama-character-references/' + projectId + '/stanley-123.png',
            mime_type: 'image/png'
          }]
        }
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(inserted.workflow.__drama_character_references[0].character_name, 'Stanley');
    assert.equal(result.job.scene_number, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects a character reference image belonging to another movie project', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let inserted = false;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?')) {
      return new Response(JSON.stringify([{
        id: '22222222-2222-4222-8222-222222222222',
        status: 'draft',
        movie_project_id: '33333333-3333-4333-8333-333333333333'
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error')) return new Response('[]', { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') {
      inserted = true;
      return new Response('[]', { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 1,
        prompt: 'A cinematic close-up of Stanley entering the Lagos market.',
        expected_duration_seconds: 5,
        dialogue: [{ speaker: 'Stanley', text: 'Good morning.' }],
        workflow: {
          '1': { class_type: 'LoadImage', inputs: { image: '{{DRAMA_REFERENCE_IMAGE}}' } },
          '2': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
          '3': { class_type: 'SaveVideo', inputs: { video: ['10', 0] } },
          __drama_character_references: [{
            character_name: 'Stanley',
            storage_path: 'admin/drama-character-references/44444444-4444-4444-8444-444444444444/stanley-123.png',
            mime_type: 'image/png'
          }]
        }
      })
    });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /under this movie project/i);
    assert.equal(inserted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('retry returns conflict when the failed scene was changed concurrently', async () => {
  const originalFetch = globalThis.fetch;
  const originalConverterUrl = process.env.DRAMA_VIDEO_CONVERTER_URL;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ target, method: options.method || 'GET' });
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?') && !options.method) {
      return new Response(JSON.stringify([{
        id: '33333333-3333-4333-8333-333333333333',
        episode_id: '22222222-2222-4222-8222-222222222222',
        status: 'failed',
        attempt_count: 1,
        max_attempts: 3
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?')) {
      return new Response(JSON.stringify([{ id: '22222222-2222-4222-8222-222222222222', status: 'draft' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?') && options.method === 'PATCH') {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'retry',
        job_id: '33333333-3333-4333-8333-333333333333'
      })
    });
    assert.equal(response.statusCode, 409);
    assert.match(JSON.parse(response.body).error, /changed before it could be retried/i);
    assert.equal(calls.some(call => call.target.includes('/_healthz')), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalConverterUrl === undefined) delete process.env.DRAMA_VIDEO_CONVERTER_URL;
    else process.env.DRAMA_VIDEO_CONVERTER_URL = originalConverterUrl;
  }
});

test('retry queues a failed scene only after the conditional database update succeeds', async () => {
  const originalFetch = globalThis.fetch;
  const originalConverterUrl = process.env.DRAMA_VIDEO_CONVERTER_URL;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  let patched = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?') && !options.method) {
      return new Response(JSON.stringify([{
        id: '33333333-3333-4333-8333-333333333333',
        episode_id: '22222222-2222-4222-8222-222222222222',
        status: 'failed',
        attempt_count: 1,
        max_attempts: 3
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?')) {
      return new Response(JSON.stringify([{ id: '22222222-2222-4222-8222-222222222222', status: 'draft' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?') && options.method === 'PATCH') {
      patched = JSON.parse(options.body);
      return new Response(JSON.stringify([{ id: '33333333-3333-4333-8333-333333333333', status: 'queued', ...patched }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'retry',
        job_id: '33333333-3333-4333-8333-333333333333'
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(patched.status, 'queued');
    assert.equal(result.job.status, 'queued');
    assert.equal(result.converter_wake_requested, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalConverterUrl === undefined) delete process.env.DRAMA_VIDEO_CONVERTER_URL;
    else process.env.DRAMA_VIDEO_CONVERTER_URL = originalConverterUrl;
  }
});


test('admin can enqueue a scene with an approved group opening frame', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  const episodeId = '22222222-2222-4222-8222-222222222222';
  const projectId = '33333333-3333-4333-8333-333333333333';
  const frameId = '44444444-4444-4444-8444-444444444444';
  let inserted = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?')) {
      return new Response(JSON.stringify([{ id: episodeId, status: 'draft', movie_project_id: projectId }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_opening_frames?')) {
      return new Response(JSON.stringify([{
        id: frameId, movie_project_id: projectId, episode_id: episodeId,
        scene_number: 3, status: 'approved',
        reference_manifest: [{ character_name: 'Stanley' }, { character_name: 'Amara' }]
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error')) return new Response('[]', { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') {
      inserted = JSON.parse(options.body)[0];
      return new Response(JSON.stringify([inserted]), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue', episode_id: episodeId, scene_number: 3,
        prompt: 'Stanley and Amara meet beside the family house at dawn.',
        negative_prompt: 'No frozen poses.',
        expected_duration_seconds: 5,
        dialogue: [{ speaker: 'Stanley', text: 'We should go now.' }],
        characters: ['Stanley', 'Amara'],
        workflow: {
          '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
          '2': { class_type: 'LoadImage', inputs: { image: '{{DRAMA_APPROVED_OPENING_FRAME}}' } },
          '3': { class_type: 'SaveVideo', inputs: { filename_prefix: 'aam-drama/test' } },
          __drama_approved_opening_frame: { frame_id: frameId, scene_characters: ['Stanley', 'Amara'] }
        }
      })
    });
    assert.equal(response.statusCode, 200);
    assert.equal(inserted.workflow.__drama_approved_opening_frame.frame_id, frameId);
    assert.deepEqual(inserted.workflow.__drama_approved_opening_frame.scene_characters, ['Stanley', 'Amara']);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  }
});

test('admin cannot enqueue a group opening frame approved for another scene', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const episodeId = '22222222-2222-4222-8222-222222222222';
  const projectId = '33333333-3333-4333-8333-333333333333';
  const frameId = '44444444-4444-4444-8444-444444444444';
  let inserted = false;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?')) {
      return new Response(JSON.stringify([{ id: episodeId, status: 'draft', movie_project_id: projectId }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_opening_frames?')) {
      return new Response(JSON.stringify([{
        id: frameId, movie_project_id: projectId, episode_id: episodeId,
        scene_number: 4, status: 'approved',
        reference_manifest: [{ character_name: 'Stanley' }, { character_name: 'Amara' }]
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error')) return new Response('[]', { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') {
      inserted = true;
      return new Response(JSON.stringify([]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue', episode_id: episodeId, scene_number: 3,
        prompt: 'Stanley and Amara meet beside the family house at dawn.',
        expected_duration_seconds: 5,
        dialogue: [{ speaker: 'Stanley', text: 'We should go now.' }],
        characters: ['Stanley', 'Amara'],
        workflow: {
          '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
          '2': { class_type: 'LoadImage', inputs: { image: '{{DRAMA_APPROVED_OPENING_FRAME}}' } },
          '3': { class_type: 'SaveVideo', inputs: { filename_prefix: 'aam-drama/test' } },
          __drama_approved_opening_frame: { frame_id: frameId, scene_characters: ['Stanley', 'Amara'] }
        }
      })
    });
    assert.equal(response.statusCode, 409);
    assert.equal(inserted, false);
    assert.match(JSON.parse(response.body).error, /exact project, episode, scene and character order/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('queues a multi-character scene without an approved frame using the standard text-to-video workflow', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let inserted = false;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_episodes?')) return new Response(JSON.stringify([{ id: '22222222-2222-4222-8222-222222222222', status: 'draft', movie_project_id: '33333333-3333-4333-8333-333333333333' }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error')) return new Response('[]', { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') {
      inserted = true;
      return new Response(JSON.stringify([{ id:'44444444-4444-4444-8444-444444444444', episode_id:'22222222-2222-4222-8222-222222222222', scene_number:4, status:'queued' }]), { status:201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 4,
        prompt: 'A cinematic scene with Stanley and Amara discussing the journey.',
        expected_duration_seconds: 8,
        dialogue: [{ speaker: 'Stanley', text: 'We should go together.' }, { speaker: 'Amara', text: 'I agree.' }],
        characters: ['Stanley', 'Amara'],
        workflow: {
          '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
          '2': { class_type: 'SaveVideo', inputs: { filename_prefix: 'aam-drama/test' } }
        }
      })
    });
    assert.equal(response.statusCode, 200);
    assert.equal(inserted, true);
    assert.equal(JSON.parse(response.body).job.status, 'queued');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects an approved group frame whose character order differs from the submitted scene cast', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let inserted = false;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_episodes?')) return new Response(JSON.stringify([{ id: '22222222-2222-4222-8222-222222222222', status: 'draft', movie_project_id: '33333333-3333-4333-8333-333333333333' }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_opening_frames?')) return new Response(JSON.stringify([{
      id: '44444444-4444-4444-8444-444444444444',
      movie_project_id: '33333333-3333-4333-8333-333333333333',
      episode_id: '22222222-2222-4222-8222-222222222222',
      scene_number: 4,
      status: 'approved',
      reference_manifest: [{ character_name: 'Stanley' }, { character_name: 'Amara' }]
    }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error')) return new Response('[]', { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') { inserted = true; return new Response('[]', { status: 201 }); }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 4,
        prompt: 'A cinematic scene with Stanley and Amara discussing the journey.',
        expected_duration_seconds: 8,
        dialogue: [{ speaker: 'Stanley', text: 'We should go together.' }, { speaker: 'Amara', text: 'I agree.' }],
        characters: ['Amara', 'Stanley'],
        workflow: {
          '1': { class_type: 'LoadImage', inputs: { image: '{{DRAMA_APPROVED_OPENING_FRAME}}' } },
          '2': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
          '3': { class_type: 'SaveVideo', inputs: { video: ['10', 0] } },
          __drama_approved_opening_frame: {
            frame_id: '44444444-4444-4444-8444-444444444444',
            scene_characters: ['Stanley', 'Amara']
          }
        }
      })
    });
    assert.equal(response.statusCode, 409);
    assert.match(JSON.parse(response.body).error, /complete scene cast and its order/i);
    assert.equal(inserted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('rejects sound design paths that escape the trusted worker asset directory', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  globalThis.fetch = async url => {
    if (String(url).includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    throw new Error('Sound design validation should stop before database access.');
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 1,
        prompt: 'A detailed cinematic scene with a character speaking.',
        expected_duration_seconds: 10,
        dialogue: [{ speaker: 'Stanley', text: 'We should go now.' }],
        workflow: { '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } } },
        audio_layers: [{ asset: '../../private/secrets.wav', kind: 'music', volume: 0.1 }]
      })
    });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /Sound layer 1/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects sound design values outside the supported mix limits', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  globalThis.fetch = async url => {
    if (String(url).includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    throw new Error('Sound design validation should stop before database access.');
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 1,
        prompt: 'A detailed cinematic scene with a character speaking.',
        expected_duration_seconds: 10,
        dialogue: [{ speaker: 'Stanley', text: 'We should go now.' }],
        workflow: { '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } } },
        audio_layers: [{ asset: 'music/score.wav', kind: 'music', volume: 0.9, loop: true }]
      })
    });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /Sound layer 1/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('persists validated sound design layers with the queued scene', async () => {
  const originalFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let inserted = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_episodes?')) return new Response(JSON.stringify([{ id: '22222222-2222-4222-8222-222222222222', status: 'draft', movie_project_id: '33333333-3333-4333-8333-333333333333' }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_opening_frames?')) return new Response(JSON.stringify([{
      id: '44444444-4444-4444-8444-444444444444',
      movie_project_id: '33333333-3333-4333-8333-333333333333',
      episode_id: '22222222-2222-4222-8222-222222222222',
      scene_number: 4,
      status: 'approved',
      reference_manifest: [{ character_name: 'Stanley' }, { character_name: 'Amara' }]
    }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error')) return new Response('[]', { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') {
      inserted = JSON.parse(options.body)[0];
      return new Response(JSON.stringify([inserted]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 4,
        prompt: 'A cinematic scene with Stanley and Amara discussing the journey.',
        expected_duration_seconds: 8,
        dialogue: [{ speaker: 'Stanley', text: 'We should go together.' }, { speaker: 'Amara', text: 'I agree.' }],
        characters: ['Stanley', 'Amara'],
        audio_layers: [
          { asset: 'music/soft-score.wav', kind: 'music', start_seconds: 0, volume: 0.2 },
          { asset: 'sfx/door-knock.wav', kind: 'sfx', start_seconds: 3.5, volume: 0.7, loop: false }
        ],
        workflow: {
          '1': { class_type: 'LoadImage', inputs: { image: '{{DRAMA_APPROVED_OPENING_FRAME}}' } },
          '2': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
          '3': { class_type: 'SaveVideo', inputs: { video: ['10', 0] } },
          __drama_approved_opening_frame: {
            frame_id: '44444444-4444-4444-8444-444444444444',
            scene_characters: ['Stanley', 'Amara']
          }
        }
      })
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(inserted.audio_layers, [
      { asset: 'music/soft-score.wav', kind: 'music', start_seconds: 0, volume: 0.2, loop: true },
      { asset: 'sfx/door-knock.wav', kind: 'sfx', start_seconds: 3.5, volume: 0.7, loop: false }
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('scene queue accepts all supported Nigerian language voice families', async () => {
  const originalFetch = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const oldConverterUrl = process.env.DRAMA_VIDEO_CONVERTER_URL;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  const queuedVoices = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?')) {
      return new Response(JSON.stringify([{
        id: '22222222-2222-4222-8222-222222222222',
        status: 'draft',
        movie_project_id: null
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error')) return new Response('[]', { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') {
      const job = JSON.parse(options.body)[0];
      queuedVoices.push(job.dialogue[0].voice);
      return new Response(JSON.stringify([job]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    for (const voice of [
      'naija:hau:speaker_001',
      'naija:ig:speaker_001',
      'naija:yor:speaker_001',
      'naija:pcm:speaker_001'
    ]) {
      const response = await handler({
        httpMethod: 'POST',
        body: JSON.stringify({
          token: '11111111-1111-4111-8111-111111111111',
          action: 'enqueue',
          episode_id: '22222222-2222-4222-8222-222222222222',
          scene_number: 1,
          prompt: 'A detailed Nigerian family drama scene with natural dialogue.',
          expected_duration_seconds: 5,
          characters: ['Stanley'],
          dialogue: [{ speaker: 'Stanley', text: 'Good morning. Let us begin.', voice, speed: 1 }],
          workflow: {
            '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
            '2': { class_type: 'SaveVideo', inputs: { filename_prefix: 'aam-drama/test' } }
          }
        })
      });
      assert.equal(response.statusCode, 200, JSON.stringify(JSON.parse(response.body)));
    }
    assert.deepEqual(queuedVoices, [
      'naija:hau:speaker_001',
      'naija:ig:speaker_001',
      'naija:yor:speaker_001',
      'naija:pcm:speaker_001'
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = oldKey;
    if (oldConverterUrl === undefined) delete process.env.DRAMA_VIDEO_CONVERTER_URL; else process.env.DRAMA_VIDEO_CONVERTER_URL = oldConverterUrl;
  }
});


test('re-importing a scene returns its existing idempotent job without creating duplicate GPU work', async () => {
  const originalFetch = globalThis.fetch;
  const episodeId = '22222222-2222-4222-8222-222222222222';
  const existingJob = { id: '55555555-5555-4555-8555-555555555555', episode_id: episodeId, scene_number: 7, status: 'queued', attempt_count: 0, last_error: null };
  let inserts = 0;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) return new Response(JSON.stringify([{ token: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_episodes?')) return new Response(JSON.stringify([{ id: episodeId, status: 'draft', movie_project_id: null }]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error&episode_id=eq.')) return new Response(JSON.stringify([existingJob]), { status: 200 });
    if (target.includes('/rest/v1/aam_drama_generation_jobs') && options.method === 'POST') {
      inserts++;
      return new Response('[]', { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: '11111111-1111-4111-8111-111111111111',
        action: 'enqueue',
        episode_id: episodeId,
        scene_number: 7,
        prompt: 'A cinematic scene that continues the existing story.',
        expected_duration_seconds: 5,
        dialogue: [{ speaker: 'Stanley', text: 'We should move.' }],
        workflow: {
          '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
          '2': { class_type: 'SaveVideo', inputs: { filename_prefix: 'aam-drama/test' } }
        }
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.job.id, existingJob.id);
    assert.equal(result.already_queued, true);
    assert.equal(inserts, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('private Movie Studio bridge credentials cannot pause or resume the generation engine', async () => {
  const { getInternalSchedulerSecret } = await import('./_lib/drama-scheduler-auth.mjs');
  const oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'private-service-role-key-for-scoped-internal-auth-test';
  const secret = getInternalSchedulerSecret();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('Scoped internal requests must be rejected before database access.'); };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({ action: 'pause', internal_scheduler_secret: secret })
    });
    assert.equal(response.statusCode, 403);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = oldKey;
  }
});
