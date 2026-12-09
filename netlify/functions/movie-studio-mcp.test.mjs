import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from './movie-studio-mcp.mjs';
import { handler as resourceHandler } from './movie-studio-oauth-protected-resource.mjs';

process.env.NODE_ENV='test';
const secret='movie-studio-mcp-test-secret-at-least-thirty-two-characters';
const episodeId='55555555-5555-4555-8555-555555555555';
function event(body, authorization='Bearer '+secret) {
  return {httpMethod:'POST',headers:{authorization},body:JSON.stringify(body)};
}
test('Movie Studio MCP requires its bearer credential',async()=>{
  const old=process.env.DRAMA_CHATGPT_API_KEY;process.env.DRAMA_CHATGPT_API_KEY=secret;
  try { const r=await handler(event({jsonrpc:'2.0',id:1,method:'tools/list'},'Bearer wrong'));assert.equal(r.statusCode,401); }
  finally { if(old===undefined)delete process.env.DRAMA_CHATGPT_API_KEY;else process.env.DRAMA_CHATGPT_API_KEY=old; }
});
test('Movie Studio MCP rejects untrusted browser origins',async()=>{
  const old=process.env.DRAMA_CHATGPT_API_KEY;process.env.DRAMA_CHATGPT_API_KEY=secret;
  try{
    const r=await handler({httpMethod:'POST',headers:{authorization:'Bearer '+secret,origin:'https://attacker.example'},body:JSON.stringify({jsonrpc:'2.0',id:9,method:'tools/list'})});
    assert.equal(r.statusCode,403);
  }finally{if(old===undefined)delete process.env.DRAMA_CHATGPT_API_KEY;else process.env.DRAMA_CHATGPT_API_KEY=old;}
});


test('Movie Studio MCP accepts the Claude web origin while still rejecting untrusted origins',async()=>{
  const old=process.env.DRAMA_CHATGPT_API_KEY;process.env.DRAMA_CHATGPT_API_KEY=secret;
  try{
    const r=await handler({httpMethod:'POST',headers:{authorization:'Bearer '+secret,origin:'https://claude.ai'},body:JSON.stringify({jsonrpc:'2.0',id:12,method:'tools/list'})});
    assert.equal(r.statusCode,200);
  }finally{if(old===undefined)delete process.env.DRAMA_CHATGPT_API_KEY;else process.env.DRAMA_CHATGPT_API_KEY=old;}
});

test('Movie Studio MCP initializes and advertises the embedded player resource',async()=>{
  const old=process.env.DRAMA_CHATGPT_API_KEY;process.env.DRAMA_CHATGPT_API_KEY=secret;
  try {
    const init=await handler(event({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}}));
    assert.equal(JSON.parse(init.body).result.serverInfo.name,'movie-studio');
    assert.equal(init.headers['MCP-Protocol-Version'],'2025-06-18');
    const get=await handler({httpMethod:'GET',headers:{authorization:'Bearer '+secret}});
    assert.equal(get.statusCode,405);
    const listed=await handler(event({jsonrpc:'2.0',id:2,method:'tools/list'}));
    const tools=JSON.parse(listed.body).result.tools;
    const player=tools.find(x=>x.name==='show_movie_episode_player');
    assert.equal(player._meta.ui.resourceUri,'ui://movie-studio/episode-player-v1.html');
    assert.deepEqual(player._meta.securitySchemes,[{type:'oauth2',scopes:['openid','email','profile']}]);
    assert.equal(player.securitySchemes,undefined);
    assert.equal(tools.some(x=>x.name==='publish_movie_episode'),true);
    assert.deepEqual(tools.find(x=>x.name==='publish_movie_episode')._meta.securitySchemes,[{type:'oauth2',scopes:['openid','email','profile']}]);
    assert.deepEqual(tools.find(x=>x.name==='approve_movie_episode')._meta.ui.visibility,['app']);
    assert.deepEqual(tools.find(x=>x.name==='publish_movie_episode')._meta.ui.visibility,['app']);
    assert.equal(tools.some(x=>x.name==='create_movie_screenplay'),true);
    assert.equal(tools.some(x=>x.name==='create_movie_project'),true);
    assert.equal(tools.some(x=>x.name==='create_movie_episode'),true);
    assert.equal(tools.some(x=>x.name==='get_movie_episode_download'),true);
    assert.deepEqual(tools.find(x=>x.name==='get_movie_episode_download')._meta.ui.visibility,['app']);
    assert.equal(tools.some(x=>x.name==='preflight_movie_production'),true);
    assert.equal(tools.some(x=>x.name==='queue_movie_production'),true);
    const resource=await handler(event({jsonrpc:'2.0',id:3,method:'resources/read',params:{uri:'ui://movie-studio/episode-player-v1.html'}}));
    const html=JSON.parse(resource.body).result.contents[0].text;
    assert.match(html,/<video id="player" controls playsinline/);
    assert.match(html,/Save video/);
    assert.match(html,/Publish to Home feed/);
    assert.match(html,/ui\/initialize/);
    assert.match(html,/ui\/notifications\/initialized/);
    assert.match(html,/ui\/notifications\/tool-result/);
    assert.match(html,/request\('tools\/call'/);
    assert.doesNotMatch(html,/api\?\.callTool/);
  } finally { if(old===undefined)delete process.env.DRAMA_CHATGPT_API_KEY;else process.env.DRAMA_CHATGPT_API_KEY=old; }
});
test('ready episode is returned to the embedded player as structured data, not a URL message',async()=>{
  const old={key:process.env.DRAMA_CHATGPT_API_KEY,url:process.env.URL};const originalFetch=globalThis.fetch;
  process.env.DRAMA_CHATGPT_API_KEY=secret;process.env.URL='https://studio.example';
  globalThis.fetch=async url=>{
    assert.match(String(url),/drama-chatgpt-bridge\?episode_id=/);
    return new Response(JSON.stringify({ok:true,episode:{id:episodeId,episode_number:1,title:'Pilot',status:'ready',video_url:'https://private.example/signed.mp4',approved:false}}),{status:200});
  };
  try {
    const r=await handler(event({jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'show_movie_episode_player',arguments:{episode_id:episodeId}}}));
    const data=JSON.parse(r.body).result;
    assert.equal(data.structuredContent.episode.video_url,undefined);
    assert.equal(data._meta.privateContent.episode.video_url,'https://private.example/signed.mp4');
    assert.match(data.content[0].text,/embedded Movie Studio player/);
    assert.equal(JSON.stringify({content:data.content,structuredContent:data.structuredContent}).includes('https://'),false);
  } finally {globalThis.fetch=originalFetch;if(old.key===undefined)delete process.env.DRAMA_CHATGPT_API_KEY;else process.env.DRAMA_CHATGPT_API_KEY=old.key;if(old.url===undefined)delete process.env.URL;else process.env.URL=old.url;}
});
test('Movie Studio app never publishes without explicit confirmation and completed review',async()=>{
  const old=process.env.DRAMA_CHATGPT_API_KEY;process.env.DRAMA_CHATGPT_API_KEY=secret;
  try {
    const r=await handler(event({jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'publish_movie_episode',arguments:{episode_id:episodeId,confirm_publish:false,playback_verified:true,quality_check_passed:true,visual_reviewed:true}}}));
    assert.equal(JSON.parse(r.body).result.isError,true);
    assert.match(JSON.parse(r.body).result.content[0].text,/explicit confirmation/);
  } finally {if(old===undefined)delete process.env.DRAMA_CHATGPT_API_KEY;else process.env.DRAMA_CHATGPT_API_KEY=old;}
});

test('Movie Studio GPU queue requires explicit confirmation before any bridge call',async()=>{
  const old={key:process.env.DRAMA_CHATGPT_API_KEY,url:process.env.URL};const originalFetch=globalThis.fetch;
  process.env.DRAMA_CHATGPT_API_KEY=secret;process.env.URL='https://studio.example';
  let called=false;globalThis.fetch=async()=>{called=true;throw new Error('queue should not run');};
  try{
    const r=await handler(event({jsonrpc:'2.0',id:6,method:'tools/call',params:{name:'queue_movie_production',arguments:{job_id:episodeId,project_id:episodeId,episode_id:episodeId,confirm_gpu_generation:false}}}));
    assert.equal(JSON.parse(r.body).result.isError,true);
    assert.equal(called,false);
  }finally{globalThis.fetch=originalFetch;if(old.key===undefined)delete process.env.DRAMA_CHATGPT_API_KEY;else process.env.DRAMA_CHATGPT_API_KEY=old.key;if(old.url===undefined)delete process.env.URL;else process.env.URL=old.url;}
});

test('project and episode creation route through the existing Studio bridge',async()=>{
 const old={key:process.env.DRAMA_CHATGPT_API_KEY,url:process.env.URL};const originalFetch=globalThis.fetch;
 process.env.DRAMA_CHATGPT_API_KEY=secret;process.env.URL='https://studio.example';
 const calls=[];globalThis.fetch=async(url,options)=>{calls.push({url:String(url),body:JSON.parse(options.body)});return new Response(JSON.stringify({ok:true,project:{id:episodeId},episode:{id:episodeId}}),{status:200});};
 try{
  await handler(event({jsonrpc:'2.0',id:7,method:'tools/call',params:{name:'create_movie_project',arguments:{title:'Test Movie',genre:'Comedy',logline:'A test'}}}));
  await handler(event({jsonrpc:'2.0',id:8,method:'tools/call',params:{name:'create_movie_episode',arguments:{project_id:episodeId,episode_number:1,title:'Pilot'}}}));
  assert.equal(calls.length,2);
  assert.equal(calls[0].body.action,'create_project');
  assert.equal(calls[1].body.action,'create_episode');
  assert.equal(calls[1].body.movie_project_id,episodeId);
  assert.ok(calls[1].body.release_at);
 }finally{globalThis.fetch=originalFetch;if(old.key===undefined)delete process.env.DRAMA_CHATGPT_API_KEY;else process.env.DRAMA_CHATGPT_API_KEY=old.key;if(old.url===undefined)delete process.env.URL;else process.env.URL=old.url;}
});

test('download URL is returned only as structured player data',async()=>{
 const old={key:process.env.DRAMA_CHATGPT_API_KEY,url:process.env.URL};const originalFetch=globalThis.fetch;
 process.env.DRAMA_CHATGPT_API_KEY=secret;process.env.URL='https://studio.example';
 globalThis.fetch=async url=>{
  assert.match(String(url),/episode_id=.*download=1/);
  return new Response(JSON.stringify({ok:true,episode:{id:episodeId,download_url:'https://private.example/episode.mp4?token=secret',download_filename:'episode-1.mp4'}}),{status:200});
 };
 try{
  const r=await handler(event({jsonrpc:'2.0',id:9,method:'tools/call',params:{name:'get_movie_episode_download',arguments:{episode_id:episodeId}}}));
  const result=JSON.parse(r.body).result;
  assert.equal(result.structuredContent.download_url,undefined);
  assert.equal(result._meta.privateContent.download_url,'https://private.example/episode.mp4?token=secret');
  assert.equal(JSON.stringify({content:result.content,structuredContent:result.structuredContent}).includes('https://'),false);
 }finally{globalThis.fetch=originalFetch;if(old.key===undefined)delete process.env.DRAMA_CHATGPT_API_KEY;else process.env.DRAMA_CHATGPT_API_KEY=old.key;if(old.url===undefined)delete process.env.URL;else process.env.URL=old.url;}
});

test('Movie Studio MCP returns the OAuth discovery challenge and a tool-level linking response',async()=>{
  const old=process.env.URL;process.env.URL='https://studio.example';
  try{
    const r=await handler({httpMethod:'POST',headers:{},body:JSON.stringify({jsonrpc:'2.0',id:10,method:'tools/list'})});
    assert.equal(r.statusCode,401);
    assert.match(r.headers['WWW-Authenticate'],/resource_metadata="https:\/\/studio\.example\/\.well-known\/oauth-protected-resource"/);
    const call=await handler({httpMethod:'POST',headers:{},body:JSON.stringify({jsonrpc:'2.0',id:11,method:'tools/call',params:{name:'list_movie_projects',arguments:{}}})});
    assert.equal(call.statusCode,200);
    const result=JSON.parse(call.body).result;
    assert.equal(result.isError,true);
    assert.deepEqual(result._meta['mcp/www_authenticate'],[r.headers['WWW-Authenticate']]);
  }finally{if(old===undefined)delete process.env.URL;else process.env.URL=old;}
});

test('Movie Studio OAuth resource metadata points ChatGPT to the existing Supabase Auth issuer',async()=>{
  const old={url:process.env.URL,supabase:process.env.SUPABASE_URL};
  process.env.URL='https://studio.example';
  process.env.SUPABASE_URL='https://project.supabase.co';
  try{
    const r=await resourceHandler({httpMethod:'GET',headers:{}});
    assert.equal(r.statusCode,200);
    const data=JSON.parse(r.body);
    assert.equal(data.resource,'https://studio.example/mcp');
    assert.deepEqual(data.authorization_servers,['https://project.supabase.co/auth/v1']);
    assert.deepEqual(data.bearer_methods_supported,['header']);
    assert.deepEqual(data.scopes_supported,['openid','email','profile']);
    assert.equal(data.resource_documentation,'https://studio.example/docs/movie-studio-chatgpt-app.md');
  }finally{
    if(old.url===undefined)delete process.env.URL;else process.env.URL=old.url;
    if(old.supabase===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=old.supabase;
  }
});
