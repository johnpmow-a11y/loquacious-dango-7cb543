import {timingSafeEqual} from 'node:crypto';
import {handler as processScreenplay} from './drama-screenplay-ai.mjs';
import {requireScreenplayAdmin,getScreenplayJob,claimScreenplayJob,updateScreenplayJob} from './_lib/drama-screenplay-jobs.mjs';

export const config={background:true};
function validInternalSecret(candidate){
 const expected=String(process.env.DRAMA_SCHEDULER_SECRET||'');
 const supplied=String(candidate||'');
 if(expected.length<32||supplied.length!==expected.length)return false;
 return timingSafeEqual(Buffer.from(supplied),Buffer.from(expected));
}
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'},body:JSON.stringify(body)});

export async function handler(event){
 let jobId='',mode='generation';
 try{
  const body=JSON.parse(event.body||'{}');
  const token=String(body.token||'');
  const internal=validInternalSecret(body.internal_scheduler_secret);
  jobId=String(body.job_id||'');
  if(!internal&&!await requireScreenplayAdmin(token))return json(401,{error:'Administrator login required.'});
  const job=await getScreenplayJob(jobId);
  if(job)mode=String(job.metadata?.mode||mode);
  if(!job)return json(404,{error:'Screenplay job not found.'});
  if(job.status==='completed'||job.status==='failed')return json(200,{ok:true,already_finished:true});
  const claimed=await claimScreenplayJob(jobId);
  if(!claimed)return json(200,{ok:true,already_claimed:true});
  const requestBody=job.metadata?.request_body;
  if(!requestBody||typeof requestBody!=='object'||Array.isArray(requestBody))throw new Error('The queued screenplay request is missing or invalid.');
  const result=await processScreenplay({httpMethod:'POST',body:JSON.stringify({...requestBody,token:internal?'':token,internal_scheduler_secret:internal?String(process.env.DRAMA_SCHEDULER_SECRET):''})});
  const data=JSON.parse(result.body||'{}');
  if(result.statusCode===200&&data.ok&&data.screenplay){
   await updateScreenplayJob(jobId,{
    status:'completed',completed_at:new Date().toISOString(),error_message:null,
    metadata:{...job.metadata,kind:'screenplay',mode,result:data}
   });
  }else{
   const message=String(data.error||'The screenplay AI could not complete this job.').slice(0,2000);
   await updateScreenplayJob(jobId,{
    status:'failed',error_message:message,completed_at:new Date().toISOString(),
    metadata:{...job.metadata,kind:'screenplay',mode,result:{ok:false,error:message}}
   });
  }
  return json(200,{ok:true,job_id:jobId});
 }catch(error){
  const message=String(error?.message||'Background screenplay generation failed.').slice(0,2000);
  if(jobId){
   try{await updateScreenplayJob(jobId,{status:'failed',error_message:message,completed_at:new Date().toISOString(),metadata:{kind:'screenplay',mode,result:{ok:false,error:message}}});}catch(updateError){console.error('Could not record screenplay job failure:',updateError.message);}
  }
  console.error('Movie Studio background screenplay job:',message);
  return json(500,{error:message});
 }
}
