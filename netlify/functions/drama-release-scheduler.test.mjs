import test from 'node:test';
import assert from 'node:assert/strict';
import { handler, scheduledDueCount, episodeReleaseAt } from './drama-release-scheduler.mjs';

// Tests must not inherit an owner's optional production auto-screenplay setting.
process.env.DRAMA_AUTO_SCREENPLAY_ENABLED = 'false';

test('release calculations honor the initial batch, daily cadence and final episode', () => {
  const plan = { first_release_day: '2026-12-09', initial_batch_size: 3, daily_batch_size: 1, final_episode: 5 };
  assert.equal(scheduledDueCount(plan, '2026-12-08'), 0);
  assert.equal(scheduledDueCount(plan, '2026-12-09'), 3);
  assert.equal(scheduledDueCount(plan, '2026-12-10'), 4);
  assert.equal(scheduledDueCount(plan, '2026-12-20'), 5);
  assert.equal(episodeReleaseAt(plan, 1), '2026-12-09T00:00:00.000Z');
  assert.equal(episodeReleaseAt(plan, 4), '2026-12-10T00:00:00.000Z');
});

test('daily scheduler creates only due episode drafts and never starts GPU work', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const today = new Date().toISOString().slice(0, 10);
  const inserted = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_movie_studio_projects?')) {
      return new Response(JSON.stringify([{
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Test Series',
        logline: 'A family comedy.',
        project_data: { release_plan: { first_release_day: today, initial_batch_size: 3, daily_batch_size: 1, final_episode: 10 } }
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=episode_number')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.endsWith('/rest/v1/aam_drama_episodes') && options.method === 'POST') {
      const row = JSON.parse(options.body)[0];
      inserted.push(row);
      return new Response(JSON.stringify([{ id: 'episode-' + row.episode_number, ...row }]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({});
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.drafts_created, 3);
    assert.deepEqual(inserted.map(row => row.episode_number), [1, 2, 3]);
    assert.ok(inserted.every(row => row.status === 'draft' && row.production_status === 'queued'));
    assert.equal(inserted[0].title, 'Test Series');
    assert.match(inserted[1].title, /Episode 002/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('daily scheduler ignores projects without a valid saved release plan', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_movie_studio_projects?')) {
      return new Response(JSON.stringify([{ id: 'project-no-plan', title: 'No Plan', project_data: {} }]), { status: 200 });
    }
    throw new Error('No episode query should run for an invalid plan: ' + target);
  };
  try {
    const response = await handler({});
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.drafts_created, 0);
    assert.match(result.skipped[0].reason, /No valid saved release plan/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});


test('daily release scheduler rejects public HTTP invocation', async () => {
  const response = await handler({ httpMethod: 'POST', body: '{}' });
  assert.equal(response.statusCode, 405);
  assert.match(JSON.parse(response.body).error, /Method not allowed/);
});


test('daily scheduler fills a missing episode number before advancing the series', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const today = new Date().toISOString().slice(0, 10);
  const inserted = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_movie_studio_projects?')) {
      return new Response(JSON.stringify([{
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Gap Repair',
        logline: 'A test series.',
        project_data: { release_plan: { first_release_day: today, initial_batch_size: 3, daily_batch_size: 1, final_episode: 3 } }
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=episode_number')) {
      return new Response(JSON.stringify([{ episode_number: 1 }, { episode_number: 3 }]), { status: 200 });
    }
    if (target.endsWith('/rest/v1/aam_drama_episodes') && options.method === 'POST') {
      const row = JSON.parse(options.body)[0];
      inserted.push(row);
      return new Response(JSON.stringify([{ id: 'episode-' + row.episode_number, ...row }]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({});
    assert.equal(response.statusCode, 200);
    assert.deepEqual(inserted.map(row => row.episode_number), [2]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});


test('daily scheduler catches up at the configured daily batch rate, within its three-draft safety cap', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const today = new Date();
  const firstDay = new Date(today.getTime() - 86400000).toISOString().slice(0, 10);
  const inserted = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_movie_studio_projects?')) {
      return new Response(JSON.stringify([{
        id: '33333333-3333-4333-8333-333333333333',
        title: 'Daily Batch',
        logline: 'A test series.',
        project_data: { release_plan: { first_release_day: firstDay, initial_batch_size: 1, daily_batch_size: 5, final_episode: 20 } }
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=episode_number')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.endsWith('/rest/v1/aam_drama_episodes') && options.method === 'POST') {
      const row = JSON.parse(options.body)[0];
      inserted.push(row);
      return new Response(JSON.stringify([{ id: 'episode-' + row.episode_number, ...row }]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({});
    assert.equal(response.statusCode, 200);
    assert.deepEqual(inserted.map(row => row.episode_number), [1, 2, 3]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});


test('daily scheduler recovers from an episode inserted concurrently by the admin dashboard', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const today = new Date().toISOString().slice(0, 10);
  let episodeReads = 0;
  const inserted = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_movie_studio_projects?')) {
      return new Response(JSON.stringify([{
        id: '44444444-4444-4444-8444-444444444444',
        title: 'Concurrent Series',
        logline: 'A test series.',
        project_data: { release_plan: { first_release_day: today, initial_batch_size: 2, daily_batch_size: 1, final_episode: 5 } }
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=episode_number')) {
      episodeReads++;
      return new Response(JSON.stringify(episodeReads === 1 ? [] : [{ episode_number: 1 }]), { status: 200 });
    }
    if (target.endsWith('/rest/v1/aam_drama_episodes') && options.method === 'POST') {
      const row = JSON.parse(options.body)[0];
      if (row.episode_number === 1) {
        return new Response(JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }), { status: 409 });
      }
      inserted.push(row);
      return new Response(JSON.stringify([{ id: 'episode-' + row.episode_number, ...row }]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({});
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.drafts_created, 1);
    assert.deepEqual(inserted.map(row => row.episode_number), [2]);
    assert.deepEqual(result.errors, []);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});



test('daily scheduler queues one idempotent screenplay job per due draft only when explicitly enabled', async () => {
  const originalFetch = globalThis.fetch;
  const env = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    enabled: process.env.DRAMA_AUTO_SCREENPLAY_ENABLED,
    secret: process.env.DRAMA_SCHEDULER_SECRET,
    site: process.env.URL
  };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.DRAMA_AUTO_SCREENPLAY_ENABLED = 'true';
  delete process.env.DRAMA_SCHEDULER_SECRET;
  delete process.env.URL;
  const today = new Date().toISOString().slice(0, 10);
  const queuedJobs = [];
  const episodes = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/aam_movie_studio_projects?')) {
      return new Response(JSON.stringify([{
        id: '44444444-4444-4444-8444-444444444444',
        title: 'Scheduled Story',
        logline: 'A family follows a mysterious letter.',
        project_data: {
          release_plan: { first_release_day: today, initial_batch_size: 1, daily_batch_size: 1, final_episode: 2 },
          production_profile: { country: 'Nigeria', language: 'English' },
          characters: { Amara: { spoken_language: 'Igbo', voice: 'naija:ig:amara' } },
          continuity_notes: 'Amara found a sealed letter.'
        }
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=episode_number')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.endsWith('/rest/v1/aam_drama_episodes') && options.method === 'POST') {
      const row = JSON.parse(options.body)[0];
      const episode = { id: '55555555-5555-4555-8555-555555555555', ...row };
      episodes.push(episode);
      return new Response(JSON.stringify([episode]), { status: 201 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=id,episode_number')) {
      return new Response(JSON.stringify(episodes), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_ai_studio_jobs?select=id,status')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_ai_studio_jobs?on_conflict=idempotency_key') && options.method === 'POST') {
      const row = JSON.parse(options.body)[0];
      queuedJobs.push(row);
      return new Response(JSON.stringify([{ id: '66666666-6666-4666-8666-666666666666', status: 'queued', ...row }]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({});
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.drafts_created, 1);
    assert.equal(result.screenplay_jobs_queued, 1);
    assert.equal(result.screenplay_jobs_dispatched, 0);
    assert.equal(queuedJobs.length, 1);
    assert.equal(queuedJobs[0].idempotency_key, 'movie-screenplay:55555555-5555-4555-8555-555555555555');
    assert.equal(queuedJobs[0].metadata.source, 'daily_release_scheduler');
    assert.equal(queuedJobs[0].metadata.request_body.episode_number, 1);
    assert.match(queuedJobs[0].metadata.request_body.story_idea, /Episode number: 1/);
    assert.equal(queuedJobs[0].metadata.request_body.production_profile.country, 'Nigeria');
    assert.equal(queuedJobs[0].metadata.request_body.continuity_context.characters.Amara.spoken_language, 'Igbo');
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries({
      SUPABASE_URL: env.url,
      SUPABASE_SERVICE_ROLE_KEY: env.key,
      DRAMA_AUTO_SCREENPLAY_ENABLED: env.enabled,
      DRAMA_SCHEDULER_SECRET: env.secret,
      URL: env.site
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
