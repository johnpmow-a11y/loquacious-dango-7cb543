import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from './drama-episodes.mjs';

const TOKEN = '11111111-1111-4111-8111-111111111111';

async function withMockFetch(latestNumber, callback) {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let inserted = false;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=episode_number')) {
      return new Response(JSON.stringify(latestNumber ? [{ episode_number: latestNumber }] : []), { status: 200 });
    }
    if (target.endsWith('/rest/v1/aam_drama_episodes') && options.method === 'POST') {
      inserted = true;
      const body = JSON.parse(options.body);
      return new Response(JSON.stringify([{ id: 'episode-created', ...body[0] }]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    await callback(() => inserted);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
}


test('administrator can create a separate movie project', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let inserted = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.endsWith('/rest/v1/aam_movie_studio_projects') && options.method === 'POST') {
      inserted = JSON.parse(options.body)[0];
      return new Response(JSON.stringify([{ id: 'project-new', ...inserted }]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN, action: 'project_create',
        title: 'Seoul Nights', genre: 'Romance', logline: 'Two people meet in Seoul.'
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.project.title, 'Seoul Nights');
    assert.equal(inserted.genre, 'Romance');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});


test('administrator can save project character bible and language settings', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let patched = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_movie_studio_projects?id=eq.') && options.method === 'PATCH') {
      patched = JSON.parse(options.body);
      return new Response(JSON.stringify([{ id: 'project-existing', ...patched }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const projectData = {
      production_profile: { country: 'Japan', language: 'Japanese', subtitle_language: 'English' },
      characters: { Hana: { appearance: 'Young woman with short dark hair.', voice: 'jf_alpha' } }
    };
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN, action: 'project_update',
        movie_project_id: '22222222-2222-4222-8222-222222222222',
        project_data: projectData
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(patched.project_data, projectData);
    assert.equal(result.project.project_data.production_profile.language, 'Japanese');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('episode creation refuses skipped numbers', async () => {
  await withMockFetch(2, async inserted => {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN, action: 'create', episode_number: 4,
        title: 'The Next Chapter', synopsis: 'A new day begins.',
        release_at: '2026-12-07T00:00:00Z'
      })
    });
    assert.equal(response.statusCode, 409);
    assert.match(JSON.parse(response.body).error, /Episode 003/);
    assert.equal(inserted(), false);
  });
});

test('episode creation accepts only the next sequential number', async () => {
  await withMockFetch(2, async inserted => {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN, action: 'create', episode_number: 3,
        title: 'The Next Chapter', synopsis: 'A new day begins.',
        release_at: '2026-12-07T00:00:00Z'
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.episode.episode_number, 3);
    assert.equal(result.episode.production_status, 'queued');
    assert.equal(inserted(), true);
  });
});

test('first episode must be numbered 001', async () => {
  await withMockFetch(null, async inserted => {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN, action: 'create', episode_number: 2,
        title: 'The Next Chapter', synopsis: 'A new day begins.',
        release_at: '2026-12-07T00:00:00Z'
      })
    });
    assert.equal(response.statusCode, 409);
    assert.match(JSON.parse(response.body).error, /Episode 001/);
    assert.equal(inserted(), false);
  });
});

test('episode approval refuses to skip the quality-check stage', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let patched = false;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=*&id=eq.')) {
      return new Response(JSON.stringify([{
        id: '11111111-1111-4111-8111-111111111111',
        status: 'ready',
        production_status: 'queued',
        media_path: 'admin/drama-generated/episode-001.mp4'
      }]), { status: 200 });
    }
    if (options.method === 'PATCH') patched = true;
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'approve',
        episode_id: '11111111-1111-4111-8111-111111111111',
        quality_check_passed: true,
        visual_reviewed: true
      })
    });
    assert.equal(response.statusCode, 409);
    assert.match(JSON.parse(response.body).error, /quality check/i);
    assert.equal(patched, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

