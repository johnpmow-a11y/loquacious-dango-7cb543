import { createServer } from 'node:http';
import { createWriteStream, promises as fs } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';

const PORT = Number(process.env.PORT || 8080);
const MAX_BYTES = 50_000_000;
const MAX_EPISODE_MEDIA_BYTES = 500 * 1024 * 1024;
let busy = false;
let downloadBusy = false;
const r2Account = process.env.R2_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '';
const r2Bucket = process.env.R2_BUCKET_NAME || '';
const r2Endpoint = process.env.R2_ENDPOINT || (r2Account ? `https://${r2Account}.r2.cloudflarestorage.com` : '');
let r2EndpointIsValid = false;
try {
  const parsed = new URL(r2Endpoint);
  r2EndpointIsValid = parsed.protocol === 'https:' && parsed.hostname === `${r2Account}.r2.cloudflarestorage.com` &&
    !parsed.username && !parsed.password && parsed.pathname === '/' && !parsed.search && !parsed.hash;
} catch {}
const r2Ready = Boolean(/^[a-f0-9]{32}$/i.test(r2Account) && r2Bucket && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && r2EndpointIsValid);
const r2Client = r2Ready ? new S3Client({ region: 'auto', endpoint: r2Endpoint, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY }, forcePathStyle: true }) : null;

function reply(res, status, body = '', extra = {}) {
  res.writeHead(status, {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...extra
  });
  res.end(body);
}
const json = (res, status, data, headers = {}) =>
  reply(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', ...headers });

function run(program, args, timeoutMs, capture = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ['ignore', capture ? 'pipe' : 'ignore', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    if (capture) child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-2_000_000); });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-6000); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(stderr || `${program} exited with code ${code}`));
      resolve(capture ? JSON.parse(stdout) : undefined);
    });
  });
}

async function convert(req, res) {
  // This endpoint is called only by the authenticated Netlify server function.
  // It is not a browser API, so deliberately send no permissive CORS headers.
  if (req.method === 'OPTIONS') return reply(res, 204, '');
  if (req.method !== 'POST') return reply(res, 405, 'Method not allowed.', { Allow: 'POST' });

  const secret = process.env.DRAMA_VIDEO_CONVERTER_SECRET || '';
  if (Buffer.byteLength(secret, 'utf8') < 32)
    return json(res, 503, { error: 'Video converter secret is not configured securely.' });
  if (busy) return json(res, 429, { error: 'The video converter is busy. Please retry shortly.' }, { 'Retry-After': '20' });

  const auth = String(req.headers.authorization || '');
  const ticket = auth.replace(/^Bearer\s+/i, '');
  const parts = ticket.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1])
    return json(res, 401, { error: 'Invalid or expired conversion ticket.' });
  const [payload, signature] = parts;
  const expected = createHmac('sha256', secret).update(payload).digest();
  let supplied;
  try { supplied = Buffer.from(signature, 'base64url'); } catch { supplied = Buffer.alloc(0); }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
    return json(res, 401, { error: 'Invalid or expired conversion ticket.' });

  let ticketData;
  try { ticketData = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); }
  catch { return json(res, 401, { error: 'Invalid conversion ticket.' }); }
  const source = String(ticketData.source_path || '');
  const now = Math.floor(Date.now() / 1000);
  const stagingKeyValid = value => { const prefix = 'admin/episode-staging/'; if (!value.startsWith(prefix) || value.includes('..')) return false; const name = value.slice(prefix.length); const dot = name.lastIndexOf('.'); return dot > 0 && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(name.slice(0, dot)) && ['webm', 'mp4', 'mov', 'm4v'].includes(name.slice(dot + 1).toLowerCase()); };
  const sourceIsR2 = Boolean(r2Bucket && source.startsWith(`r2://${r2Bucket}/`));
  const sourceKey = sourceIsR2 ? source.slice(`r2://${r2Bucket}/`.length) : source;
  if (!Number.isInteger(ticketData.exp) || ticketData.exp < now || ticketData.exp > now + 360 ||
      !stagingKeyValid(sourceKey) || (source.startsWith('r2://') && !sourceIsR2) || (sourceIsR2 && !r2Ready))
    return json(res, 401, { error: 'Invalid or expired conversion ticket.' });

  const base = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  let baseUrl;
  try { baseUrl = new URL(base); } catch {}
  if (!baseUrl || baseUrl.protocol !== 'https:' || !key)
    return json(res, 503, { error: 'Video converter storage is not configured securely.' });

  const headers = { apikey: key, ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }) };
  // Acquire the single-conversion lock before the first await after validation;
  // otherwise concurrent requests can both pass the busy check while streaming.
  busy = true;
  try {
    let bodyBytes = 0;
    for await (const chunk of req) {
      bodyBytes += chunk.length;
      if (bodyBytes > 1024) {
        busy = false;
        return json(res, 413, { error: 'Request body is too large.' });
      }
    }
  } catch (error) {
    busy = false;
    throw error;
  }

  const work = path.join(tmpdir(), `aam-drama-${randomUUID()}`);
  const input = path.join(work, 'source.webm');
  const output = path.join(work, 'episode.mp4');
  try {
    await fs.mkdir(work, { recursive: true });
    let sourceStream;
    if (sourceIsR2) {
      const object = await r2Client.send(new GetObjectCommand({ Bucket: r2Bucket, Key: sourceKey }));
      sourceStream = object.Body;
    } else {
      const sourceUrl = `${base}/storage/v1/object/aam-social-media/${source.split('/').map(encodeURIComponent).join('/')}`;
      const download = await fetch(sourceUrl, { headers, signal: AbortSignal.timeout(30000) });
      if (!download.ok || !download.body) throw new Error('Staged source video was not found or could not be downloaded.');
      sourceStream = Readable.fromWeb(download.body);
    }
    let received = 0;
    await pipeline(
      sourceStream,
      new Transform({ transform(chunk, enc, cb) {
        received += chunk.length;
        cb(received > MAX_BYTES ? new Error('Source video exceeds the 50 MB Supabase Free upload limit.') : null, chunk);
      }}),
      createWriteStream(input, { flags: 'wx' })
    );

    const sourceInfo = await run(process.env.FFPROBE_PATH || 'ffprobe',
      ['-v','error','-show_entries','format=duration:stream=codec_type,width,height','-of','json',input], 20000, true);
    const sourceStreams = sourceInfo.streams || [];
    const sourceVideo = sourceStreams.find(s => s.codec_type === 'video');
    const sourceAudio = sourceStreams.find(s => s.codec_type === 'audio');
    const duration = Number(sourceInfo.format?.duration);
    if (!sourceVideo || !Number.isFinite(duration) || Math.abs(duration - 600) > 0.05)
      throw new Error('Every Movie Studio episode must be exactly 10 minutes (600 seconds). Shorter and longer videos cannot be registered as episodes.');
    if (!sourceAudio)
      throw new Error('This video has no audio track. Add the episode dialogue and soundtrack, then upload it again. Silent episodes cannot be marked ready.');
    if (!sourceVideo.width || !sourceVideo.height || sourceVideo.width > 1920 || sourceVideo.height > 1920)
      throw new Error('Source video dimensions exceed the supported 1920-pixel limit.');

    await run(process.env.FFMPEG_PATH || 'ffmpeg',
      ['-nostdin','-y','-i',input,'-map','0:v:0','-map','0:a:0?','-c:v','libx264','-profile:v','baseline','-level','3.1','-pix_fmt','yuv420p','-preset','veryfast','-crf','23','-c:a','aac','-b:a','128k','-movflags','+faststart','-max_muxing_queue_size','1024',output], 600000);

    const stat = await fs.stat(output);
    if (!stat.size) throw new Error('Converted MP4 is empty.');

    const result = await run(process.env.FFPROBE_PATH || 'ffprobe',
      ['-v','error','-show_entries','format=duration:stream=codec_type,codec_name,width,height,pix_fmt','-of','json',output], 20000, true);
    const streams = result.streams || [];
    const video = streams.find(s => s.codec_type === 'video');
    const audio = streams.find(s => s.codec_type === 'audio');
    const finalDuration = Number(result.format?.duration);
    if (!video || video.codec_name !== 'h264' || video.pix_fmt !== 'yuv420p' || !audio || audio.codec_name !== 'aac')
      throw new Error('Converted file must contain H.264 video and an AAC audio track.');
    if (!Number.isFinite(finalDuration) || Math.abs(finalDuration - 600) > 0.05)
      throw new Error('Converted episode did not preserve the exact 600-second runtime.');

    // Store the converted episode as short HLS objects. This avoids the
    // Supabase Free 50 MiB per-object limit without changing the encoded quality.
    const hlsDir = path.join(work, 'hls');
    await fs.mkdir(hlsDir, { recursive: true });
    const playlistPath = path.join(hlsDir, 'index.m3u8');
    await run(process.env.FFMPEG_PATH || 'ffmpeg',
      ['-nostdin','-y','-i',output,'-map','0:v:0','-map','0:a:0','-c','copy',
       '-f','hls','-hls_time','6','-hls_list_size','0','-hls_playlist_type','vod',
       '-hls_flags','independent_segments','-hls_segment_filename',path.join(hlsDir,'segment_%05d.ts'),
       playlistPath], 180000);

    const playlist = await fs.readFile(playlistPath, 'utf8');
    if (!playlist.startsWith('#EXTM3U') || !playlist.includes('#EXT-X-ENDLIST'))
      throw new Error('HLS conversion did not produce a complete VOD playlist.');
    const segments = [];
    const segmentDurations = [];
    for (const line of playlist.split(/\r?\n/)) {
      const value = line.trim();
      if (value.startsWith('#EXTINF:')) {
        const seconds = Number(value.slice(8).split(',')[0]);
        if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('HLS playlist contains an invalid segment duration.');
        segmentDurations.push(seconds);
      } else if (value && !value.startsWith('#')) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.ts$/.test(value))
          throw new Error('HLS playlist contains an unsafe segment path.');
        const file = path.join(hlsDir, value);
        const segmentStat = await fs.stat(file);
        if (!segmentStat.isFile() || segmentStat.size < 188 || segmentStat.size > MAX_BYTES)
          throw new Error('An HLS segment is missing or exceeds the 50 MiB object limit.');
        segments.push({ name: value, file, size: segmentStat.size });
      }
    }
    if (!segments.length || segments.length !== segmentDurations.length ||
        Math.abs(segmentDurations.reduce((sum, value) => sum + value, 0) - 600) > 0.1)
      throw new Error('HLS segments do not represent the complete 600-second episode.');
    const totalBytes = segments.reduce((sum, item) => sum + item.size, 0) + Buffer.byteLength(playlist);
    if (totalBytes > MAX_EPISODE_MEDIA_BYTES)
      throw new Error('The segmented episode exceeds the 500 MiB safety limit for one temporary episode package.');
    const mediaFolder = randomUUID();
    const objectPrefix = 'admin/episodes/' + mediaFolder;
    const fsApi = await import('node:fs');

    for (const segment of segments) {
      const objectKey = objectPrefix + '/' + segment.name;
      if (String(process.env.DRAMA_STORAGE_PROVIDER || 'supabase').toLowerCase() === 'r2') {
        if (!r2Ready) throw new Error('R2 storage is selected but its server-side credentials are incomplete.');
        await r2Client.send(new PutObjectCommand({
          Bucket: r2Bucket, Key: objectKey, Body: fsApi.createReadStream(segment.file),
          ContentType: 'video/mp2t', ContentLength: segment.size
        }));
      } else {
        const uploadUrl = `${base}/storage/v1/object/aam-social-media/${objectKey.split('/').map(encodeURIComponent).join('/')}`;
        const upload = await fetch(uploadUrl, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'video/mp2t', 'Content-Length': String(segment.size), 'x-upsert': 'false' },
          body: fsApi.createReadStream(segment.file), duplex: 'half',
          signal: AbortSignal.timeout(60000)
        });
        if (!upload.ok) throw new Error('Could not store an HLS video segment in private Supabase Storage.');
      }
    }

    const playlistKey = objectPrefix + '/index.m3u8';
    if (String(process.env.DRAMA_STORAGE_PROVIDER || 'supabase').toLowerCase() === 'r2') {
      if (!r2Ready) throw new Error('R2 storage is selected but its server-side credentials are incomplete.');
      await r2Client.send(new PutObjectCommand({
        Bucket: r2Bucket, Key: playlistKey, Body: playlist,
        ContentType: 'application/vnd.apple.mpegurl', ContentLength: Buffer.byteLength(playlist)
      }));
    } else {
      const uploadUrl = `${base}/storage/v1/object/aam-social-media/${playlistKey.split('/').map(encodeURIComponent).join('/')}`;
      const upload = await fetch(uploadUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': String(Buffer.byteLength(playlist)), 'x-upsert': 'false' },
        body: playlist, signal: AbortSignal.timeout(60000)
      });
      if (!upload.ok) throw new Error('Could not store the HLS playback playlist in private Supabase Storage.');
    }

    const mediaPath = String(process.env.DRAMA_STORAGE_PROVIDER || 'supabase').toLowerCase() === 'r2'
      ? `r2://${r2Bucket}/${playlistKey}` : playlistKey;
    // Keep the original staged upload as a recoverable source copy. Never delete user media here.
    return json(res, 200, {
      ok: true, media_path: mediaPath, size_bytes: totalBytes, segment_count: segments.length,
      video_codec: video.codec_name, audio_codec: audio.codec_name,
      width: video.width, height: video.height
    });
  } catch (error) {
    console.error('Drama conversion failed:', error?.message || 'unknown error');
    return json(res, 422, { error: error.message || 'Video conversion failed.' });
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    busy = false;
  }
}


async function downloadEpisode(url, req, res) {
  if (req.method !== 'GET') return reply(res, 405, 'Method not allowed.', { Allow: 'GET' });
  const secret = process.env.DRAMA_VIDEO_CONVERTER_SECRET || '';
  if (Buffer.byteLength(secret, 'utf8') < 32)
    return json(res, 503, { error: 'Video converter secret is not configured securely.' });
  if (downloadBusy) return json(res, 429, { error: 'An episode download is already being prepared. Please retry shortly.' }, { 'Retry-After': '20' });

  const ticket = String(url.searchParams.get('ticket') || '');
  const parts = ticket.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1])
    return json(res, 401, { error: 'Invalid or expired episode download ticket.' });
  const [payload, signature] = parts;
  const expected = createHmac('sha256', secret).update(payload).digest();
  let supplied;
  try { supplied = Buffer.from(signature, 'base64url'); } catch { supplied = Buffer.alloc(0); }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
    return json(res, 401, { error: 'Invalid or expired episode download ticket.' });

  let ticketData;
  try { ticketData = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); }
  catch { return json(res, 401, { error: 'Invalid episode download ticket.' }); }
  const now = Math.floor(Date.now() / 1000);
  const source = String(ticketData.source_path || '');
  const sourceIsR2 = Boolean(r2Bucket && source.startsWith('r2://' + r2Bucket + '/'));
  const sourceKey = sourceIsR2 ? source.slice(('r2://' + r2Bucket + '/').length) : source;
  const episodePlaylist = /^admin\/episodes\/[0-9a-f-]{36}\/index[.]m3u8$/i.test(sourceKey);
  const filename = String(ticketData.filename || 'movie-episode.mp4').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 100);
  if (ticketData.purpose !== 'download' || !Number.isInteger(ticketData.exp) ||
      ticketData.exp < now || ticketData.exp > now + 360 ||
      !episodePlaylist || !filename.toLowerCase().endsWith('.mp4') ||
      (sourceIsR2 && !r2Ready))
    return json(res, 401, { error: 'Invalid or expired episode download ticket.' });

  const base = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  let baseUrl;
  try { baseUrl = new URL(base); } catch {}
  if (!sourceIsR2 && (!baseUrl || baseUrl.protocol !== 'https:' || !key))
    return json(res, 503, { error: 'Episode download storage is not configured securely.' });

  downloadBusy = true;
  const work = path.join(tmpdir(), 'aam-drama-download-' + randomUUID());
  try {
    await fs.mkdir(work, { recursive: true });
    const playlistKey = sourceKey;
    const objectPrefix = playlistKey.split('/').slice(0, -1).join('/');
    let playlist;
    if (sourceIsR2) {
      const object = await r2Client.send(new GetObjectCommand({ Bucket: r2Bucket, Key: playlistKey }));
      playlist = await object.Body.transformToString();
    } else {
      const playlistUrl = base + '/storage/v1/object/aam-social-media/' + playlistKey.split('/').map(encodeURIComponent).join('/');
      const response = await fetch(playlistUrl, {
        headers: { apikey: key, ...(key.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + key }) },
        cache: 'no-store', signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) throw new Error('The private episode playlist could not be retrieved.');
      playlist = await response.text();
    }
    if (playlist.length > 100000 || !playlist.startsWith('#EXTM3U') || !playlist.includes('#EXT-X-ENDLIST'))
      throw new Error('The stored episode playlist is invalid or incomplete.');

    const segments = [];
    const durations = [];
    for (const line of playlist.split(/\r?\n/)) {
      const value = line.trim();
      if (value.startsWith('#EXTINF:')) {
        const seconds = Number(value.slice(8).split(',')[0]);
        if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('The episode playlist contains an invalid segment duration.');
        durations.push(seconds);
      } else if (value && !value.startsWith('#')) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}[.]ts$/.test(value))
          throw new Error('The episode playlist contains an unsafe segment path.');
        segments.push(value);
      }
    }
    if (!segments.length || segments.length > 300 || segments.length !== durations.length ||
        Math.abs(durations.reduce((sum, value) => sum + value, 0) - 600) > 0.1)
      throw new Error('The stored HLS segments do not represent a complete 600-second episode or exceed the segment-count safety limit.');

    const fsApi = await import('node:fs');
    let downloadedBytes = 0;
    for (const name of segments) {
      const target = path.join(work, name);
      if (sourceIsR2) {
        const object = await r2Client.send(new GetObjectCommand({ Bucket: r2Bucket, Key: objectPrefix + '/' + name }));
        await pipeline(object.Body, createWriteStream(target, { flags: 'wx' }));
      } else {
        const segmentUrl = base + '/storage/v1/object/aam-social-media/' +
          (objectPrefix + '/' + name).split('/').map(encodeURIComponent).join('/');
        const response = await fetch(segmentUrl, {
          headers: { apikey: key, ...(key.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + key }) },
          cache: 'no-store', signal: AbortSignal.timeout(60000)
        });
        if (!response.ok || !response.body) throw new Error('A private episode segment could not be retrieved.');
        await pipeline(Readable.fromWeb(response.body), createWriteStream(target, { flags: 'wx' }));
      }
      const info = await fs.stat(target);
      if (!info.isFile() || info.size < 188 || info.size > MAX_BYTES)
        throw new Error('A downloaded episode segment is missing or exceeds the 50 MiB object limit.');
      downloadedBytes += info.size;
      if (downloadedBytes > MAX_EPISODE_MEDIA_BYTES)
        throw new Error('The temporary episode download exceeds the 500 MiB safety limit.');
    }

    const localPlaylist = path.join(work, 'index.m3u8');
    const output = path.join(work, 'episode.mp4');
    await fs.writeFile(localPlaylist, playlist, { encoding: 'utf8', flag: 'wx' });
    await run(process.env.FFMPEG_PATH || 'ffmpeg',
      ['-nostdin', '-y', '-i', localPlaylist, '-map', '0:v:0', '-map', '0:a:0',
       '-c', 'copy', '-movflags', '+faststart', output], 600000);

    const probe = await run(process.env.FFPROBE_PATH || 'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name', '-of', 'json', output], 20000, true);
    const streams = probe.streams || [];
    const video = streams.find(item => item.codec_type === 'video');
    const audio = streams.find(item => item.codec_type === 'audio');
    const duration = Number(probe.format?.duration);
    if (!video || video.codec_name !== 'h264' || !audio || audio.codec_name !== 'aac' ||
        !Number.isFinite(duration) || Math.abs(duration - 600) > 0.05)
      throw new Error('The prepared MP4 failed its H.264/AAC or exact 600-second validation.');
    await run(process.env.FFMPEG_PATH || 'ffmpeg',
      ['-nostdin', '-v', 'error', '-i', output, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'], 600000);
    const stat = await fs.stat(output);
    if (!stat.size || stat.size > MAX_EPISODE_MEDIA_BYTES)
      throw new Error('The prepared MP4 is empty or exceeds the safe temporary download limit.');

    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': String(stat.size),
      'Content-Disposition': 'attachment; filename="' + filename + '"',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    await pipeline(fsApi.createReadStream(output), res);
  } catch (error) {
    console.error('Episode download preparation failed:', error?.message || 'unknown error');
    if (!res.headersSent) json(res, 422, { error: error.message || 'Episode download preparation failed.' });
    else res.destroy();
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    downloadBusy = false;
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://' + (req.headers.host || 'localhost'));
    if (url.pathname === '/_healthz') {
      let workerAlive = false;
      let workerHeartbeatAgeSeconds = null;
      let comfyuiEngine = 'not_configured';
      let heartbeatSource = 'none';

      // The GPU worker runs on a separate machine and publishes its heartbeat
      // to Supabase. The converter's local filesystem cannot see that remote
      // heartbeat, so read the shared database record first.
      const supabaseBase = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
      const supabaseKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
      if (supabaseBase.startsWith('https://') && supabaseKey) {
        try {
          const heartbeatResponse = await fetch(
            supabaseBase + '/rest/v1/aam_drama_worker_heartbeats?select=status,last_seen_at,comfyui_reachable&order=last_seen_at.desc&limit=10',
            {
              headers: {
                apikey: supabaseKey,
                ...(supabaseKey.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + supabaseKey })
              },
              cache: 'no-store',
              signal: AbortSignal.timeout(2500)
            }
          );
          if (heartbeatResponse.ok) {
            heartbeatSource = 'supabase';
            const rows = await heartbeatResponse.json();
            const validRows = Array.isArray(rows)
              ? rows.filter(row => Number.isFinite(Date.parse(row?.last_seen_at)))
              : [];
            const now = Date.now();
            const activeRows = validRows.filter(row =>
              row.status === 'active' && now - Date.parse(row.last_seen_at) <= 35000
            );
            const selected = (activeRows.length ? activeRows : validRows)[0] || null;
            if (selected) {
              workerHeartbeatAgeSeconds = Math.max(0, (now - Date.parse(selected.last_seen_at)) / 1000);
              workerAlive = selected.status === 'active' && workerHeartbeatAgeSeconds <= 35;
              comfyuiEngine = workerAlive
                ? (selected.comfyui_reachable === true ? 'reachable' : 'unavailable')
                : (selected.status === 'stopped' ? 'worker_stopped' : 'stale_heartbeat');
            } else {
              comfyuiEngine = 'no_worker_heartbeat';
            }
          } else {
            heartbeatSource = 'supabase_unavailable';
          }
        } catch {
          heartbeatSource = 'supabase_unavailable';
        }
      }

      // Local-file fallback supports a worker intentionally co-located with
      // this service; remote Kaggle/Lightning workers use the Supabase record.
      if (!workerAlive && heartbeatSource !== 'supabase') {
        try {
          const heartbeat = await fs.stat(process.env.DRAMA_WORKER_HEARTBEAT || '/tmp/aam-drama-worker-heartbeat');
          workerHeartbeatAgeSeconds = Math.max(0, (Date.now() - heartbeat.mtimeMs) / 1000);
          workerAlive = workerHeartbeatAgeSeconds <= 35;
          if (workerAlive) heartbeatSource = 'local_file';
        } catch {}
      }

      // Keep Render's service health green for conversion, but expose generation
      // readiness separately so HTTP uptime cannot be mistaken for footage generation.
      return json(res, 200, {
        ok: true,
        service: 'aam-drama-video-converter',
        generation_worker: workerAlive ? 'alive' : 'not_responding',
        worker_heartbeat_age_seconds: workerHeartbeatAgeSeconds,
        worker_heartbeat_source: heartbeatSource,
        comfyui_engine: comfyuiEngine,
        converter_secret_configured: Buffer.byteLength(String(process.env.DRAMA_VIDEO_CONVERTER_SECRET || ''), 'utf8') >= 32,
        supabase_storage_configured: supabaseBase.startsWith('https://') && supabaseKey.length >= 32
      });
    }
    if (url.pathname === '/internal/drama-video-download') return await downloadEpisode(url, req, res);
    if (url.pathname === '/internal/drama-video-convert') return await convert(req, res);
    return reply(res, 404, 'Not found.');
  } catch (error) {
    console.error('Request failed:', error?.message || 'unknown error');
    if (!res.headersSent) json(res, 500, { error: 'The converter is temporarily unavailable.' });
    else res.destroy();
  }
});
server.listen(PORT, '0.0.0.0', () => console.log('AAM drama converter listening on ' + PORT));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
