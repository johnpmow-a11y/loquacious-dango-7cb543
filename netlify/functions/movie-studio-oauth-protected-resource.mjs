export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode:204, headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type'}, body:'' };
  if (event.httpMethod !== 'GET') return { statusCode:405, headers:{'Content-Type':'application/json','Allow':'GET, OPTIONS'}, body:JSON.stringify({error:'Method not allowed.'}) };
  const origin = String(process.env.URL || process.env.DEPLOY_PRIME_URL || '').replace(/\/$/,'');
  const supabase = String(process.env.SUPABASE_URL || '').replace(/\/$/,'');
  if (!origin.startsWith('https://') || !supabase.startsWith('https://')) return { statusCode:503, headers:{'Content-Type':'application/json','Cache-Control':'no-store'}, body:JSON.stringify({error:'Movie Studio OAuth discovery is not configured.'}) };
  return { statusCode:200, headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=300','Access-Control-Allow-Origin':'*'}, body:JSON.stringify({
    resource: origin + '/mcp',
    authorization_servers: [supabase + '/auth/v1'],
    bearer_methods_supported: ['header'],
    scopes_supported: ['openid', 'email', 'profile'],
    resource_documentation: origin + '/docs/movie-studio-chatgpt-app.md'
  }) };
}
