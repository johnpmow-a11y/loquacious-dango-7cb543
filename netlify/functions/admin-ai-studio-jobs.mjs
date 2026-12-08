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
 const jobs=await db(query);
 const ids=[...new Set(jobs.map(x=>x.customer_id).filter(Boolean))];
 const customers=ids.length?await db('customers?select=id,name&id=in.('+ids.map(encodeURIComponent).join(',')+')'):[];
 const names=Object.fromEntries(customers.map(x=>[x.id,x.name||'Customer']));
 return json(200,{ok:true,jobs:jobs.map(x=>({...x,customer_name:names[x.customer_id]||'Deleted customer'})),limit:100,registry_ready:true,generation_pipeline_connected:false});
 }catch(error){console.error('AI Studio admin jobs:',error.message);return json(500,{error:error.message||'Could not load AI Studio jobs.'});}}
