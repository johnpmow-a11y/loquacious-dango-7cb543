import {sendPush} from './_push.mjs';
import nodemailer from 'nodemailer';
import {createDecipheriv,randomUUID} from 'node:crypto';
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
function headers(key,extra={}){return {apikey:key,...(key.startsWith('sb_secret_')?{}:{Authorization:`Bearer ${key}`}),...extra};}
async function db(path,options={}){const u=process.env.SUPABASE_URL,k=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!u||!k)throw new Error('Database is not configured.');const r=await fetch(`${u}/rest/v1/${path}`,{...options,headers:headers(k,{'Content-Type':'application/json',...(options.headers||{})})});const d=await r.json().catch(()=>[]);if(!r.ok)throw new Error(d.message||'Database request failed.');return d;}
async function ensurePrivateBucket(){const u=process.env.SUPABASE_URL,k=process.env.SUPABASE_SERVICE_ROLE_KEY;const check=await fetch(`${u}/storage/v1/bucket/ads-manager-private`,{headers:headers(k)});if(check.ok){const bucket=await check.json();if(bucket.public)throw new Error('The editing media bucket must be private.');return;}const detail=await check.text().catch(()=> '');let parsed={};try{parsed=JSON.parse(detail)}catch{}const missing=check.status===404||Number(parsed.statusCode)===404||parsed.code==='NoSuchBucket'||/bucket not found|nosuchbucket/i.test(detail);if(!missing)throw new Error(`Could not inspect private media storage (HTTP ${check.status}). ${String(parsed.message||detail).slice(0,180)}`);const create=await fetch(`${u}/storage/v1/bucket`,{method:'POST',headers:headers(k,{'Content-Type':'application/json'}),body:JSON.stringify({id:'ads-manager-private',name:'ads-manager-private',public:false,file_size_limit:524288000,allowed_mime_types:['video/mp4','video/quicktime','video/webm','image/jpeg','image/png','image/webp']})});if(!create.ok&&create.status!==409){const why=await create.text().catch(()=> '');throw new Error(`Could not create private media storage (HTTP ${create.status}). ${why.slice(0,180)}`);}}
async function signedMedia(path,mode='read',expiresIn=3600){if(!path||(!String(path).startsWith('media-edit-orders/')&&!String(path).startsWith('media-edit-results/'))||String(path).includes('..'))return null;const u=process.env.SUPABASE_URL,k=process.env.SUPABASE_SERVICE_ROLE_KEY,encoded=String(path).split('/').map(encodeURIComponent).join('/'),upload=mode==='upload';if(upload)await ensurePrivateBucket();const endpoint=upload?'upload/sign':'sign';const r=await fetch(`${u}/storage/v1/object/${endpoint}/ads-manager-private/${encoded}`,{method:'POST',headers:headers(k,{'Content-Type':'application/json'}),body:JSON.stringify(upload?{}:{expiresIn:Math.min(86400,Math.max(300,Number(expiresIn)||3600))})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.message||'Could not create secure media link.');if(upload)return d;const raw=String(d.signedURL||d.signedUrl||'');return /^https?:\/\//i.test(raw)?raw:raw.startsWith('/storage/v1/')?u+raw:u+'/storage/v1'+(raw.startsWith('/')?raw:'/'+raw);}
async function getSession(token,admin=false){if(!/^[0-9a-f-]{36}$/i.test(token))return null;const table=admin?'admin_sessions':'customer_sessions';const rows=await db(`${table}?select=${admin?'token':'customer_id'}&token=eq.${encodeURIComponent(token)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`);return rows[0]||null;}
function detailsOf(v){try{return typeof v==='string'?JSON.parse(v):v||{}}catch{return {}}}
async function paidOrder(reference){if(!/^adssvc[0-9a-z-]+$/i.test(reference))return null;const rows=await db(`service_payments?select=details,service,status,customer_id&reference=eq.${encodeURIComponent(reference)}&limit=1`);if(!rows.length||!['AI Photo Editor','Adjust Clothes','Picture to Video Editing'].includes(rows[0].service)||rows[0].status!=='paid')return null;return rows[0];}
async function notify(customerId,completed){try{await sendPush({role:'customer',customerId,title:completed?'Your editing order is complete':'Your editing order is being processed',body:completed?'Your finished editing result is ready. Open All Ads Manager History to view it.':'Your editing order is now being processed.',url:'/'});}catch(e){console.warn('Editing-order status push failed:',e.message);}try{const rows=await db(`customer_contact_emails?select=email&customer_id=eq.${encodeURIComponent(customerId)}&limit=1`),to=rows[0]?.email,user=process.env.GMAIL_USER,password=process.env.GMAIL_APP_PASSWORD;if(to&&user&&password){const transporter=nodemailer.createTransport({service:'gmail',auth:{user,pass:String(password).replace(/\s+/g,'')},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:12000});await transporter.sendMail({from:{name:'All Ads Manager',address:user},to,subject:completed?'ALL ADS MANAGER — Your Edited Result is Ready':'ALL ADS MANAGER — Editing Order Update',text:`Hello,\n\n${completed?'Your edited result is ready.':'Your editing order is now being processed.'}\n\nPlease open All Ads Manager History to view the latest status and result.\n\nALL ADS MANAGER`});}}catch(e){console.warn('Editing-order status email failed:',e.message);}}

function studioEncryptionKey(){
 const value=String(process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY||'');
 if(!/^[a-f0-9]{64}$/i.test(value))throw new Error('The saved Genflo key is encrypted but its server decryption setting is unavailable.');
 return Buffer.from(value,'hex');
}
function decryptStudioSecret(row){
 const decipher=createDecipheriv('aes-256-gcm',studioEncryptionKey(),Buffer.from(row.iv,'base64'));
 decipher.setAuthTag(Buffer.from(row.auth_tag,'base64'));
 return Buffer.concat([decipher.update(Buffer.from(row.ciphertext,'base64')),decipher.final()]).toString('utf8');
}
async function verifyGenfloKeyForGeneration(key){
 try{
  const response=await fetch('https://api.genflo.io/api/saas?task_id=0',{headers:{'x-apikey':key},signal:AbortSignal.timeout(10000)});
  const payload=await response.json().catch(()=>({}));
  return response.ok||(response.status===404&&payload.error?.code==='task_not_found');
 }catch{return false;}
}
async function genfloKey(){
 let encrypted=null;
 try{const rows=await db('aam_ai_studio_provider_secrets?select=ciphertext,iv,auth_tag&provider=eq.genflo&limit=1');encrypted=rows[0]||null;}catch{}
 if(encrypted)return decryptStudioSecret(encrypted);
 let legacy=null;
 try{const rows=await db('aam_provider_api_keys?select=api_key&provider=eq.genflo&limit=1');legacy=rows[0]?.api_key||null;}catch{}
 const key=String(legacy||process.env.GENFLO_API_KEY||'').trim();
 if(!key)throw new Error('Genflo is not configured. Save and verify the Genflo key in Admin Dashboard → AI Studio Provider Keys.');
 return key;
}
function genfloPlan(row,details,imageUrls){
 const instruction=String(details.edit_instruction||'').trim();
 if(row.service==='AI Photo Editor'){
  if(imageUrls.length!==1)throw new Error('AI Photo Editor requires one source photo.');
  const preserve=String(details.preserve||'').trim();
  const safety='Apply only the requested non-explicit photo edits. Keep the subject fully clothed. Preserve the person identity, face, skin tone, hairstyle, body proportions and all details the customer says must remain unchanged. Do not create nudity, sexual content or deceptive impersonation.';
  const prompt=[instruction,preserve?'Keep these details unchanged: '+preserve:'',safety].filter(Boolean).join(' ');
  return {model:'qwen-0925-image',input:{prompt,negative_prompt:'nudity, explicit sexual content, identity distortion, face distortion, body distortion, extra limbs, transparent clothing, blur, artifacts, unwanted text',enhance_prompt:true,images:imageUrls,resolution:'2K'}};
 }
 if(row.service==='Adjust Clothes'){
  if(imageUrls.length!==1||!(details.safe_outfit_change_only===true||String(details.edit_instruction||'').trim()==='Safe clothing adjustment only'))throw new Error('This legacy clothing edit requires one source image and the fully-clothed editing confirmation.');
  const safety='Keep the person fully clothed. Change only the clothing as instructed. Preserve the person identity, face, skin tone, hairstyle, body proportions, pose and background. Do not expose nudity or intimate body parts.';
  return {model:'qwen-0925-image',input:{prompt:[safety,instruction||'Make a tasteful, natural clothing adjustment.'].join(' '),negative_prompt:'nudity, exposed intimate body parts, transparent clothing, body distortion, extra limbs, face distortion, blur, artifacts',enhance_prompt:true,images:imageUrls,resolution:'2K'}};
 }
 if(row.service==='Picture to Video Editing'){
  if(imageUrls.length!==1)throw new Error('Picture-to-video editing requires one source photo.');
  return {model:'kling-2.5',input:{prompt:instruction||'Animate the supplied image naturally with subtle realistic motion.',negative_prompt:'flicker, jitter, face distortion, extra limbs, blur, artifacts',enhance_prompt:true,images:imageUrls,duration:5,resolution:'720P',aspect_ratio:'9:16'}};
 }
 throw new Error('This editing service is not configured for AI generation.');
}
async function saveGenfloDetails(reference,details){
 await db('service_payments?reference=eq.'+encodeURIComponent(reference)+'&status=eq.paid',{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({details:JSON.stringify(details)})});
}
async function syncStudioJob(id,values){
 if(!id)return;
 await db('aam_ai_studio_jobs?id=eq.'+encodeURIComponent(id),{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(values)});
}
async function genfloCreateTask(row,reference){
 const details=detailsOf(row.details);
 if(details.genflo_task_id)return {existing:true,task_id:details.genflo_task_id,status:details.genflo_generation_status||'pending',model:details.genflo_model||null};
 if(['submitting','unknown'].includes(String(details.genflo_generation_status||'')))throw new Error('A previous generation request may already have been submitted. Check its provider status before retrying to avoid a duplicate charge.');
 const paths=Array.isArray(details.photo_paths)?details.photo_paths.filter(Boolean):details.photo_path?[details.photo_path]:[];
 if(paths.length!==1)throw new Error('This editing order must contain exactly one source photo.');
 const imageUrl=await signedMedia(paths[0],'read',86400);
 if(!imageUrl)throw new Error('The source photo could not be opened. Ask the customer to upload it again.');
 const plan=genfloPlan(row,details,[imageUrl]),key=await genfloKey();
 let studioJobId=String(details.ai_studio_job_id||'');
 if(!studioJobId){
  const created=await db('aam_ai_studio_jobs',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({
   customer_id:row.customer_id,studio_type:row.service==='Picture to Video Editing'?'movie':'photo',status:'queued',
   prompt:String(details.edit_instruction||'Photo editing request').slice(0,12000),provider:'genflo',model:plan.model,
   input_media_path:paths[0],metadata:{service:row.service,service_payment_reference:reference}
  })});
  studioJobId=String(created?.[0]?.id||'');
  if(!studioJobId)throw new Error('The AI Studio job registry did not return a job ID.');
  details.ai_studio_job_id=studioJobId;
 }
 details.genflo_generation_status='submitting';
 details.genflo_generation_started_at=new Date().toISOString();
 details.genflo_model=plan.model;
 await saveGenfloDetails(reference,details);
 await syncStudioJob(studioJobId,{status:'processing',started_at:details.genflo_generation_started_at,error_message:null});
 let response;
 try{
  response=await fetch('https://api.genflo.io/api/saas',{method:'POST',headers:{'x-apikey':key,'Content-Type':'application/json'},body:JSON.stringify(plan),signal:AbortSignal.timeout(45000)});
 }catch(error){
  details.genflo_generation_status='unknown';
  details.genflo_generation_error='The request timed out or lost its connection. Check the Genflo account before retrying to avoid duplicate charges.';
  await saveGenfloDetails(reference,details);
  await syncStudioJob(studioJobId,{status:'failed',error_message:details.genflo_generation_error.slice(0,2000)});
  throw new Error(details.genflo_generation_error);
 }
 const result=await response.json().catch(()=>({}));
 const taskId=Number(result.id);
 if(!response.ok||!Number.isSafeInteger(taskId)||taskId<1){
  details.genflo_generation_status='failed';
  details.genflo_generation_error=String(result.error?.message||result.message||result.detail||'Genflo did not accept this request.').slice(0,500);
  await saveGenfloDetails(reference,details);
  await syncStudioJob(studioJobId,{status:'failed',error_message:details.genflo_generation_error});
  throw new Error(details.genflo_generation_error);
 }
 details.genflo_task_id=taskId;
 details.genflo_generation_status=String(result.status||'pending');
 details.genflo_generation_error=null;
 details.genflo_credits=result.usage?.credits??null;
 await saveGenfloDetails(reference,details);
 await syncStudioJob(studioJobId,{status:'processing',provider_job_id:String(taskId),model:plan.model,metadata:{service:row.service,service_payment_reference:reference,genflo_status:details.genflo_generation_status}});
 return {task_id:taskId,status:details.genflo_generation_status,model:plan.model,credits:details.genflo_credits};
}
async function genfloRefreshTask(row,reference){
 const details=detailsOf(row.details);
 if(!(Number.isSafeInteger(Number(details.genflo_task_id))&&Number(details.genflo_task_id)>0))throw new Error('No Genflo task has been created for this order yet.');
 const key=await genfloKey();
 const response=await fetch('https://api.genflo.io/api/saas?task_id='+encodeURIComponent(details.genflo_task_id),{headers:{'x-apikey':key},signal:AbortSignal.timeout(30000)});
 const task=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(task.error?.message||task.detail||'Could not refresh the Genflo task status.');
 details.genflo_generation_status=String(task.status||details.genflo_generation_status||'pending');
 details.genflo_credits=task.usage?.credits??details.genflo_credits??null;
 if(details.genflo_generation_status==='success'&&task.output?.url){
  details.genflo_result_url=String(task.output.url);
  details.genflo_result_type=row.service==='Picture to Video Editing'?'video':'image';
  details.genflo_generation_error=null;
  await syncStudioJob(details.ai_studio_job_id,{status:'completed',output_media_url:details.genflo_result_url,completed_at:new Date().toISOString(),error_message:null});
 }else if(['failed','rejected'].includes(details.genflo_generation_status)){
  details.genflo_generation_error=String(task.error?.message||'Genflo generation did not complete.').slice(0,500);
  await syncStudioJob(details.ai_studio_job_id,{status:'failed',error_message:details.genflo_generation_error});
 }else{
  await syncStudioJob(details.ai_studio_job_id,{status:'processing',metadata:{service:row.service,service_payment_reference:reference,genflo_status:details.genflo_generation_status}});
 }
 await saveGenfloDetails(reference,details);
 return {task_id:details.genflo_task_id,status:details.genflo_generation_status,result_url:details.genflo_result_url||null,result_type:details.genflo_result_type||null,credits:details.genflo_credits,error:details.genflo_generation_error||null};
}

export async function handler(event){try{
if(event.httpMethod==='GET'){const q=event.queryStringParameters||{},token=String(q.token||'');
 if(q.action==='check_media_edit_availability'){
  if(!await getSession(token,false))return json(401,{error:'Please log in again.'});
  try{const key=await genfloKey();const verified=await verifyGenfloKeyForGeneration(key);return json(200,{ok:true,available:verified});}catch{return json(200,{ok:true,available:false});}
 }
 let session=await getSession(token,true),customerId=null,isAdmin=Boolean(session);if(!session){session=await getSession(token,false);if(!session)return json(401,{error:'Please log in again.'});customerId=session.customer_id;isAdmin=false;}const rowsA=await db('service_payments?select=reference,customer_id,service,details,status,created_at,paid_at,amount_kobo&service=eq.Adjust%20Clothes&order=created_at.desc');const rowsB=await db('service_payments?select=reference,customer_id,service,details,status,created_at,paid_at,amount_kobo&service=eq.Picture%20to%20Video%20Editing&order=created_at.desc');const rowsC=await db('service_payments?select=reference,customer_id,service,details,status,created_at,paid_at,amount_kobo&service=eq.AI%20Photo%20Editor&order=created_at.desc');const rows=[...rowsA,...rowsB,...rowsC].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));const selected=customerId?rows.filter(x=>x.customer_id===customerId):rows;const ids=[...new Set(selected.map(x=>x.customer_id))];const customers=ids.length?await db(`customers?select=id,name&id=in.(${ids.map(encodeURIComponent).join(',')})`):[];const names=Object.fromEntries(customers.map(c=>[c.id,c.name]));const orders=await Promise.all(selected.map(async x=>{
 const details=detailsOf(x.details),safeDetails={...details};
 if(!isAdmin)for(const key of ['genflo_task_id','ai_studio_job_id','genflo_result_url','genflo_result_type','genflo_generation_status','genflo_generation_error','genflo_credits','genflo_model','genflo_generation_started_at'])delete safeDetails[key];
 const order={...x,details:safeDetails,customer_name:names[x.customer_id]||'Customer',photo_url:await signedMedia(details.photo_path,'read'),result_media_url:details.result_path?await signedMedia(details.result_path,'read'):null};
 if(isAdmin)Object.assign(order,{genflo_task_id:details.genflo_task_id||null,ai_studio_job_id:details.ai_studio_job_id||null,genflo_result_url:details.genflo_result_url||null,genflo_result_type:details.genflo_result_type||null,genflo_generation_status:details.genflo_generation_status||null,genflo_generation_error:details.genflo_generation_error||null,genflo_credits:details.genflo_credits??null});
 return order;
}));return json(200,{orders});}
if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed.'});const b=JSON.parse(event.body||'{}'),token=String(b.token||'');if(!await getSession(token,true))return json(401,{error:'Administrator session expired.'});const reference=String(b.reference||''),action=String(b.action||'');

if(action==='genflo_create'){
 const row=await paidOrder(reference);if(!row)return json(404,{error:'Paid editing order not found.'});
 const result=await genfloCreateTask(row,reference);return json(200,{ok:true,...result});
}
if(action==='genflo_status'){
 const row=await paidOrder(reference);if(!row)return json(404,{error:'Paid editing order not found.'});
 const result=await genfloRefreshTask(row,reference);return json(200,{ok:true,...result});
}
if(action==='sign_result_upload'){
 const row=await paidOrder(reference);if(!row)return json(404,{error:'Paid editing order not found.'});
 const mime=String(b.mime_type||''),isVideo=row.service==='Picture to Video Editing';
 const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm'};
 if(!extensions[mime]||isVideo!==mime.startsWith('video/'))return json(400,{error:isVideo?'Choose an MP4, MOV or WebM result video.':'Choose a JPG, PNG or WebP result image.'});
 const path=`media-edit-results/${row.customer_id}/${reference}-${randomUUID()}.${extensions[mime]}`;
 const signed=await signedMedia(path,'upload');if(!signed.token)return json(502,{error:'Could not create the secure result upload token.'});
 return json(200,{path,token:signed.token});
}
if(action==='complete_result_upload'){
 const row=await paidOrder(reference);if(!row)return json(404,{error:'Paid editing order not found.'});
 const path=String(b.path||''),mime=String(b.mime_type||''),isVideo=row.service==='Picture to Video Editing';
 const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm'};
 if(!extensions[mime]||isVideo!==mime.startsWith('video/')||!path.startsWith(`media-edit-results/${row.customer_id}/${reference}-`)||!path.toLowerCase().endsWith('.'+extensions[mime]))return json(400,{error:'The uploaded result path or format is invalid.'});
 const details=detailsOf(row.details);details.result_path=path;details.result_mime_type=mime;details.result_url=null;details.completed_at=new Date().toISOString();details.processing_status='completed';
 await db(`service_payments?reference=eq.${encodeURIComponent(reference)}&status=eq.paid`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({details:JSON.stringify(details)})});
 await syncStudioJob(details.ai_studio_job_id,{status:'completed',output_media_path:path,output_media_url:null,completed_at:details.completed_at,error_message:null});
 await notify(row.customer_id,true);
 return json(200,{ok:true,message:'Finished result uploaded and added to customer History.'});
}
const status=String(b.status||'');if(!/^adssvc[0-9a-z-]+$/i.test(reference)||!['processing','completed'].includes(status))return json(400,{error:'Invalid order update.'});const rows=await db(`service_payments?select=details,service,status,customer_id&reference=eq.${encodeURIComponent(reference)}&limit=1`);if(!rows.length||!['Adjust Clothes','Picture to Video Editing'].includes(rows[0].service)||rows[0].status!=='paid')return json(404,{error:'Paid editing order not found.'});const details=detailsOf(rows[0].details);if(status==='completed'){const url=String(b.result_url||'').trim();if(!/^https:\/\//i.test(url)||url.length>1200)return json(400,{error:'Enter a valid HTTPS result link.'});details.result_url=url;details.result_path=null;details.completed_at=new Date().toISOString();details.processing_status='completed';}else details.processing_status='processing';await db(`service_payments?reference=eq.${encodeURIComponent(reference)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({details:JSON.stringify(details)})});if(details.ai_studio_job_id)await syncStudioJob(details.ai_studio_job_id,{status:status==='completed'?'completed':'processing',output_media_url:status==='completed'?details.result_url:null,completed_at:status==='completed'?details.completed_at:null,error_message:null});await notify(rows[0].customer_id,status==='completed');return json(200,{ok:true,message:'Order updated.'});
}catch(e){console.error('Media edit orders:',e.message);return json(500,{error:e.message||'Could not process editing order.'});}}
