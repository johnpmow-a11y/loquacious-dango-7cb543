const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
});

function supabaseConfig() {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (!url || !key) throw new Error('Movie Studio scheduler database configuration is missing.');
  return { url, key };
}

async function db(path, options = {}) {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.message || data?.details || `Movie Studio scheduler database error (${response.status}).`);
    error.status = response.status;
    error.code = data?.code || null;
    throw error;
  }
  return data;
}

function utcDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? parsed : null;
}

function normalizePlan(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const first = utcDate(raw.first_release_day);
  const initial = Number(raw.initial_batch_size ?? 3);
  const daily = Number(raw.daily_batch_size ?? 1);
  const final = raw.final_episode == null || raw.final_episode === '' ? null : Number(raw.final_episode);
  if (!first || !Number.isInteger(initial) || initial < 1 || initial > 100 || !Number.isInteger(daily) || daily < 1 || daily > 30 ||
      (final !== null && (!Number.isInteger(final) || final < initial || final > 10000))) return null;
  return { first_release_day: first.toISOString().slice(0, 10), initial_batch_size: initial, daily_batch_size: daily, final_episode: final };
}

export function scheduledDueCount(plan, today) {
  const first = utcDate(plan.first_release_day);
  const current = utcDate(today);
  if (!first || !current || current < first) return 0;
  const elapsed = Math.floor((current.getTime() - first.getTime()) / 86400000);
  const count = plan.initial_batch_size + elapsed * plan.daily_batch_size;
  return Math.min(count, plan.final_episode ?? 10000, 10000);
}

export function episodeReleaseAt(plan, episodeNumber) {
  const first = utcDate(plan.first_release_day);
  if (!first || !Number.isInteger(episodeNumber) || episodeNumber < 1) throw new Error('Invalid Movie Studio release plan or episode number.');
  const offset = episodeNumber <= plan.initial_batch_size
    ? 0
    : Math.floor((episodeNumber - plan.initial_batch_size - 1) / plan.daily_batch_size) + 1;
  return new Date(first.getTime() + offset * 86400000).toISOString();
}

export async function handler(event = {}) {
  // Netlify invokes this function from its scheduler. Reject HTTP requests so
  // the public function URL cannot be used to create drafts on demand.
  if (event.httpMethod) return json(405, { error: 'Method not allowed.' });
  try {
    const today = new Date().toISOString().slice(0, 10);
    const projects = await db('aam_movie_studio_projects?select=id,title,logline,project_data&order=created_at.asc');
    const report = { date: today, projects_checked: projects.length, drafts_created: 0, skipped: [], errors: [] };

    for (const project of projects) {
      const plan = normalizePlan(project.project_data?.release_plan);
      if (!plan) {
        report.skipped.push({ project_id: project.id, reason: 'No valid saved release plan.' });
        continue;
      }
      const dueCount = scheduledDueCount(plan, today);
      if (!dueCount) {
        report.skipped.push({ project_id: project.id, reason: 'The first release day has not arrived.' });
        continue;
      }

      try {
        const existing = await db(`aam_drama_episodes?select=episode_number&movie_project_id=eq.${encodeURIComponent(project.id)}&order=episode_number.asc`);
        const existingNumbers = new Set(existing.map(row => Number(row.episode_number)).filter(number => Number.isInteger(number) && number > 0));
        let createdForProject = 0;
        // Fill the earliest missing due episode, rather than relying on MAX().
        // This repairs gaps left by interrupted or manually removed drafts.
        // Bounded catch-up prevents an old plan from flooding the episode table.
        const runLimit = Math.min(Math.max(plan.initial_batch_size, plan.daily_batch_size), 3);
        while (createdForProject < runLimit) {
          let nextNumber = 1;
          while (nextNumber <= dueCount && existingNumbers.has(nextNumber)) nextNumber++;
          if (nextNumber > dueCount) break;
          const padded = String(nextNumber).padStart(3, '0');
          const title = nextNumber === 1
            ? String(project.title || 'Untitled Movie').slice(0, 160)
            : `${String(project.title || 'Untitled Movie').slice(0, 145)} — Episode ${padded}`;
          const synopsis = String(project.logline || '').slice(0, 3000);
          try {
            await db('aam_drama_episodes', {
              method: 'POST',
              headers: { Prefer: 'return=representation' },
              body: JSON.stringify([{
                movie_project_id: project.id,
                episode_number: nextNumber,
                title,
                synopsis,
                release_at: episodeReleaseAt(plan, nextNumber),
                status: 'draft',
                production_status: 'queued'
              }])
            });
            existingNumbers.add(nextNumber);
            report.drafts_created++;
            createdForProject++;
          } catch (insertError) {
            // The admin dashboard or another scheduler invocation may have
            // inserted this episode after our initial read. Re-read the
            // authoritative set and continue only when the unique row exists.
            if (insertError.code !== '23505' && insertError.status !== 409) throw insertError;
            const refreshed = await db(`aam_drama_episodes?select=episode_number&movie_project_id=eq.${encodeURIComponent(project.id)}&order=episode_number.asc`);
            for (const row of refreshed) {
              const number = Number(row.episode_number);
              if (Number.isInteger(number) && number > 0) existingNumbers.add(number);
            }
            if (!existingNumbers.has(nextNumber)) throw insertError;
          }
        }
        let firstMissing = 1;
        while (firstMissing <= dueCount && existingNumbers.has(firstMissing)) firstMissing++;
        if (firstMissing <= dueCount) {
          report.skipped.push({ project_id: project.id, reason: `Catch-up is bounded; episodes through ${dueCount} remain due for a later run.` });
        }
      } catch (error) {
        // A uniqueness conflict can occur if an admin creates the same episode
        // concurrently. Report it and continue; never create a duplicate.
        report.errors.push({ project_id: project.id, error: error.message });
      }
    }
    return json(200, { ok: true, ...report });
  } catch (error) {
    console.error('Movie Studio daily release scheduler:', error.message);
    return json(500, { error: error.message || 'Movie Studio release scheduling failed.' });
  }
}

export const config = { schedule: '15 2 * * *' };
