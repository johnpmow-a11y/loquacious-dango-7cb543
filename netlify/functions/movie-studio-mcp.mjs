const RESOURCE_URI = 'ui://movie-studio/episode-player-v1.html';
const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, MCP-Protocol-Version'
};
const reply = (statusCode, body, extra = {}) => ({
  statusCode, headers: { ...BASE_HEADERS, ...extra }, body: body === '' ? '' : JSON.stringify(body)
});
const textResult = (text, structuredContent = undefined, meta = undefined) => ({
  content: [{ type: 'text', text }],
  ...(structuredContent ? { structuredContent } : {}),
  ...(meta ? { _meta: meta } : {})
});

async function authorized(event) {
  const supplied = String(event.headers?.authorization || event.headers?.Authorization || '').match(/^Bearer\s+(.+)$/i)?.[1] || '';
  if (!supplied) return false;
  // Unit tests may use the internal key; production AI-assistant connections must use OAuth.
  if (process.env.NODE_ENV === 'test') {
    const expected = String(process.env.DRAMA_CHATGPT_API_KEY || '');
    return Boolean(expected) && supplied === expected;
  }
  const supabaseUrl = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const publishableKey = String(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '');
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (!supabaseUrl.startsWith('https://') || !publishableKey || !serviceKey) return false;
  try {
    const authResponse = await fetch(supabaseUrl + '/auth/v1/user', {
      headers: { apikey: publishableKey, Authorization: 'Bearer ' + supplied },
      cache: 'no-store', signal: AbortSignal.timeout(8000)
    });
    if (!authResponse.ok) return false;
    const user = await authResponse.json().catch(() => ({}));
    if (!/^[0-9a-f-]{36}$/i.test(String(user.id || ''))) return false;
    const query = new URLSearchParams({
      select: 'token',
      auth_user_id: 'eq.' + user.id,
      expires_at: 'gt.' + new Date().toISOString(),
      limit: '1'
    });
    const dbHeaders = { apikey: serviceKey, ...(serviceKey.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + serviceKey }) };
    const adminResponse = await fetch(supabaseUrl + '/rest/v1/admin_sessions?' + query.toString(), {
      headers: dbHeaders, cache: 'no-store', signal: AbortSignal.timeout(8000)
    });
    if (!adminResponse.ok) return false;
    const sessions = await adminResponse.json().catch(() => []);
    return Array.isArray(sessions) && sessions.length > 0;
  } catch {
    return false;
  }
}

function widgetHtml() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{color-scheme:light dark;font:15px system-ui}body{margin:0;padding:12px;background:transparent;color:var(--color,#222)}
.card{border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:16px;overflow:hidden}
video{display:block;width:100%;max-height:72vh;background:#000;aspect-ratio:16/9}
main{padding:14px}.muted{opacity:.7;font-size:13px}.actions{display:flex;gap:9px;flex-wrap:wrap;margin-top:12px}
button,a.button{border:0;border-radius:10px;padding:11px 15px;font:inherit;text-decoration:none;background:#2675d8;color:white;cursor:pointer}
button.secondary,a.secondary{background:color-mix(in srgb,currentColor 12%,transparent);color:inherit}
label{display:flex;gap:8px;align-items:flex-start;margin:10px 0;font-size:13px}
button:disabled{opacity:.45;cursor:not-allowed}#status{margin-top:10px;font-size:13px}
</style></head><body>
<div class="card"><video id="player" controls playsinline preload="metadata"></video>
<main><h3 id="title">Movie Studio episode</h3><div class="muted" id="meta">Loading finished episode…</div>
<div class="actions"><a id="save" class="button secondary" download>Save video</a></div>
<section id="publishPanel" hidden>
<label><input id="quality" type="checkbox"> I have reviewed the complete video and its audio and confirm it passed quality checks.</label>
<label><input id="visual" type="checkbox"> I have visually reviewed the episode and approve it.</label>
<div class="actions"><button id="approve" disabled>Approve episode</button><button id="publish" disabled>Publish to Home feed</button></div>
</section><div id="status" role="status" aria-live="polite"></div></main></div>
<script>
(() => {
 const state={episode:null,ended:false,approved:false,published:false};
 const el=id=>document.getElementById(id);
 let nextId=1;
 const pending=new Map();
 window.addEventListener('message',event=>{
  if(event.source!==window.parent)return;
  const message=event.data;
  if(!message||message.jsonrpc!=='2.0')return;
  if(message.id!==undefined&&pending.has(message.id)){
   const waiter=pending.get(message.id);pending.delete(message.id);
   if(message.error)waiter.reject(new Error(message.error.message||'Movie Studio action failed.'));
   else waiter.resolve(message.result);
   return;
  }
  if(message.method==='ui/notifications/tool-result')show(message.params||{});
 });
 function request(method,params={}){
  const id=nextId++;
  return new Promise((resolve,reject)=>{
   pending.set(id,{resolve,reject});
   window.parent.postMessage({jsonrpc:'2.0',id,method,params},'*');
   setTimeout(()=>{if(pending.has(id)){pending.delete(id);reject(new Error('The Movie Studio connection timed out.'));}},25000);
  });
 }
 function notify(method,params={}){window.parent.postMessage({jsonrpc:'2.0',method,params},'*');}
 async function call(name,args){return request('tools/call',{name,arguments:args});}
 function show(data){
  const e=data?.structuredContent?.episode||data?.episode||data?.result?.structuredContent?.episode||window.openai?.toolOutput?.episode||window.openai?.toolOutput?.structuredContent?.episode;
  const privateMeta=data?._meta?.privateContent||data?.result?._meta?.privateContent||window.openai?.toolResponseMetadata?.mcp_tool_result?._meta?.privateContent||{};
  if(!e)return;
  const episode={...e,video_url:privateMeta.episode?.video_url||null};
  state.episode=episode;
  el('title').textContent='Episode '+String(episode.episode_number||'')+': '+(episode.title||'Untitled');
  el('meta').textContent=(episode.status||'')+' · '+(episode.production_status||'')+' · '+(episode.runtime_seconds?episode.runtime_seconds+' seconds':'');
  if(episode.video_url){el('player').src=episode.video_url;el('save').download='episode-'+String(episode.episode_number||'video')+'.mp4';}
  else{el('meta').textContent='The finished video is not ready yet. Refresh episode status after rendering completes.';el('save').hidden=true;}
  el('publishPanel').hidden=!episode.video_url;
  state.approved=Boolean(episode.approved);
  state.published=episode.status==='published'||episode.production_status==='published';
  el('approve').textContent=state.approved?'Approved':'Approve episode';
  updateButtons();
 }
 function updateButtons(){
  const checks=el('quality').checked&&el('visual').checked&&state.ended&&!state.approved;
  el('approve').disabled=!checks;
  el('publish').disabled=!state.approved||state.published||!el('quality').checked||!el('visual').checked;
 }
 el('save').addEventListener('click',async event=>{
  event.preventDefault();
  try{
   el('status').textContent='Preparing your private video download…';
   const result=await call('get_movie_episode_download',{episode_id:state.episode.id});
   const url=result?._meta?.privateContent?.download_url||window.openai?.toolResponseMetadata?.mcp_tool_result?._meta?.privateContent?.download_url;
   if(!url)throw new Error('The secure download could not be prepared. Refresh the episode and try again.');
   const a=document.createElement('a');a.href=url;a.download=result?.structuredContent?.filename||'movie-studio-episode.mp4';a.rel='noopener';
   document.body.appendChild(a);a.click();a.remove();
   el('status').textContent='Your video download has started.';
  }catch(error){el('status').textContent=error.message||'Download failed.';}
 });
 function videoFullyWatched(){
  const video=el('player'),duration=video.duration;
  if(!Number.isFinite(duration)||duration<=0)return false;
  const ranges=video.played;let covered=0,startsAtBeginning=false,reachesEnd=false;
  for(let i=0;i<ranges.length;i++){
   const start=ranges.start(i),end=ranges.end(i);
   covered+=Math.max(0,end-start);
   if(start<=0.5)startsAtBeginning=true;
   if(end>=duration-0.75)reachesEnd=true;
  }
  return startsAtBeginning&&reachesEnd&&covered>=duration*0.98;
 }
 el('player').addEventListener('ended',()=>{
  state.ended=videoFullyWatched();updateButtons();
  el('status').textContent=state.ended?'Playback reached the end. Complete the review confirmations to approve.':'Some sections were skipped. Play the missing parts before approval.';
 });
 el('quality').addEventListener('change',updateButtons);el('visual').addEventListener('change',updateButtons);
 el('approve').addEventListener('click',async()=>{
  try{
   el('status').textContent='Recording approval…';
   await call('approve_movie_episode',{episode_id:state.episode.id,playback_verified:state.ended,quality_check_passed:el('quality').checked,visual_reviewed:el('visual').checked});
   state.approved=true;updateButtons();el('approve').textContent='Approved';el('status').textContent='Episode approved. You can now publish it to Home.';
  }catch(error){el('status').textContent=error.message||'Approval failed.';}
 });
 el('publish').addEventListener('click',async()=>{
  if(!confirm('Publish this approved episode to the Studio Home feed?'))return;
  try{
   el('status').textContent='Publishing…';
   await call('publish_movie_episode',{episode_id:state.episode.id,playback_verified:state.ended,quality_check_passed:el('quality').checked,visual_reviewed:el('visual').checked,confirm_publish:true});
   state.published=true;updateButtons();el('status').textContent='Published to the Home feed.';
  }catch(error){el('status').textContent=error.message||'Publication failed.';}
 });
 request('ui/initialize',{appInfo:{name:'Movie Studio Player',version:'1.0.0'},appCapabilities:{},protocolVersion:'2026-01-26'})
  .then(()=>notify('ui/notifications/initialized',{}))
  .catch(error=>{el('status').textContent=error.message||'Could not initialize the Movie Studio player.';});
})();
</script></body></html>`;
}

async function callBridge(path, method = 'GET', body = undefined) {
  const base = String(process.env.URL || '').replace(/\/$/, '');
  if (!base.startsWith('https://')) throw new Error('Movie Studio Netlify URL is not configured.');
  const key = String(process.env.DRAMA_CHATGPT_API_KEY || '');
  const response = await fetch(base + '/.netlify/functions/drama-chatgpt-bridge' + path, {
    method, headers: { Authorization: 'Bearer ' + key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store', signal: AbortSignal.timeout(25000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Movie Studio request failed.');
  return data;
}

async function callEpisodeAction(action, args) {
  const base = String(process.env.URL || '').replace(/\/$/, '');
  const appSecret = String(process.env.DRAMA_CHATGPT_API_KEY || '');
  if (!base.startsWith('https://') || appSecret.length < 32) throw new Error('Private Movie Studio app service is not configured.');
  const response = await fetch(base + '/.netlify/functions/drama-episodes', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...args, chatgpt_app_secret: appSecret }),
    cache: 'no-store', signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Episode action failed.');
  return data;
}

const tools = [
  { name:'create_movie_project', description:'Create a project in the existing Movie Studio Episode Library. Use this before creating the first episode of a new movie.', inputSchema:{type:'object',properties:{title:{type:'string',minLength:1,maxLength:160},genre:{type:'string',maxLength:80},logline:{type:'string',maxLength:2000},project_data:{type:'object'}},required:['title'],additionalProperties:false}, annotations:{readOnlyHint:false,destructiveHint:false} },
  { name:'create_movie_episode', description:'Create the next sequential draft episode in an existing Movie Studio project. If release_at is omitted, the Studio uses the current time.', inputSchema:{type:'object',properties:{project_id:{type:'string',format:'uuid'},episode_number:{type:'integer',minimum:1,maximum:10000},title:{type:'string',minLength:1,maxLength:160},synopsis:{type:'string',maxLength:3000},release_at:{type:'string',format:'date-time'}},required:['project_id','episode_number','title'],additionalProperties:false}, annotations:{readOnlyHint:false,destructiveHint:false} },
  { name:'import_movie_screenplay', description:'Save the complete screenplay that ChatGPT itself wrote in this conversation into the user’s existing Movie Studio. Provide all 111 numbered scenes totalling exactly 600 seconds, the character bible and the production bible. This stores the script in the user’s database; it does not call a separate OpenAI screenplay API or start GPU rendering.', inputSchema:{type:'object',properties:{project_id:{type:'string',format:'uuid'},episode_id:{type:'string',format:'uuid'},story_idea:{type:'string',minLength:5,maxLength:12000},screenplay:{type:'object',additionalProperties:true}},required:['project_id','episode_id','story_idea','screenplay'],additionalProperties:false}, annotations:{readOnlyHint:false,destructiveHint:false} },
  { name:'preflight_movie_production', description:'Validate a complete 111-scene, exactly 600-second screenplay against the selected project and episode without starting GPU jobs.', inputSchema:{type:'object',properties:{job_id:{type:'string',format:'uuid'},project_id:{type:'string',format:'uuid'},episode_id:{type:'string',format:'uuid'}},required:['job_id','project_id','episode_id'],additionalProperties:false}, annotations:{readOnlyHint:true} },
  { name:'queue_movie_production', description:'Submit all validated episode scenes to the existing Movie Studio GPU queue. Only call after the user explicitly approves starting GPU generation; set confirm_gpu_generation to true.', inputSchema:{type:'object',properties:{job_id:{type:'string',format:'uuid'},project_id:{type:'string',format:'uuid'},episode_id:{type:'string',format:'uuid'},confirm_gpu_generation:{type:'boolean'}},required:['job_id','project_id','episode_id','confirm_gpu_generation'],additionalProperties:false}, annotations:{readOnlyHint:false,destructiveHint:false} },
  { name:'list_movie_projects', description:'List existing Movie Studio projects.', inputSchema:{type:'object',properties:{},additionalProperties:false}, annotations:{readOnlyHint:true} },
  { name:'get_movie_project', description:'Read an existing Movie Studio project, its creative continuity context, and its episode list.', inputSchema:{type:'object',properties:{project_id:{type:'string',format:'uuid'}},required:['project_id'],additionalProperties:false}, annotations:{readOnlyHint:true} },
  { name:'get_movie_episode_status', description:'Get render progress and readiness for an existing episode.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'}},required:['episode_id'],additionalProperties:false}, annotations:{readOnlyHint:true} },
  { name:'get_movie_episode_download', description:'Create a short-lived private attachment URL for the in-chat player Save button. This tool is only callable by the embedded player; never display the URL in chat text.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'}},required:['episode_id'],additionalProperties:false}, annotations:{readOnlyHint:true}, _meta:{ui:{visibility:['app']}} },
  { name:'show_movie_episode_player', description:'Render a ready Movie Studio MP4 directly inside this ChatGPT conversation with playback, Save, and review/publish controls. Call this after the episode is ready.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'}},required:['episode_id'],additionalProperties:false}, annotations:{readOnlyHint:true}, outputSchema:{type:'object',additionalProperties:true}, _meta:{ui:{resourceUri:RESOURCE_URI,visibility:['model','app']},'openai/outputTemplate':RESOURCE_URI} },
  { name:'promote_movie_continuity', description:'Promote a fully rendered, quality-checked, visually reviewed and administrator-approved episode’s saved screenplay snapshot to canonical series continuity. This does not start GPU work or publish anything.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'}},required:['episode_id'],additionalProperties:false}, annotations:{readOnlyHint:false,destructiveHint:false} },
  { name:'approve_movie_episode', description:'Approve an episode only after the embedded player reached the end and the user confirmed quality and visual review. The tool also promotes its saved screenplay snapshot to canonical continuity for the next episode.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'},playback_verified:{type:'boolean'},quality_check_passed:{type:'boolean'},visual_reviewed:{type:'boolean'}},required:['episode_id','playback_verified','quality_check_passed','visual_reviewed'],additionalProperties:false}, annotations:{destructiveHint:false}, _meta:{ui:{visibility:['app']}} },
  { name:'publish_movie_episode', description:'Publish an already approved and fully reviewed episode to the Movie Studio Home feed after explicit user confirmation.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'},playback_verified:{type:'boolean'},quality_check_passed:{type:'boolean'},visual_reviewed:{type:'boolean'},confirm_publish:{type:'boolean'}},required:['episode_id','playback_verified','quality_check_passed','visual_reviewed','confirm_publish'],additionalProperties:false}, annotations:{destructiveHint:false}, _meta:{ui:{visibility:['app']}} }
];
for (const tool of tools) {
  if (!tool.outputSchema) tool.outputSchema = { type:'object', additionalProperties:true };
  // ChatGPT reads OAuth policy from the MCP tool metadata envelope.
  tool._meta = { ...(tool._meta || {}), securitySchemes:[{ type:'oauth2', scopes:['openid','email','profile'] }] };
}

async function invokeTool(name, args) {
  if (name === 'create_movie_project') return await callBridge('', 'POST', { action:'create_project', ...args });
  if (name === 'create_movie_episode') return await callBridge('', 'POST', {
    action:'create_episode', movie_project_id:args.project_id, episode_number:args.episode_number,
    title:args.title, synopsis:args.synopsis || '', release_at:args.release_at || new Date().toISOString()
  });
  if (name === 'import_movie_screenplay') return await callBridge('', 'POST', { action:'import_screenplay', ...args });
  if (name === 'preflight_movie_production') return await callBridge('', 'POST', { action:'preflight_production', ...args });
  if (name === 'queue_movie_production') {
    if (args.confirm_gpu_generation !== true) throw new Error('GPU rendering requires the user to explicitly confirm before the queue can start.');
    return await callBridge('', 'POST', { action:'queue_production', ...args });
  }
  if (name === 'list_movie_projects') return await callBridge('?projects=1');
  if (name === 'get_movie_project') return await callBridge('?project_id=' + encodeURIComponent(String(args.project_id || '')));
  if (name === 'get_movie_episode_download') return await callBridge('?episode_id=' + encodeURIComponent(String(args.episode_id || '')) + '&download=1');
  if (name === 'get_movie_episode_status' || name === 'show_movie_episode_player') {
    const data = await callBridge('?episode_id=' + encodeURIComponent(String(args.episode_id || '')));
    if (name === 'show_movie_episode_player' && !data.episode?.video_url) throw new Error('This episode is not ready for playback. The finished MP4 has not been registered yet.');
    if (name === 'get_movie_episode_status' && data.episode) {
      const { video_url: privateVideoUrl, ...episode } = data.episode;
      return { ...data, episode: { ...episode, video_available: Boolean(privateVideoUrl) } };
    }
    return data;
  }
  if (name === 'promote_movie_continuity') return await callBridge('', 'POST', { action:'promote_canonical_continuity', episode_id:args.episode_id });
  if (name === 'approve_movie_episode') {
    if (args.playback_verified !== true || args.quality_check_passed !== true || args.visual_reviewed !== true) throw new Error('Approval requires completed playback and explicit quality and visual review.');
    const approved = await callEpisodeAction('approve', args);
    try {
      const continuity = await callBridge('', 'POST', { action:'promote_canonical_continuity', episode_id:args.episode_id });
      return { ...approved, continuity };
    } catch (error) {
      return { ...approved, continuity:{ ok:false, error:error.message || 'Canonical continuity promotion is pending.' } };
    }
  }
  if (name === 'publish_movie_episode') {
    if (args.confirm_publish !== true || args.playback_verified !== true || args.quality_check_passed !== true || args.visual_reviewed !== true) throw new Error('Publishing requires explicit confirmation, completed playback, and both review confirmations.');
    return await callEpisodeAction('publish', args);
  }
  throw new Error('Unknown Movie Studio tool.');
}

function rpcResult(id, result) { return { jsonrpc:'2.0', id, result }; }
function rpcError(id, code, message) { return { jsonrpc:'2.0', id, error:{code,message} }; }

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return reply(204, '');
  if (event.httpMethod === 'GET') return reply(405, { error:'This stateless Streamable HTTP endpoint accepts JSON-RPC POST requests only.' }, { 'Allow':'POST, OPTIONS' });
  if (event.httpMethod !== 'POST') return reply(405, { error:'Method not allowed.' });
  const suppliedOrigin = String(event.headers?.origin || event.headers?.Origin || '').trim();
  if (suppliedOrigin) {
    let origin;
    try { origin = new URL(suppliedOrigin).origin; } catch { return reply(403,{error:'Invalid request origin.'}); }
    const configured = String(process.env.MCP_ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
    const allowed = new Set([
      'https://chatgpt.com',
      'https://chat.openai.com',
      'https://claude.ai',
      'https://www.claude.ai',
      String(process.env.URL || '').replace(/\/$/,''),
      ...configured
    ].filter(value => value.startsWith('https://')));
    if (!allowed.has(origin)) return reply(403,{error:'Request origin is not allowed.'});
  }
  let request;
  try { request = JSON.parse(event.body || '{}'); } catch { return reply(400, { error:'Invalid JSON-RPC body.' }); }
  const id = request.id ?? null;
  const params = request.params || {};
  const protocolVersionHeader = event.headers?.['mcp-protocol-version'] || event.headers?.['MCP-Protocol-Version'] || '';
  const send = (status, body, extra = {}) => reply(status, body, { ...(protocolVersionHeader ? { 'MCP-Protocol-Version': protocolVersionHeader } : {}), ...extra });
  if (!await authorized(event)) {
    const origin = String(process.env.URL || process.env.DEPLOY_PRIME_URL || '').replace(/\/$/, '');
    const metadata = origin + '/.well-known/oauth-protected-resource';
    const challenge = 'Bearer resource_metadata="' + metadata + '", scope="openid email profile"';
    // MCP clients use this tool-result metadata to open the OAuth linking flow.
    if (request.method === 'tools/call' && id !== null) {
      return send(200, rpcResult(id, {
        isError:true,
        content:[{type:'text',text:'Connect your Supabase account and confirm your existing administrator login to use Movie Studio.'}],
        _meta:{'mcp/www_authenticate':[challenge]}
      }));
    }
    return send(401, { error:'Supabase OAuth sign-in and an active administrator session are required.' }, {
      'WWW-Authenticate': challenge
    });
  }
  try {
    if (request.jsonrpc !== '2.0' || typeof request.method !== 'string') return send(400, rpcError(id,-32600,'Invalid JSON-RPC request.'));
    if (request.method === 'notifications/initialized' || request.method === 'notifications/cancelled') return send(202, '');
    if (request.method === 'initialize') return send(200, rpcResult(id,{
      protocolVersion: params.protocolVersion || '2025-11-25',
      capabilities:{ tools:{listChanged:false}, resources:{subscribe:false,listChanged:false} },
      serverInfo:{name:'movie-studio',version:'1.1.0'},
      instructions:'Use this app to create and manage videos in the user’s existing Movie Studio. ChatGPT writes the screenplay in the conversation, saves it with import_movie_screenplay, preflights the complete 111-scene/600-second script, and only queues GPU rendering after explicit user confirmation. After an episode is approved, promote its saved screenplay snapshot to canonical continuity before creating the next episode. Render ready episodes using show_movie_episode_player so the video appears in the conversation widget, not as a text URL.'
    }), {'MCP-Protocol-Version':params.protocolVersion || '2025-11-25'});
    if (request.method === 'ping') return send(200,rpcResult(id,{}));
    if (request.method === 'tools/list') return send(200,rpcResult(id,{tools}));
    if (request.method === 'resources/list') return send(200,rpcResult(id,{resources:[{uri:RESOURCE_URI,name:'Movie Studio episode player',mimeType:'text/html;profile=mcp-app'}]}));
    if (request.method === 'resources/read') {
      if (params.uri !== RESOURCE_URI) return send(200,rpcError(id,-32002,'Resource not found.'));
      return send(200,rpcResult(id,{contents:[{uri:RESOURCE_URI,mimeType:'text/html;profile=mcp-app',text:widgetHtml(),_meta:{ui:{prefersBorder:true,domain:String(process.env.URL||'').replace(/\/$/,''),csp:{connectDomains:[process.env.SUPABASE_URL,process.env.R2_ENDPOINT].filter(Boolean),resourceDomains:[process.env.SUPABASE_URL,process.env.R2_ENDPOINT].filter(Boolean)}}}}]}));
    }
    if (request.method === 'tools/call') {
      const name=String(params.name||''); const args=params.arguments||{};
      const result=await invokeTool(name,args);
      if(name==='show_movie_episode_player') {
        const { video_url: privateVideoUrl, ...publicEpisode } = result.episode || {};
        return send(200,rpcResult(id,textResult('The completed episode is ready in the embedded Movie Studio player.',{episode:publicEpisode},{'openai/outputTemplate':RESOURCE_URI,'ui/resourceUri':RESOURCE_URI,privateContent:{episode:{video_url:privateVideoUrl}}})));
      }
      if(name==='get_movie_episode_download') return send(200,rpcResult(id,textResult('A secure temporary download is ready for the player.',{filename:result.episode?.download_filename},{privateContent:{download_url:result.episode?.download_url}})));
      return send(200,rpcResult(id,textResult(JSON.stringify(result, (key, value) => typeof value === 'string' ? value.replace(/https?:\/\/[^\s"\\]+/g, '[private media URL]') : value),result)));
    }
    return send(200,rpcError(id,-32601,'Method not found.'));
  } catch(error) {
    return send(200,rpcResult(id,{isError:true,content:[{type:'text',text:String(error?.message||'Movie Studio app request failed.').slice(0,1000)}]}));
  }
}
