import test from 'node:test';
import assert from 'node:assert/strict';
import {handler,config} from './drama-screenplay-ai-background.mjs';

const token='11111111-1111-4111-8111-111111111111';
const jobId='44444444-4444-4444-8444-444444444444';

test('screenplay worker is a Netlify background function and does not double-run a claimed job',async()=>{
 assert.equal(config.background,true);
 const originalFetch=globalThis.fetch;
 const oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.supabase.co';
 process.env.SUPABASE_SERVICE_ROLE_KEY='test-service-role-key';
 const calls=[];
 globalThis.fetch=async(url,options={})=>{
  const target=String(url);calls.push({target,method:options.method||'GET'});
  if(target.includes('/rest/v1/admin_sessions'))return new Response(JSON.stringify([{token}]),{status:200});
  if(target.includes('/rest/v1/aam_ai_studio_jobs')&&(options.method||'GET')==='GET')return new Response(JSON.stringify([{
   id:jobId,studio_type:'movie',status:'processing',metadata:{kind:'screenplay',request_body:{story_idea:'already running'}}
  }]),{status:200});
  if(target.includes('/rest/v1/aam_ai_studio_jobs')&&options.method==='PATCH')return new Response(JSON.stringify([]),{status:200});
  throw new Error('Unexpected fetch: '+target);
 };
 try{
  const response=await handler({httpMethod:'POST',body:JSON.stringify({token,job_id:jobId})});
  const result=JSON.parse(response.body);
  assert.equal(response.statusCode,200);
  assert.equal(result.already_claimed,true);
  assert.equal(calls.some(call=>call.target==='https://api.openai.com/v1/responses'),false);
 }finally{
  globalThis.fetch=originalFetch;
  if(oldUrl===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=oldUrl;
  if(oldKey===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=oldKey;
 }
});


test('background screenplay worker rejects public requests without admin or private scheduler authentication', async () => {
 const originalFetch=globalThis.fetch;
 const originalSecret=process.env.DRAMA_SCHEDULER_SECRET;
 process.env.DRAMA_SCHEDULER_SECRET='a-private-test-secret-that-is-long-enough';
 globalThis.fetch=async()=>{throw new Error('Unauthenticated request must not reach the database.');};
 try{
  const missing=await handler({httpMethod:'POST',body:JSON.stringify({job_id:jobId})});
  assert.equal(missing.statusCode,401);
  const incorrect=await handler({httpMethod:'POST',body:JSON.stringify({
   job_id:jobId,internal_scheduler_secret:'incorrect-private-secret'
  })});
  assert.equal(incorrect.statusCode,401);
 }finally{
  globalThis.fetch=originalFetch;
  if(originalSecret===undefined)delete process.env.DRAMA_SCHEDULER_SECRET;
  else process.env.DRAMA_SCHEDULER_SECRET=originalSecret;
 }
});


test('internal scheduler authentication derives a private token from the existing server-only Supabase key', async () => {
 const {getInternalSchedulerSecret,isInternalSchedulerSecret}=await import('./_lib/drama-scheduler-auth.mjs');
 const oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 const oldSecret=process.env.DRAMA_SCHEDULER_SECRET;
 process.env.SUPABASE_SERVICE_ROLE_KEY='existing-server-only-service-role-key-for-test';
 delete process.env.DRAMA_SCHEDULER_SECRET;
 try{
  const derived=getInternalSchedulerSecret();
  assert.equal(derived.length,64);
  assert.equal(isInternalSchedulerSecret(derived),true);
  assert.equal(isInternalSchedulerSecret(derived+'x'),false);
 }finally{
  if(oldKey===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=oldKey;
  if(oldSecret===undefined)delete process.env.DRAMA_SCHEDULER_SECRET;else process.env.DRAMA_SCHEDULER_SECRET=oldSecret;
 }
});
