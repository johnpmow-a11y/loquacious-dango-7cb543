import { createHmac, timingSafeEqual } from 'node:crypto';

export function getInternalSchedulerSecret() {
  const configured = String(process.env.DRAMA_SCHEDULER_SECRET || '');
  if (configured.length >= 32) return configured;
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (serviceKey.length < 32) return '';
  return createHmac('sha256', serviceKey)
    .update('all-ads-manager/movie-studio/scheduled-screenplay/v1')
    .digest('hex');
}

export function isInternalSchedulerSecret(candidate) {
  const expected = getInternalSchedulerSecret();
  const supplied = String(candidate || '');
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length < 32 || suppliedBytes.length !== expectedBytes.length) return false;
  return timingSafeEqual(suppliedBytes, expectedBytes);
}
