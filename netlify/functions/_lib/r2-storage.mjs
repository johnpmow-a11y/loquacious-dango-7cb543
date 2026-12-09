import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const account = String(process.env.R2_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const bucket = String(process.env.R2_BUCKET_NAME || '').trim();
const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim();
const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim();
const endpoint = String(process.env.R2_ENDPOINT || (account ? `https://${account}.r2.cloudflarestorage.com` : '')).replace(/\/$/, '');
let endpointIsValid = false;
try {
  const parsed = new URL(endpoint);
  endpointIsValid = parsed.protocol === 'https:' && parsed.hostname === `${account}.r2.cloudflarestorage.com` &&
    !parsed.username && !parsed.password && parsed.pathname === '/' && !parsed.search && !parsed.hash;
} catch {}
const configured = Boolean(/^[a-f0-9]{32}$/i.test(account) && bucket && accessKeyId && secretAccessKey && endpointIsValid);

let client;
function s3() {
  if (!configured) throw new Error('Cloudflare R2 is not configured. Add the R2 server-side settings before using R2 media.');
  if (!client) client = new S3Client({
    region: 'auto',
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true
  });
  return client;
}
export function r2Configured() { return configured; }
export function r2Bucket() { return bucket; }
export function isR2Path(value) { return typeof value === 'string' && value.startsWith('r2://'); }
export function encodeR2Path(key) { return `r2://${bucket}/${String(key).replace(/^\/+/, '')}`; }
export function decodeR2Path(uri) {
  if (!isR2Path(uri)) throw new Error('Not an R2 media reference.');
  const rest = uri.slice(5), slash = rest.indexOf('/');
  if (slash < 1) throw new Error('Malformed R2 media reference.');
  const uriBucket = rest.slice(0, slash), key = rest.slice(slash + 1);
  if (uriBucket !== bucket || !key || key.split('/').some(part => part === '..')) throw new Error('Invalid R2 media reference.');
  return { Bucket: bucket, Key: key };
}
export async function signR2Get(uri, expiresIn = 3600, downloadFilename = '') {
  const filename = String(downloadFilename || '').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 120);
  return getSignedUrl(s3(), new GetObjectCommand({
    ...decodeR2Path(uri),
    ...(filename ? { ResponseContentDisposition: 'attachment; filename="' + filename + '"' } : {})
  }), { expiresIn });
}
export async function signR2Put(key, contentType, expiresIn = 900) {
  return getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }), { expiresIn });
}
export async function putR2Object(key, body, contentType = 'application/octet-stream', contentLength) {
  await s3().send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, ...(contentLength ? { ContentLength: contentLength } : {}) }));
  return encodeR2Path(key);
}
export async function getR2Object(uri) {
  return s3().send(new GetObjectCommand(decodeR2Path(uri)));
}
export async function deleteR2Object(uri) {
  await s3().send(new DeleteObjectCommand(decodeR2Path(uri)));
}

export async function listR2Objects({ prefix = 'admin/', maxItems = 250 } = {}) {
  const limit = Math.max(1, Math.min(1000, Number(maxItems) || 250));
  let ContinuationToken, totalBytes = 0, objectCount = 0;
  const objects = [];
  do {
    const page = await s3().send(new ListObjectsV2Command({
      Bucket: bucket, Prefix: prefix, ContinuationToken, MaxKeys: 1000
    }));
    for (const item of page.Contents || []) {
      objectCount += 1;
      totalBytes += Number(item.Size || 0);
      if (objects.length < limit) objects.push({
        key: item.Key, size: Number(item.Size || 0),
        last_modified: item.LastModified ? item.LastModified.toISOString() : null
      });
    }
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return { bucket, prefix, object_count: objectCount, total_bytes: totalBytes, objects, objects_truncated: objectCount > objects.length };
}
