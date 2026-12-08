import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('./media-edit-orders.mjs',import.meta.url),'utf8');
const appSource=readFileSync(new URL('../../public/index.html',import.meta.url),'utf8');
const providerSource=readFileSync(new URL('./admin-ai-studio-provider-secrets.mjs',import.meta.url),'utf8');

test('paid photo and video orders use the encrypted Studio Genflo key first',()=>{
 assert.match(source,/aam_ai_studio_provider_secrets\?select=ciphertext,iv,auth_tag&provider=eq\.genflo/);
 assert.match(source,/createDecipheriv\('aes-256-gcm'/);
 assert.match(source,/AAM_STUDIO_SECRETS_ENCRYPTION_KEY/);
 assert.match(source,/process\.env\.GENFLO_API_KEY/);
});

test('only the existing paid editing services can start AI generation',()=>{
 assert.match(source,/\['AI Photo Editor','Adjust Clothes','Picture to Video Editing'\]/);
 assert.match(source,/rows\[0\]\.status!=='paid'/);
 assert.match(source,/row\.service==='AI Photo Editor'/);
 assert.match(source,/Keep these details unchanged:/);
 assert.match(source,/row\.service==='Adjust Clothes'/);
 assert.match(source,/row\.service==='Picture to Video Editing'/);
 assert.doesNotMatch(source,/Clothes Remover \+18|Kissing Image|Face Swap/);
});

test('generation is idempotent and uncertain submissions cannot be repeated automatically',()=>{
 assert.match(source,/if\(details\.genflo_task_id\)return \{existing:true/);
 assert.match(source,/\['submitting','unknown'\]\.includes/);
 assert.match(source,/Check its provider status before retrying to avoid a duplicate charge/);
});

test('Genflo generation and status refresh are linked to the AI Studio job registry',()=>{
 assert.match(source,/action==='genflo_create'/);
 assert.match(source,/action==='genflo_status'/);
 assert.match(source,/aam_ai_studio_jobs/);
 assert.match(source,/provider_job_id:String\(taskId\)/);
 assert.match(source,/output_media_url:details\.genflo_result_url/);
});



test('Photo Editor availability check is customer-safe and runs before payment',()=>{
 assert.match(source,/q\.action==='check_media_edit_availability'/);
 assert.match(source,/verifyGenfloKeyForGeneration/);
 assert.match(source,/response\.ok\|\|\(response\.status===404&&payload\.error\?\.code==='task_not_found'\)/);
 assert.match(source,/available:verified/);
});



test('admin provider settings accepts only the documented Genflo task-not-found response for a valid key',()=>{
 assert.match(providerSource,/response\.ok\|\|\(response\.status===404&&result\?\.error\?\.code==='task_not_found'\)/);
});

test('customer-facing photo and video forms check provider readiness before upload and payment',()=>{
 assert.match(appSource,/check_media_edit_availability/);
 assert.match(appSource,/AI editing is temporarily unavailable/);
});

test('customer order responses hide unapproved provider task IDs and output URLs',()=>{
 assert.match(source,/isAdmin=Boolean\(session\)/);
 assert.match(source,/if\(!isAdmin\)for\(const key of \['genflo_task_id','ai_studio_job_id','genflo_result_url'/);
 assert.match(source,/if\(isAdmin\)Object\.assign\(order/);
});

test('photo and video results are validated and stored in private media storage',()=>{
 assert.match(source,/'image\/jpeg':'jpg','image\/png':'png','image\/webp':'webp'/);
 assert.match(source,/isVideo!==mime\.startsWith\('video\/'\)/);
 assert.match(source,/media-edit-results\//);
 assert.match(source,/output_media_path:path/);
});

const customerUi=readFileSync(new URL('../../public/index.html',import.meta.url),'utf8');
test('Movie Studio screenplay generation uses background execution and polls its job status',()=>{
 const start=customerUi.indexOf('async function adminDramaRunScreenplayJob');
 const end=customerUi.indexOf('async function adminDramaGenerateFromIdea',start);
 assert.ok(start>=0&&end>start,'background screenplay client helper must exist');
 const flow=customerUi.slice(start,end);
 assert.match(flow,/drama-screenplay-ai-start/);
 assert.match(flow,/drama-screenplay-ai-background/);
 assert.match(flow,/drama-screenplay-ai-status/);
 assert.match(flow,/aamMovieStudioScreenplayJobId/);
 assert.match(flow,/aamMovieStudioScreenplayJobFingerprint/);
 assert.match(flow,/Another screenplay request is still processing/);
 assert.match(flow,/resume it with the same request/);
 assert.match(flow,/10\*60\*1000/);
});

test('AI Photo Editor preserves a pending request until private upload and payment handoff succeed',()=>{
 const start=customerUi.indexOf('async function startPendingAIPhotoEdit');
 const end=customerUi.indexOf('async function restoreSession',start);
 assert.ok(start>=0&&end>start,'Photo Editor handoff function must exist');
 const flow=customerUi.slice(start,end);
 assert.match(flow,/if\(price<100\).*return true/s);
 assert.match(flow,/check_media_edit_availability/);
 const availabilityStart=flow.indexOf('if(!availabilityResponse.ok||!availability.available)');
 const availabilityEnd=flow.indexOf('let photoPath',availabilityStart);
 assert.ok(availabilityStart>=0&&availabilityEnd>availabilityStart);
 assert.doesNotMatch(flow.slice(availabilityStart,availabilityEnd),/sessionStorage\.removeItem/,'Provider outages must not discard the customer request');
 assert.match(flow,/pending\.photo_path/);
 assert.match(flow,/delete pending\.photo_data/);
 const handoff=flow.indexOf('await bankFlow(order)');
 const cleared=flow.lastIndexOf("sessionStorage.removeItem('aamPendingAIPhotoEdit')");
 assert.ok(handoff>=0&&cleared>handoff,'Do not clear the request until the payment screen is opened');
});
