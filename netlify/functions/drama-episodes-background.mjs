import { createHmac } from 'node:crypto';

const BUCKET = 'aam-social-media';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const h = (key, extra = {}) => ({
  apikey: key,
  ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
  ...extra
});
function config() {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) throw new Error('Episode Library server configuration is missing.');
  return { url, key };
}
async function db(path, options = {}) {
  const { url, key } = config();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: h(key, { 'Content-Type': 'application/json', ...(options.headers || {}) }),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || data?.details || 'Episode database request failed.');
  return data;
}
async function requireAdmin(token) {
  if (!UUID.test(token)) return false;
  const rows = await db(`admin_sessions?select=token&token=eq.${encodeURIComponent(token)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`);
  return Boolean(rows?.length);
}
async function removeStaging(sourcePath) {
  const { url, key } = config();
  await fetch(`${url}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: h(key, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefixes: [sourcePath] }),
    signal: AbortSignal.timeout(15000)
  }).catch(() => {});
}
function ticket(sourcePath) {
  const secret = String(process.env.DRAMA_VIDEO_CONVERTER_SECRET || '');
  if (Buffer.byteLength(secret, 'utf8') < 32) throw new Error('Drama video converter secret is not configured.');
  const payload = Buffer.from(JSON.stringify({ source_path: sourcePath, exp: Math.floor(Date.now() / 1000) + 300 })).toString('base64url');
  return `${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`;
}

export async function handler(event) {
  try {
    const body = JSON.parse(event.body || '{}');
    const token = String(body.token || '');
    if (!await requireAdmin(token)) throw new Error('Administrator login required.');
    const episodeId = String(body.episode_id || '');
    const sourcePath = String(body.source_path || '');
    if (!UUID.test(episodeId) || !/^admin\/episode-staging\/[0-9a-f-]{36}\.(?:webm|mp4|mov|m4v)$/i.test(sourcePath) || sourcePath.includes('..')) {
      throw new Error('Invalid episode conversion request.');
    }
    const rows = await db(`aam_drama_episodes?select=id,status&id=eq.${episodeId}&limit=1`);
    const episode = rows[0];
    if (!episode) throw new Error('Episode was not found.');
    if (episode.status === 'published') throw new Error('A published episode cannot be converted again.');
    if (episode.status === 'publishing') throw new Error('This episode is already being converted.');

    await db(`aam_drama_episodes?id=eq.${episodeId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'publishing', last_error: null, updated_at: new Date().toISOString() })
    });

    try {
      const converterUrl = String(process.env.DRAMA_VIDEO_CONVERTER_URL || '').replace(/\/$/, '');
      if (!converterUrl) throw new Error('Drama video converter URL is not configured.');
      const response = await fetch(`${converterUrl}/internal/drama-video-convert`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ticket(sourcePath)}`, 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(270000)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok || !/^admin\/episodes\/[0-9a-f-]{36}\.mp4$/i.test(String(result.media_path || '')) || result.video_codec !== 'h264' || result.audio_codec !== 'aac' || !Number.isFinite(Number(result.size_bytes)) || Number(result.size_bytes) <= 0 || Number(result.size_bytes) > 100 * 1024 * 1024 || !Number(result.width) || !Number(result.height)) {
        throw new Error(result.error || 'Video conversion failed.');
      }
      await db(`aam_drama_episodes?id=eq.${episodeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'ready', media_path: result.media_path, last_error: null, updated_at: new Date().toISOString() })
      });
    } catch (error) {
      await removeStaging(sourcePath);
      await db(`aam_drama_episodes?id=eq.${episodeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'failed', last_error: String(error.message || 'Conversion failed.').slice(0, 1000), updated_at: new Date().toISOString() })
      }).catch(() => {});
      throw error;
    }
  } catch (error) {
    console.error('[drama-episodes-background]', error?.message || 'Episode conversion failed.');
    // Background functions do not return a response to the caller. The episode row
    // is updated to failed when the failure occurs after the episode has been found.
  }
}
