import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';

const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, no-cache, must-revalidate'},body:JSON.stringify(body)});
const providers=new Set(['genflo','fal','openai']);
function dbHeaders(key){return key.startsWith('sb_secret_')?{apikey:key}:{apikey:key,Authorization:'Bearer '+key};}
async function db(path,options={}){
 const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!url||!key)throw Error('Supabase server credentials are not configured.');
 const r=await fetch(url+'/rest/v1/'+path,{...options,headers:{...dbHeaders(key),'Content-Type':'application/json',...(options.headers||{})},cache:'no-store'});
 const data=await r.json().catch(()=>null);
 if(!r.ok)throw Error(data?.message||'Studio provider settings database request failed.');
 return data;
}
async function isAdmin(token){
 if(!/^[0-9a-f-]{36}$/i.test(token))return false;
 const rows=await db('admin_sessions?select=token&token=eq.'+encodeURIComponent(token)+'&expires_at=gt.'+encodeURIComponent(new Date().toISOString())+'&limit=1');
 return rows.length===1;
}
function encryptionKey(){
 const value=String(process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY||'');
 if(!/^[a-f0-9]{64}$/i.test(value))throw Error('AAM_STUDIO_SECRETS_ENCRYPTION_KEY must be configured as 64 hexadecimal characters before provider keys can be saved.');
 return Buffer.from(value,'hex');
}
function encrypt(value){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);
 const ciphertext=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
 return {ciphertext:ciphertext.toString('base64'),iv:iv.toString('base64'),auth_tag:cipher.getAuthTag().toString('base64')};
}
function decrypt(row){
 const decipher=createDecipheriv('aes-256-gcm',encryptionKey(),Buffer.from(row.iv,'base64'));
 decipher.setAuthTag(Buffer.from(row.auth_tag,'base64'));
 return Buffer.concat([decipher.update(Buffer.from(row.ciphertext,'base64')),decipher.final()]).toString('utf8');
}
async function verifyGenfloKey(apiKey){
 const response=await fetch('https://api.genflo.io/api/saas?task_id=0',{headers:{'x-apikey':apiKey},signal:AbortSignal.timeout(12000)});
 const result=await response.json().catch(()=>({}));
 if(response.status===401)return {ok:false,message:'Genflo rejected this API key. Check the key and try again.'};
 if(response.ok||(response.status===404&&result?.error?.code==='task_not_found'))return {ok:true};
 return {ok:false,message:String(result?.error?.message||result?.detail||'Genflo could not verify this key right now.').slice(0,300)};
}
async function verifyOpenAIKey(apiKey){
 const response=await fetch('https://api.openai.com/v1/models',{headers:{Authorization:'Bearer '+apiKey},signal:AbortSignal.timeout(12000)});
 const result=await response.json().catch(()=>({}));
 if(response.status===401)return {ok:false,message:'OpenAI rejected this API key. Check the key and try again.'};
 if(response.ok){
  const model=String(process.env.DRAMA_SCREENPLAY_MODEL||'gpt-6.2-astra').trim();
  if(Array.isArray(result?.data)&&!result.data.some(item=>String(item?.id||'')===model))return {ok:false,message:'This OpenAI key is valid, but it does not list the configured Movie Studio model ('+model+').'};
  return {ok:true};
 }
 return {ok:false,message:String(result?.error?.message||'OpenAI could not verify this key right now.').slice(0,300)};
}
export async function handler(event){
 try{
  const body=event.httpMethod==='POST'?JSON.parse(event.body||'{}'):{};
  const token=String(event.queryStringParameters?.token||body.token||'');
  if(!await isAdmin(token))return json(401,{error:'Administrator session expired. Log in again.'});
  if(event.httpMethod==='GET'){
   const rows=await db('aam_ai_studio_provider_secrets?select=provider,key_last_four,updated_at&order=provider.asc');
   let legacyGenflo=null;try{const legacy=await db('aam_provider_api_keys?select=api_key,updated_at&provider=eq.genflo&limit=1');legacyGenflo=legacy[0]||null;}catch{}
   const envGenflo=String(process.env.GENFLO_API_KEY||'').trim();
   const envOpenAI=String(process.env.OPENAI_API_KEY||'').trim();
   return json(200,{ok:true,encryption_key_ready:/^[a-f0-9]{64}$/i.test(String(process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY||'')),providers:['genflo','fal','openai'].map(provider=>{
    const row=rows.find(x=>x.provider===provider),legacy=provider==='genflo'?legacyGenflo:null,envKey=provider==='genflo'?envGenflo:provider==='openai'?envOpenAI:'';
    return {provider,configured:!!(row||legacy?.api_key||envKey),key_last_four:row?.key_last_four||(legacy?.api_key?String(legacy.api_key).slice(-4):envKey?envKey.slice(-4):null),updated_at:row?.updated_at||legacy?.updated_at||null,source:row?'encrypted_settings':legacy?.api_key?'legacy_private_settings':envKey?'server_environment':null};
   })});
  }
  if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed.'});
  const provider=String(body.provider||'').toLowerCase();
  if(!providers.has(provider))return json(400,{error:'Unsupported Studio provider.'});
  const action=String(body.action||'save');
  if(action==='delete'){
   await db('aam_ai_studio_provider_secrets?provider=eq.'+encodeURIComponent(provider),{method:'DELETE',headers:{Prefer:'return=minimal'}});
   return json(200,{ok:true,provider,configured:false});
  }
  if(action!=='save')return json(400,{error:'Unsupported action.'});
  const secret=String(body.api_key||'').trim();
  if(secret.length<8||secret.length>4096||/[\r\n]/.test(secret))return json(400,{error:'Enter a valid provider API key.'});
  if(provider==='genflo'||provider==='openai'){
   const checked=provider==='genflo'?await verifyGenfloKey(secret):await verifyOpenAIKey(secret);
   if(!checked.ok)return json(400,{error:checked.message});
  }
  const encrypted=encrypt(secret);
  const row={provider,...encrypted,key_last_four:secret.slice(-4),updated_at:new Date().toISOString()};
  await db('aam_ai_studio_provider_secrets?on_conflict=provider',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(row)});
  return json(200,{ok:true,provider,configured:true,key_last_four:row.key_last_four,updated_at:row.updated_at,secret_returned:false});
 }catch(error){console.error('AI Studio provider settings:',error.message);return json(500,{error:error.message||'Could not update Studio provider settings.'});}
}
