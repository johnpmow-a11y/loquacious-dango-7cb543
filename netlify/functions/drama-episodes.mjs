import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { isInternalSchedulerSecret } from './_lib/drama-scheduler-auth.mjs';
import { sendPush } from './_push.mjs';
import { buildOpeningFrameReviewPatch, validateOpeningFrameManifest, validateOpeningFramePath } from './drama-opening-frame-approval.mjs';
import { isR2Path, signR2Get, signR2Put, encodeR2Path, r2Configured, listR2Objects, decodeR2Path, deleteR2Object } from './_lib/r2-storage.mjs';

const BUCKET = 'aam-social-media';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
});
const headers = (key, extra = {}) => ({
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
    headers: headers(key, { 'Content-Type': 'application/json', ...(options.headers || {}) }),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || data?.details || 'Episode database request failed.');
  return data;
}
async function storage(path, options = {}) {
  const { url, key } = config();
  const response = await fetch(`${url}/storage/v1/${path}`, {
    ...options,
    headers: headers(key, { 'Content-Type': 'application/json', ...(options.headers || {}) }),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || data?.error || 'Episode media storage request failed.');
  return data;
}
async function uploadPrivateObject(path, bytes, contentType) {
  const { url, key } = config();
  const safePath = path.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${url}/storage/v1/object/${BUCKET}/${safePath}`, {
    method: 'POST',
    headers: headers(key, {
      'Content-Type': contentType,
      'Cache-Control': '3600',
      'x-upsert': 'false'
    }),
    body: bytes,
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || data?.error || 'Character reference image upload failed.');
  return data;
}

async function requireAdmin(token) {
  if (!UUID.test(token)) return false;
  const rows = await db(`admin_sessions?select=token&token=eq.${encodeURIComponent(token)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`);
  return Boolean(rows?.length);
}
function converterTicket(sourcePath) {
  const secret = String(process.env.DRAMA_VIDEO_CONVERTER_SECRET || '');
  if (Buffer.byteLength(secret, 'utf8') < 32) throw new Error('Drama video converter secret is not configured.');
  const payload = Buffer.from(JSON.stringify({
    source_path: sourcePath,
    exp: Math.floor(Date.now() / 1000) + 300
  })).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}
async function signedMedia(path, expiresIn = 3600) {
  if (isR2Path(path)) return signR2Get(path, expiresIn);
  const safe = path.split('/').map(encodeURIComponent).join('/');
  const result = await storage(`object/sign/${BUCKET}/${safe}`, {
    method: 'POST',
    body: JSON.stringify({ expiresIn })
  });
  const { url } = config();
  const signed = result.signedURL || result.signedUrl;
  return signed?.startsWith('http') ? signed : signed ? `${url}/storage/v1${signed}` : null;
}

async function listSupabaseBucketUsage(bucket) {
  const { url, key } = config();
  const pending = [''];
  const visited = new Set();
  let objectCount = 0;
  let totalBytes = 0;
  let largestObjectBytes = 0;
  let foldersScanned = 0;
  const maxFolders = 10000;
  const pageSize = 1000;

  while (pending.length) {
    const prefix = pending.shift();
    if (visited.has(prefix)) continue;
    visited.add(prefix);
    foldersScanned++;
    if (foldersScanned > maxFolders) {
      throw new Error(`Supabase Storage bucket ${bucket.id} has too many folders for a complete usage scan.`);
    }
    let completedPrefix = false;
    for (let offset = 0; offset < 100000; offset += pageSize) {
      const response = await fetch(`${url}/storage/v1/object/list/${encodeURIComponent(bucket.id)}`, {
        method: 'POST',
        headers: headers(key, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          prefix,
          limit: pageSize,
          offset,
          sortBy: { column: 'name', order: 'asc' }
        }),
        signal: AbortSignal.timeout(30000)
      });
      const rows = await response.json().catch(() => []);
      if (!response.ok || !Array.isArray(rows)) {
        throw new Error(`Could not completely list Supabase Storage bucket ${bucket.id}: ` + (rows?.message || response.status));
      }
      for (const item of rows) {
        if (!item || typeof item.name !== 'string') continue;
        if (item.id === null && item.metadata === null) {
          pending.push(prefix ? `${prefix}/${item.name}` : item.name);
          continue;
        }
        const rawSize = item.metadata?.size ?? item.metadata?.contentLength;
        const size = Number(rawSize);
        if (!Number.isFinite(size) || size < 0) {
          throw new Error(`Supabase Storage returned an invalid object size in bucket ${bucket.id}; usage is incomplete.`);
        }
        objectCount++;
        totalBytes += size;
        largestObjectBytes = Math.max(largestObjectBytes, size);
      }
      if (rows.length < pageSize) {
        completedPrefix = true;
        break;
      }
    }
    if (!completedPrefix) {
      throw new Error(`Supabase Storage bucket ${bucket.id} exceeded the safe listing limit; usage is incomplete.`);
    }
  }
  return {
    bucket: bucket.id,
    name: bucket.name || bucket.id,
    public: Boolean(bucket.public),
    object_count: objectCount,
    total_bytes: totalBytes,
    largest_object_bytes: largestObjectBytes,
    per_object_limit_bytes: Number(bucket.file_size_limit || bucket.fileSizeLimit || 0) || null,
    folders_scanned: foldersScanned
  };
}

async function getSupabaseStorageUsage() {
  const buckets = await storage('bucket');
  if (!Array.isArray(buckets)) throw new Error('Supabase Storage did not return a complete bucket list.');
  const usage = [];
  for (const bucket of buckets) {
    if (!bucket?.id) throw new Error('Supabase Storage returned a bucket without an identifier; usage is incomplete.');
    usage.push(await listSupabaseBucketUsage(bucket));
  }
  return {
    provider: 'supabase',
    bucket_count: usage.length,
    object_count: usage.reduce((sum, item) => sum + item.object_count, 0),
    total_bytes: usage.reduce((sum, item) => sum + item.total_bytes, 0),
    largest_object_bytes: usage.reduce((max, item) => Math.max(max, item.largest_object_bytes), 0),
    buckets: usage,
    complete: true,
    note: 'Scans every bucket returned by the Supabase Storage API. Project-wide plan quota and monthly egress are reported separately by Supabase billing.'
  };
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });
  try {
    const body = JSON.parse(event.body || '{}');
    const token = String(body.token || '');
    const internal = isInternalSchedulerSecret(body.internal_scheduler_secret);
    const expectedAppSecret = Buffer.from(String(process.env.DRAMA_CHATGPT_API_KEY || ''));
    const suppliedAppSecret = Buffer.from(String(body.chatgpt_app_secret || ''));
    const chatgptApp = expectedAppSecret.length >= 32 && expectedAppSecret.length === suppliedAppSecret.length && timingSafeEqual(expectedAppSecret, suppliedAppSecret);
    if (!internal && !chatgptApp && !await requireAdmin(token)) return json(401, { error: 'Administrator login required.' });

    const action = String(body.action || '');
    if (chatgptApp && !['approve', 'publish'].includes(action)) return json(403, { error: 'The ChatGPT Movie Studio app credential can only review and publish episodes.' });
    if (internal && !['projects_list', 'project_create', 'project_update', 'list', 'create', 'opening_frame_list'].includes(action)) {
      return json(403, { error: 'This private service credential cannot perform that Episode Library action.' });
    }

    if (action === 'supabase_usage') {
      const usage = await getSupabaseStorageUsage();
      return json(200, { ok: true, usage });
    }

    if (action === 'r2_usage') {
      if (!r2Configured()) return json(409, { error: 'R2 is not configured yet. Supabase remains the active storage.' });
      const usage = await listR2Objects({ prefix: '', maxItems: 250 });
      return json(200, { ok: true, usage });
    }

    if (action === 'r2_delete') {
      if (!r2Configured()) return json(409, { error: 'R2 is not configured.' });
      const mediaPath = String(body.media_path || '');
      if (!isR2Path(mediaPath)) return json(400, { error: 'Choose an R2 video object.' });
      const ref = decodeR2Path(mediaPath);
      if (!(ref.Key.startsWith('admin/episodes/') || ref.Key.startsWith('admin/drama-generated/'))) {
        return json(403, { error: 'Only generated episode media can be deleted from this panel.' });
      }
      const encoded = encodeURIComponent(mediaPath);
      const [episodeRefs, postRefs, thumbnailRefs, sceneJobRefs] = await Promise.all([
        db(`aam_drama_episodes?select=id&media_path=eq.${encoded}&limit=1`),
        db(`aam_social_posts?select=id&media_path=eq.${encoded}&limit=1`),
        db(`aam_social_posts?select=id&thumbnail_path=eq.${encoded}&limit=1`),
        db(`aam_drama_generation_jobs?select=id&output_media_path=eq.${encoded}&limit=1`)
      ]);
      if (episodeRefs.length || postRefs.length || thumbnailRefs.length || sceneJobRefs.length) {
        return json(409, { error: 'This object is still referenced by an episode, generated scene, social post, or post thumbnail. Unlink it through the approved content workflow before deleting.' });
      }
      await deleteR2Object(mediaPath);
      return json(200, { ok: true, deleted: true, media_path: mediaPath });
    }
    if (action === 'deliver_chat') {
      const episodeId = String(body.episode_id || '');
      const customerId = String(body.customer_id || '');
      if (!UUID.test(episodeId) || !UUID.test(customerId)) {
        return json(400, { error: 'Choose a valid episode and customer.' });
      }
      const result = await db('rpc/aam_platform_deliver_drama_episode', {
        method: 'POST',
        body: JSON.stringify({ p_episode_id: episodeId, p_customer_id: customerId })
      });
      const delivery = Array.isArray(result) ? result[0] : result;
      let notification = { status: 'not_attempted' };
      if (delivery?.conversation_id && !delivery?.already_delivered) {
        try {
          notification = await sendPush({
            role: 'customer',
            customerId,
            title: 'Your Movie Studio video is ready',
            body: 'Open All Ads Manager chat to watch, save and review your episode.',
            eventType: 'message',
            url: '/'
          });
        } catch (error) {
          console.warn('Movie Studio delivery notification failed:', error.message);
          notification = { status: 'failed' };
        }
      }
      return json(200, { ok: true, delivery, notification });
    }

    if (action === 'delivery_reviews_list') {
      const reviews = await db('aam_drama_episode_deliveries?select=id,episode_id,customer_id,decision,decision_note,created_at,decided_at&order=created_at.desc&limit=200');
      const episodeIds = [...new Set(reviews.map(row => row.episode_id).filter(Boolean))];
      const customerIds = [...new Set(reviews.map(row => row.customer_id).filter(Boolean))];
      const [episodes, customers] = await Promise.all([
        episodeIds.length
          ? db(`aam_drama_episodes?select=id,episode_number,title&id=in.(${episodeIds.join(',')})`)
          : Promise.resolve([]),
        customerIds.length
          ? db(`customers?select=id,name&id=in.(${customerIds.join(',')})`)
          : Promise.resolve([])
      ]);
      const episodeById = new Map(episodes.map(row => [row.id, row]));
      const customerById = new Map(customers.map(row => [row.id, row]));
      return json(200, {
        ok: true,
        reviews: reviews.map(row => ({
          ...row,
          episode: episodeById.get(row.episode_id) || null,
          customer: customerById.get(row.customer_id) || null
        }))
      });
    }

    if (action === 'projects_list') {
      const projects = await db('aam_movie_studio_projects?select=id,title,genre,logline,project_data,created_at,updated_at&order=created_at.desc');
      return json(200, { ok: true, projects });
    }

    if (action === 'project_update') {
      const movieProjectId = String(body.movie_project_id || '');
      const projectData = body.project_data;
      if (!UUID.test(movieProjectId) || !projectData || typeof projectData !== 'object' || Array.isArray(projectData) ||
          Buffer.byteLength(JSON.stringify(projectData), 'utf8') > 1_000_000) {
        return json(400, { error: 'Provide a valid movie project and project data smaller than 1 MB.' });
      }
      const rows = await db(`aam_movie_studio_projects?id=eq.${movieProjectId}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ project_data: projectData, updated_at: new Date().toISOString() })
      });
      if (!rows?.length) return json(404, { error: 'Movie project was not found.' });
      return json(200, { ok: true, project: rows[0] });
    }

    if (action === 'opening_frame_register') {
      const movieProjectId = String(body.movie_project_id || '');
      const episodeId = body.episode_id ? String(body.episode_id) : null;
      const sceneNumber = Number(body.scene_number);
      const framePath = String(body.opening_frame_path || '');
      const scenePrompt = String(body.scene_prompt || '').trim();
      const negativePrompt = String(body.negative_prompt || '');
      const seed = body.generation_seed === undefined || body.generation_seed === null
        ? null : Number(body.generation_seed);
      if (!UUID.test(movieProjectId) || (episodeId && !UUID.test(episodeId)) ||
          !Number.isInteger(sceneNumber) || sceneNumber < 1 || sceneNumber > 111 ||
          !validateOpeningFramePath(movieProjectId, framePath) ||
          !scenePrompt || scenePrompt.length > 8000 || negativePrompt.length > 2000 ||
          (seed !== null && (!Number.isSafeInteger(seed) || seed < 0))) {
        return json(400, { error: 'Provide a valid project, optional episode, scene number, project-scoped PNG frame path, prompt and seed.' });
      }
      const projects = await db(`aam_movie_studio_projects?select=id,project_data&id=eq.${movieProjectId}&limit=1`);
      if (!projects?.length) return json(404, { error: 'Movie project was not found.' });
      if (episodeId) {
        const episodes = await db(`aam_drama_episodes?select=id,movie_project_id&id=eq.${episodeId}&limit=1`);
        if (!episodes?.length || episodes[0].movie_project_id !== movieProjectId) {
          return json(409, { error: 'The selected episode does not belong to this movie project.' });
        }
      }
      const projectData = projects[0].project_data && typeof projects[0].project_data === 'object'
        ? projects[0].project_data : {};
      const manifest = validateOpeningFrameManifest(movieProjectId, body.reference_manifest, projectData);
      const playbackUrl = await signedMedia(framePath);
      if (!playbackUrl) return json(409, { error: 'The private opening-frame image could not be verified in storage.' });
      const inserted = await db('aam_drama_opening_frames', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify([{
          movie_project_id: movieProjectId,
          ...(episodeId ? { episode_id: episodeId } : {}),
          scene_number: sceneNumber,
          opening_frame_path: framePath,
          reference_manifest: manifest,
          scene_prompt: scenePrompt,
          negative_prompt: negativePrompt,
          workflow_version: String(body.workflow_version || 'qwen-image-edit-2509-api-v1').slice(0, 100),
          generation_seed: seed,
          status: 'pending'
        }])
      });
      return json(200, { ok: true, frame: { ...inserted[0], playback_url: playbackUrl } });
    }

    if (action === 'opening_frame_list') {
      const movieProjectId = String(body.movie_project_id || '');
      const status = String(body.status || 'pending');
      if (!UUID.test(movieProjectId) || !['pending', 'approved', 'rejected'].includes(status)) {
        return json(400, { error: 'Choose a valid movie project and opening-frame status.' });
      }
      const frames = await db(`aam_drama_opening_frames?select=*&movie_project_id=eq.${movieProjectId}&status=eq.${status}&order=created_at.desc&limit=100`);
      const withPlayback = await Promise.all(frames.map(async frame => ({
        ...frame,
        playback_url: await signedMedia(frame.opening_frame_path).catch(() => null)
      })));
      return json(200, { ok: true, frames: withPlayback });
    }

    if (action === 'opening_frame_review') {
      const frameId = String(body.frame_id || '');
      const decision = String(body.decision || '');
      if (!UUID.test(frameId) || !['approve', 'reject'].includes(decision)) {
        return json(400, { error: 'Choose a valid opening frame and approve or reject decision.' });
      }
      const frames = await db(`aam_drama_opening_frames?select=*&id=eq.${frameId}&limit=1`);
      const frame = frames[0];
      if (!frame) return json(404, { error: 'Opening frame was not found.' });
      if (frame.status !== 'pending') return json(409, { error: 'Only a pending opening frame can be reviewed.' });
      if (!validateOpeningFramePath(frame.movie_project_id, frame.opening_frame_path)) {
        return json(409, { error: 'The opening frame is not stored under its selected movie project.' });
      }
      const projects = await db(`aam_movie_studio_projects?select=id,project_data&id=eq.${frame.movie_project_id}&limit=1`);
      if (!projects?.length) return json(409, { error: 'The opening frame’s movie project no longer exists.' });
      const projectData = projects[0].project_data && typeof projects[0].project_data === 'object'
        ? projects[0].project_data : {};
      validateOpeningFrameManifest(frame.movie_project_id, frame.reference_manifest, projectData);
      const now = new Date().toISOString();
      const patch = buildOpeningFrameReviewPatch(frame, decision, body.rejection_reason, now);
      const updated = await db(`aam_drama_opening_frames?id=eq.${frameId}&status=eq.pending`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(patch)
      });
      if (!updated?.length) return json(409, { error: 'The opening frame was already reviewed. Refresh the review list.' });
      return json(200, { ok: true, frame: updated[0] });
    }

    if (action === 'character_reference_upload') {
      const movieProjectId = String(body.movie_project_id || '');
      const characterName = String(body.character_name || '').trim();
      const mimeType = String(body.mime_type || '').toLowerCase();
      const encodedImage = String(body.image_base64 || '');
      const allowedTypes = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp'
      };
      if (!UUID.test(movieProjectId) || !characterName || characterName.length > 100 ||
          !Object.hasOwn(allowedTypes, mimeType) || !encodedImage || encodedImage.length > 5_600_000 ||
          !/^[a-z0-9+/]*={0,2}$/i.test(encodedImage)) {
        return json(400, { error: 'Choose an existing project character and a JPEG, PNG or WebP reference image under 4 MiB.' });
      }
      const imageBytes = Buffer.from(encodedImage, 'base64');
      if (!imageBytes.length || imageBytes.length > 4 * 1024 * 1024) {
        return json(413, { error: 'Character reference images must be 4 MiB or smaller.' });
      }
      const validImageSignature =
        (mimeType === 'image/jpeg' && imageBytes.length >= 3 && imageBytes[0] === 0xff && imageBytes[1] === 0xd8 && imageBytes[2] === 0xff) ||
        (mimeType === 'image/png' && imageBytes.length >= 8 && imageBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
        (mimeType === 'image/webp' && imageBytes.length >= 12 && imageBytes.toString('ascii', 0, 4) === 'RIFF' && imageBytes.toString('ascii', 8, 12) === 'WEBP');
      if (!validImageSignature) {
        return json(400, { error: 'The selected file contents do not match a supported JPEG, PNG or WebP image.' });
      }
      const projects = await db(`aam_movie_studio_projects?select=id,project_data&id=eq.${movieProjectId}&limit=1`);
      if (!projects?.length) return json(404, { error: 'Movie project was not found.' });
      const projectData = projects[0].project_data && typeof projects[0].project_data === 'object'
        ? projects[0].project_data : {};
      const characters = projectData.characters && typeof projectData.characters === 'object'
        ? projectData.characters : {};
      if (!Object.hasOwn(characters, characterName)) {
        return json(409, { error: 'That character is not in this project’s saved character bible yet. Save the screenplay character bible first.' });
      }
      const safeName = characterName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'character';
      const storagePath = `admin/drama-character-references/${movieProjectId}/${safeName}-${randomUUID()}.${allowedTypes[mimeType]}`;
      await uploadPrivateObject(storagePath, imageBytes, mimeType);
      const reference = {
        storage_path: storagePath,
        mime_type: mimeType,
        size_bytes: imageBytes.length,
        uploaded_at: new Date().toISOString()
      };
      const characterReferences = projectData.character_references && typeof projectData.character_references === 'object'
        ? { ...projectData.character_references } : {};
      characterReferences[characterName] = reference;
      const updatedProjectData = { ...projectData, character_references: characterReferences };
      const updated = await db(`aam_movie_studio_projects?id=eq.${movieProjectId}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ project_data: updatedProjectData, updated_at: new Date().toISOString() })
      });
      if (!updated?.length) throw new Error('The reference image was uploaded, but the project record could not be updated. Retry after checking the project.');
      return json(200, { ok: true, character_name: characterName, reference, playback_url: await signedMedia(storagePath).catch(() => null), project: updated[0] });
    }

    if (action === 'project_create') {
      const title = String(body.title || '').trim();
      const genre = String(body.genre || '').trim();
      const logline = String(body.logline || '').trim();
      if (!title || title.length > 160 || genre.length > 80 || logline.length > 2000) {
        return json(400, { error: 'Enter a project title, optional genre and a logline within the allowed lengths.' });
      }
      const rows = await db('aam_movie_studio_projects', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify([{ title, genre, logline, project_data: body.project_data && typeof body.project_data === 'object' ? body.project_data : {} }])
      });
      return json(200, { ok: true, project: rows[0] });
    }

    if (action === 'list') {
      const movieProjectId = String(body.movie_project_id || '');
      if (movieProjectId && !UUID.test(movieProjectId)) return json(400, { error: 'Choose a valid movie project.' });
      const query = movieProjectId
        ? `aam_drama_episodes?select=*&movie_project_id=eq.${movieProjectId}&order=episode_number.asc`
        : 'aam_drama_episodes?select=*&order=episode_number.asc';
      const rows = await db(query);
      const episodes = await Promise.all(rows.map(async row => ({
        ...row,
        playback_url: row.media_path ? await signedMedia(row.media_path).catch(() => null) : null
      })));
      return json(200, { ok: true, episodes });
    }

    if (action === 'create') {
      const episodeNumber = Number(body.episode_number);
      const title = String(body.title || '').trim();
      const synopsis = String(body.synopsis || '').trim();
      const releaseAt = String(body.release_at || '');
      if (!Number.isInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 10000 ||
          !title || title.length > 160 || synopsis.length > 3000 || !Number.isFinite(Date.parse(releaseAt))) {
        return json(400, { error: 'Enter a valid episode number, title, synopsis and release date.' });
      }
      const movieProjectId = String(body.movie_project_id || '');
      if (movieProjectId && !UUID.test(movieProjectId)) return json(400, { error: 'Choose a valid movie project.' });
      if (movieProjectId) {
        const project = await db(`aam_movie_studio_projects?select=id&id=eq.${movieProjectId}&limit=1`);
        if (!project.length) return json(404, { error: 'Movie project was not found.' });
      }
      const latestQuery = movieProjectId
        ? `aam_drama_episodes?select=episode_number&movie_project_id=eq.${movieProjectId}&order=episode_number.desc&limit=1`
        : 'aam_drama_episodes?select=episode_number&movie_project_id=is.null&order=episode_number.desc&limit=1';
      const latest = await db(latestQuery);
      const expectedNumber = latest.length ? Number(latest[0].episode_number) + 1 : 1;
      if (episodeNumber !== expectedNumber) {
        return json(409, {
          error: `Episodes must be created in order for this movie. The next available number is Episode ${String(expectedNumber).padStart(3, '0')}.`
        });
      }
      const rows = await db('aam_drama_episodes', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify([{
          episode_number: episodeNumber,
          ...(movieProjectId ? { movie_project_id: movieProjectId } : {}),
          title,
          synopsis,
          release_at: new Date(releaseAt).toISOString(),
          status: 'draft',
          production_status: 'queued'
        }])
      });
      return json(200, { ok: true, episode: rows[0] });
    }

    const episodeId = String(body.episode_id || '');
    if (!UUID.test(episodeId)) return json(400, { error: 'Choose a valid episode.' });
    const rows = await db(`aam_drama_episodes?select=*&id=eq.${episodeId}&limit=1`);
    const episode = rows[0];
    if (!episode) return json(404, { error: 'Episode was not found.' });

    if (action === 'sign_upload') {
      if (episode.status === 'published') return json(409, { error: 'A published episode cannot be replaced.' });
      const mime = String(body.mime_type || '');
      const ext = ({ 'video/webm': 'webm', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v' })[mime];
      if (!ext) return json(400, { error: 'Choose an MP4, MOV, WebM or M4V video.' });
      const sourceKey = `admin/episode-staging/${randomUUID()}.${ext}`;
      if (String(process.env.DRAMA_STORAGE_PROVIDER || 'supabase').toLowerCase() === 'r2') {
        if (!r2Configured()) return json(409, { error: 'R2 storage is selected but its server-side credentials are incomplete.' });
        const sourcePath = encodeR2Path(sourceKey);
        const signedUrl = await signR2Put(sourceKey, mime, 900);
        await db(`aam_drama_episodes?id=eq.${episodeId}`, { method: 'PATCH', body: JSON.stringify({ source_media_path: sourcePath, updated_at: new Date().toISOString() }) });
        return json(200, { ok: true, storage_provider: 'r2', source_path: sourcePath, signed_url: signedUrl });
      }
      await db(`aam_drama_episodes?id=eq.${episodeId}`, { method: 'PATCH', body: JSON.stringify({ source_media_path: sourceKey, updated_at: new Date().toISOString() }) });
      const signed = await storage(`object/upload/sign/${BUCKET}/${sourceKey}`, { method: 'POST', body: '{}' });
      return json(200, { ok: true, storage_provider: 'supabase', bucket: BUCKET, source_path: sourceKey, upload_token: signed.token, signed_url: signed.url || signed.signedURL || null });
    }

    if (action === 'convert') return json(409, { error: 'Start conversion through the background episode task.' });

    if (action === 'approve') {
      if (body.playback_verified !== true) {
        return json(409, { error: 'Play the complete episode with sound before approving it.' });
      }
      if (episode.production_status !== 'quality_check') {
        return json(409, { error: 'Only an episode in quality check can be approved. Finish assembly and registration first.' });
      }
      if (episode.status !== 'ready' || !episode.media_path) {
        return json(409, { error: 'The complete converted episode must exist before approval.' });
      }
      if (body.quality_check_passed !== true || body.visual_reviewed !== true) {
        return json(409, { error: 'Approval requires both a passed full-media quality check and an explicit visual review.' });
      }
      if (episode.production_status === 'published') {
        return json(409, { error: 'A published episode cannot be re-approved.' });
      }
      const now = new Date().toISOString();
      const updated = await db(`aam_drama_episodes?id=eq.${episodeId}&status=eq.ready&production_status=eq.quality_check`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          production_status: 'approved',
          quality_check_passed_at: now,
          visual_reviewed_at: now,
          approved_at: now,
          updated_at: now
        })
      });
      if (!updated?.length) {
        return json(409, { error: 'The episode changed while approval was being recorded. Reload it and repeat the quality review.' });
      }
      return json(200, { ok: true, episode: updated[0] });
    }

    if (action === 'publish') {
      if (body.playback_verified !== true) return json(409, { error: 'Play the complete episode in the preview before publishing it.' });
      if (episode.status !== 'ready' || !episode.media_path) {
        return json(409, { error: 'Convert this episode successfully before publishing it.' });
      }
      if (episode.production_status !== 'approved' || !episode.quality_check_passed_at || !episode.visual_reviewed_at || !episode.approved_at) {
        return json(409, { error: 'This episode must pass quality checks and receive explicit visual approval before publication.' });
      }
      if (episode.social_post_id) return json(200, { ok: true, already_published: true, episode });
      // Claim publication before creating the feed post so concurrent admins
      // cannot publish the same episode or race a state change.
      const claim = await db(`aam_drama_episodes?id=eq.${episodeId}&status=eq.ready&production_status=eq.approved&social_post_id=is.null`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ production_status: 'publishing', updated_at: new Date().toISOString() })
      });
      if (!claim?.length) {
        return json(409, { error: 'The episode changed before publication could be claimed. Reload the Episode Library and try again.' });
      }
      let post;
      try {
        const postRows = await db('aam_social_posts', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
          body: JSON.stringify([{
            id: episode.id,
            customer_id: null,
            author_role: 'admin',
            media_type: 'video',
            media_path: episode.media_path,
            caption: `Episode ${episode.episode_number}: ${episode.title}${episode.synopsis ? '\\n' + episode.synopsis : ''}`,
            comments_enabled: true,
            moderation_status: 'published',
            is_locked: false
          }])
        });
        post = postRows[0] || (await db(`aam_social_posts?select=*&id=eq.${episode.id}&limit=1`))[0];
        if (!post) throw new Error('Episode post could not be confirmed after publishing.');
      } catch (error) {
        await db(`aam_drama_episodes?id=eq.${episodeId}&status=eq.ready&production_status=eq.publishing`, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ production_status: 'approved', updated_at: new Date().toISOString() })
        }).catch(() => []);
        throw error;
      }
      const updated = await db(`aam_drama_episodes?id=eq.${episodeId}&status=eq.ready&production_status=eq.publishing`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          status: 'published',
          production_status: 'published',
          social_post_id: post.id,
          published_at: new Date().toISOString(),
          last_error: null,
          updated_at: new Date().toISOString()
        })
      });
      if (!updated?.length) {
        return json(409, { error: 'The feed post was created, but the episode publication record needs administrator reconciliation.' });
      }
      return json(200, { ok: true, episode: updated[0], post });
    }

    if (action === 'delete') return json(409, { error: 'Episode deletion is disabled to protect original uploads and production records.' });

    if (action === 'playback_url') {
      if (!episode.media_path) return json(409, { error: 'This episode has no converted video yet.' });
      return json(200, { ok: true, playback_url: await signedMedia(episode.media_path, 3600) });
    }

    return json(400, { error: 'Unsupported Episode Library action.' });
  } catch (error) {
    const message = String(error?.message || 'Episode request failed.');
    return json(/administrator login required/i.test(message) ? 401 : 400, { error: message });
  }
}
