const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers=(key,extra={})=>({apikey:key,...(key.startsWith('sb_secret_')?{}:{Authorization:'Bearer '+key}),...extra});
function config(){
 const url=String(process.env.SUPABASE_URL||'').replace(/\/$/,'');
 const key=String(process.env.SUPABASE_SERVICE_ROLE_KEY||'');
 if(!url||!key)throw new Error('Movie Studio job storage is not configured.');
 return {url,key};
}
async function db(path,options={}){
 const {url,key}=config();
 const response=await fetch(url+'/rest/v1/'+path,{...options,headers:headers(key,{'Content-Type':'application/json',...(options.headers||{})}),cache:'no-store',signal:options.signal||AbortSignal.timeout(12000)});
 const data=await response.json().catch(()=>null);
 if(!response.ok)throw new Error(data?.message||'Movie Studio job storage request failed.');
 return data;
}
export async function requireScreenplayAdmin(token){
 if(!UUID.test(String(token||'')))return false;
 const {url,key}=config();
 const response=await fetch(url+'/rest/v1/admin_sessions?select=token&token=eq.'+encodeURIComponent(token)+'&expires_at=gt.'+encodeURIComponent(new Date().toISOString())+'&limit=1',{headers:headers(key),cache:'no-store',signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw new Error('Could not verify administrator session.');
 const rows=await response.json();
 return Array.isArray(rows)&&rows.length===1;
}
export async function createScreenplayJob(requestBody){
 const prompt=String(requestBody?.story_idea||'').trim();
 if(prompt.length<5||prompt.length>12000)throw new Error('Enter at least five characters describing the video you want (maximum 12,000).');
 const model=String(process.env.DRAMA_SCREENPLAY_MODEL||'gpt-6.2-astra').trim();
 const rows=await db('aam_ai_studio_jobs',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({
  studio_type:'movie',status:'queued',provider:'openai',model,prompt,
  metadata:{kind:'screenplay',mode:requestBody.base_screenplay?'revision':'generation',request_body:requestBody}
 })});
 const job=Array.isArray(rows)?rows[0]:null;
 if(!job?.id)throw new Error('The screenplay job could not be registered.');
 return job;
}
export async function getScreenplayJob(jobId){
 if(!UUID.test(String(jobId||'')))return null;
 const rows=await db('aam_ai_studio_jobs?select=id,studio_type,status,provider,model,prompt,error_message,created_at,updated_at,started_at,completed_at,metadata&id=eq.'+encodeURIComponent(jobId)+'&limit=1');
 const job=Array.isArray(rows)?rows[0]:null;
 return job&&job.studio_type==='movie'&&job.metadata?.kind==='screenplay'?job:null;
}
export async function claimScreenplayJob(jobId){
 const rows=await db('aam_ai_studio_jobs?id=eq.'+encodeURIComponent(jobId)+'&studio_type=eq.movie&status=eq.queued',{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({status:'processing',started_at:new Date().toISOString(),error_message:null})});
 return Array.isArray(rows)&&rows.length===1;
}
export async function updateScreenplayJob(jobId,values){
 await db('aam_ai_studio_jobs?id=eq.'+encodeURIComponent(jobId)+'&studio_type=eq.movie',{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(values)});
}
