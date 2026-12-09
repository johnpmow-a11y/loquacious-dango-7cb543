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

test('administrator can upload a private character reference image to an existing project', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const projectId = '22222222-2222-4222-8222-222222222222';
  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const existingData = {
    characters: { Hana: { appearance: 'Young woman with short dark hair.' } },
    production_profile: { country: 'Japan' }
  };
  let uploadedPath = '';
  let patchedData = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_movie_studio_projects?select=id,project_data')) {
      return new Response(JSON.stringify([{ id: projectId, project_data: existingData }]), { status: 200 });
    }
    if (target.includes('/storage/v1/object/aam-social-media/') && options.method === 'POST') {
      uploadedPath = target.split('/storage/v1/object/aam-social-media/')[1];
      assert.equal(options.headers['Content-Type'], 'image/png');
      assert.equal(Buffer.from(options.body).toString('hex'), pngBytes.toString('hex'));
      return new Response(JSON.stringify({ Key: uploadedPath }), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_movie_studio_projects?id=eq.') && options.method === 'PATCH') {
      patchedData = JSON.parse(options.body).project_data;
      return new Response(JSON.stringify([{ id: projectId, project_data: patchedData }]), { status: 200 });
    }
    if (target.includes('/storage/v1/object/sign/aam-social-media/')) {
      return new Response(JSON.stringify({ signedURL: '/storage/v1/object/sign/aam-social-media/reference.png?token=signed' }), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'character_reference_upload',
        movie_project_id: projectId,
        character_name: 'Hana',
        mime_type: 'image/png',
        image_base64: pngBytes.toString('base64')
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.ok(uploadedPath.startsWith('admin/drama-character-references/' + projectId + '/hana-'));
    assert.ok(uploadedPath.endsWith('.png'));
    assert.equal(patchedData.characters.Hana.appearance, existingData.characters.Hana.appearance);
    assert.equal(patchedData.production_profile.country, 'Japan');
    assert.equal(patchedData.character_references.Hana.storage_path, uploadedPath);
    assert.equal(result.character_name, 'Hana');
    assert.ok(result.playback_url.includes('token=signed'));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('character reference upload rejects image content that does not match its MIME type', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let storageCalled = false;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/storage/v1/object/')) storageCalled = true;
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'character_reference_upload',
        movie_project_id: '22222222-2222-4222-8222-222222222222',
        character_name: 'Hana',
        mime_type: 'image/png',
        image_base64: Buffer.from('not a png').toString('base64')
      })
    });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /contents do not match/i);
    assert.equal(storageCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('administrator can inspect complete usage across every private Supabase Storage bucket', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const prefixes = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.endsWith('/storage/v1/bucket')) {
      return new Response(JSON.stringify([
        { id: 'aam-social-media', name: 'Media', public: false, file_size_limit: 52428800 },
        { id: 'aam-social-voice', name: 'Voice', public: false, file_size_limit: 52428800 }
      ]), { status: 200 });
    }
    if (target.includes('/storage/v1/object/list/')) {
      const bucket = target.split('/storage/v1/object/list/')[1];
      const body = JSON.parse(options.body);
      prefixes.push(bucket + ':' + body.prefix);
      const rows = bucket === 'aam-social-media'
        ? body.prefix === ''
          ? [{ name: 'admin', id: null, metadata: null }, { name: 'root.png', id: 'obj-root', metadata: { size: 100 } }]
          : body.prefix === 'admin'
            ? [{ name: 'drama', id: null, metadata: null }]
            : [{ name: 'scene.mp4', id: 'obj-video', metadata: { size: 2048 } }]
        : [{ name: 'voice.wav', id: 'obj-voice', metadata: { size: 512 } }];
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({ token: TOKEN, action: 'supabase_usage' })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.usage.provider, 'supabase');
    assert.equal(result.usage.complete, true);
    assert.equal(result.usage.bucket_count, 2);
    assert.equal(result.usage.object_count, 3);
    assert.equal(result.usage.total_bytes, 2660);
    assert.equal(result.usage.largest_object_bytes, 2048);
    assert.deepEqual(result.usage.buckets.map(bucket => bucket.bucket), ['aam-social-media', 'aam-social-voice']);
    assert.equal(result.usage.buckets[0].per_object_limit_bytes, 52428800);
    assert.deepEqual(prefixes, ['aam-social-media:', 'aam-social-media:admin', 'aam-social-media:admin/drama', 'aam-social-voice:']);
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
        playback_verified: true,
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

test('episode publication requires full playback verification and recorded approval', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';

  const approvedEpisode = {
    id: '11111111-1111-4111-8111-111111111111',
    episode_number: 1,
    title: 'The First Journey',
    synopsis: 'A new beginning.',
    status: 'ready',
    production_status: 'approved',
    media_path: 'admin/drama-generated/episode-001.mp4',
    quality_check_passed_at: '2026-12-07T10:00:00.000Z',
    visual_reviewed_at: '2026-12-07T10:01:00.000Z',
    approved_at: '2026-12-07T10:02:00.000Z',
    social_post_id: null
  };

  try {
    for (const scenario of [
      { name: 'missing playback verification', episode: approvedEpisode, playback_verified: false },
      {
        name: 'missing recorded approval',
        episode: { ...approvedEpisode, production_status: 'quality_check', approved_at: null },
        playback_verified: true
      }
    ]) {
      let wrotePost = false;
      let patchedEpisode = false;
      globalThis.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes('/rest/v1/admin_sessions')) {
          return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
        }
        if (target.includes('/rest/v1/aam_drama_episodes?select=*&id=eq.')) {
          return new Response(JSON.stringify([scenario.episode]), { status: 200 });
        }
        if (target.includes('/rest/v1/aam_social_posts') && options.method === 'POST') {
          wrotePost = true;
          return new Response(JSON.stringify([{ id: scenario.episode.id }]), { status: 201 });
        }
        if (target.includes('/rest/v1/aam_drama_episodes?id=eq.') && options.method === 'PATCH') {
          patchedEpisode = true;
          return new Response(JSON.stringify([{ ...scenario.episode, status: 'published' }]), { status: 200 });
        }
        throw new Error('Unexpected fetch: ' + target);
      };

      const response = await handler({
        httpMethod: 'POST',
        body: JSON.stringify({
          token: TOKEN,
          action: 'publish',
          episode_id: scenario.episode.id,
          playback_verified: scenario.playback_verified
        })
      });
      assert.equal(response.statusCode, 409, scenario.name);
      assert.equal(wrotePost, false, scenario.name);
      assert.equal(patchedEpisode, false, scenario.name);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('approved episode publishes only after full playback verification', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const episode = {
    id: '11111111-1111-4111-8111-111111111111',
    episode_number: 1,
    title: 'The First Journey',
    synopsis: 'A new beginning.',
    status: 'ready',
    production_status: 'approved',
    media_path: 'admin/drama-generated/episode-001.mp4',
    quality_check_passed_at: '2026-12-07T10:00:00.000Z',
    visual_reviewed_at: '2026-12-07T10:01:00.000Z',
    approved_at: '2026-12-07T10:02:00.000Z',
    social_post_id: null
  };
  let insertedPost = null;
  let episodePatch = null;
  const episodePatches = [];
  const episodePatchUrls = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=*&id=eq.')) {
      return new Response(JSON.stringify([episode]), { status: 200 });
    }
    if (target.endsWith('/rest/v1/aam_social_posts') && options.method === 'POST') {
      insertedPost = JSON.parse(options.body)[0];
      return new Response(JSON.stringify([{ id: episode.id, ...insertedPost }]), { status: 201 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?id=eq.') && options.method === 'PATCH') {
      episodePatch = JSON.parse(options.body);
      episodePatches.push(episodePatch);
      episodePatchUrls.push(target);
      return new Response(JSON.stringify([{ ...episode, ...episodePatch }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'publish',
        episode_id: episode.id,
        playback_verified: true
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(insertedPost.media_path, episode.media_path);
    assert.equal(insertedPost.moderation_status, 'published');
    assert.equal(episodePatches.length, 2);
    assert.equal(episodePatches[0].production_status, 'publishing');
    assert.match(episodePatchUrls[0], /status=eq.ready&production_status=eq.approved&social_post_id=is.null/);
    assert.match(episodePatchUrls[1], /status=eq.ready&production_status=eq.publishing/);
    assert.equal(episodePatch.production_status, 'published');
    assert.equal(result.episode.status, 'published');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('episode approval requires full playback verification even when quality review flags are set', async () => {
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
        production_status: 'quality_check',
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
        playback_verified: false,
        quality_check_passed: true,
        visual_reviewed: true
      })
    });
    assert.equal(response.statusCode, 409);
    assert.match(JSON.parse(response.body).error, /complete episode with sound/i);
    assert.equal(patched, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('administrator can register a private pending opening frame against saved project references', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const projectId = '22222222-2222-4222-8222-222222222222';
  const referencePath = `admin/drama-character-references/${projectId}/stanley.png`;
  const framePath = `admin/drama-opening-frames/${projectId}/scene-1.png`;
  let inserted = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_movie_studio_projects?select=id,project_data')) {
      return new Response(JSON.stringify([{
        id: projectId,
        project_data: {
          characters: { Stanley: { name: 'Stanley', identity_anchor: 'blue shirt' } },
          character_references: { Stanley: { storage_path: referencePath, mime_type: 'image/png' } }
        }
      }]), { status: 200 });
    }
    if (target.includes('/storage/v1/object/sign/aam-social-media/')) {
      return new Response(JSON.stringify({ signedURL: '/storage/v1/object/sign/aam-social-media/frame.png?token=signed' }), { status: 200 });
    }
    if (target.endsWith('/rest/v1/aam_drama_opening_frames') && options.method === 'POST') {
      inserted = JSON.parse(options.body)[0];
      return new Response(JSON.stringify([{ id: '33333333-3333-4333-8333-333333333333', ...inserted }]), { status: 201 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'opening_frame_register',
        movie_project_id: projectId,
        scene_number: 1,
        opening_frame_path: framePath,
        scene_prompt: 'Stanley stands outside a shop.',
        reference_manifest: [{
          character_name: 'Stanley',
          storage_path: referencePath,
          mime_type: 'image/png',
          character_bible: { name: 'Stanley' }
        }]
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(inserted.status, 'pending');
    assert.equal(inserted.reference_manifest[0].character_bible.identity_anchor, 'blue shirt');
    assert.ok(result.frame.playback_url.includes('token=signed'));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('administrator review approves only a pending project-scoped opening frame', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const projectId = '22222222-2222-4222-8222-222222222222';
  const frameId = '33333333-3333-4333-8333-333333333333';
  const referencePath = `admin/drama-character-references/${projectId}/stanley.png`;
  let patched = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_opening_frames?select=*&id=eq.')) {
      return new Response(JSON.stringify([{
        id: frameId,
        movie_project_id: projectId,
        opening_frame_path: `admin/drama-opening-frames/${projectId}/scene-1.png`,
        reference_manifest: [{
          character_name: 'Stanley',
          storage_path: referencePath,
          mime_type: 'image/png',
          character_bible: { name: 'Stanley' }
        }],
        status: 'pending'
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_movie_studio_projects?select=id,project_data')) {
      return new Response(JSON.stringify([{
        id: projectId,
        project_data: {
          characters: { Stanley: { name: 'Stanley', identity_anchor: 'blue shirt' } },
          character_references: { Stanley: { storage_path: referencePath, mime_type: 'image/png' } }
        }
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_opening_frames?id=eq.') && options.method === 'PATCH') {
      patched = JSON.parse(options.body);
      return new Response(JSON.stringify([{ id: frameId, ...patched }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({ token: TOKEN, action: 'opening_frame_review', frame_id: frameId, decision: 'approve' })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(patched.status, 'approved');
    assert.equal(patched.reviewer_label, 'administrator');
    assert.equal(result.frame.status, 'approved');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('opening frame registration rejects a reference not saved in the selected project', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  let storageCalled = false;
  globalThis.fetch = async url => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    if (target.includes('/rest/v1/aam_movie_studio_projects?select=id,project_data')) {
      return new Response(JSON.stringify([{
        id: '22222222-2222-4222-8222-222222222222',
        project_data: { characters: {}, character_references: {} }
      }]), { status: 200 });
    }
    if (target.includes('/storage/v1/')) storageCalled = true;
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN,
        action: 'opening_frame_register',
        movie_project_id: '22222222-2222-4222-8222-222222222222',
        scene_number: 1,
        opening_frame_path: 'admin/drama-opening-frames/22222222-2222-4222-8222-222222222222/scene-1.png',
        scene_prompt: 'A scene',
        reference_manifest: [{
          character_name: 'Unknown',
          storage_path: 'admin/drama-character-references/22222222-2222-4222-8222-222222222222/unknown.png',
          mime_type: 'image/png',
          character_bible: { name: 'Unknown' }
        }]
      })
    });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /does not match/);
    assert.equal(storageCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});


test('episode approval uses an atomic quality-check state transition', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const episodeId = '11111111-1111-4111-8111-111111111111';
  let conditionalPatch = false;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=*&id=eq.')) {
      return new Response(JSON.stringify([{
        id: episodeId, status: 'ready', production_status: 'quality_check',
        media_path: 'admin/episodes/episode.mp4'
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?id=eq.') && options.method === 'PATCH') {
      conditionalPatch = target.includes('&status=eq.ready&production_status=eq.quality_check');
      return new Response(JSON.stringify([{ id: episodeId, status: 'ready', production_status: 'approved' }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN, action: 'approve', episode_id: episodeId,
        playback_verified: true, quality_check_passed: true, visual_reviewed: true
      })
    });
    assert.equal(response.statusCode, 200);
    assert.equal(conditionalPatch, true);
    assert.equal(JSON.parse(response.body).episode.production_status, 'approved');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});


test('administrator can deliver a ready episode to one customer chat', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const episodeId = '22222222-2222-4222-8222-222222222222';
  const customerId = '33333333-3333-4333-8333-333333333333';
  let rpcArgs = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/rpc/aam_platform_deliver_drama_episode')) {
      rpcArgs = JSON.parse(options.body);
      return new Response(JSON.stringify({
        ok: true, already_delivered: true,
        conversation_id: '44444444-4444-4444-8444-444444444444',
        delivery_id: '55555555-5555-4555-8555-555555555555',
        message_id: '66666666-6666-4666-8666-666666666666'
      }), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN, action: 'deliver_chat',
        episode_id: episodeId, customer_id: customerId
      })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.delivery.conversation_id, '44444444-4444-4444-8444-444444444444');
    assert.equal(result.delivery.already_delivered, true);
    assert.deepEqual(rpcArgs, { p_episode_id: episodeId, p_customer_id: customerId });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});

test('administrator chat delivery rejects malformed customer and episode IDs', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  globalThis.fetch = async url => {
    if (String(url).includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + url);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: TOKEN, action: 'deliver_chat',
        episode_id: 'not-an-id', customer_id: 'also-not-an-id'
      })
    });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /valid episode and customer/i);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});


test('administrator can see customer episode approvals and requested changes', async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  const episodeId = '22222222-2222-4222-8222-222222222222';
  const customerId = '33333333-3333-4333-8333-333333333333';
  globalThis.fetch = async url => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: TOKEN }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episode_deliveries?')) {
      return new Response(JSON.stringify([{
        id: '44444444-4444-4444-8444-444444444444',
        episode_id: episodeId,
        customer_id: customerId,
        decision: 'changes_requested',
        decision_note: 'Please correct the final scene audio.',
        created_at: '2026-12-08T10:00:00.000Z',
        decided_at: '2026-12-08T10:05:00.000Z'
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_drama_episodes?select=id,episode_number,title')) {
      return new Response(JSON.stringify([{
        id: episodeId, episode_number: 1, title: 'The First Journey'
      }]), { status: 200 });
    }
    if (target.includes('/rest/v1/customers?select=id,name')) {
      return new Response(JSON.stringify([{
        id: customerId, name: 'Studio Customer'
      }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({ token: TOKEN, action: 'delivery_reviews_list' })
    });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.reviews.length, 1);
    assert.equal(result.reviews[0].decision, 'changes_requested');
    assert.equal(result.reviews[0].decision_note, 'Please correct the final scene audio.');
    assert.equal(result.reviews[0].episode.title, 'The First Journey');
    assert.equal(result.reviews[0].customer.name, 'Studio Customer');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  }
});


test('private Movie Studio bridge credentials cannot approve or publish episodes', async () => {
  const { getInternalSchedulerSecret } = await import('./_lib/drama-scheduler-auth.mjs');
  const oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'private-service-role-key-for-scoped-internal-auth-test';
  const secret = getInternalSchedulerSecret();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('Scoped internal requests must be rejected before database access.'); };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({ action: 'publish', episode_id: '22222222-2222-4222-8222-222222222222', internal_scheduler_secret: secret })
    });
    assert.equal(response.statusCode, 403);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = oldKey;
  }
});
