import { randomUUID } from 'node:crypto';
import { isInternalSchedulerSecret } from './_lib/drama-scheduler-auth.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KOKORO_VOICE = /^[abefhijpz][fm]_[a-z]+$/i;
const NAIJA_VOICE = /^naija:(?:hau|ig|yor|pcm):[a-z0-9_-]+$/i;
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
  if (!url || !key) throw new Error('Drama generation server configuration is missing.');
  return { url, key };
}
async function db(path, options = {}) {
  const { url, key } = config();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: headers(key, { 'Content-Type': 'application/json', ...(options.headers || {}) }),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || data?.details || 'Drama generation database request failed.');
  return data;
}
async function wakeConverterService() {
  const base = String(process.env.DRAMA_VIDEO_CONVERTER_URL || '').replace(/\/$/, '');
  if (!base) return { requested: false, confirmed: false };
  try {
    const response = await fetch(`${base}/_healthz`, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(2500)
    });
    return { requested: true, confirmed: response.ok };
  } catch {
    // A cold Render service can take longer than this short wake request.
    // The queued job remains durable; boot starts the worker, which then claims it.
    return { requested: true, confirmed: false };
  }
}
function normalizeAudioLayers(value, expectedDuration) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 20) {
    return { error: 'Sound design must be an array of no more than 20 layers.' };
  }
  const normalized = [];
  for (const [index, layer] of value.entries()) {
    if (!layer || typeof layer !== 'object' || Array.isArray(layer)) {
      return { error: `Sound layer ${index + 1} must be an object.` };
    }
    const asset = String(layer.asset || '').trim();
    const kind = String(layer.kind || '').trim().toLowerCase();
    const start = layer.start_seconds == null ? 0 : Number(layer.start_seconds);
    const volume = layer.volume == null ? 0.15 : Number(layer.volume);
    const loop = layer.loop == null ? ['ambience', 'music'].includes(kind) : layer.loop;
    const safeAsset = asset.length <= 240 && /^[a-z0-9._/-]+$/i.test(asset) &&
      !asset.startsWith('/') && !asset.includes('\\') &&
      asset.split('/').every(part => part && part !== '.' && part !== '..');
    const volumeLimit = kind === 'ambience' ? 0.5 : kind === 'music' ? 0.35 : kind === 'sfx' ? 1.5 : -1;
    if (!safeAsset || !['ambience', 'music', 'sfx'].includes(kind) ||
        !Number.isFinite(start) || start < 0 || start >= expectedDuration ||
        !Number.isFinite(volume) || volume <= 0 || volume > volumeLimit ||
        typeof loop !== 'boolean' || (kind === 'sfx' && loop)) {
      return { error: `Sound layer ${index + 1} has an invalid asset, type, start time, volume or loop setting.` };
    }
    normalized.push({ asset, kind, start_seconds: start, volume, loop });
  }
  return normalized;
}

function validateWorkflow(workflow) {
  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow) || !Object.keys(workflow).length) {
    return 'A generation workflow is required.';
  }
  if (Array.isArray(workflow.nodes)) {
    return 'This is a ComfyUI canvas export. Use the API-format workflow instead.';
  }
  const reservedMetadata = new Set(['__drama_character_references', '__drama_approved_opening_frame']);
  const entries = Object.entries(workflow).filter(([nodeId]) => !reservedMetadata.has(nodeId));
  if (entries.length > 2000) return 'The workflow contains too many nodes.';
  for (const [nodeId, node] of entries) {
    if (!node || typeof node !== 'object' || typeof node.class_type !== 'string' ||
        !node.class_type || !node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) {
      return `Workflow node ${nodeId} is not a valid ComfyUI API node.`;
    }
  }
  let hasPrompt = false;
  const scan = value => {
    if (typeof value === 'string') {
      if (value.includes('{{DRAMA_PROMPT}}')) hasPrompt = true;
    } else if (Array.isArray(value)) {
      value.forEach(scan);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(scan);
    }
  };
  scan(workflow);
  if (!hasPrompt) return 'The workflow must contain the {{DRAMA_PROMPT}} placeholder in its positive text prompt.';
  return null;
}

async function requireAdmin(token) {
  if (!UUID.test(token)) return false;
  const rows = await db(`admin_sessions?select=token&token=eq.${encodeURIComponent(token)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`);
  return Boolean(rows?.length);
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });
  try {
    const body = JSON.parse(event.body || '{}');
    const internal = isInternalSchedulerSecret(body.internal_scheduler_secret);
    if (!internal && !await requireAdmin(String(body.token || ''))) return json(401, { error: 'Administrator login required.' });
    const action = String(body.action || '');
    if (internal && !['enqueue', 'list'].includes(action)) return json(403, { error: 'This private service credential cannot perform that generation action.' });

    if (action === 'pause' || action === 'resume') {
      const isPaused = action === 'pause';
      const reason = isPaused ? String(body.reason || 'Paused by administrator').slice(0, 240) : null;
      const rows = await db('aam_drama_engine_control?id=eq.1', {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          is_paused: isPaused,
          pause_reason: reason,
          updated_at: new Date().toISOString()
        })
      });
      if (!rows?.length) throw new Error('Drama engine control row is missing. Apply the pause/resume database migration first.');
      return json(200, {
        ok: true,
        engine_control: rows[0] || { is_paused: isPaused, pause_reason: reason },
        message: isPaused
          ? 'Generation paused. Any scene already rendering may finish; no new scene jobs will be claimed.'
          : 'Generation resumed. The worker may claim queued scenes again.'
      });
    }

    if (action === 'status') {
      const base = String(process.env.DRAMA_VIDEO_CONVERTER_URL || '').replace(/\/$/, '');
      let converter = { reachable: false };
      if (base) {
        try {
          const response = await fetch(`${base}/_healthz`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
          const data = await response.json().catch(() => ({}));
          converter = { reachable: response.ok && data.ok === true };
        } catch {
          converter = { reachable: false };
        }
      }
      const [jobs, controls, workers, tenSecondSamples, jobCounts] = await Promise.all([
        db('aam_drama_generation_jobs?select=id,episode_id,scene_number,scene_label,status,lip_sync_status,attempt_count,max_attempts,last_error,created_at,updated_at&order=created_at.desc&limit=50'),
        db('aam_drama_engine_control?select=is_paused,pause_reason,updated_at&id=eq.1&limit=1'),
        db('aam_drama_worker_heartbeats?select=worker_id,status,last_seen_at,comfyui_reachable&order=last_seen_at.desc&limit=10'),
        db('aam_drama_generation_jobs?select=id,expected_duration_seconds,started_at,finished_at,status&status=eq.ready&expected_duration_seconds=gte.9.25&expected_duration_seconds=lte.10.75&order=finished_at.desc&limit=30'),
        db('rpc/aam_drama_generation_job_counts', { method: 'POST', body: '{}' })
      ]);
      if (!controls?.length) throw new Error('Drama engine control row is missing. Apply the pause/resume database migration first.');
      const now = Date.now();
      const activeWorker = (workers || []).find(worker =>
        worker.status === 'active' &&
        Number.isFinite(Date.parse(worker.last_seen_at)) &&
        now - Date.parse(worker.last_seen_at) <= 35000
      );
      const engine = {
        reachable: Boolean(activeWorker),
        generation_worker: activeWorker ? 'alive' : 'not_responding',
        worker_heartbeat_age_seconds: activeWorker
          ? Math.max(0, (now - Date.parse(activeWorker.last_seen_at)) / 1000)
          : null,
        comfyui_engine: activeWorker
          ? (activeWorker.comfyui_reachable ? 'reachable' : 'unreachable')
          : 'not_running',
        worker_id: activeWorker?.worker_id || null,
        converter_reachable: converter.reachable
      };
      const counts = { queued: 0, running: 0, ready: 0, failed: 0, cancelled: 0 };
      for (const row of jobCounts || []) {
        if (Object.hasOwn(counts, row.job_status)) counts[row.job_status] = Number(row.job_count) || 0;
      }
      const totalJobs = Object.values(counts).reduce((sum, value) => sum + value, 0);
      const measuredTenSecondJobs = (tenSecondSamples || []).map(job => {
        const started = Date.parse(job.started_at);
        const finished = Date.parse(job.finished_at);
        return { ...job, render_seconds: (finished - started) / 1000 };
      }).filter(job => Number.isFinite(job.render_seconds) && job.render_seconds > 0 && job.render_seconds <= 3600);
      const averageTenSecondRenderSeconds = measuredTenSecondJobs.length
        ? measuredTenSecondJobs.reduce((sum, job) => sum + job.render_seconds, 0) / measuredTenSecondJobs.length
        : null;
      const videosPerTenHourSession = averageTenSecondRenderSeconds
        ? Math.floor((10 * 60 * 60) / averageTenSecondRenderSeconds)
        : null;
      const capacity = {
        measured: measuredTenSecondJobs.length > 0,
        sample_count: measuredTenSecondJobs.length,
        average_render_seconds_for_10_second_clip: averageTenSecondRenderSeconds === null ? null : Math.round(averageTenSecondRenderSeconds * 10) / 10,
        worker_session_hours: 10,
        estimated_10_second_videos_per_10_hour_session: videosPerTenHourSession,
        estimated_10_second_videos_per_day_if_one_full_session: videosPerTenHourSession,
        estimated_10_second_videos_per_year_if_one_full_session_per_day: videosPerTenHourSession === null ? null : videosPerTenHourSession * 365,
        note: 'Estimates use successful 9.25–10.75 second jobs and a 10-hour worker session. They exclude model startup, idle time, retries, Kaggle quota limits and service interruptions.'
      };
      return json(200, {
        ok: true,
        engine,
        engine_control: controls[0],
        counts,
        total_jobs: totalJobs,
        recent_jobs_limit: 50,
        capacity,
        jobs: jobs || []
      });
    }

    if (action === 'enqueue') {
      const episodeId = String(body.episode_id || '');
      const sceneNumber = Number(body.scene_number);
      const prompt = String(body.prompt || '').trim();
      const negativePrompt = String(body.negative_prompt || '').trim();
      const workflow = body.workflow || null;
      const dialogue = body.dialogue;
      const expectedDuration = Number(body.expected_duration_seconds);
      if (!UUID.test(episodeId) || !Number.isInteger(sceneNumber) || sceneNumber < 1 || sceneNumber > 500 ||
          prompt.length < 10 || prompt.length > 12000 || negativePrompt.length > 4000 ||
          !Number.isFinite(expectedDuration) || expectedDuration < 1 || expectedDuration > 30 ||
          !Array.isArray(dialogue) || dialogue.length < 1 || dialogue.length > 80 ||
          !workflow || typeof workflow !== 'object' || Array.isArray(workflow) ||
          JSON.stringify(workflow).length > 1_000_000) {
        return json(400, { error: 'Provide a valid episode, scene, detailed prompt, 1–80 dialogue lines, a 1–30 second target and a ComfyUI API workflow (maximum 1 MB).' });
      }
      const normalizedDialogue = [];
      for (const [index, line] of dialogue.entries()) {
        if (!line || typeof line !== 'object' || Array.isArray(line)) {
          return json(400, { error: `Dialogue line ${index + 1} must contain a speaker and spoken text.` });
        }
        const speaker = String(line.speaker || '').trim().slice(0, 80);
        const spokenText = String(line.text || '').trim().slice(0, 2500);
        const subtitleText = line.subtitle_text == null ? '' : String(line.subtitle_text).trim().slice(0, 2500);
        const voice = line.voice == null ? '' : String(line.voice).trim();
        const speed = line.speed == null ? 1 : Number(line.speed);
        if (!speaker || !spokenText || (voice && !KOKORO_VOICE.test(voice) && !NAIJA_VOICE.test(voice)) ||
            !Number.isFinite(speed) || speed < 0.5 || speed > 1.5) {
          return json(400, { error: `Dialogue line ${index + 1} has an invalid speaker, text, voice ID or speaking speed.` });
        }
        normalizedDialogue.push({
          speaker,
          text: spokenText,
          ...(subtitleText ? { subtitle_text: subtitleText } : {}),
          ...(voice ? { voice } : {}),
          speed
        });
      }
      const normalizedAudioLayers = normalizeAudioLayers(body.audio_layers, expectedDuration);
      if (!Array.isArray(normalizedAudioLayers)) return json(400, { error: normalizedAudioLayers.error });
      const workflowError = validateWorkflow(workflow);
      if (workflowError) return json(400, { error: workflowError });
      const episodes = await db(`aam_drama_episodes?select=id,status,movie_project_id&id=eq.${episodeId}&limit=1`);
      if (!episodes[0]) return json(404, { error: 'Episode was not found.' });
      if (episodes[0].status === 'published') return json(409, { error: 'Published episodes cannot accept new generated scenes.' });
      const requestedSceneCharacters = Array.isArray(body.characters)
        ? body.characters.map(name => String(name || '').trim())
        : [...new Set(normalizedDialogue.map(line => line.speaker))];
      if (requestedSceneCharacters.some(name => !name) ||
          new Set(requestedSceneCharacters.map(name => name.toLocaleLowerCase('en-US'))).size !== requestedSceneCharacters.length) {
        return json(400, { error: 'Scene character names must be non-empty and unique.' });
      }
      if (requestedSceneCharacters.length > 3) {
        return json(400, { error: 'The current continuity-frame workflow supports no more than three distinct characters per scene.' });
      }
      const approvedOpeningFrame = workflow.__drama_approved_opening_frame;
      if (requestedSceneCharacters.length > 1 && approvedOpeningFrame === undefined) {
        return json(409, { error: 'Multi-character scenes require an administrator-approved opening frame matching this exact episode, scene and character order. No scene was queued.' });
      }
      if (approvedOpeningFrame !== undefined) {
        if (workflow.__drama_character_references !== undefined) {
          return json(400, { error: 'An approved group opening frame cannot be combined with the legacy lead-character reference.' });
        }
        const frameId = String(approvedOpeningFrame?.frame_id || '');
        const sceneCharacters = approvedOpeningFrame?.scene_characters;
        if (!Array.isArray(sceneCharacters) ||
            sceneCharacters.length !== requestedSceneCharacters.length ||
            sceneCharacters.some((name, index) => String(name || '').trim().toLocaleLowerCase('en-US') !== requestedSceneCharacters[index].toLocaleLowerCase('en-US'))) {
          return json(409, { error: 'Approved opening-frame metadata must match the complete scene cast and its order.' });
        }
        if (!UUID.test(frameId) || !Array.isArray(sceneCharacters) ||
            sceneCharacters.length < 1 || sceneCharacters.length > 3 ||
            sceneCharacters.some(name => typeof name !== 'string' || !name.trim() || name.trim().length > 100) ||
            new Set(sceneCharacters.map(name => name.trim().toLocaleLowerCase('en-US'))).size !== sceneCharacters.length) {
          return json(400, { error: 'Approved opening-frame metadata must contain a valid frame ID and one to three unique scene character names.' });
        }
        const hasOpeningFrameNode = Object.values(workflow).some(node =>
          node && node.class_type === 'LoadImage' &&
          node.inputs && node.inputs.image === '{{DRAMA_APPROVED_OPENING_FRAME}}'
        );
        if (!hasOpeningFrameNode) {
          return json(400, { error: 'An approved group frame was supplied, but the workflow has no DRAMA_APPROVED_OPENING_FRAME input.' });
        }
        const frameRows = await db(
          `aam_drama_opening_frames?select=id,movie_project_id,episode_id,scene_number,reference_manifest,status&id=eq.${encodeURIComponent(frameId)}&limit=1`
        );
        const frame = frameRows?.[0];
        const projectId = String(episodes[0].movie_project_id || '');
        const manifest = frame?.reference_manifest;
        const manifestNames = Array.isArray(manifest)
          ? manifest.map(item => String(item?.character_name || '').trim())
          : [];
        if (!frame || frame.status !== 'approved' ||
            String(frame.episode_id || '') !== episodeId ||
            Number(frame.scene_number) !== sceneNumber ||
            !UUID.test(projectId) || String(frame.movie_project_id || '') !== projectId ||
            manifestNames.length !== sceneCharacters.length ||
            manifestNames.some((name, index) => name.toLocaleLowerCase('en-US') !== sceneCharacters[index].trim().toLocaleLowerCase('en-US'))) {
          return json(409, { error: 'The selected opening frame is not approved for this exact project, episode, scene and character order.' });
        }
      }

      const characterReferences = workflow.__drama_character_references;
      if (characterReferences !== undefined) {
        const projectId = String(episodes[0].movie_project_id || '');
        if (!UUID.test(projectId) || !Array.isArray(characterReferences) || characterReferences.length !== 1) {
          return json(400, { error: 'Wan 2.2 currently requires exactly one lead-character reference image for a scene in a saved movie project.' });
        }
        const reference = characterReferences[0];
        const referencePath = String(reference?.storage_path || '');
        const characterName = String(reference?.character_name || '').trim();
        const mimeType = String(reference?.mime_type || '').toLowerCase();
        const prefix = `admin/drama-character-references/${projectId}/`;
        if (!characterName || characterName.length > 100 ||
            !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType) ||
            !referencePath.startsWith(prefix) || referencePath.split('/').includes('..') ||
            !/^[a-z0-9-]+[.](?:jpg|png|webp)$/i.test(referencePath.slice(prefix.length))) {
          return json(400, { error: 'The character reference must be a valid private image stored under this movie project.' });
        }
        const hasReferenceNode = Object.values(workflow).some(node =>
          node && node.class_type === 'LoadImage' &&
          node.inputs && node.inputs.image === '{{DRAMA_REFERENCE_IMAGE}}'
        );
        if (!hasReferenceNode) {
          return json(400, { error: 'A character reference was supplied, but the workflow has no DRAMA_REFERENCE_IMAGE input.' });
        }
      }

      // A scene is a durable logical unit: retries of a screenplay import must
      // return the existing scene job instead of creating duplicate GPU work.
      const idempotencyKey = `movie-scene:${episodeId}:${sceneNumber}`;
      const existingJobs = await db(
        `aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&limit=1`
      );
      let sceneJob = existingJobs?.[0] || null;
      if (!sceneJob) {
        // Adopt a job created before idempotency keys were introduced.
        const priorJobs = await db(
          `aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error&episode_id=eq.${encodeURIComponent(episodeId)}&scene_number=eq.${sceneNumber}&order=created_at.asc&limit=1`
        );
        sceneJob = priorJobs?.[0] || null;
      }
      const alreadyQueued = Boolean(sceneJob);
      if (!sceneJob) {
        const rows = await db('aam_drama_generation_jobs?on_conflict=idempotency_key', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
          body: JSON.stringify([{
            id: randomUUID(),
            idempotency_key: idempotencyKey,
            episode_id: episodeId,
            scene_number: sceneNumber,
            prompt,
            negative_prompt: negativePrompt,
            workflow,
            dialogue: normalizedDialogue,
            audio_layers: normalizedAudioLayers,
            expected_duration_seconds: expectedDuration,
            status: 'queued'
          }])
        });
        sceneJob = rows?.[0] || (await db(
          `aam_drama_generation_jobs?select=id,episode_id,scene_number,status,attempt_count,last_error&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&limit=1`
        ))[0] || null;
      }
      if (!sceneJob?.id) throw new Error('The scene job could not be registered or recovered after an idempotent queue request.');
      const wake = sceneJob.status === 'queued' ? await wakeConverterService() : { requested: false, confirmed: false };
      return json(200, { ok: true, job: sceneJob, already_queued: alreadyQueued, converter_wake_requested: wake.requested, converter_wake_confirmed: wake.confirmed });
    }

    if (action === 'list') {
      const episodeId = String(body.episode_id || '');
      if (!UUID.test(episodeId)) return json(400, { error: 'Choose a valid episode.' });
      const jobs = await db(`aam_drama_generation_jobs?select=id,episode_id,scene_number,scene_label,status,expected_duration_seconds,audio_layers,output_media_path,output_duration_seconds,lip_sync_status,attempt_count,max_attempts,last_error,created_at,finished_at&episode_id=eq.${episodeId}&order=scene_number.asc`);
      return json(200, { ok: true, jobs });
    }

    if (action === 'retry') {
      const jobId = String(body.job_id || '');
      if (!UUID.test(jobId)) return json(400, { error: 'Choose a valid scene job.' });
      const rows = await db(`aam_drama_generation_jobs?id=eq.${jobId}&select=id,episode_id,status,attempt_count,max_attempts&limit=1`);
      const job = rows[0];
      if (!job) return json(404, { error: 'Scene job was not found.' });
      const episodeRows = await db(`aam_drama_episodes?select=id,status&id=eq.${job.episode_id}&limit=1`);
      if (!episodeRows[0] || episodeRows[0].status === 'published') {
        return json(409, { error: 'Generated scenes cannot be retried for a missing or published episode.' });
      }
      if (!['failed'].includes(job.status) || Number(job.attempt_count) >= Number(job.max_attempts)) {
        return json(409, { error: 'Only failed jobs with retries remaining can be retried.' });
      }
      const updated = await db(`aam_drama_generation_jobs?id=eq.${jobId}&status=eq.failed`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ status: 'queued', worker_id: null, lease_expires_at: null, heartbeat_at: null, last_error: null, finished_at: null, updated_at: new Date().toISOString() })
      });
      // Another administrator or worker may have changed the row after the
      // read above. Never report a retry as successful unless this request
      // actually transitioned the failed row back to the queue.
      if (!Array.isArray(updated) || updated.length !== 1) {
        return json(409, { error: 'This scene changed before it could be retried. Refresh the queue and check its current status.' });
      }
      const wake = await wakeConverterService();
      return json(200, { ok: true, job: updated[0] || null, converter_wake_requested: wake.requested, converter_wake_confirmed: wake.confirmed });
    }

    return json(400, { error: 'Unsupported drama generation action.' });
  } catch (error) {
    const message = String(error?.message || 'Drama generation request failed.');
    return json(/administrator login required/i.test(message) ? 401 : 400, { error: message });
  }
}
