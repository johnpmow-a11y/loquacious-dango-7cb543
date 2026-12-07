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
const MAX_BYTES = 100 * 1024 * 1024;
let busy = false;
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
        cb(received > MAX_BYTES ? new Error('Source video exceeds the 100 MB limit.') : null, chunk);
      }}),
      createWriteStream(input, { flags: 'wx' })
    );

    const sourceInfo = await run(process.env.FFPROBE_PATH || 'ffprobe',
      ['-v','error','-show_entries','format=duration:stream=codec_type,width,height','-of','json',input], 20000, true);
    const sourceStreams = sourceInfo.streams || [];
    const sourceVideo = sourceStreams.find(s => s.codec_type === 'video');
    const sourceAudio = sourceStreams.find(s => s.codec_type === 'audio');
    const duration = Number(sourceInfo.format?.duration);
    if (!sourceVideo || !Number.isFinite(duration) || duration <= 0 || duration > 600)
      throw new Error('Source video must contain a video track and be no longer than 10 minutes.');
    if (!sourceAudio)
      throw new Error('This video has no audio track. Add the episode dialogue and soundtrack, then upload it again. Silent episodes cannot be marked ready.');
    if (!sourceVideo.width || !sourceVideo.height || sourceVideo.width > 1920 || sourceVideo.height > 1920)
      throw new Error('Source video dimensions exceed the supported 1920-pixel limit.');

    await run(process.env.FFMPEG_PATH || 'ffmpeg',
      ['-nostdin','-y','-i',input,'-map','0:v:0','-map','0:a:0?','-c:v','libx264','-profile:v','baseline','-level','3.1','-pix_fmt','yuv420p','-preset','veryfast','-crf','23','-c:a','aac','-b:a','128k','-movflags','+faststart','-max_muxing_queue_size','1024',output], 600000);

    const stat = await fs.stat(output);
    if (!stat.size || stat.size > MAX_BYTES) throw new Error('Converted MP4 is empty or exceeds the 100 MB episode limit.');
    const result = await run(process.env.FFPROBE_PATH || 'ffprobe',
      ['-v','error','-show_entries','stream=codec_type,codec_name,width,height,pix_fmt','-of','json',output], 20000, true);
    const streams = result.streams || [];
    const video = streams.find(s => s.codec_type === 'video');
    const audio = streams.find(s => s.codec_type === 'audio');
    if (!video || video.codec_name !== 'h264' || video.pix_fmt !== 'yuv420p' || !audio || audio.codec_name !== 'aac')
      throw new Error('Converted file must contain H.264 video and an AAC audio track.');

    // Decode the complete converted file, not just its metadata, before storing it.
    // This catches truncated or damaged frames/audio packets that can otherwise
    // pass ffprobe and later fail during episode playback.
    await run(process.env.FFMPEG_PATH || 'ffmpeg',
      ['-nostdin', '-v', 'error', '-i', output, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'], 600000);

    const objectKey = `admin/episodes/${randomUUID()}.mp4`;
    let outputPath;
    if (String(process.env.DRAMA_STORAGE_PROVIDER || 'supabase').toLowerCase() === 'r2') {
      if (!r2Ready) throw new Error('R2 storage is selected but its server-side credentials are incomplete.');
      await r2Client.send(new PutObjectCommand({
        Bucket: r2Bucket, Key: objectKey, Body: (await import('node:fs')).createReadStream(output),
        ContentType: 'video/mp4', ContentLength: stat.size
      }));
      outputPath = `r2://${r2Bucket}/${objectKey}`;
    } else {
      const uploadUrl = `${base}/storage/v1/object/aam-social-media/${objectKey.split('/').map(encodeURIComponent).join('/')}`;
      const upload = await fetch(uploadUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'video/mp4', 'Content-Length': String(stat.size), 'x-upsert': 'false' },
        body: (await import('node:fs')).createReadStream(output),
        duplex: 'half',
        signal: AbortSignal.timeout(60000)
      });
      if (!upload.ok) throw new Error('Could not store the converted MP4 in the private Episode Library.');
      outputPath = objectKey;
    }
    // Keep the original staged upload as a recoverable source copy. Never delete user media here.
    return json(res, 200, {
      ok: true, media_path: outputPath, size_bytes: stat.size,
      video_codec: video.codec_name, audio_codec: audio?.codec_name || null,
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

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://' + (req.headers.host || 'localhost'));
    if (url.pathname === '/_healthz') {
      let workerAlive = false;
      let workerHeartbeatAgeSeconds = null;
      try {
        const heartbeat = await fs.stat(process.env.DRAMA_WORKER_HEARTBEAT || '/tmp/aam-drama-worker-heartbeat');
        workerHeartbeatAgeSeconds = Math.max(0, (Date.now() - heartbeat.mtimeMs) / 1000);
        workerAlive = workerHeartbeatAgeSeconds <= 35;
      } catch {}
      // Check the actual ComfyUI API as well as the worker process heartbeat.
      // A live worker process alone does not prove that the model host is reachable.
      let comfyuiEngine = 'not_configured';
      const comfyuiBase = String(process.env.COMFYUI_URL || '').replace(/\/$/, '');
      if (comfyuiBase) {
        try {
          const comfy = await fetch(new URL('/system_stats', comfyuiBase), {
            cache: 'no-store',
            signal: AbortSignal.timeout(2500)
          });
          comfyuiEngine = comfy.ok ? 'reachable' : 'unavailable';
        } catch {
          comfyuiEngine = 'unreachable';
        }
      }
      // Keep Render's service health green for conversion, but expose generation
      // readiness separately so HTTP uptime cannot be mistaken for footage generation.
      return json(res, 200, {
        ok: true,
        service: 'aam-drama-video-converter',
        generation_worker: workerAlive ? 'alive' : 'not_responding',
        worker_heartbeat_age_seconds: workerHeartbeatAgeSeconds,
        comfyui_engine: comfyuiEngine
      });
    }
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
