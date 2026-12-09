const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'},body:JSON.stringify(body)});
function authHeaders(key){return key.startsWith('sb_secret_')?{apikey:key}:{apikey:key,Authorization:'Bearer '+key};}
async function db(path,options={}){const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!url||!key)throw Error('Supabase server credentials are not configured.');const r=await fetch(url+'/rest/v1/'+path,{...options,headers:{...authHeaders(key),'Content-Type':'application/json',...(options.headers||{})},cache:'no-store'});const data=await r.json().catch(()=>null);if(!r.ok)throw Error(data?.message||'Studio job database request failed.');return data;}
async function verifyAdmin(token){if(!/^[0-9a-f-]{36}$/i.test(token))return false;const rows=await db('admin_sessions?select=token&token=eq.'+encodeURIComponent(token)+'&expires_at=gt.'+encodeURIComponent(new Date().toISOString())+'&limit=1');return rows.length===1;}
export async function handler(event){try{
 if(event.httpMethod!=='GET')return json(405,{error:'Method not allowed.'});
 const token=String(event.queryStringParameters?.token||'');
 if(!await verifyAdmin(token))return json(401,{error:'Administrator session expired. Log in again.'});
 const status=String(event.queryStringParameters?.status||'');
 const type=String(event.queryStringParameters?.type||'');
 if(status&&!['queued','processing','completed','failed','cancelled'].includes(status))return json(400,{error:'Invalid job status filter.'});
 if(type&&!['movie','photo'].includes(type))return json(400,{error:'Invalid Studio type filter.'});
 let query='aam_ai_studio_jobs?select=id,customer_id,studio_type,status,prompt,provider,model,provider_job_id,input_media_path,output_media_path,output_media_url,error_message,metadata,created_at,started_at,completed_at,updated_at&order=created_at.desc&limit=100';
 if(status)query+='&status=eq.'+encodeURIComponent(status);
 if(type)query+='&studio_type=eq.'+encodeURIComponent(type);
 const registryJobs=await db(query);
 const dramaJobs=type==='photo'?[]:await db('aam_drama_generation_jobs?select=id,episode_id,scene_number,scene_label,status,prompt,output_media_path,last_error,worker_id,attempt_count,max_attempts,lip_sync_status,created_at,started_at,finished_at,updated_at&order=created_at.desc&limit=100');
 const episodeIds=[...new Set(dramaJobs.map(x=>x.episode_id).filter(Boolean))];
 const episodes=episodeIds.length?await db('aam_drama_episodes?select=id,episode_number,title&id=in.('+episodeIds.map(encodeURIComponent).join(',')+')'):[];
 const episodeMap=Object.fromEntries(episodes.map(x=>[x.id,x]));
 const mappedDramaJobs=dramaJobs.map(job=>{
  const episode=episodeMap[job.episode_id]||{};
  const status=job.status==='ready'?'completed':job.status==='running'?'processing':job.status;
  return {
   id:job.id,customer_id:null,customer_name:'Episode '+String(episode.episode_number||'?').padStart(3,'0')+' · '+String(episode.title||'Movie project')+' · Scene '+String(job.scene_number||'?').padStart(3,'0'),
   studio_type:'movie',status,prompt:job.prompt||'',provider:'All Ads Manager GPU worker',model:'ComfyUI video workflow',
   provider_job_id:job.worker_id||null,input_media_path:null,output_media_path:job.output_media_path||null,output_media_url:null,
   error_message:job.last_error||null,metadata:{episode_id:job.episode_id,scene_number:job.scene_number,scene_label:job.scene_label,lip_sync_status:job.lip_sync_status,attempt_count:job.attempt_count,max_attempts:job.max_attempts,worker_id:job.worker_id},
   created_at:job.created_at,started_at:job.started_at,completed_at:job.finished_at,updated_at:job.updated_at
  };
 }).filter(job=>(!status||job.status===status));
 const ids=[...new Set(registryJobs.map(x=>x.customer_id).filter(Boolean))];
 const customers=ids.length?await db('customers?select=id,name&id=in.('+ids.map(encodeURIComponent).join(',')+')'):[];
 const names=Object.fromEntries(customers.map(x=>[x.id,x.name||'Customer']));

 const providerRows=await db('aam_ai_studio_provider_secrets?select=provider,key_last_four,updated_at');
 let legacyGenflo=null;try{const legacy=await db('aam_provider_api_keys?select=api_key,updated_at&provider=eq.genflo&limit=1');legacyGenflo=legacy[0]||null;}catch{}
 const genfloRow=providerRows.find(x=>x.provider==='genflo'),falRow=providerRows.find(x=>x.provider==='fal'),openaiRow=providerRows.find(x=>x.provider==='openai');
 const genfloEnv=String(process.env.GENFLO_API_KEY||'').trim(),openaiEnv=String(process.env.OPENAI_API_KEY||'').trim();
 const genfloConfigured=!!(genfloRow||legacyGenflo?.api_key||genfloEnv);
 const falConfigured=!!falRow;
 const openaiConfigured=!!(openaiRow||openaiEnv);
 const safeRegistryJobs=registryJobs.map(job=>{const metadata=job.metadata&&typeof job.metadata==='object'?job.metadata:{};const {request_body,result,...safeMetadata}=metadata;return {...job,metadata:safeMetadata};});
 const safeJobs=[...safeRegistryJobs.map(x=>({...x,customer_name:x.customer_id?(names[x.customer_id]||'Deleted customer'):(x.metadata?.kind==='screenplay'?'Admin screenplay':'Admin job')})),...mappedDramaJobs]
  .sort((a,b)=>Date.parse(b.created_at||0)-Date.parse(a.created_at||0)).slice(0,100);
 return json(200,{ok:true,jobs:safeJobs,limit:100,registry_ready:true,movie_scene_queue_included:true,generation_pipeline_connected:Boolean(openaiConfigured&&genfloConfigured),movie_generation_pipeline_integrated:true,movie_screenplay_provider_configured:openaiConfigured,photo_generation_pipeline_integrated:true,photo_generation_provider_configured:genfloConfigured,photo_generation_provider:'genflo',provider_status:{genflo:{configured:genfloConfigured,key_last_four:genfloRow?.key_last_four||(legacyGenflo?.api_key?String(legacyGenflo.api_key).slice(-4):genfloEnv.slice(-4)||null),updated_at:genfloRow?.updated_at||legacyGenflo?.updated_at||null},fal:{configured:falConfigured,key_last_four:falRow?.key_last_four||null,updated_at:falRow?.updated_at||null},openai:{configured:openaiConfigured,key_last_four:openaiRow?.key_last_four||openaiEnv.slice(-4)||null,updated_at:openaiRow?.updated_at||null}}});
 }catch(error){console.error('AI Studio admin jobs:',error.message);return json(500,{error:error.message||'Could not load AI Studio jobs.'});}}
