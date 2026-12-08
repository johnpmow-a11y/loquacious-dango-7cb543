import test from 'node:test';
import assert from 'node:assert/strict';
import {handler} from './drama-screenplay-ai-status.mjs';

const token='11111111-1111-4111-8111-111111111111';
const jobId='44444444-4444-4444-8444-444444444444';

test('screenplay status returns a completed screenplay without exposing the stored request payload',async()=>{
 const originalFetch=globalThis.fetch;
 const oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.supabase.co';
 process.env.SUPABASE_SERVICE_ROLE_KEY='test-service-role-key';
 const screenplay={episode_number:1,scenes:[{scene_number:1}]};
 globalThis.fetch=async(url)=>{
  const target=String(url);
  if(target.includes('/rest/v1/admin_sessions'))return new Response(JSON.stringify([{token}]),{status:200});
  if(target.includes('/rest/v1/aam_ai_studio_jobs'))return new Response(JSON.stringify([{
   id:jobId,studio_type:'movie',status:'completed',model:'gpt-6.2-astra',
   metadata:{kind:'screenplay',mode:'generation',request_body:{private_prompt:'do not return'},result:{ok:true,screenplay}}
  }]),{status:200});
  throw new Error('Unexpected fetch: '+target);
 };
 try{
  const response=await handler({httpMethod:'GET',queryStringParameters:{token,job_id:jobId}});
  const result=JSON.parse(response.body);
  assert.equal(response.statusCode,200);
  assert.equal(result.status,'completed');
  assert.deepEqual(result.screenplay,screenplay);
  assert.equal(JSON.stringify(result).includes('private_prompt'),false);
 }finally{
  globalThis.fetch=originalFetch;
  if(oldUrl===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=oldUrl;
  if(oldKey===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=oldKey;
 }
});

test('screenplay status marks a worker stopped beyond the background execution window as failed',async()=>{
 const originalFetch=globalThis.fetch;
 const oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.supabase.co';
 process.env.SUPABASE_SERVICE_ROLE_KEY='test-service-role-key';
 let patched=null;
 globalThis.fetch=async(url,options={})=>{
  const target=String(url);
  if(target.includes('/rest/v1/admin_sessions'))return new Response(JSON.stringify([{token}]),{status:200});
  if(target.includes('/rest/v1/aam_ai_studio_jobs')&&options.method==='PATCH'){patched=JSON.parse(options.body);return new Response(null,{status:204});}
  if(target.includes('/rest/v1/aam_ai_studio_jobs'))return new Response(JSON.stringify([{
   id:jobId,studio_type:'movie',status:'processing',started_at:new Date(Date.now()-17*60*1000).toISOString(),
   metadata:{kind:'screenplay',mode:'generation',request_body:{story_idea:'A stuck screenplay'}}
  }]),{status:200});
  throw new Error('Unexpected fetch: '+target);
 };
 try{
  const response=await handler({httpMethod:'GET',queryStringParameters:{token,job_id:jobId}});
  const result=JSON.parse(response.body);
  assert.equal(response.statusCode,200);
  assert.equal(result.status,'failed');
  assert.match(result.error,/background screenplay worker stopped/i);
  assert.equal(patched.status,'failed');
 }finally{
  globalThis.fetch=originalFetch;
  if(oldUrl===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=oldUrl;
  if(oldKey===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=oldKey;
 }
});
