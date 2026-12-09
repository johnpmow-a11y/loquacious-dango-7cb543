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
// Staged uploads are preserved as source backups, including after failed conversions.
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
    const r2Bucket = String(process.env.R2_BUCKET_NAME || '').trim();
    const sourceIsR2 = Boolean(r2Bucket && sourcePath.startsWith(`r2://${r2Bucket}/`));
    const sourceKey = sourceIsR2 ? sourcePath.slice(`r2://${r2Bucket}/`.length) : sourcePath;
    const stagingName = sourceKey.startsWith('admin/episode-staging/') ? sourceKey.slice('admin/episode-staging/'.length) : ''; const stagingDot = stagingName.lastIndexOf('.'); const validStagingKey = stagingDot > 0 && UUID.test(stagingName.slice(0, stagingDot)) && ['webm', 'mp4', 'mov', 'm4v'].includes(stagingName.slice(stagingDot + 1).toLowerCase());
    if (!UUID.test(episodeId) || !validStagingKey || (sourcePath.startsWith('r2://') && !sourceIsR2) || sourcePath.includes('..')) {
      throw new Error('Invalid episode conversion request.');
    }
    const rows = await db(`aam_drama_episodes?select=id,status,conversion_attempts,source_media_path&id=eq.${episodeId}&limit=1`);
    const episode = rows[0];
    if (!episode) throw new Error('Episode was not found.');
    if (String(episode.source_media_path || '') !== sourcePath) throw new Error('The uploaded source does not match this episode. Upload the source again from the Episode Library.');
    if (episode.status === 'published') throw new Error('A published episode cannot be converted again.');
    if (episode.status === 'publishing') throw new Error('This episode is already being converted.');

    await db(`aam_drama_episodes?id=eq.${episodeId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'publishing', production_status: 'rendering', source_media_path: sourcePath, conversion_attempts: Number(episode.conversion_attempts || 0) + 1, conversion_started_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() })
    });

    try {
      const converterUrl = String(process.env.DRAMA_VIDEO_CONVERTER_URL || '').replace(/\/$/, '');
      if (!converterUrl) throw new Error('Drama video converter URL is not configured.');
      const response = await fetch(`${converterUrl}/internal/drama-video-convert`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ticket(sourcePath)}`, 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(660000)
      });
      const result = await response.json().catch(() => ({}));
      const mediaPath = String(result.media_path || '');
      const validEpisodeObject = value => {
        const prefix = 'admin/episodes/';
        if (!value.startsWith(prefix) || !value.endsWith('.mp4')) return false;
        return UUID.test(value.slice(prefix.length, -4));
      };
      const r2Bucket = String(process.env.R2_BUCKET_NAME || '').trim();
      const r2Prefix = r2Bucket ? `r2://${r2Bucket}/` : '';
      const validR2Path = Boolean(r2Prefix && mediaPath.startsWith(r2Prefix) && validEpisodeObject(mediaPath.slice(r2Prefix.length)));
      if (!response.ok || !result.ok || !(validEpisodeObject(mediaPath) || validR2Path) || result.video_codec !== 'h264' || result.audio_codec !== 'aac' || !Number.isFinite(Number(result.size_bytes)) || Number(result.size_bytes) <= 0 || Number(result.size_bytes) > 100 * 1024 * 1024 || !Number(result.width) || !Number(result.height)) {
        throw new Error(result.error || 'Video conversion failed.');
      }
      await db(`aam_drama_episodes?id=eq.${episodeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'ready', production_status: 'quality_check', media_path: mediaPath, source_media_path: sourcePath, last_error: null, updated_at: new Date().toISOString() })
      });
    } catch (error) {
      // Preserve the original staged upload so a failed conversion can be retried or recovered.
      await db(`aam_drama_episodes?id=eq.${episodeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'failed', production_status: 'failed', source_media_path: sourcePath, last_error: String(error.message || 'Conversion failed.').slice(0, 1000), updated_at: new Date().toISOString() })
      }).catch(() => {});
      throw error;
    }
  } catch (error) {
    console.error('[drama-episodes-background]', error?.message || 'Episode conversion failed.');
    // Background functions do not return a response to the caller. The episode row
    // is updated to failed when the failure occurs after the episode has been found.
  }
}
