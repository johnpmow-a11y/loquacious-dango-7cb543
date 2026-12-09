import { timingSafeEqual } from 'node:crypto';
import { getInternalSchedulerSecret } from './_lib/drama-scheduler-auth.mjs';
import { createImportedScreenplayJob, getScreenplayJob } from './_lib/drama-screenplay-jobs.mjs';
import { isR2Path, signR2Get } from './_lib/r2-storage.mjs';

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  },
  body: JSON.stringify(body)
});

function authorized(event) {
  const expected = String(process.env.DRAMA_CHATGPT_API_KEY || '');
  const header = String(event.headers?.authorization || event.headers?.Authorization || '');
  const supplied = header.match(/^Bearer\s+(.+)$/i)?.[1] || '';
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length >= 32 && a.length === b.length && timingSafeEqual(a, b);
}

function publicJob(job) {
  const result = job?.metadata?.result && typeof job.metadata.result === 'object'
    ? job.metadata.result : {};
  if (job.status === 'completed') {
    return {
      ok: true,
      job_id: job.id,
      status: job.status,
      model: job.model,
      screenplay: result.screenplay || null,
      validation: result.validation || null
    };
  }
  if (job.status === 'failed') {
    return {
      ok: false,
      job_id: job.id,
      status: job.status,
      error: String(job.error_message || result.error || 'Screenplay generation failed.').slice(0, 1000)
    };
  }
  return {
    ok: true,
    job_id: job.id,
    status: job.status,
    updated_at: job.updated_at || null
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SUPABASE_BUCKET = 'aam-social-media';

function supabaseConfig() {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (!url || !key) throw new Error('Movie Studio storage is not configured.');
  return { url, key };
}

function supabaseHeaders(key, extra = {}) {
  return {
    apikey: key,
    ...(key.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + key }),
    ...extra
  };
}

async function episodeStatus(episodeId, { download = false } = {}) {
  if (!UUID.test(episodeId)) return json(400, { error: 'Provide a valid episode_id.' });
  const { url, key } = supabaseConfig();
  const [episodeResponse, jobsResponse] = await Promise.all([
    fetch(url + '/rest/v1/aam_drama_episodes?select=id,movie_project_id,episode_number,title,status,production_status,media_path,approved_at,quality_check_passed_at,visual_reviewed_at&id=eq.' + encodeURIComponent(episodeId) + '&limit=1', {
      headers: supabaseHeaders(key), cache: 'no-store', signal: AbortSignal.timeout(12000)
    }),
    fetch(url + '/rest/v1/aam_drama_generation_jobs?select=status&episode_id=eq.' + encodeURIComponent(episodeId), {
      headers: supabaseHeaders(key), cache: 'no-store', signal: AbortSignal.timeout(12000)
    })
  ]);
  const [episodes, jobs] = await Promise.all([
    episodeResponse.json().catch(() => []),
    jobsResponse.json().catch(() => [])
  ]);
  if (!episodeResponse.ok || !jobsResponse.ok) throw new Error('Could not read the Movie Studio episode status.');
  const episode = Array.isArray(episodes) ? episodes[0] : null;
  if (!episode) return json(404, { error: 'Movie Studio episode not found.' });
  const sceneCounts = { queued: 0, running: 0, ready: 0, failed: 0, cancelled: 0 };
  for (const row of Array.isArray(jobs) ? jobs : []) {
    if (Object.hasOwn(sceneCounts, row.status)) sceneCounts[row.status]++;
  }
  let videoUrl = null;
  let downloadUrl = null;
  const downloadFilename = 'episode-' + String(episode.episode_number || 'video') + '-' + String(episode.title || 'movie').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 70) + '.mp4';
  if (['ready', 'published'].includes(episode.status) && episode.media_path) {
    if (isR2Path(episode.media_path)) {
      videoUrl = await signR2Get(episode.media_path, 3600);
      if (download) downloadUrl = await signR2Get(episode.media_path, 3600, downloadFilename);
    } else {
      const safePath = String(episode.media_path).split('/').map(encodeURIComponent).join('/');
      const signedResponse = await fetch(url + '/storage/v1/object/sign/' + SUPABASE_BUCKET + '/' + safePath, {
        method: 'POST',
        headers: supabaseHeaders(key, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ expiresIn: 3600 }),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      });
      const signedData = await signedResponse.json().catch(() => ({}));
      if (!signedResponse.ok) throw new Error('The private episode video could not be signed for playback.');
      const signed = signedData.signedURL || signedData.signedUrl;
      videoUrl = signed?.startsWith('http') ? signed : signed ? url + '/storage/v1' + signed : null;
      if (download && videoUrl) { const downloadTarget = new URL(videoUrl); downloadTarget.searchParams.set('download', downloadFilename); downloadUrl = downloadTarget.toString(); }
    }
  }
  return json(200, {
    ok: true,
    episode: {
      id: episode.id,
      movie_project_id: episode.movie_project_id,
      episode_number: episode.episode_number,
      title: episode.title,
      status: episode.status,
      production_status: episode.production_status || null,
      approved: Boolean(episode.approved_at),
      quality_check_passed: Boolean(episode.quality_check_passed_at),
      visual_reviewed: Boolean(episode.visual_reviewed_at),
      scene_counts: sceneCounts,
      scene_job_count: Object.values(sceneCounts).reduce((sum, count) => sum + count, 0),
      video_url: videoUrl,
      download_url: downloadUrl,
      download_filename: download ? downloadFilename : null,
      video_url_expires_in_seconds: videoUrl ? 3600 : null
    }
  });
}


async function promoteCanonicalContinuity(episodeId) {
  if (!UUID.test(episodeId)) return json(400, { error: 'Provide a valid episode_id.' });
  const statusResponse = await episodeStatus(episodeId);
  const statusData = JSON.parse(statusResponse.body || '{}');
  if (statusResponse.statusCode !== 200) return statusResponse;
  const episode = statusData.episode;
  if (!episode?.movie_project_id || !episode.approved || !episode.quality_check_passed ||
      !episode.visual_reviewed || !episode.video_url || episode.scene_counts?.ready !== 111 ||
      !['approved', 'published'].includes(String(episode.production_status || '').toLowerCase())) {
    return json(409, { error: 'Continuity can only be promoted after the complete 111-scene video is ready, quality-checked, visually reviewed and administrator-approved.' });
  }
  const listed = await callEpisodeLibrary('projects_list');
  const project = (Array.isArray(listed.projects) ? listed.projects : []).find(item => item.id === episode.movie_project_id);
  if (!project) return json(404, { error: 'The episode’s Movie Studio project could not be found.' });
  const projectData = project.project_data && typeof project.project_data === 'object' ? project.project_data : {};
  const archive = Array.isArray(projectData.story_arc_archive) ? [...projectData.story_arc_archive] : [];
  const index = archive.findIndex(item => Number(item.episode_number) === Number(episode.episode_number));
  if (index < 0) return json(409, { error: 'The queued screenplay continuity snapshot is missing. Re-import the approved episode screenplay before continuing the series.' });
  const snapshot = archive[index];
  if (snapshot.source_status === 'canonical_import') {
    return json(200, { ok: true, already_canonical: true, project_id: project.id, episode_id: episode.id, episode_number: episode.episode_number, continuity_status: 'canonical_import' });
  }
  if (snapshot.source_status !== 'screenplay_queued' || Number(snapshot.queued_scene_count) !== 111) {
    return json(409, { error: 'Only a fully queued 111-scene screenplay snapshot can be promoted to canonical continuity.' });
  }
  archive[index] = {
    ...snapshot,
    source_status: 'canonical_import',
    production_status: String(episode.production_status || 'approved').toLowerCase(),
    approved_at: new Date().toISOString()
  };
  const updatedProjectData = { ...projectData, story_arc_archive: archive.slice(-50) };
  await callEpisodeLibrary('project_update', { movie_project_id: project.id, project_data: updatedProjectData });
  return json(200, {
    ok: true, project_id: project.id, episode_id: episode.id,
    episode_number: episode.episode_number, continuity_status: 'canonical_import',
    message: 'Approved episode continuity is now canonical and available to guide the next episode.'
  });
}

async function callEpisodeLibrary(action, fields = {}) {
  const rawBase = String(process.env.URL || '');
  const base = rawBase.endsWith('/') ? rawBase.slice(0, -1) : rawBase;
  const secret = getInternalSchedulerSecret();
  if (!base.startsWith('https://') || secret.length < 32) {
    throw new Error('The private Movie Studio project service is not configured.');
  }
  const response = await fetch(base + '/.netlify/functions/drama-episodes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...fields, internal_scheduler_secret: secret }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The Movie Studio project service rejected the request.');
  return data;
}


const VOICE_FAMILIES = {
  english: ['a', 'b'], spanish: ['e'], french: ['f'], hindi: ['h'],
  italian: ['i'], japanese: ['j'], mandarin: ['z'], chinese: ['z'], portuguese: ['p']
};
const NAIJA_VOICE_FAMILIES = {
  hausa: 'hau', igbo: 'ig', yoruba: 'yor', 'nigerian pidgin': 'pcm', pidgin: 'pcm'
};
const VOICE_PATTERN = /^(?:[abefhijpz][fm]_[a-z]+|naija:(?:hau|ig|yor|pcm):[A-Za-z0-9_-]+)$/i;

function voiceAllowed(voice, language) {
  const key = String(language || '').trim().toLowerCase();
  const kokoro = Object.entries(VOICE_FAMILIES)
    .filter(([name]) => key.includes(name))
    .flatMap(([, prefixes]) => prefixes);
  const naija = Object.entries(NAIJA_VOICE_FAMILIES)
    .filter(([name]) => key === name || key.includes(name))
    .map(([, code]) => code);
  const value = String(voice || '');
  const match = value.match(/^naija:(hau|ig|yor|pcm):[A-Za-z0-9_-]+$/i);
  return match ? naija.includes(match[1].toLowerCase())
    : Boolean(kokoro.length && VOICE_PATTERN.test(value) && kokoro.includes(value[0].toLowerCase()));
}

function makeScenePrompt(scene, characters, productionBible, profile, continuityNotes) {
  const locks = scene.characters.map(name => {
    const character = characters[name];
    const fixed = [
      'age', 'hair_style', 'hair_length', 'hair_texture', 'hair_colour', 'skin_tone',
      'build', 'distinctive_features', 'wardrobe_palette', 'wardrobe_items', 'footwear', 'accessories'
    ].filter(key => String(character[key] || '').trim())
      .map(key => key.replaceAll('_', ' ') + ': ' + String(character[key]).trim());
    return name + ' [FIXED CHARACTER IDENTITY: ' + String(character.identity_anchor).trim() +
      '; appearance: ' + String(character.appearance).trim() +
      '; spoken language: ' + String(character.spoken_language || profile.language).trim() +
      '; ' + fixed.join('; ') +
      '; do not alter face, age, hair, proportions or wardrobe between shots]';
  });
  return [
    'Photorealistic live-action cinematic footage with real human actors, natural skin texture, realistic facial proportions, physically plausible motion and authentic locations; never animation or CGI.',
    'Production country and cultural setting: ' + productionBible.setting_country + '; region or city: ' + productionBible.setting_region_or_city + '; period: ' + productionBible.time_period + '.',
    'Cultural grounding: ' + productionBible.cultural_grounding + '. Language and register: ' + productionBible.language_and_register + '.',
    'Geographic and visual rules: ' + productionBible.visual_rules + '. Avoid stereotypes or unsupported cultural assumptions: ' + productionBible.avoid_stereotypes_notes + '.',
    'Episode primary language: ' + profile.language + '. Character spoken-language and voice assignments: ' +
      scene.characters.map(name => name + ' speaks ' + String(characters[name].spoken_language || profile.language) +
        ' using voice ' + String(characters[name].voice)).join('; ') + '.',
    'Accent guidance: ' + (profile.accent || 'use each character’s natural regional accent as specified in the character bible') + '.',
    'Subtitle language: ' + (profile.subtitle_language || profile.language) + '.',
    'Location: ' + scene.location + '.', 'Action: ' + scene.action + '.',
    'Characters and locked appearance: ' + locks.join(' ') + '.',
    'Continuity: ' + (scene.continuity_notes || continuityNotes || 'Keep recurring identities, ages, faces, hair, body proportions and wardrobes consistent.'),
    scene.time_of_day ? 'Time and lighting: ' + scene.time_of_day + '.' : '',
    profile.visual_style || ''
  ].filter(Boolean).join(' ');
}

async function callGenerationQueue(fields) {
  const rawBase = String(process.env.URL || '');
  const base = rawBase.endsWith('/') ? rawBase.slice(0, -1) : rawBase;
  const secret = getInternalSchedulerSecret();
  if (!base.startsWith('https://') || secret.length < 32) {
    throw new Error('The private Movie Studio scene-queue service is not configured.');
  }
  const response = await fetch(base + '/.netlify/functions/drama-generation-jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'enqueue', ...fields, internal_scheduler_secret: secret }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The existing scene queue rejected a production scene.');
  return data;
}

async function fetchWorkflow(base, path) {
  const response = await fetch(base + '/' + path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('The existing Studio workflow could not be loaded: ' + path);
  const workflow = await response.json().catch(() => null);
  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
    throw new Error('The existing Studio workflow is invalid: ' + path);
  }
  return workflow;
}

async function queueProduction(body, { dryRun = false } = {}) {
  if (!dryRun && body.confirm_gpu_generation !== true) {
    return json(409, {
      ok: false,
      requires_confirmation: true,
      error: 'GPU generation was not started. Confirm that you want to queue all 111 scenes for rendering.'
    });
  }
  const jobId = String(body.job_id || '');
  const projectId = String(body.project_id || '');
  const episodeId = String(body.episode_id || '');
  if (!UUID.test(jobId) || !UUID.test(projectId) || !UUID.test(episodeId)) {
    return json(400, { error: 'Provide valid screenplay job, project and episode IDs.' });
  }
  const job = await getScreenplayJob(jobId);
  if (!job || job.status !== 'completed') {
    return json(409, { error: 'The selected screenplay job must be completed before production can be queued.' });
  }
  const screenplay = job.metadata?.result?.screenplay;
  const scenes = screenplay?.scenes;
  const characters = screenplay?.character_bible?.characters;
  const bible = screenplay?.production_bible;
  const requiredBible = [
    'setting_country', 'setting_region_or_city', 'time_period', 'cultural_grounding',
    'language_and_register', 'visual_rules', 'avoid_stereotypes_notes'
  ];
  if (!Array.isArray(scenes) || scenes.length !== 111 || !characters ||
      typeof characters !== 'object' || Array.isArray(characters) ||
      !bible || requiredBible.some(key => !String(bible[key] || '').trim())) {
    return json(409, { error: 'The completed screenplay is missing its 111 scenes, character bible or complete production bible. No scene was queued.' });
  }
  const total = scenes.reduce((sum, scene) => sum + Number(scene?.duration_seconds || 0), 0);
  const ordered = [...scenes].sort((a, b) => Number(a?.scene_number) - Number(b?.scene_number));
  if (ordered.some((scene, index) => Number(scene?.scene_number) !== index + 1) ||
      ordered.some(scene => !Number.isFinite(Number(scene.duration_seconds)) ||
        Number(scene.duration_seconds) < 1 || Number(scene.duration_seconds) > 30) ||
      Math.abs(total - 600) > 0.05) {
    return json(409, { error: 'The screenplay must contain 111 consecutive scenes totalling exactly 600 seconds, with each scene between 1 and 30 seconds. No scene was queued.' });
  }

  const [projectResult, episodeResult] = await Promise.all([
    callEpisodeLibrary('projects_list'),
    callEpisodeLibrary('list', { movie_project_id: projectId })
  ]);
  const project = (projectResult.projects || []).find(item => String(item.id) === projectId);
  const episode = (episodeResult.episodes || []).find(item => String(item.id) === episodeId);
  if (!project || !episode || String(episode.movie_project_id || '') !== projectId) {
    return json(404, { error: 'The selected episode does not belong to the selected Movie Studio project.' });
  }
  if (episode.status !== 'draft' || ['quality_check', 'approved', 'published'].includes(String(episode.production_status || '').toLowerCase())) {
    return json(409, { error: 'Only an unapproved draft episode can accept new scene jobs. Ready, quality-check, approved and published episodes are protected.' });
  }
  if (Number(screenplay.episode_number) !== Number(episode.episode_number)) {
    return json(409, { error: 'The screenplay episode number does not match the selected episode. No scene was queued.' });
  }
  const projectData = project.project_data && typeof project.project_data === 'object' ? project.project_data : {};
  const storyArchive = Array.isArray(projectData.story_arc_archive) ? projectData.story_arc_archive : [];
  if (Number(episode.episode_number) > 1) {
    const prior = storyArchive.find(item =>
      Number(item.episode_number) === Number(episode.episode_number) - 1 &&
      item.source_status === 'canonical_import'
    );
    if (!prior) {
      return json(409, {
        error: 'Continuity safeguard: the canonical approved continuity record for the previous episode is missing. Recover or import it before producing this episode.'
      });
    }
  }
  const savedCharacters = projectData.characters && typeof projectData.characters === 'object' ? projectData.characters : {};
  const savedReferences = projectData.character_references && typeof projectData.character_references === 'object'
    ? projectData.character_references : {};
  const mergedCharacters = { ...savedCharacters, ...characters };
  const profile = {
    ...(projectData.production_profile || {}),
    ...(screenplay.production_profile || {}),
    country: String(bible.setting_country),
    language: String(screenplay.production_profile?.language || bible.language_and_register),
    accent: String(screenplay.production_profile?.accent || projectData.production_profile?.accent || ''),
    subtitle_language: String(screenplay.production_profile?.subtitle_language || bible.language_and_register)
  };
  const requiredCharacterFields = [
    'age', 'hair_style', 'hair_length', 'hair_texture', 'hair_colour', 'skin_tone',
    'build', 'wardrobe_palette', 'wardrobe_items', 'identity_anchor'
  ];
  const prepared = [];
  for (const scene of ordered) {
    const sceneNumber = Number(scene.scene_number);
    const cast = Array.isArray(scene.characters) ? scene.characters.map(name => String(name || '').trim()) : [];
    if (!String(scene.location || '').trim() || !String(scene.action || '').trim() ||
        !String(scene.time_of_day || '').trim() || !String(scene.continuity_notes || '').trim() ||
        !cast.length || cast.length > 3 || cast.some(name => !name) ||
        new Set(cast.map(name => name.toLowerCase())).size !== cast.length ||
        !Array.isArray(scene.dialogue) || !scene.dialogue.length || scene.dialogue.length > 80 ||
        String(scene.negative_prompt || '').length > 4000 ||
        (scene.audio_layers != null && (!Array.isArray(scene.audio_layers) || scene.audio_layers.length > 20))) {
      return json(409, { error: 'Scene ' + sceneNumber + ' is incomplete or exceeds the supported cast, dialogue, prompt or sound-design limits. Nothing was queued.' });
    }
    for (const [layerIndex, layer] of (scene.audio_layers || []).entries()) {
      const asset = String(layer?.asset || '').trim();
      const kind = String(layer?.kind || '').trim().toLowerCase();
      const start = layer?.start_seconds == null ? 0 : Number(layer.start_seconds);
      const volume = layer?.volume == null ? 0.15 : Number(layer.volume);
      const loop = layer?.loop == null ? ['ambience', 'music'].includes(kind) : layer.loop;
      const volumeLimit = kind === 'ambience' ? 0.5 : kind === 'music' ? 0.35 : kind === 'sfx' ? 1.5 : -1;
      const safeAsset = asset.length <= 240 && /^[a-z0-9._/-]+$/i.test(asset) &&
        !asset.startsWith('/') && !asset.includes('\\') &&
        asset.split('/').every(part => part && part !== '.' && part !== '..');
      if (!layer || typeof layer !== 'object' || Array.isArray(layer) || !safeAsset ||
          !['ambience', 'music', 'sfx'].includes(kind) || !Number.isFinite(start) ||
          start < 0 || start >= Number(scene.duration_seconds) || !Number.isFinite(volume) ||
          volume <= 0 || volume > volumeLimit || typeof loop !== 'boolean' || (kind === 'sfx' && loop)) {
        return json(409, { error: 'Scene ' + sceneNumber + ' has invalid sound-design layer ' + (layerIndex + 1) + '. Nothing was queued.' });
      }
    }
    for (const name of cast) {
      const character = mergedCharacters[name];
      if (!character || !String(character.appearance || '').trim() ||
          requiredCharacterFields.some(key => !String(character[key] || '').trim())) {
        return json(409, { error: 'Character "' + name + '" in scene ' + sceneNumber + ' is missing locked identity details. Nothing was queued.' });
      }
    }
    const speakerNames = new Set();
    const dialogue = [];
    for (const line of scene.dialogue) {
      const speaker = String(line?.speaker || '').trim();
      const spokenText = String(line?.text || '').trim();
      const character = mergedCharacters[speaker];
      const language = character?.spoken_language || profile.language;
      const voice = String(line?.voice || character?.voice || '');
      const speed = line?.speed == null ? 1 : Number(line.speed);
      if (!cast.includes(speaker) || !spokenText || !character ||
          !voiceAllowed(voice, language) || voice !== String(character.voice || '') ||
          !Number.isFinite(speed) || speed < 0.5 || speed > 1.5) {
        return json(409, { error: 'Scene ' + sceneNumber + ' has a dialogue speaker, voice assignment or speed that does not match the character bible. Nothing was queued.' });
      }
      speakerNames.add(speaker);
      dialogue.push({
        speaker, text: spokenText,
        ...(String(line.subtitle_text || '').trim() ? { subtitle_text: String(line.subtitle_text).trim() } : {}),
        voice, speed
      });
    }
    if (speakerNames.size === 0) return json(409, { error: 'Scene ' + sceneNumber + ' has no valid speaking character.' });
    const prompt = makeScenePrompt(scene, mergedCharacters, bible, profile, screenplay.continuity_notes || projectData.continuity_notes || '');
    if (prompt.length < 10 || prompt.length > 12000) {
      return json(409, { error: 'Scene ' + sceneNumber + ' has an invalid or oversized generation prompt. Nothing was queued.' });
    }
    prepared.push({
      scene_number: sceneNumber,
      prompt,
      negative_prompt: String(scene.negative_prompt || 'cartoon, anime, CGI, distorted face, duplicate people, extra limbs, flicker, text, watermark'),
      expected_duration_seconds: Number(scene.duration_seconds),
      dialogue,
      audio_layers: Array.isArray(scene.audio_layers) ? scene.audio_layers : [],
      characters: cast
    });
  }

  const rawBase = String(process.env.URL || '');
  const base = rawBase.endsWith('/') ? rawBase.slice(0, -1) : rawBase;
  if (!base.startsWith('https://')) throw new Error('The Movie Studio public workflow host is not configured.');
  const framesResult = await callEpisodeLibrary('opening_frame_list', { movie_project_id: projectId, status: 'approved' });
  const frames = Array.isArray(framesResult.frames) ? framesResult.frames : [];
  const findFrame = scene => {
    const names = scene.characters.map(name => String(name).trim());
    return frames.find(frame => {
      const manifest = Array.isArray(frame.reference_manifest) ? frame.reference_manifest : [];
      return frame.status === 'approved' && String(frame.movie_project_id || '') === projectId &&
        String(frame.episode_id || '') === episodeId &&
        Number(frame.scene_number) === Number(scene.scene_number) &&
        manifest.length === names.length &&
        manifest.every((item, index) => String(item?.character_name || '').trim().toLowerCase() === names[index].toLowerCase());
    }) || null;
  };
  const missingFrame = prepared.find(scene => scene.characters.length > 1 && !findFrame(scene));
  if (missingFrame) {
    return json(409, { error: 'Scene ' + missingFrame.scene_number + ' has multiple characters but no administrator-approved opening frame for this exact episode, scene and cast order. No scene was queued.' });
  }
  for (const scene of prepared) {
    const frame = findFrame(scene);
    if (frame && (!UUID.test(String(frame.id || '')) ||
        String(frame.movie_project_id || '') !== projectId ||
        String(frame.episode_id || '') !== episodeId ||
        Number(frame.scene_number) !== scene.scene_number)) {
      return json(409, { error: 'Scene ' + scene.scene_number + ' has an approved opening frame that does not match its exact project, episode and scene. Nothing was queued.' });
    }
    if (!frame && scene.characters.length === 1) {
      const reference = savedReferences[scene.characters[0]];
      if (reference?.storage_path) {
        const prefix = 'admin/drama-character-references/' + projectId + '/';
        const path = String(reference.storage_path);
        const mime = String(reference.mime_type || '').toLowerCase();
        if (!path.startsWith(prefix) || path.split('/').includes('..') ||
            !/^[a-z0-9-]+[.](?:jpg|png|webp)$/i.test(path.slice(prefix.length)) ||
            !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
          return json(409, { error: 'Scene ' + scene.scene_number + ' has an invalid saved character reference. Nothing was queued.' });
        }
      }
    }
  }
  const hasReference = prepared.some(scene => scene.characters.length === 1 && savedReferences[scene.characters[0]]?.storage_path);
  const hasGroupFrame = prepared.some(scene => Boolean(findFrame(scene)));
  const standardWorkflow = await fetchWorkflow(base, 'wan21-t2v-1.3b-api.json');
  const referenceWorkflow = hasReference || hasGroupFrame
    ? await fetchWorkflow(base, 'wan22-ti2v-5b-i2v-api.json') : null;
  const queuePlan = prepared.map(scene => {
    const frame = findFrame(scene);
    let workflow = standardWorkflow;
    if (frame) {
      workflow = JSON.parse(JSON.stringify(referenceWorkflow));
      let replaced = 0;
      for (const node of Object.values(workflow)) {
        if (node?.class_type === 'LoadImage' && node.inputs?.image === '{{DRAMA_REFERENCE_IMAGE}}') {
          node.inputs.image = '{{DRAMA_APPROVED_OPENING_FRAME}}';
          replaced++;
        }
      }
      if (replaced !== 1) throw new Error('The approved-frame workflow must contain exactly one image input.');
      workflow.__drama_approved_opening_frame = {
        frame_id: frame.id,
        scene_characters: scene.characters
      };
    } else if (scene.characters.length === 1) {
      const reference = savedReferences[scene.characters[0]];
      if (reference?.storage_path) {
        workflow = JSON.parse(JSON.stringify(referenceWorkflow));
        workflow.__drama_character_references = [{
          character_name: scene.characters[0],
          storage_path: reference.storage_path,
          mime_type: reference.mime_type
        }];
      }
    }
    return { ...scene, workflow };
  });
  const validateWorkflowGraph = workflow => {
    if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow) || Array.isArray(workflow.nodes)) return false;
    const reserved = new Set(['__drama_character_references', '__drama_approved_opening_frame']);
    const entries = Object.entries(workflow).filter(([key]) => !reserved.has(key));
    if (!entries.length || entries.length > 2000) return false;
    let promptFound = false;
    for (const [, node] of entries) {
      if (!node || typeof node !== 'object' || typeof node.class_type !== 'string' ||
          !node.class_type || !node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) return false;
      const scan = value => {
        if (typeof value === 'string' && value.includes('{{DRAMA_PROMPT}}')) promptFound = true;
        else if (Array.isArray(value)) value.forEach(scan);
        else if (value && typeof value === 'object') Object.values(value).forEach(scan);
      };
      scan(node.inputs);
    }
    return promptFound;
  };
  const invalidWorkflow = queuePlan.find(scene => !validateWorkflowGraph(scene.workflow));
  if (invalidWorkflow) {
    return json(409, { error: 'Scene ' + invalidWorkflow.scene_number + ' has an invalid ComfyUI API workflow. No scene was queued.' });
  }
  if (dryRun) {
    return json(200, {
      ok: true, ready_to_queue: true, gpu_started: false,
      job_id: jobId, project_id: projectId, episode_id: episodeId,
      scene_count: queuePlan.length, target_runtime_seconds: 600,
      multi_character_scene_count: queuePlan.filter(scene => scene.characters.length > 1).length,
      character_reference_scene_count: queuePlan.filter(scene => Boolean(scene.workflow.__drama_character_references)).length,
      approved_opening_frame_scene_count: queuePlan.filter(scene => Boolean(scene.workflow.__drama_approved_opening_frame)).length,
      message: 'Preflight passed. No scene was queued and no GPU rendering was started. Obtain explicit user approval before calling queue_production.'
    });
  }

  let queued = 0;
  let lastError = null;
  for (const scene of queuePlan) {
    try {
      await callGenerationQueue({ episode_id: episodeId, ...scene });
      queued++;
    } catch (error) {
      lastError = String(error?.message || 'Scene queue failed.');
      break;
    }
  }
  const archive = Array.isArray(projectData.story_arc_archive) ? [...projectData.story_arc_archive] : [];
  const snapshot = {
    episode_number: Number(episode.episode_number),
    title: String(episode.title || screenplay.title || ('Episode ' + episode.episode_number)),
    synopsis: String(episode.synopsis || screenplay.synopsis || '').slice(0, 3000),
    ending_state: String(screenplay.ending_state || screenplay.continuity_notes || '').slice(0, 5000),
    continuity_notes: String(screenplay.continuity_notes || '').slice(0, 5000),
    source_status: queued === 111 ? 'screenplay_queued' : 'screenplay_partially_queued',
    production_status: queued === 111 ? 'queued' : 'partially_queued',
    queued_scene_count: queued
  };
  const previousIndex = archive.findIndex(item => Number(item.episode_number) === snapshot.episode_number);
  if (previousIndex >= 0 && archive[previousIndex].source_status === 'canonical_import') {
    // Approved canonical continuity is authoritative; do not overwrite it with a queued draft.
  } else if (previousIndex >= 0) archive[previousIndex] = { ...archive[previousIndex], ...snapshot };
  else archive.push(snapshot);
  archive.sort((a, b) => Number(a.episode_number) - Number(b.episode_number));
  const updatedProjectData = {
    ...projectData,
    characters: mergedCharacters,
    production_profile: profile,
    production_bible: bible,
    continuity_notes: [projectData.continuity_notes, screenplay.continuity_notes].filter(Boolean).join('\n\n').slice(-8000),
    story_arc_archive: archive.slice(-50)
  };
  let continuitySaved = true;
  try {
    await callEpisodeLibrary('project_update', { movie_project_id: projectId, project_data: updatedProjectData });
  } catch (error) {
    continuitySaved = false;
    console.error('Movie Studio continuity archive save failed after scene queueing:', String(error?.message || '').slice(0, 300));
  }
  if (lastError) {
    return json(502, {
      ok: false, job_id: jobId, episode_id: episodeId,
      queued_scene_count: queued, total_scene_count: 111,
      partial: queued > 0, continuity_saved: continuitySaved, error: lastError,
      message: 'Production stopped safely after the first rejected scene. Existing scene jobs are idempotent; inspect status before retrying.'
    });
  }
  return json(202, {
    ok: true, job_id: jobId, project_id: projectId, episode_id: episodeId,
    status: 'queued', queued_scene_count: queued, total_scene_count: 111,
    target_runtime_seconds: 600,
    continuity_saved: continuitySaved,
    message: 'All 111 scenes were submitted to the existing Movie Studio queue. This does not approve or publish the episode.'
  });
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (!authorized(event)) return json(401, { error: 'Valid ChatGPT Movie Studio API credentials are required.' });

  try {
    if (event.httpMethod === 'POST') {
      const raw = String(event.body || '');
      if (Buffer.byteLength(raw, 'utf8') > 800000) {
        return json(413, { error: 'The movie brief is too large to queue safely.' });
      }
      let body;
      try { body = JSON.parse(raw || '{}'); }
      catch { return json(400, { error: 'The request body must be valid JSON.' }); }
      if (body.action === 'create_project') {
        const title = String(body.title || '').trim();
        const genre = String(body.genre || '').trim();
        const logline = String(body.logline || '').trim();
        const projectData = body.project_data && typeof body.project_data === 'object' && !Array.isArray(body.project_data) ? body.project_data : {};
        if (!title || title.length > 160 || genre.length > 80 || logline.length > 2000) {
          return json(400, { error: 'Provide a project title, optional genre and a logline within the allowed lengths.' });
        }
        return json(200, await callEpisodeLibrary('project_create', { title, genre, logline, project_data: projectData }));
      }
      if (body.action === 'create_episode') {
        const projectId = String(body.movie_project_id || '');
        const episodeNumber = Number(body.episode_number);
        const title = String(body.title || '').trim();
        const synopsis = String(body.synopsis || '').trim();
        const releaseAt = String(body.release_at || new Date().toISOString());
        if (!UUID.test(projectId) || !Number.isInteger(episodeNumber) || episodeNumber < 1 ||
            !title || title.length > 160 || synopsis.length > 3000 || !Number.isFinite(Date.parse(releaseAt))) {
          return json(400, { error: 'Provide a valid project, episode number, title, synopsis and release date.' });
        }
        return json(200, await callEpisodeLibrary('create', {
          movie_project_id: projectId, episode_number: episodeNumber, title, synopsis, release_at: releaseAt
        }));
      }
      if (body.action === 'preflight_production') return await queueProduction(body, { dryRun: true });
      if (body.action === 'queue_production') return await queueProduction(body);
      if (body.action === 'promote_canonical_continuity') {
        return await promoteCanonicalContinuity(String(body.episode_id || ''));
      }
      if (body.action === 'import_screenplay') {
        const projectId = String(body.project_id || '');
        const episodeId = String(body.episode_id || '');
        const storyIdea = String(body.story_idea || '').trim();
        if (!UUID.test(projectId) || !UUID.test(episodeId) || storyIdea.length < 5 || storyIdea.length > 12000 ||
            !body.screenplay || typeof body.screenplay !== 'object' || Array.isArray(body.screenplay)) {
          return json(400, { error: 'Provide valid project and episode IDs, a story brief, and the complete screenplay object.' });
        }
        const job = await createImportedScreenplayJob({
          story_idea: storyIdea, project_id: projectId, episode_id: episodeId, screenplay: body.screenplay
        });
        return json(201, {
          ok: true, job_id: job.id, status: 'completed',
          source: 'chatgpt_conversation', scene_count: 111, target_runtime_seconds: 600,
          message: 'The screenplay written by ChatGPT in this conversation has been saved to your Movie Studio. No separate OpenAI API screenplay request or GPU rendering was started.'
        });
      }
      return json(400, { error: 'Use import_screenplay with the complete screenplay written in this ChatGPT conversation.' });
    }

    if (event.httpMethod === 'GET') {
      const query = event.queryStringParameters || {};
      if (query.projects === '1') {
        const data = await callEpisodeLibrary('projects_list');
        return json(200, {
          ok: true,
          projects: (Array.isArray(data.projects) ? data.projects : []).map(project => ({
            id: project.id, title: project.title, genre: project.genre, logline: project.logline,
            created_at: project.created_at, updated_at: project.updated_at
          }))
        });
      }
      if (query.project_id) {
        if (!UUID.test(String(query.project_id))) return json(400, { error: 'Provide a valid project_id.' });
        const projectId = String(query.project_id);
        const [projectData, episodeData] = await Promise.all([
          callEpisodeLibrary('projects_list'),
          callEpisodeLibrary('list', { movie_project_id: projectId })
        ]);
        const selectedProject = (Array.isArray(projectData.projects) ? projectData.projects : [])
          .find(project => String(project.id) === projectId);
        if (!selectedProject) return json(404, { error: 'Movie Studio project not found.' });
        return json(200, {
          ok: true,
          project: {
            id: selectedProject.id, title: selectedProject.title, genre: selectedProject.genre,
            logline: selectedProject.logline,
            project_data: Object.fromEntries(
              ['characters', 'production_profile', 'production_bible', 'continuity_notes', 'story_arc_archive', 'last_episode_direction', 'release_plan']
                .filter(key => Object.hasOwn(selectedProject.project_data || {}, key))
                .map(key => [key, selectedProject.project_data[key]])
            )
          },
          episodes: (Array.isArray(episodeData.episodes) ? episodeData.episodes : []).map(episode => ({
            id: episode.id, movie_project_id: episode.movie_project_id,
            episode_number: episode.episode_number, title: episode.title, synopsis: episode.synopsis,
            status: episode.status, production_status: episode.production_status,
            created_at: episode.created_at, updated_at: episode.updated_at
          }))
        });
      }
      if (query.episode_id) return await episodeStatus(String(query.episode_id), { download: query.download === '1' });
      const jobId = String(query.job_id || '');
      if (!jobId) return json(400, { error: 'Provide the screenplay job_id.' });
      const job = await getScreenplayJob(jobId);
      if (!job) return json(404, { error: 'Movie Studio screenplay job not found.' });
      return json(200, publicJob(job));
    }

    return json(405, { error: 'Method not allowed.' });
  } catch (error) {
    console.error('ChatGPT Movie Studio bridge:', String(error?.message || 'request failed').slice(0, 500));
    return json(500, { error: 'The Movie Studio bridge could not complete this request.' });
  }
}
