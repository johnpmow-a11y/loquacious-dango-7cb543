import test from 'node:test';
import { createCipheriv } from 'node:crypto';
import assert from 'node:assert/strict';
import { handler } from './drama-screenplay-ai.mjs';

const ADMIN_TOKEN = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const EPISODE_ID = '33333333-3333-4333-8333-333333333333';
const duration = 600 / 111;

function screenplay(episodeNumber = 106) {
  return {
    episode_number: episodeNumber,
    title: 'The Next Morning',
    synopsis: 'The consequences of the previous episode continue.',
    continuity_notes: 'Stanley remembers the promise made at the end of the previous episode.',
    production_bible: {
      setting_country: 'Nigeria',
      setting_region_or_city: 'A fictional rural community in southeastern Nigeria',
      time_period: 'Contemporary 2026',
      cultural_grounding: 'Respectful contemporary village life without unsupported cultural claims.',
      language_and_register: 'Natural Nigerian English appropriate to the characters.',
      visual_rules: 'Geographically coherent homes, clothing, transport and props.',
      avoid_stereotypes_notes: 'Do not portray all Nigerians or villages as identical.'
    },
    character_bible: { characters: {
      Stanley: { appearance: 'A seven-year-old Nigerian boy with short black hair.', age: 'seven', hair: 'short black hair', hair_style: 'short natural crop', hair_length: 'short', hair_texture: 'coily', hair_colour: 'black', skin_tone: 'deep brown', build: 'slim child', wardrobe: 'faded blue shirt', wardrobe_palette: 'faded blue and brown', wardrobe_items: 'faded blue shirt and brown shorts', identity_anchor: 'Seven-year-old slim Nigerian boy with deep brown skin and short black coily hair, wearing a faded blue shirt.', voice: 'am_michael' }
    } },
    scenes: Array.from({ length: 111 }, (_, index) => ({
      scene_number: index + 1,
      duration_seconds: duration,
      location: 'A modest family home in a Nigerian village',
      action: 'Stanley walks into the room and speaks to his mother.',
      characters: ['Stanley'],
      time_of_day: 'Early morning',
      continuity_notes: 'Continue the unresolved promise from the previous episode.',
      dialogue: [{ speaker: 'Stanley', text: 'I have not forgotten what I promised.' }]
    }))
  };
}

async function runWithScreenplay(resultEpisodeNumber, mutate = value => value, requestedCountry = 'Nigeria', baseScreenplay = null, revisionInstruction = null) {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENAI_API_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.OPENAI_API_KEY = 'test-openai-key';
  let requestBody = null;
  let modelCallCount = 0;
  let repairRequestBody = null;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: ADMIN_TOKEN }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('/rest/v1/aam_ai_studio_provider_secrets')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('/rest/v1/aam_drama_episodes')) {
      return new Response(JSON.stringify([{ id: EPISODE_ID, movie_project_id: PROJECT_ID, episode_number: 106 }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url) === 'https://api.openai.com/v1/responses') {
      modelCallCount += 1;
      const callBody = JSON.parse(options.body);
      if (modelCallCount === 1) requestBody = callBody;
      else repairRequestBody = callBody;
      return new Response(JSON.stringify({ output_text: JSON.stringify(mutate(screenplay(resultEpisodeNumber), modelCallCount)) }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
    throw new Error('Unexpected fetch: ' + url);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: ADMIN_TOKEN,
        story_idea: baseScreenplay ? (revisionInstruction || 'In Scene 12, change the shirt to blue. Keep everything else exactly the same.') : 'Continue Stanley\'s story from the previous episode without restarting it.',
        ...(baseScreenplay ? { base_screenplay: baseScreenplay, movie_project_id: PROJECT_ID, episode_id: EPISODE_ID } : {}),
        production_profile: { country: requestedCountry, language: 'English', accent: 'Nigerian English', subtitle_language: 'English' },
        continuity_context: {
          episode_number: 106,
          previous_episodes: [{
            episode_number: 105,
            title: 'The Final Page',
            synopsis: 'Stanley discovers a clue that changes his next decision.',
            ending_state: [{ scene_number: 111, action: 'Stanley holds the old letter and decides to continue.' }],
            characters: { Stanley: { age: 'seven years old', wardrobe: 'faded blue shirt' } }
          }]
        }
      })
    });
    return { response, requestBody, repairRequestBody, modelCallCount };
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
  }
}

test('screenplay prompt receives ordered prior-episode continuity and validates selected episode number', async () => {
  const { response, requestBody } = await runWithScreenplay(106);
  const result = JSON.parse(response.body);
  assert.equal(response.statusCode, 200);
  assert.equal(result.screenplay.episode_number, 106);
  assert.match(requestBody.instructions, /SERIES CONTINUITY IS MANDATORY/);
  assert.match(requestBody.instructions, /PRODUCTION BIBLE IS REQUIRED/);
  assert.match(requestBody.instructions, /AUTOMATIC CULTURAL WORLD-BUILDING/);
  assert.match(requestBody.instructions, /COUNTRY-SPECIFIC ENVIRONMENT/);
  assert.match(requestBody.instructions, /SIGNAGE AND WRITTEN DETAILS/);
  assert.match(requestBody.instructions, /GENRE AND PLACE INTELLIGENCE/);
  assert.match(requestBody.instructions, /SCENE-TO-SCENE WORLD CONTINUITY/);
  assert.match(requestBody.instructions, /CHARACTER DESIGN LOCK/);
  assert.match(requestBody.instructions, /spoken_language/);
  assert.match(requestBody.instructions, /multiple supported spoken languages/);
  assert.match(requestBody.instructions, /INTELLIGENT BRIEF INTERPRETATION/);
  assert.match(requestBody.instructions, /USER DIRECTIVE PRIORITY/);
  assert.match(requestBody.instructions, /MINIMAL-CHANGE RULE/);
  assert.match(requestBody.instructions, /INSTRUCTION COMPLETENESS/);
  assert.match(requestBody.instructions, /USER DIRECTIVE PRIORITY/);
  assert.match(requestBody.instructions, /FAST, FOCUSED OUTPUT/);
  assert.match(requestBody.instructions, /PRE-FLIGHT SELF-REVIEW AND CORRECTION/);
  assert.match(requestBody.instructions, /For reliable visible lip-sync, keep dialogue in each scene to one distinct speaking character/);
  assert.equal(result.screenplay.production_bible.setting_country, 'Nigeria');
  assert.match(result.screenplay.character_bible.characters.Stanley.identity_anchor, /short black coily hair/);
  assert.match(requestBody.input, /The Final Page/);
  assert.match(requestBody.input, /Stanley holds the old letter/);
});

test('revision mode accepts a natural-language episode-wide edit without requiring scene numbers', async () => {
  const base = screenplay(106);
  const { response, requestBody, modelCallCount } = await runWithScreenplay(106, value => value, 'Nigeria', base, 'Remove the background music throughout the episode.');
  assert.equal(response.statusCode, 200);
  assert.equal(modelCallCount, 1);
  assert.match(requestBody.instructions, /If no scene number is named, apply the requested change across the episode/);
});

test('revision mode rejects an incomplete source screenplay before calling the model', async () => {
  const base = screenplay(106);
  delete base.scenes[4].continuity_notes;
  const { response, modelCallCount } = await runWithScreenplay(106, value => value, 'Nigeria', base);
  assert.equal(response.statusCode, 400);
  assert.equal(modelCallCount, 0);
  assert.match(JSON.parse(response.body).error, /source screenplay is incomplete or invalid/);
});

test('revision mode supplies the source screenplay and exact minimal-change rules', async () => {
  const base = screenplay(106);
  const { response, requestBody } = await runWithScreenplay(106, value => value, 'Nigeria', base);
  assert.equal(response.statusCode, 200);
  assert.match(requestBody.instructions, /SCREENPLAY REVISION MODE/);
  assert.match(requestBody.instructions, /Apply the user's requested edit exactly and minimally/);
  assert.match(requestBody.input, /In Scene 12, change the shirt to blue/);
  assert.match(requestBody.input, /COMPLETE SOURCE SCREENPLAY TO REVISE/);
});

test('revision mode rejects changes outside the single explicitly targeted scene', async () => {
  const base = screenplay(106);
  const { response } = await runWithScreenplay(106, value => {
    value.scenes[11].action = 'Stanley now wears a blue shirt.';
    value.scenes[12].action = 'An unrelated scene was also changed.';
    return value;
  }, 'Nigeria', base);
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /outside your instruction/);
  assert.match(JSON.parse(response.body).error, /Scene 13/);
});

test('revision mode rejects edits to scenes outside the named scene scope', async () => {
  const base = screenplay(106);
  const { response } = await runWithScreenplay(106, value => {
    value.scenes[12].action = 'Stanley changes his shirt in Scene 13.';
    return value;
  }, 'Nigeria', base);
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /outside your instruction/);
});

test('revision mode permits a change inside the named scene and preserves other scenes', async () => {
  const base = screenplay(106);
  const { response } = await runWithScreenplay(106, value => {
    value.scenes[11].action = 'Stanley enters wearing a blue shirt.';
    return value;
  }, 'Nigeria', base);
  assert.equal(response.statusCode, 200);
  const result = JSON.parse(response.body);
  assert.equal(result.screenplay.scenes[11].action, 'Stanley enters wearing a blue shirt.');
});

test('revision mode treats a plain-language request without a scene number as episode-wide', async () => {
  const base = screenplay(106);
  const { response, requestBody, modelCallCount } = await runWithScreenplay(106, value => value, 'Nigeria', base, 'Make it better.');
  assert.equal(response.statusCode, 200);
  assert.equal(modelCallCount, 1);
  assert.match(requestBody.instructions, /If no scene number is named, apply the requested change across the episode/);
});

test('revision mode accepts an explicit whole-episode scope', async () => {
  const base = screenplay(106);
  const { response, requestBody } = await runWithScreenplay(106, value => value, 'Nigeria', base, 'Remove background music throughout the episode.');
  assert.equal(response.statusCode, 200);
  assert.match(requestBody.instructions, /SCREENPLAY REVISION MODE/);
});

test('revision mode rejects changes to the locked character bible', async () => {
  const base = screenplay(106);
  const { response } = await runWithScreenplay(106, value => {
    value.character_bible.characters.Stanley.wardrobe_items = 'red jacket';
    return value;
  }, 'Nigeria', base);
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /attempted to change the episode number, production bible or character identity lock/);
});

test('revision mode rejects changes to the locked production bible', async () => {
  const base = screenplay(106);
  const { response } = await runWithScreenplay(106, value => {
    value.production_bible.setting_region_or_city = 'A different region';
    return value;
  }, 'Nigeria', base);
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /attempted to change the episode number, production bible or character identity lock/);
});

test('rejects a screenplay generated for the wrong episode number', async () => {
  const { response } = await runWithScreenplay(1);
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /instead of the selected Episode 106/);
});


test('performs exactly one safe structural repair and revalidates the complete screenplay', async () => {
  const { response, repairRequestBody, modelCallCount } = await runWithScreenplay(106, (value, call) => {
    if (call === 1) delete value.scenes[12].continuity_notes;
    return value;
  });
  const result = JSON.parse(response.body);
  assert.equal(response.statusCode, 200);
  assert.equal(result.screenplay.scenes.length, 111);
  assert.equal(modelCallCount, 2);
  assert.match(repairRequestBody.instructions, /BOUNDED STRUCTURAL REPAIR PASS/);
  assert.match(repairRequestBody.input, /failed this preflight check/i);
});

test('rejects a repair that changes an established character identity lock', async () => {
  const { response, modelCallCount } = await runWithScreenplay(106, (value, call) => {
    if (call === 1) delete value.scenes[12].continuity_notes;
    else value.character_bible.characters.Stanley.identity_anchor = 'A different character identity.';
    return value;
  });
  assert.equal(response.statusCode, 502);
  assert.equal(modelCallCount, 2);
  assert.match(JSON.parse(response.body).error, /after one bounded repair attempt/);
});

test('rejects a repair that changes any production-bible detail', async () => {
  const { response, modelCallCount } = await runWithScreenplay(106, (value, call) => {
    if (call === 1) delete value.scenes[12].continuity_notes;
    else value.production_bible.setting_region_or_city = 'A different region';
    return value;
  });
  assert.equal(response.statusCode, 502);
  assert.equal(modelCallCount, 2);
  assert.match(JSON.parse(response.body).error, /after one bounded repair attempt/);
});

test('rejects a repair that changes character visual details outside the identity anchor', async () => {
  const { response, modelCallCount } = await runWithScreenplay(106, (value, call) => {
    if (call === 1) delete value.scenes[12].continuity_notes;
    else value.character_bible.characters.Stanley.skin_tone = 'A different skin tone';
    return value;
  });
  assert.equal(response.statusCode, 502);
  assert.equal(modelCallCount, 2);
  assert.match(JSON.parse(response.body).error, /after one bounded repair attempt/);
});

test('rejects scenes missing continuity notes', async () => {
  const { response } = await runWithScreenplay(106, value => {
    delete value.scenes[12].continuity_notes;
    return value;
  });
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /failed preflight after one bounded repair attempt/);
});

test('rejects placeholder text before any scenes can be queued', async () => {
  const { response } = await runWithScreenplay(106, value => {
    value.scenes[24].action = 'TODO: insert scene action here';
    return value;
  });
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /failed preflight after one bounded repair attempt/);
});

test('rejects dialogue speakers who are not in the scene cast', async () => {
  const { response } = await runWithScreenplay(106, value => {
    value.scenes[0].dialogue[0].speaker = 'Unlisted Stranger';
    return value;
  });
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /failed preflight after one bounded repair attempt/);
});

test('rejects scene cast names missing from the character bible', async () => {
  const { response } = await runWithScreenplay(106, value => {
    value.scenes[0].characters = ['Stanley', 'Unknown Character'];
    return value;
  });
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /failed preflight after one bounded repair attempt/);
});


test('rejects screenplay output that silently changes the selected country', async () => {
  const { response } = await runWithScreenplay(106, value => {
    value.production_bible.setting_country = 'United States';
    return value;
  }, 'Nigeria');
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /changed the selected production country from "Nigeria" to "United States"/);
});

test('allows the AI to choose a country when the production profile is automatic', async () => {
  const { response } = await runWithScreenplay(106, value => {
    value.production_bible.setting_country = 'Ghana';
    return value;
  }, 'Choose the most suitable country');
  assert.equal(response.statusCode, 200);
});


test('does not confuse short country codes with unrelated country names', async () => {
  const { response } = await runWithScreenplay(106, value => {
    value.production_bible.setting_country = 'Australia';
    return value;
  }, 'US');
  assert.equal(response.statusCode, 502);
  assert.match(JSON.parse(response.body).error, /changed the selected production country from "US" to "Australia"/);
});

test('accepts recognized country-name aliases without changing the intended setting', async () => {
  const { response } = await runWithScreenplay(106, value => {
    value.production_bible.setting_country = 'United States';
    return value;
  }, 'America');
  assert.equal(response.statusCode, 200);
});

test('screenplay generation prefers the encrypted Admin OpenAI key over the environment fallback', async () => {
  const originalFetch = globalThis.fetch;
  const old = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    openai: process.env.OPENAI_API_KEY,
    encryption: process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY
  };
  const encryptionHex = 'a1b2c3d4'.repeat(8);
  const secret = 'sk-encrypted-openai-key-9876';
  const iv = Buffer.alloc(12, 9);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(encryptionHex, 'hex'), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const encryptedRow = {
    provider: 'openai',
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    auth_tag: cipher.getAuthTag().toString('base64')
  };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY = encryptionHex;
  delete process.env.OPENAI_API_KEY;
  let modelAuthorization = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) {
      return new Response(JSON.stringify([{ token: ADMIN_TOKEN }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (target.includes('/rest/v1/aam_ai_studio_provider_secrets')) {
      return new Response(JSON.stringify([encryptedRow]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (target === 'https://api.openai.com/v1/responses') {
      modelAuthorization = options.headers.Authorization;
      return new Response(JSON.stringify({ output_text: JSON.stringify(screenplay(106)) }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        token: ADMIN_TOKEN,
        story_idea: 'Continue Stanley\'s story in the next episode.',
        production_profile: { country: 'Nigeria', language: 'English', accent: 'Nigerian English', subtitle_language: 'English' }
      })
    });
    assert.equal(response.statusCode, 200);
    assert.equal(modelAuthorization, 'Bearer ' + secret);
  } finally {
    globalThis.fetch = originalFetch;
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.key;
    if (old.openai === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = old.openai;
    if (old.encryption === undefined) delete process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY; else process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY = old.encryption;
  }
});
