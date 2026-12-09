import { timingSafeEqual } from 'node:crypto';
import { getInternalSchedulerSecret } from './_lib/drama-scheduler-auth.mjs';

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

function authorized(event) {
  const expected = String(process.env.DRAMA_CHATGPT_API_KEY || '');
  const supplied = String(event.headers?.authorization || event.headers?.Authorization || '').match(/^Bearer\s+(.+)$/i)?.[1] || '';
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length >= 32 && a.length === b.length && timingSafeEqual(a, b);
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
 const api=window.openai; const state={episode:null,ended:false,approved:false};
 const el=id=>document.getElementById(id);
 function call(name,args){if(!api?.callTool)throw new Error('This ChatGPT client does not expose the app tool bridge.');return api.callTool({name,arguments:args});}
 function show(data){
  const e=data?.episode||data?.structuredContent?.episode||api?.toolOutput?.structuredContent?.episode||api?.toolOutput?.episode;
  if(!e)return;
  state.episode=e; el('title').textContent='Episode '+String(e.episode_number||'')+': '+(e.title||'Untitled');
  el('meta').textContent=(e.status||'')+' · '+(e.production_status||'')+' · '+(e.runtime_seconds?e.runtime_seconds+' seconds':'');
  if(e.video_url){el('player').src=e.video_url;el('save').href=e.video_url;el('save').download='episode-'+String(e.episode_number||'video')+'.mp4';}
  else {el('meta').textContent='The finished video is not ready yet. Refresh episode status after rendering completes.';el('save').hidden=true;}
  el('publishPanel').hidden=!e.video_url;
  state.approved=Boolean(e.approved);
  el('approve').textContent=state.approved?'Approved':'Approve episode';
  updateButtons();
 }
 function updateButtons(){const checks=el('quality').checked&&el('visual').checked&&state.ended&&!state.approved;el('approve').disabled=!checks;el('publish').disabled=!state.approved||!el('quality').checked||!el('visual').checked;}
 el('player').addEventListener('ended',()=>{state.ended=true;updateButtons();el('status').textContent='Playback reached the end. Complete the review confirmations to approve.';});
 el('quality').addEventListener('change',updateButtons);el('visual').addEventListener('change',updateButtons);
 el('approve').addEventListener('click',async()=>{try{el('status').textContent='Recording approval…';await call('approve_movie_episode',{episode_id:state.episode.id,playback_verified:state.ended,quality_check_passed:el('quality').checked,visual_reviewed:el('visual').checked});state.approved=true;updateButtons();el('approve').textContent='Approved';el('status').textContent='Episode approved. You can now publish it to Home.';}catch(e){el('status').textContent=e.message||'Approval failed.';}});
 el('publish').addEventListener('click',async()=>{if(!confirm('Publish this approved episode to the Studio Home feed?'))return;try{el('status').textContent='Publishing…';await call('publish_movie_episode',{episode_id:state.episode.id,playback_verified:state.ended,quality_check_passed:el('quality').checked,visual_reviewed:el('visual').checked,confirm_publish:true});el('status').textContent='Published to the Home feed.';el('publish').disabled=true;}catch(e){el('status').textContent=e.message||'Publication failed.';}});
 if(api?.toolOutput)show(api.toolOutput);
 window.addEventListener('message',event=>{if(event.data?.type==='ui/notifications/tool-result')show(event.data.params?.result);});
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
  const secret = getInternalSchedulerSecret();
  if (!base.startsWith('https://') || secret.length < 32) throw new Error('Private Movie Studio service is not configured.');
  const response = await fetch(base + '/.netlify/functions/drama-episodes', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...args, internal_scheduler_secret: secret }),
    cache: 'no-store', signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Episode action failed.');
  return data;
}

const tools = [
  { name:'list_movie_projects', description:'List existing Movie Studio projects.', inputSchema:{type:'object',properties:{},additionalProperties:false}, annotations:{readOnlyHint:true} },
  { name:'get_movie_episode_status', description:'Get render progress and readiness for an existing episode.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'}},required:['episode_id'],additionalProperties:false}, annotations:{readOnlyHint:true} },
  { name:'show_movie_episode_player', description:'Render a ready Movie Studio MP4 directly inside this ChatGPT conversation with playback, Save, and review/publish controls. Call this after the episode is ready.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'}},required:['episode_id'],additionalProperties:false}, annotations:{readOnlyHint:true}, _meta:{ui:{resourceUri:RESOURCE_URI},'openai/outputTemplate':RESOURCE_URI} },
  { name:'approve_movie_episode', description:'Approve an episode only after the embedded player reached the end and the user confirmed quality and visual review.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'},playback_verified:{type:'boolean'},quality_check_passed:{type:'boolean'},visual_reviewed:{type:'boolean'}},required:['episode_id','playback_verified','quality_check_passed','visual_reviewed'],additionalProperties:false}, annotations:{destructiveHint:false} },
  { name:'publish_movie_episode', description:'Publish an already approved and fully reviewed episode to the Movie Studio Home feed after explicit user confirmation.', inputSchema:{type:'object',properties:{episode_id:{type:'string',format:'uuid'},playback_verified:{type:'boolean'},quality_check_passed:{type:'boolean'},visual_reviewed:{type:'boolean'},confirm_publish:{type:'boolean'}},required:['episode_id','playback_verified','quality_check_passed','visual_reviewed','confirm_publish'],additionalProperties:false}, annotations:{destructiveHint:false} }
];

async function invokeTool(name, args) {
  if (name === 'list_movie_projects') return await callBridge('?projects=1');
  if (name === 'get_movie_episode_status' || name === 'show_movie_episode_player') {
    const data = await callBridge('?episode_id=' + encodeURIComponent(String(args.episode_id || '')));
    if (name === 'show_movie_episode_player' && !data.episode?.video_url) throw new Error('This episode is not ready for playback. The finished MP4 has not been registered yet.');
    return data;
  }
  if (name === 'approve_movie_episode') {
    if (args.playback_verified !== true || args.quality_check_passed !== true || args.visual_reviewed !== true) throw new Error('Approval requires completed playback and explicit quality and visual review.');
    return await callEpisodeAction('approve', args);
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
  if (!authorized(event)) return reply(401, { error:'Valid Movie Studio app credentials are required.' });
  if (event.httpMethod === 'GET') return reply(200, { name:'Movie Studio MCP', version:'1.0.0', transport:'streamable-http', endpoint:'POST' });
  if (event.httpMethod !== 'POST') return reply(405, { error:'Method not allowed.' });
  let request;
  try { request = JSON.parse(event.body || '{}'); } catch { return reply(400, { error:'Invalid JSON-RPC body.' }); }
  const id = request.id ?? null;
  try {
    if (request.jsonrpc !== '2.0' || typeof request.method !== 'string') return reply(400, rpcError(id,-32600,'Invalid JSON-RPC request.'));
    const params = request.params || {};
    if (request.method === 'notifications/initialized' || request.method === 'notifications/cancelled') return reply(202, '');
    if (request.method === 'initialize') return reply(200, rpcResult(id,{
      protocolVersion: params.protocolVersion || '2025-06-18',
      capabilities:{ tools:{listChanged:false}, resources:{subscribe:false,listChanged:false} },
      serverInfo:{name:'movie-studio-chatgpt',version:'1.0.0'},
      instructions:'Use this app to create and manage videos in the user’s existing Movie Studio. Render ready episodes using show_movie_episode_player so the video appears in the conversation widget, not as a text URL.'
    }), {'MCP-Protocol-Version':'2025-06-18'});
    if (request.method === 'ping') return reply(200,rpcResult(id,{}));
    if (request.method === 'tools/list') return reply(200,rpcResult(id,{tools}));
    if (request.method === 'resources/list') return reply(200,rpcResult(id,{resources:[{uri:RESOURCE_URI,name:'Movie Studio episode player',mimeType:'text/html;profile=mcp-app'}]}));
    if (request.method === 'resources/read') {
      if (params.uri !== RESOURCE_URI) return reply(200,rpcError(id,-32002,'Resource not found.'));
      return reply(200,rpcResult(id,{contents:[{uri:RESOURCE_URI,mimeType:'text/html;profile=mcp-app',text:widgetHtml(),_meta:{ui:{prefersBorder:true,domain:String(process.env.URL||'').replace(/^https:\/\//,'').replace(/\/$/,'')}}}]}));
    }
    if (request.method === 'tools/call') {
      const name=String(params.name||''); const args=params.arguments||{};
      const result=await invokeTool(name,args);
      if(name==='show_movie_episode_player') return reply(200,rpcResult(id,textResult('The completed episode is ready in the embedded Movie Studio player.',{episode:result.episode},{'openai/outputTemplate':RESOURCE_URI,'ui/resourceUri':RESOURCE_URI})));
      return reply(200,rpcResult(id,textResult(JSON.stringify(result),result)));
    }
    return reply(200,rpcError(id,-32601,'Method not found.'));
  } catch(error) {
    return reply(200,rpcResult(id,{isError:true,content:[{type:'text',text:String(error?.message||'Movie Studio app request failed.').slice(0,1000)}]}));
  }
}
