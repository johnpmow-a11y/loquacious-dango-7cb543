import { timingSafeEqual } from 'node:crypto';
import { getInternalSchedulerSecret } from './_lib/drama-scheduler-auth.mjs';
import { createScreenplayJob, getScreenplayJob } from './_lib/drama-screenplay-jobs.mjs';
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

async function episodeStatus(episodeId) {
  if (!UUID.test(episodeId)) return json(400, { error: 'Provide a valid episode_id.' });
  const { url, key } = supabaseConfig();
  const [episodeResponse, jobsResponse] = await Promise.all([
    fetch(url + '/rest/v1/aam_drama_episodes?select=id,episode_number,title,status,production_status,media_path,approved_at,quality_check_passed_at,visual_reviewed_at&id=eq.' + encodeURIComponent(episodeId) + '&limit=1', {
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
  if (episode.status === 'ready' && episode.media_path) {
    if (isR2Path(episode.media_path)) {
      videoUrl = await signR2Get(episode.media_path, 3600);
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
    }
  }
  return json(200, {
    ok: true,
    episode: {
      id: episode.id,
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
      video_url_expires_in_seconds: videoUrl ? 3600 : null
    }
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

async function dispatch(jobId) {
  const base = String(process.env.URL || '').replace(/\/$/, '');
  const secret = getInternalSchedulerSecret();
  if (!base.startsWith('https://') || secret.length < 32) {
    throw new Error('The private Movie Studio background dispatcher is not configured.');
  }
  const response = await fetch(base + '/.netlify/functions/drama-screenplay-ai-background', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_id: jobId, internal_scheduler_secret: secret }),
    cache: 'no-store',
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok && response.status !== 202) {
    throw new Error('The Movie Studio background worker did not accept the screenplay job.');
  }
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (!authorized(event)) return json(401, { error: 'Valid ChatGPT Movie Studio API credentials are required.' });

  try {
    if (event.httpMethod === 'POST') {
      const raw = String(event.body || '');
      if (Buffer.byteLength(raw, 'utf8') > 220000) {
        return json(413, { error: 'The movie brief is too large to queue safely.' });
      }
      let body;
      try { body = JSON.parse(raw || '{}'); }
      catch { return json(400, { error: 'The request body must be valid JSON.' }); }
      const storyIdea = String(body.story_idea || '').trim();
      if (storyIdea.length < 5 || storyIdea.length > 12000) {
        return json(400, { error: 'Provide a movie brief between 5 and 12,000 characters.' });
      }
      const requestBody = {
        story_idea: storyIdea,
        production_profile: body.production_profile && typeof body.production_profile === 'object' && !Array.isArray(body.production_profile)
          ? body.production_profile : {},
        continuity_context: body.continuity_context && typeof body.continuity_context === 'object' && !Array.isArray(body.continuity_context)
          ? body.continuity_context : {},
        target_runtime_seconds: 600,
        target_scene_count: 111,
        source: 'chatgpt_movie_studio_bridge'
      };
      const job = await createScreenplayJob(requestBody);
      try {
        await dispatch(job.id);
      } catch (error) {
        console.error('ChatGPT Movie Studio dispatch failed:', error.message);
        return json(503, {
          ok: false,
          job_id: job.id,
          status: 'queued',
          retryable: true,
          error: 'The screenplay was saved, but the private background worker did not confirm acceptance. Check this job before retrying.'
        });
      }
      return json(202, {
        ok: true,
        job_id: job.id,
        status: 'queued',
        target_runtime_seconds: 600,
        target_scene_count: 111,
        message: 'Screenplay job accepted by the existing Movie Studio background worker. This does not start GPU rendering.'
      });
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
            logline: selectedProject.logline, project_data: selectedProject.project_data || {}
          },
          episodes: (Array.isArray(episodeData.episodes) ? episodeData.episodes : []).map(episode => ({
            id: episode.id, movie_project_id: episode.movie_project_id,
            episode_number: episode.episode_number, title: episode.title, synopsis: episode.synopsis,
            status: episode.status, production_status: episode.production_status,
            created_at: episode.created_at, updated_at: episode.updated_at
          }))
        });
      }
      if (query.episode_id) return await episodeStatus(String(query.episode_id));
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
