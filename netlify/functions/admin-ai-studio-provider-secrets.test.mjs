import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv } from 'node:crypto';
import { handler } from './admin-ai-studio-provider-secrets.mjs';

const token = '11111111-1111-4111-8111-111111111111';
const encryptionKey = 'deadbeef'.repeat(8); // Test-only key. Never use a production secret in tests.

test('provider key save encrypts the secret and never returns it to the browser', async () => {
  const originalFetch = globalThis.fetch;
  const old = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY, encryption: process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY, model: process.env.DRAMA_SCREENPLAY_MODEL };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY = encryptionKey;
  const secret = 'fal_test_provider_secret_9876';
  let stored = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) return new Response(JSON.stringify([{ token }]), { status: 200 });
    if (target.includes('/rest/v1/aam_ai_studio_provider_secrets') && options.method === 'POST') {
      stored = JSON.parse(options.body);
      return new Response(null, { status: 204 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({ httpMethod: 'POST', body: JSON.stringify({ token, provider: 'fal', action: 'save', api_key: secret }) });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.ok, true);
    assert.equal(result.secret_returned, false);
    assert.equal(result.key_last_four, '9876');
    assert.equal(result.api_key, undefined);
    assert.equal(stored.provider, 'fal');
    assert.notEqual(stored.ciphertext, secret);
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(encryptionKey, 'hex'), Buffer.from(stored.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(stored.auth_tag, 'base64'));
    const recovered = Buffer.concat([decipher.update(Buffer.from(stored.ciphertext, 'base64')), decipher.final()]).toString('utf8');
    assert.equal(recovered, secret);
    assert.equal(response.body.includes(secret), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.key;
    if (old.encryption === undefined) delete process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY; else process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY = old.encryption;
    if (old.model === undefined) delete process.env.DRAMA_SCREENPLAY_MODEL; else process.env.DRAMA_SCREENPLAY_MODEL = old.model;
  }
});

test('provider settings GET exposes configured status and last four characters only', async () => {
  const originalFetch = globalThis.fetch;
  const old = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY, openai: process.env.OPENAI_API_KEY };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.OPENAI_API_KEY = 'sk-openai-env-1234';
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) return new Response(JSON.stringify([{ token }]), { status: 200 });
    if (target.includes('/rest/v1/aam_ai_studio_provider_secrets')) {
      return new Response(JSON.stringify([{ provider: 'fal', key_last_four: '9876', updated_at: '2026-12-08T00:00:00Z', ciphertext: 'private-ciphertext' }]), { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({ httpMethod: 'GET', queryStringParameters: { token } });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.providers.find(x => x.provider === 'fal').configured, true);
    assert.equal(result.providers.find(x => x.provider === 'fal').key_last_four, '9876');
    const openai = result.providers.find(x => x.provider === 'openai');
    assert.equal(openai.configured, true);
    assert.equal(openai.key_last_four, '1234');
    assert.equal(openai.source, 'server_environment');
    assert.equal(response.body.includes('private-ciphertext'), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.key;
    if (old.openai === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = old.openai;
  }
});
test('OpenAI screenplay key is verified, encrypted and never returned to the browser', async () => {
  const originalFetch = globalThis.fetch;
  const old = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY, encryption: process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY, model: process.env.DRAMA_SCREENPLAY_MODEL };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY = encryptionKey;
  process.env.DRAMA_SCREENPLAY_MODEL = 'gpt-6.2-astra';
  const secret = 'sk-test-openai-secret-9876';
  let stored = null;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/rest/v1/admin_sessions')) return new Response(JSON.stringify([{ token }]), { status: 200 });
    if (target === 'https://api.openai.com/v1/models') {
      assert.equal(options.headers.Authorization, 'Bearer ' + secret);
      return new Response(JSON.stringify({ data: [{ id: 'gpt-6.2-astra' }] }), { status: 200 });
    }
    if (target.includes('/rest/v1/aam_ai_studio_provider_secrets') && options.method === 'POST') {
      stored = JSON.parse(options.body);
      return new Response(null, { status: 204 });
    }
    throw new Error('Unexpected fetch: ' + target);
  };
  try {
    const response = await handler({ httpMethod: 'POST', body: JSON.stringify({ token, provider: 'openai', action: 'save', api_key: secret }) });
    const result = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(result.provider, 'openai');
    assert.equal(result.key_last_four, '9876');
    assert.equal(result.secret_returned, false);
    assert.equal(stored.provider, 'openai');
    assert.notEqual(stored.ciphertext, secret);
    assert.equal(response.body.includes(secret), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = old.key;
    if (old.encryption === undefined) delete process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY; else process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY = old.encryption;
    if (old.model === undefined) delete process.env.DRAMA_SCREENPLAY_MODEL; else process.env.DRAMA_SCREENPLAY_MODEL = old.model;
  }
});
