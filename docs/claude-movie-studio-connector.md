# Connect the existing Movie Studio to Claude

This is a remote MCP connector for the existing All Ads Manager Movie Studio. It does not create a new database, storage bucket, GPU worker, or production system. The MCP server calls the existing Movie Studio bridge and Episode Library.

## Existing project identity

- Supabase project: `ftwhcqrtmfxdzokmudvu`
- Region: `eu-west-1`
- Netlify site: `https://extraordinary-choux-e71984.netlify.app`
- MCP endpoint: `https://extraordinary-choux-e71984.netlify.app/mcp`
- OAuth protected-resource metadata: `https://extraordinary-choux-e71984.netlify.app/.well-known/oauth-protected-resource`
- Supabase OAuth discovery: `https://ftwhcqrtmfxdzokmudvu.supabase.co/.well-known/oauth-authorization-server/auth/v1`

## Supabase OAuth server configuration

The admin-session binding migration is already applied to the existing project. It does not enable the Supabase OAuth server itself.

In the Supabase Dashboard for project `ftwhcqrtmfxdzokmudvu`:

1. Open Authentication → OAuth Server and enable the OAuth 2.1 server.
2. Enable dynamic client registration. Claude's remote MCP connector needs to register its OAuth client.
3. Set Authorization Path to `/oauth/consent.html`.
4. In Authentication → URL Configuration, set the Site URL to the deployed Netlify site origin.
5. Ensure the project's JWT signing key is asymmetric (ES256 or RS256), as required by Supabase's MCP authentication guidance.
6. Save the settings, then verify the discovery URL above returns OAuth metadata including authorization, token, registration, and JWKS endpoints.

The discovery URL returns 404 while the OAuth server is disabled or not exposed. Do not create another Supabase project to resolve that.

## Deploy the application branch

The MCP routes and consent page are in the GitHub branch `safety/kaggle-worker-opt-in` of `johnpmow-a11y/loquacious-dango-7cb543`. The branch contains Netlify redirects for `/mcp` and `/.well-known/oauth-protected-resource`.

The branch must be deployed to the existing Netlify site before the connector can work. Do not replace the existing site's environment variables. Required server-side values are documented in `docs/movie-studio-chatgpt-app.md`; the Supabase project URL must resolve to `ftwhcqrtmfxdzokmudvu`.

## Add the connector in Claude

After the branch is deployed and both metadata endpoints respond correctly:

1. Open Claude and go to Customize → Connectors.
2. Choose Add custom connector.
3. Enter the remote MCP URL: `https://extraordinary-choux-e71984.netlify.app/mcp`.
4. Complete the OAuth authorization flow. The consent page first requires the existing Supabase Auth sign-in and then the existing All Ads Manager administrator password.
5. Return to Claude and enable Movie Studio for the conversation.

Never paste `DRAMA_CHATGPT_API_KEY`, a Supabase service-role key, or any other server secret into Claude. OAuth is the connector authentication method.

## Studio behavior and safety

Claude receives tools to list/create projects and episodes, generate and inspect screenplays, preflight production, check episode status, and display the embedded episode player. The existing 111-scene / 600-second validation, existing GPU queue, worker, audio stages, private storage, and episode finalizer remain in place.

A GPU render only starts after the user explicitly confirms the queue action. Playback, approval, and publication remain separate steps. The embedded player provides playback and a Save action; approval requires completed playback and explicit quality/visual review, and publication requires a separate explicit confirmation.

## Verification checklist

- [ ] Supabase OAuth discovery returns metadata from the existing project.
- [ ] The deployed Netlify `/mcp` endpoint responds to MCP initialization and tool listing after OAuth.
- [ ] The protected-resource metadata points to the same Netlify endpoint and the same Supabase project.
- [ ] Claude completes the Supabase consent round-trip and obtains a valid bearer token.
- [ ] Claude can list the existing Studio projects.
- [ ] The embedded player renders a completed MP4 on the target device.
- [ ] A real GPU render is tested only after the owner explicitly authorizes it.

Do not report the connector as connected until these checks have actually passed.
