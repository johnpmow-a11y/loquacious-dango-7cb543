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

));
    assert.equal(patchedData.characters.Hana.appearance, existingData.characters.Hana.appearance);
    assert.equal(patchedData.production_profile.country, 'Japan');
    assert.equal(patchedData.character_references.Hana.storage_path, decodeURIComponent(uploadedPath));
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
    if (target.includes('/rest/v1/aam_movie_studio_projects')) {
      storageCalled = true;
    }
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

