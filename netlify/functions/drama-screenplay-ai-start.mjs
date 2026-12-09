import {requireScreenplayAdmin,createScreenplayJob} from './_lib/drama-screenplay-jobs.mjs';
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'},body:JSON.stringify(body)});
export async function handler(event){
 if(event.httpMethod==='OPTIONS')return json(204,{});
 if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed.'});
 try{
  const body=JSON.parse(event.body||'{}');
  const token=String(body.token||'');
  if(!await requireScreenplayAdmin(token))return json(401,{error:'Administrator login required.'});
  const {token:ignored,...requestBody}=body;
  const payloadSize=JSON.stringify(requestBody).length;
  if(payloadSize>220000)return json(413,{error:'This screenplay or revision request is too large to queue safely.'});
  const job=await createScreenplayJob(requestBody);
  return json(200,{ok:true,job_id:job.id,status:job.status,model:job.model});
 }catch(error){
  console.error('Movie Studio screenplay job start:',error.message);
  return json(500,{error:error.message||'Could not start the screenplay job.'});
 }
}
