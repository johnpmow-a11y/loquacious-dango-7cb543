import {requireScreenplayAdmin,getScreenplayJob,updateScreenplayJob} from './_lib/drama-screenplay-jobs.mjs';
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'},body:JSON.stringify(body)});
export async function handler(event){
 if(event.httpMethod==='OPTIONS')return json(204,{});
 if(event.httpMethod!=='GET')return json(405,{error:'Method not allowed.'});
 try{
  const query=event.queryStringParameters||{};
  const token=String(query.token||''),jobId=String(query.job_id||'');
  if(!await requireScreenplayAdmin(token))return json(401,{error:'Administrator login required.'});
  let job=await getScreenplayJob(jobId);
  if(!job)return json(404,{error:'Screenplay job not found.'});
  const startedAt=Date.parse(job.started_at||job.updated_at||job.created_at||'');
  if(job.status==='processing'&&Number.isFinite(startedAt)&&Date.now()-startedAt>16*60*1000){
   const message='The background screenplay worker stopped before completing this request. You can safely start it again.';
   await updateScreenplayJob(jobId,{status:'failed',error_message:message,completed_at:new Date().toISOString(),metadata:{kind:'screenplay',mode:job.metadata?.mode||'generation',result:{ok:false,error:message}}});
   job={...job,status:'failed',error_message:message,metadata:{kind:'screenplay',mode:job.metadata?.mode||'generation',result:{ok:false,error:message}}};
  }
  const result=job.metadata?.result&&typeof job.metadata.result==='object'?job.metadata.result:{};
  if(job.status==='completed')return json(200,{ok:true,job_id:job.id,status:job.status,model:job.model,...result});
  if(job.status==='failed')return json(200,{ok:false,job_id:job.id,status:job.status,error:job.error_message||result.error||'Screenplay generation failed.'});
  return json(200,{ok:true,job_id:job.id,status:job.status,model:job.model,updated_at:job.updated_at});
 }catch(error){
  console.error('Movie Studio screenplay job status:',error.message);
  return json(500,{error:error.message||'Could not read screenplay job status.'});
 }
}
