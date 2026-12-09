import { timingSafeEqual } from 'node:crypto';
import { getInternalSchedulerSecret } from './_lib/drama-scheduler-auth.mjs';
import { createScreenplayJob, getScreenplayJob } from './_lib/drama-screenplay-jobs.mjs';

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
      const jobId = String(event.queryStringParameters?.job_id || '');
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
