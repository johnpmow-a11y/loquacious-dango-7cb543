import test from 'node:test';
import assert from 'node:assert/strict';
import {handler} from './drama-screenplay-ai-start.mjs';

const token='11111111-1111-4111-8111-111111111111';
const jobId='44444444-4444-4444-8444-444444444444';

test('screenplay start registers a private job payload without persisting the admin token',async()=>{
 const originalFetch=globalThis.fetch;
 const oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.supabase.co';
 process.env.SUPABASE_SERVICE_ROLE_KEY='test-service-role-key';
 let inserted=null;
 globalThis.fetch=async(url,options={})=>{
  const target=String(url);
  if(target.includes('/rest/v1/admin_sessions'))return new Response(JSON.stringify([{token}]),{status:200});
  if(target.includes('/rest/v1/aam_ai_studio_jobs')&&options.method==='POST'){
   inserted=JSON.parse(options.body);
   return new Response(JSON.stringify([{id:jobId,status:'queued',model:'gpt-6.2-astra'}]),{status:201});
  }
  throw new Error('Unexpected fetch: '+target);
 };
 try{
  const response=await handler({httpMethod:'POST',body:JSON.stringify({token,story_idea:'A family comedy in Lagos.',production_profile:{country:'Nigeria',language:'English'}})});
  const result=JSON.parse(response.body);
  assert.equal(response.statusCode,200);
  assert.equal(result.job_id,jobId);
  assert.equal(inserted.studio_type,'movie');
  assert.equal(inserted.provider,'openai');
  assert.equal(inserted.status,'queued');
  assert.equal(inserted.metadata.kind,'screenplay');
  assert.equal(inserted.metadata.request_body.story_idea,'A family comedy in Lagos.');
  assert.equal('token' in inserted.metadata.request_body,false);
  assert.equal(JSON.stringify(inserted).includes(token),false);
 }finally{
  globalThis.fetch=originalFetch;
  if(oldUrl===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=oldUrl;
  if(oldKey===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=oldKey;
 }
});
