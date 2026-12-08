import test from 'node:test';
import assert from 'node:assert/strict';

const account = '0123456789abcdef0123456789abcdef';
process.env.R2_ACCOUNT_ID = account;
process.env.R2_BUCKET_NAME = 'movie-studio-test';
process.env.R2_ACCESS_KEY_ID = 'test-access-key';
process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key';
process.env.R2_ENDPOINT = `https://${account}.r2.cloudflarestorage.com`;

const { signedRead } = await import('./social-chat.mjs');

test('customer chat signs private R2 episode paths for playback', async () => {
  const url = await signedRead('r2://movie-studio-test/admin/episodes/episode-001.mp4');
  const parsed = new URL(url);
  assert.equal(parsed.hostname, `${account}.r2.cloudflarestorage.com`);
  assert.match(parsed.pathname, /movie-studio-test\/admin\/episodes\/episode-001\.mp4$/);
  assert.equal(parsed.searchParams.get('X-Amz-Expires'), '1800');
  assert.ok(parsed.searchParams.has('X-Amz-Signature'));
});

test('customer chat refuses R2 paths that point to another bucket', async () => {
  await assert.rejects(
    signedRead('r2://another-bucket/admin/episodes/episode-001.mp4'),
    /Invalid R2 media reference/
  );
});

test('customer chat refuses R2 paths with traversal segments', async () => {
  await assert.rejects(
    signedRead('r2://movie-studio-test/admin/episodes/../private.mp4'),
    /Invalid R2 media reference/
  );
});
