import test from 'node:test';
import assert from 'node:assert/strict';

process.env.R2_ACCOUNT_ID = '1234567890abcdef1234567890abcdef';
process.env.R2_BUCKET_NAME = 'aam-private-test';
process.env.R2_ACCESS_KEY_ID = 'test-access-key';
process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key';
process.env.R2_ENDPOINT = 'https://1234567890abcdef1234567890abcdef.r2.cloudflarestorage.com';

const storage = await import('./r2-storage.mjs?test=r2-path-validation');

test('R2 is enabled only with the required server-side settings', () => {
  assert.equal(storage.r2Configured(), true);
  assert.equal(storage.r2Bucket(), 'aam-private-test');
});

test('R2 references encode and decode the configured bucket safely', () => {
  const reference = storage.encodeR2Path('admin/episodes/episode-001.mp4');
  assert.equal(reference, 'r2://aam-private-test/admin/episodes/episode-001.mp4');
  assert.equal(storage.isR2Path(reference), true);
  assert.deepEqual(storage.decodeR2Path(reference), {
    Bucket: 'aam-private-test',
    Key: 'admin/episodes/episode-001.mp4'
  });
});

test('R2 references reject another bucket, missing keys and traversal', () => {
  assert.throws(() => storage.decodeR2Path('r2://another-bucket/admin/video.mp4'), /Invalid R2 media reference/);
  assert.throws(() => storage.decodeR2Path('r2://aam-private-test/'), /Invalid R2 media reference/);
  assert.throws(() => storage.decodeR2Path('r2://aam-private-test/admin/../private.mp4'), /Invalid R2 media reference/);
  assert.throws(() => storage.decodeR2Path('https://example.com/video.mp4'), /Not an R2 media reference/);
});

test('R2 signed PUT URLs are generated for private staging uploads', async () => {
  const signed = await storage.signR2Put('admin/episode-staging/11111111-1111-4111-8111-111111111111.mp4', 'video/mp4', 900);
  const url = new URL(signed);
  assert.equal(url.protocol, 'https:');
  assert.match(url.hostname, /r2\.cloudflarestorage\.com$/);
  assert.ok(url.searchParams.has('X-Amz-Signature'));
});

test('R2 configuration rejects secure endpoints outside the configured account', async () => {
  const previous = process.env.R2_ENDPOINT;
  process.env.R2_ENDPOINT = 'https://attacker.example';
  try {
    const untrusted = await import('./r2-storage.mjs?test=untrusted-endpoint');
    assert.equal(untrusted.r2Configured(), false);
  } finally {
    if (previous === undefined) delete process.env.R2_ENDPOINT;
    else process.env.R2_ENDPOINT = previous;
  }
});

test('R2 configuration rejects insecure HTTP endpoints', async () => {
  const previous = process.env.R2_ENDPOINT;
  process.env.R2_ENDPOINT = 'http://example.invalid';
  try {
    const insecure = await import('./r2-storage.mjs?test=insecure-endpoint');
    assert.equal(insecure.r2Configured(), false);
  } finally {
    if (previous === undefined) delete process.env.R2_ENDPOINT;
    else process.env.R2_ENDPOINT = previous;
  }
});
