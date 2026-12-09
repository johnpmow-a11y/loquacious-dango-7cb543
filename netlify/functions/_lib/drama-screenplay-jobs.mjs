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

export async function createImportedScreenplayJob(requestBody){
 const prompt=String(requestBody?.story_idea||'').trim();
 const projectId=String(requestBody?.project_id||'');
 const episodeId=String(requestBody?.episode_id||'');
 const screenplay=requestBody?.screenplay;
 if(prompt.length<5||prompt.length>12000)throw new Error('Enter a story brief between 5 and 12,000 characters.');
 if(!UUID.test(projectId)||!UUID.test(episodeId))throw new Error('Choose a valid Movie Studio project and episode.');
 if(!screenplay||typeof screenplay!=='object'||Array.isArray(screenplay))throw new Error('Provide the complete screenplay object written in this ChatGPT conversation.');
 const encoded=JSON.stringify(screenplay);
 if(Buffer.byteLength(encoded,'utf8')>700000)throw new Error('The screenplay is too large to save in one request. Split it into smaller sections.');
 const scenes=screenplay.scenes;
 const ordered=Array.isArray(scenes)?[...scenes].sort((a,b)=>Number(a?.scene_number)-Number(b?.scene_number)):[];
 if(ordered.length!==111||ordered.some((scene,index)=>Number(scene?.scene_number)!==index+1)||
    ordered.some(scene=>!Number.isFinite(Number(scene?.duration_seconds))||Number(scene.duration_seconds)<1||Number(scene.duration_seconds)>30)||
    Math.abs(ordered.reduce((sum,scene)=>sum+Number(scene.duration_seconds),0)-600)>0.05){
  throw new Error('The screenplay must contain 111 consecutive scenes totalling exactly 600 seconds, with each scene between 1 and 30 seconds.');
 }
 const characters=screenplay.character_bible?.characters;
 const bible=screenplay.production_bible;
 const requiredBible=['setting_country','setting_region_or_city','time_period','cultural_grounding','language_and_register','visual_rules','avoid_stereotypes_notes'];
 if(!characters||typeof characters!=='object'||Array.isArray(characters)||!bible||requiredBible.some(key=>!String(bible[key]||'').trim())){
  throw new Error('The screenplay must include a character bible and complete production bible.');
 }
 const now=new Date().toISOString();
 const rows=await db('aam_ai_studio_jobs',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({
  studio_type:'movie',status:'completed',provider:'chatgpt_conversation',model:'chatgpt',
  prompt,started_at:now,completed_at:now,updated_at:now,
  metadata:{
   kind:'screenplay',mode:'chatgpt_conversation_import',
   request_body:{story_idea:prompt,project_id:projectId,episode_id:episodeId,source:'chatgpt_conversation'},
   result:{ok:true,screenplay,validation:{scene_count:111,target_runtime_seconds:600,source:'chatgpt_conversation'}}
  }
 })});
 const job=Array.isArray(rows)?rows[0]:null;
 if(!job?.id)throw new Error('The ChatGPT-written screenplay could not be saved to the Movie Studio registry.');
 return job;
}
