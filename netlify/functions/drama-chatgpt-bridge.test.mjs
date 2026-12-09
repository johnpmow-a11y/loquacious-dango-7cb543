import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handler } from './drama-chatgpt-bridge.mjs';

const apiKey = 'chatgpt-bridge-test-secret-that-is-at-least-32-characters';
const jobId = '44444444-4444-4444-8444-444444444444';

function event(method, body = '', query = {}, authorization = 'Bearer ' + apiKey) {
  return {
    httpMethod: method,
    body,
    queryStringParameters: query,
    headers: { authorization }
  };
}

test('ChatGPT bridge rejects missing or incorrect API credentials before accessing storage', async () => {
  const originalFetch = globalThis.fetch;
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  globalThis.fetch = async () => {
    throw new Error('Unauthorized requests must not access storage or dispatch.');
  };
  try {
    assert.equal((await handler(event('POST', '{}', {}, ''))).statusCode, 401);
    assert.equal((await handler(event('POST', '{}', {}, 'Bearer wrong-secret'))).statusCode, 401);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.DRAMA_CHATGPT_API_KEY;
  }
});

test('ChatGPT bridge rejects malformed JSON with a client error', async () => {
  const old = process.env.DRAMA_CHATGPT_API_KEY;
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  try {
    const response = await handler(event('POST', '{not-json'));
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /valid JSON/i);
  } finally {
    if (old === undefined) delete process.env.DRAMA_CHATGPT_API_KEY;
    else process.env.DRAMA_CHATGPT_API_KEY = old;
  }
});

test('ChatGPT bridge saves a screenplay authored in this conversation without an external API call or GPU dispatch', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    key: process.env.DRAMA_CHATGPT_API_KEY,
    url: process.env.SUPABASE_URL,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY
  };
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-service-role-key-for-bridge-test';
  const projectId = '55555555-5555-4555-8555-555555555555';
  const episodeId = '66666666-6666-4666-8666-666666666666';
  const screenplay = {
    episode_number: 1,
    scenes: Array.from({ length: 111 }, (_, index) => ({
      scene_number: index + 1, duration_seconds: 600 / 111
    })),
    character_bible: { characters: { Stanley: {} } },
    production_bible: {
      setting_country: 'Nigeria', setting_region_or_city: 'Lagos',
      time_period: 'Present day', cultural_grounding: 'Contemporary urban family life',
      language_and_register: 'English and Nigerian Pidgin',
      visual_rules: 'Natural cinematic realism', avoid_stereotypes_notes: 'Use specific, respectful characterization.'
    }
  };
  let inserted = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_ai_studio_jobs') && options.method === 'POST') {
      inserted = JSON.parse(options.body);
      return new Response(JSON.stringify([{ id: jobId, status: 'completed' }]), { status: 201 });
    }
    if (target.includes('drama-screenplay-ai-background')) {
      throw new Error('Conversation screenplay import must not dispatch an API generation job.');
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler(event('POST', JSON.stringify({
      action: 'import_screenplay', project_id: projectId, episode_id: episodeId,
      story_idea: 'A heartfelt Nigerian family comedy with an unexpected mystery.',
      screenplay
    })));
    const data = JSON.parse(response.body);
    assert.equal(response.statusCode, 201);
    assert.equal(data.job_id, jobId);
    assert.equal(data.source, 'chatgpt_conversation');
    assert.equal(data.scene_count, 111);
    assert.equal(data.target_runtime_seconds, 600);
    assert.equal(inserted.status, 'completed');
    assert.equal(inserted.provider, 'chatgpt_conversation');
    assert.equal(inserted.model, 'chatgpt');
    assert.equal(inserted.metadata.mode, 'chatgpt_conversation_import');
    assert.deepEqual(inserted.metadata.result.screenplay, screenplay);
  } finally {
    globalThis.fetch = originalFetch;
    if (old.key === undefined) delete process.env.DRAMA_CHATGPT_API_KEY; else process.env.DRAMA_CHATGPT_API_KEY = old.key;
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.service;
  }
});

test('ChatGPT bridge returns screenplay result and does not expose the stored request payload', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    key: process.env.DRAMA_CHATGPT_API_KEY,
    url: process.env.SUPABASE_URL,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY
  };
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-service-role-key-for-bridge-test';
  const screenplay = { scenes: [{ scene_number: 1 }], runtime_seconds: 600 };
  globalThis.fetch = async (url) => {
    if (String(url).includes('/rest/v1/aam_ai_studio_jobs')) {
      return new Response(JSON.stringify([{
        id: jobId,
        studio_type: 'movie',
        status: 'completed',
        model: 'test-model',
        metadata: {
          kind: 'screenplay',
          request_body: { private_internal_context: 'do not return' },
          result: { ok: true, screenplay }
        }
      }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + url);
  };
  try {
    const response = await handler(event('GET', '', { job_id: jobId }));
    const data = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(data.screenplay, screenplay);
    assert.equal(JSON.stringify(data).includes('private_internal_context'), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (old.key === undefined) delete process.env.DRAMA_CHATGPT_API_KEY; else process.env.DRAMA_CHATGPT_API_KEY = old.key;
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.service;
  }
});


test('ChatGPT bridge reports episode progress and returns a short-lived signed private video URL only when ready', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    key: process.env.DRAMA_CHATGPT_API_KEY,
    url: process.env.SUPABASE_URL,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY
  };
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-service-role-key-for-bridge-test';
  const episodeId = '55555555-5555-4555-8555-555555555555';
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ target, method: options.method || 'GET' });
    if (target.includes('/rest/v1/aam_drama_episodes')) {
      return new Response(JSON.stringify([{
        id: episodeId,
        episode_number: 4,
        title: 'The Next Chapter',
        status: 'ready',
        production_status: 'quality_check',
        media_path: 'admin/episodes/episode-004.mp4',
        approved_at: null,
        quality_check_passed_at: '2026-12-09T00:00:00.000Z',
        visual_reviewed_at: null
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs')) {
      return new Response(JSON.stringify([
        { status: 'ready' }, { status: 'ready' }, { status: 'queued' }, { status: 'failed' }
      ]), { status: 200 });
    }
    if (target.includes('/storage/v1/object/sign/')) {
      return new Response(JSON.stringify({ signedURL: '/object/sign/aam-social-media/private-video?token=temporary' }), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler(event('GET', '', { episode_id: episodeId }));
    const data = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(data.episode.status, 'ready');
    assert.equal(data.episode.scene_counts.ready, 2);
    assert.equal(data.episode.scene_counts.queued, 1);
    assert.equal(data.episode.scene_counts.failed, 1);
    assert.equal(data.episode.approved, false);
    assert.equal(data.episode.video_url, 'https://example.supabase.co/storage/v1/object/sign/aam-social-media/private-video?token=temporary');
    assert.equal(data.episode.video_url_expires_in_seconds, 3600);
    assert.equal(JSON.stringify(data).includes('admin/episodes/'), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (old.key === undefined) delete process.env.DRAMA_CHATGPT_API_KEY; else process.env.DRAMA_CHATGPT_API_KEY = old.key;
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.service;
  }
});

test('ChatGPT bridge does not sign episode media until the episode is ready', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    key: process.env.DRAMA_CHATGPT_API_KEY,
    url: process.env.SUPABASE_URL,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY
  };
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-service-role-key-for-bridge-test';
  const episodeId = '55555555-5555-4555-8555-555555555555';
  let signed = false;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_drama_episodes')) {
      return new Response(JSON.stringify([{
        id: episodeId, episode_number: 2, title: 'Rendering', status: 'draft',
        production_status: 'queued', media_path: 'admin/episodes/episode-002.mp4'
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs')) return new Response('[]', { status: 200 });
    if (target.includes('/storage/v1/object/sign/')) signed = true;
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler(event('GET', '', { episode_id: episodeId }));
    const data = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(data.episode.video_url, null);
    assert.equal(signed, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (old.key === undefined) delete process.env.DRAMA_CHATGPT_API_KEY; else process.env.DRAMA_CHATGPT_API_KEY = old.key;
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.service;
  }
});

test('ChatGPT bridge lists existing projects and project episodes through scoped private access', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    key: process.env.DRAMA_CHATGPT_API_KEY, url: process.env.URL,
    supabase: process.env.SUPABASE_URL, service: process.env.SUPABASE_SERVICE_ROLE_KEY,
    scheduler: process.env.DRAMA_SCHEDULER_SECRET
  };
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  process.env.URL = 'https://studio.example';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-service-role-key-for-bridge-test';
  delete process.env.DRAMA_SCHEDULER_SECRET;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), body: JSON.parse(options.body || '{}') });
    if (String(url).endsWith('/.netlify/functions/drama-episodes')) {
      if (calls.at(-1).body.action === 'projects_list') {
        return new Response(JSON.stringify({ ok: true, projects: [{ id: '55555555-5555-4555-8555-555555555555', title: 'Existing Project', genre: 'Drama', project_data: { continuity_notes: 'Keep character identities consistent.', character_references: { private: { storage_path: 'private/path' } } } }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, episodes: [{ id: 'e1', movie_project_id: '55555555-5555-4555-8555-555555555555', episode_number: 2, title: 'Next', status: 'draft', production_status: 'queued', playback_url: 'private' }] }), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + url);
  };
  try {
    const projectsResponse = await handler(event('GET', '', { projects: '1' }));
    const projects = JSON.parse(projectsResponse.body);
    assert.equal(projectsResponse.statusCode, 200);
    assert.equal(projects.projects[0].id, '55555555-5555-4555-8555-555555555555');
    assert.equal(JSON.stringify(projects).includes('private'), false);
    assert.equal(typeof calls[0].body.internal_scheduler_secret, 'string');
    const episodesResponse = await handler(event('GET', '', { project_id: '55555555-5555-4555-8555-555555555555' }));
    const episodes = JSON.parse(episodesResponse.body);
    assert.equal(episodesResponse.statusCode, 200);
    assert.equal(episodes.episodes[0].episode_number, 2);
    assert.equal(episodes.project.project_data.continuity_notes, 'Keep character identities consistent.');
    assert.equal(JSON.stringify(episodes).includes('playback_url'), false);
    assert.equal(JSON.stringify(episodes).includes('private/path'), false);
    assert.equal(calls[1].body.action, 'projects_list');
    assert.equal(calls[2].body.action, 'list');
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries({
      DRAMA_CHATGPT_API_KEY: old.key, URL: old.url, SUPABASE_URL: old.supabase,
      SUPABASE_SERVICE_ROLE_KEY: old.service, DRAMA_SCHEDULER_SECRET: old.scheduler
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('ChatGPT bridge refuses GPU production queueing without explicit confirmation', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    key: process.env.DRAMA_CHATGPT_API_KEY, url: process.env.URL,
    supabase: process.env.SUPABASE_URL, service: process.env.SUPABASE_SERVICE_ROLE_KEY
  };
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  let fetchCount = 0;
  globalThis.fetch = async () => { fetchCount++; throw new Error('No backend call should happen before explicit GPU confirmation.'); };
  try {
    const response = await handler(event('POST', JSON.stringify({
      action: 'queue_production',
      job_id: '55555555-5555-4555-8555-555555555555',
      project_id: '66666666-6666-4666-8666-666666666666',
      episode_id: '77777777-7777-4777-8777-777777777777'
    })));
    const data = JSON.parse(response.body);
    assert.equal(response.statusCode, 409);
    assert.equal(data.requires_confirmation, true);
    assert.equal(fetchCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries({
      DRAMA_CHATGPT_API_KEY: old.key, URL: old.url,
      SUPABASE_URL: old.supabase, SUPABASE_SERVICE_ROLE_KEY: old.service
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('ChatGPT bridge does not enqueue scenes when the screenplay job is missing', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    key: process.env.DRAMA_CHATGPT_API_KEY, url: process.env.URL,
    supabase: process.env.SUPABASE_URL, service: process.env.SUPABASE_SERVICE_ROLE_KEY
  };
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-service-role-key-for-bridge-test';
  let generationCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/rest/v1/aam_ai_studio_jobs')) return new Response('[]', { status: 200 });
    if (String(url).includes('/drama-generation-jobs')) generationCalls++;
    throw new Error('Unexpected backend call: ' + url);
  };
  try {
    const response = await handler(event('POST', JSON.stringify({
      action: 'queue_production',
      job_id: '55555555-5555-4555-8555-555555555555',
      project_id: '66666666-6666-4666-8666-666666666666',
      episode_id: '77777777-7777-4777-8777-777777777777',
      confirm_gpu_generation: true
    })));
    const data = JSON.parse(response.body);
    assert.equal(response.statusCode, 409);
    assert.match(data.error, /completed/i);
    assert.equal(generationCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries({
      DRAMA_CHATGPT_API_KEY: old.key, URL: old.url,
      SUPABASE_URL: old.supabase, SUPABASE_SERVICE_ROLE_KEY: old.service
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('ChatGPT bridge preflight is read-only and does not enqueue GPU scenes', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    key: process.env.DRAMA_CHATGPT_API_KEY, supabase: process.env.SUPABASE_URL,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY
  };
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-service-role-key-for-bridge-test';
  let generationCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/rest/v1/aam_ai_studio_jobs')) return new Response('[]', { status: 200 });
    if (String(url).includes('/drama-generation-jobs')) generationCalls++;
    throw new Error('Unexpected backend call: ' + url);
  };
  try {
    const response = await handler(event('POST', JSON.stringify({
      action: 'preflight_production',
      job_id: '55555555-5555-4555-8555-555555555555',
      project_id: '66666666-6666-4666-8666-666666666666',
      episode_id: '77777777-7777-4777-8777-777777777777'
    })));
    assert.equal(response.statusCode, 409);
    assert.equal(generationCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries({
      DRAMA_CHATGPT_API_KEY: old.key, SUPABASE_URL: old.supabase,
      SUPABASE_SERVICE_ROLE_KEY: old.service
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

function validProductionFixture() {
  const projectId = '66666666-6666-4666-8666-666666666666';
  const episodeId = '77777777-7777-4777-8777-777777777777';
  const character = {
    appearance: 'A warm, expressive adult woman with consistent facial features.',
    identity_anchor: 'Amara has a consistent face, age, hair and proportions.',
    age: '29', hair_style: 'natural shoulder-length curls', hair_length: 'shoulder',
    hair_texture: 'curly', hair_colour: 'black', skin_tone: 'deep brown',
    build: 'average', distinctive_features: 'small beauty mark near left cheek',
    wardrobe_palette: 'earth tones', wardrobe_items: 'plain blouse and skirt',
    footwear: 'flat shoes', accessories: 'small earrings',
    spoken_language: 'English', voice: 'af_heart'
  };
  const scenes = Array.from({ length: 111 }, (_, index) => ({
    scene_number: index + 1,
    duration_seconds: 600 / 111,
    location: 'A lived-in family home in Lagos.',
    action: 'Amara enters the room, looks toward the window and speaks with quiet determination.',
    characters: ['Amara'],
    time_of_day: 'Afternoon',
    continuity_notes: 'Keep Amara’s face, hair, wardrobe and location consistent.',
    dialogue: [{ speaker: 'Amara', text: 'We will find a way forward.', voice: 'af_heart', speed: 1 }]
  }));
  const screenplay = {
    episode_number: 1,
    title: 'A New Beginning',
    synopsis: 'A family begins to rebuild.',
    continuity_notes: 'Amara decides to take the next step.',
    ending_state: 'Amara has made her decision.',
    production_profile: { country: 'Nigeria', language: 'English', subtitle_language: 'English' },
    production_bible: {
      setting_country: 'Nigeria', setting_region_or_city: 'Lagos',
      time_period: '2026', cultural_grounding: 'Contemporary Lagos life.',
      language_and_register: 'Natural Nigerian English.',
      visual_rules: 'Locally grounded homes and streets.',
      avoid_stereotypes_notes: 'Avoid generic or stereotyped depictions.'
    },
    character_bible: { characters: { Amara: character } },
    scenes
  };
  const workflow = {
    '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{DRAMA_PROMPT}}' } },
    '2': { class_type: 'SaveVideo', inputs: { filename_prefix: 'test' } }
  };
  return { projectId, episodeId, screenplay, workflow, character };
}

function configureBridgeTestEnvironment() {
  const keys = [
    'DRAMA_CHATGPT_API_KEY', 'URL', 'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY', 'DRAMA_SCHEDULER_SECRET',
    'DRAMA_VIDEO_CONVERTER_URL'
  ];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  process.env.URL = 'https://studio.example';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-service-role-key-for-bridge-test';
  process.env.DRAMA_SCHEDULER_SECRET = 'private-scheduler-secret-for-bridge-test-32';
  delete process.env.DRAMA_VIDEO_CONVERTER_URL;
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

test('preflight validates a complete 111-scene production plan without queueing GPU work', async () => {
  const originalFetch = globalThis.fetch;
  const restore = configureBridgeTestEnvironment();
  const fixture = validProductionFixture();
  const jobId = '88888888-8888-4888-8888-888888888888';
  let generationCalls = 0;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_ai_studio_jobs')) {
      return new Response(JSON.stringify([{
        id: jobId, studio_type: 'movie', status: 'completed', model: 'test-model',
        metadata: { kind: 'screenplay', result: { screenplay: fixture.screenplay } }
      }]), { status: 200 });
    }
    if (target.endsWith('/.netlify/functions/drama-episodes')) {
      const body = JSON.parse(options.body || '{}');
      if (body.action === 'projects_list') {
        return new Response(JSON.stringify({ ok: true, projects: [{
          id: fixture.projectId, project_data: { characters: { Amara: fixture.character } }
        }] }), { status: 200 });
      }
      if (body.action === 'list') {
        return new Response(JSON.stringify({ ok: true, episodes: [{
          id: fixture.episodeId, movie_project_id: fixture.projectId,
          episode_number: 1, title: 'A New Beginning', status: 'draft', production_status: 'queued'
        }] }), { status: 200 });
      }
      if (body.action === 'opening_frame_list') {
        return new Response(JSON.stringify({ ok: true, frames: [] }), { status: 200 });
      }
      throw new Error('Unexpected Episode Library action: ' + body.action);
    }
    if (target.endsWith('/wan21-t2v-1.3b-api.json')) {
      return new Response(JSON.stringify(fixture.workflow), { status: 200 });
    }
    if (target.endsWith('/.netlify/functions/drama-generation-jobs')) {
      generationCalls++;
      throw new Error('Read-only preflight must never enqueue scenes.');
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler(event('POST', JSON.stringify({
      action: 'preflight_production', job_id: jobId,
      project_id: fixture.projectId, episode_id: fixture.episodeId
    })));
    const data = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(data.ready_to_queue, true);
    assert.equal(data.gpu_started, false);
    assert.equal(data.scene_count, 111);
    assert.equal(data.target_runtime_seconds, 600);
    assert.equal(generationCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});

test('confirmed production submits exactly 111 validated scenes and persists project continuity', async () => {
  const originalFetch = globalThis.fetch;
  const restore = configureBridgeTestEnvironment();
  const fixture = validProductionFixture();
  const jobId = '88888888-8888-4888-8888-888888888888';
  const queued = [];
  let projectUpdate = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_ai_studio_jobs')) {
      return new Response(JSON.stringify([{
        id: jobId, studio_type: 'movie', status: 'completed', model: 'test-model',
        metadata: { kind: 'screenplay', result: { screenplay: fixture.screenplay } }
      }]), { status: 200 });
    }
    if (target.endsWith('/.netlify/functions/drama-episodes')) {
      const body = JSON.parse(options.body || '{}');
      if (body.action === 'projects_list') {
        return new Response(JSON.stringify({ ok: true, projects: [{
          id: fixture.projectId, title: 'Test Project',
          project_data: { characters: { Amara: fixture.character }, story_arc_archive: [] }
        }] }), { status: 200 });
      }
      if (body.action === 'list') {
        return new Response(JSON.stringify({ ok: true, episodes: [{
          id: fixture.episodeId, movie_project_id: fixture.projectId,
          episode_number: 1, title: 'A New Beginning', synopsis: 'A family rebuilds.',
          status: 'draft', production_status: 'queued'
        }] }), { status: 200 });
      }
      if (body.action === 'opening_frame_list') {
        return new Response(JSON.stringify({ ok: true, frames: [] }), { status: 200 });
      }
      if (body.action === 'project_update') {
        projectUpdate = body.project_data;
        return new Response(JSON.stringify({ ok: true, project: { id: fixture.projectId } }), { status: 200 });
      }
      throw new Error('Unexpected Episode Library action: ' + body.action);
    }
    if (target.endsWith('/wan21-t2v-1.3b-api.json')) {
      return new Response(JSON.stringify(fixture.workflow), { status: 200 });
    }
    if (target.endsWith('/.netlify/functions/drama-generation-jobs')) {
      const body = JSON.parse(options.body || '{}');
      queued.push(body);
      return new Response(JSON.stringify({ ok: true, already_queued: false }), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler(event('POST', JSON.stringify({
      action: 'queue_production', job_id: jobId,
      project_id: fixture.projectId, episode_id: fixture.episodeId,
      confirm_gpu_generation: true
    })));
    const data = JSON.parse(response.body);
    assert.equal(response.statusCode, 202);
    assert.equal(data.queued_scene_count, 111);
    assert.equal(data.total_scene_count, 111);
    assert.equal(data.target_runtime_seconds, 600);
    assert.equal(data.continuity_saved, true);
    assert.equal(queued.length, 111);
    assert.deepEqual(queued.map(item => item.scene_number), Array.from({ length: 111 }, (_, i) => i + 1));
    assert.ok(queued.every(item => item.expected_duration_seconds === 600 / 111));
    assert.ok(queued.every(item => item.episode_id === fixture.episodeId));
    assert.ok(projectUpdate);
    assert.equal(projectUpdate.story_arc_archive[0].source_status, 'screenplay_queued');
    assert.equal(projectUpdate.characters.Amara.voice, 'af_heart');
    assert.ok(queued.every(item => typeof item.internal_scheduler_secret === 'string'));
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});



test('OpenAPI GET contract documents each read-only Movie Studio response shape', () => {
  const spec = JSON.parse(readFileSync(new URL('../../docs/movie-studio-chatgpt-openapi.json', import.meta.url), 'utf8'));
  const operation = spec.paths['/drama-chatgpt-bridge'].get;
  assert.equal(operation.operationId, 'getMovieStudioResources');
  const responseSchema = operation.responses['200'].content['application/json'].schema;
  assert.equal(responseSchema.oneOf.length, 4);
  const requiredSets = responseSchema.oneOf.map(schema => schema.required.join(','));
  assert.deepEqual(requiredSets, [
    'ok,projects',
    'ok,project,episodes',
    'ok,episode',
    'ok,job_id,status'
  ]);
  assert.equal(responseSchema.oneOf[2].properties.episode.properties.video_url.type.includes('null'), true);
});

test('approved complete episodes can promote their queued screenplay snapshot to canonical continuity', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    key: process.env.DRAMA_CHATGPT_API_KEY,
    url: process.env.SUPABASE_URL,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY,
    base: process.env.URL,
    secret: process.env.DRAMA_INTERNAL_SCHEDULER_SECRET
  };
  process.env.DRAMA_CHATGPT_API_KEY = apiKey;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-only-service-role-key-for-bridge-test';
  process.env.URL = 'https://example.netlify.app';
  process.env.DRAMA_INTERNAL_SCHEDULER_SECRET = 'internal-scheduler-secret-for-test-1234567890';
  const projectId = '55555555-5555-4555-8555-555555555555';
  const episodeId = '66666666-6666-4666-8666-666666666666';
  const projectData = { story_arc_archive: [{
    episode_number: 1, source_status: 'screenplay_queued', production_status: 'queued',
    queued_scene_count: 111, ending_state: 'The mystery remains unresolved.'
  }] };
  let savedProjectData = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_drama_episodes?select=')) {
      return new Response(JSON.stringify([{
        id: episodeId, movie_project_id: projectId, episode_number: 1, title: 'Episode One',
        status: 'ready', production_status: 'approved', media_path: 'admin/episodes/one.mp4',
        approved_at: new Date().toISOString(), quality_check_passed_at: new Date().toISOString(),
        visual_reviewed_at: new Date().toISOString()
      }]), { status: 200 });
    }
    if (target.includes('/storage/v1/object/sign/')) {
      return new Response(JSON.stringify({ signedURL: '/object/sign/aam-social-media/admin/episodes/one.mp4?token=test' }), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_generation_jobs?select=status&episode_id=')) {
      return new Response(JSON.stringify(Array.from({length:111},()=>({status:'ready'}))), { status: 200 });
    }
    if (target.includes('/.netlify/functions/drama-episodes')) {
      const payload=JSON.parse(options.body||'{}');
      if(payload.action==='projects_list')return new Response(JSON.stringify({projects:[{id:projectId,project_data:projectData}]}),{status:200});
      if(payload.action==='project_update'){savedProjectData=payload.project_data;return new Response(JSON.stringify({ok:true}),{status:200});}
    }
    throw new Error('Unexpected fetch: '+target);
  };
  try {
    const response=await handler(event('POST',JSON.stringify({action:'promote_canonical_continuity',episode_id:episodeId})));
    const data=JSON.parse(response.body);
    assert.equal(response.statusCode,200);
    assert.equal(data.continuity_status,'canonical_import');
    assert.equal(savedProjectData.story_arc_archive[0].source_status,'canonical_import');
    assert.equal(savedProjectData.story_arc_archive[0].queued_scene_count,111);
  } finally {
    globalThis.fetch=originalFetch;
    for(const [key,value] of Object.entries({DRAMA_CHATGPT_API_KEY:old.key,SUPABASE_URL:old.url,SUPABASE_SERVICE_ROLE_KEY:old.service,URL:old.base,DRAMA_INTERNAL_SCHEDULER_SECRET:old.secret})){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
  }
});

