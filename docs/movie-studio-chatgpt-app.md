# Movie Studio ChatGPT App — embedded episode player

This integration is a separate ChatGPT MCP App, not a Custom GPT OpenAPI Action. It reuses the existing Movie Studio screenplay bridge, episode library, private media storage, generation queue, and finalizer.

## What the app provides

- `list_movie_projects`: discover existing Movie Studio projects.
- `create_movie_project` and `create_movie_episode`: create a new Studio project and its next sequential draft episode through the existing Episode Library.
- `create_movie_screenplay` and `get_movie_screenplay_job`: create and track a 10-minute screenplay through the existing GPT screenplay pipeline.
- `preflight_movie_production`: validate the complete 111-scene / 600-second plan without GPU work.
- `queue_movie_production`: submit scenes to the existing GPU queue only after explicit user confirmation.
- `get_movie_episode_status`: read rendering progress.
- `show_movie_episode_player`: render a completed MP4 in an inline ChatGPT UI component. The signed video address is returned only in MCP tool-result `_meta.privateContent`, which is delivered to the widget and hidden from the model; the model-visible `structuredContent` contains episode metadata without media URLs.
- `get_movie_episode_download`: issue a short-lived signed attachment URL for the player’s Save action; the URL stays in the player data and is not printed in chat.
- The player has native video controls and a Save control.
- The player only enables approval after the video reaches its end and the user checks both quality and visual-review confirmations.
- Publish is a separate explicit action and requires an already approved episode.

## Server endpoint and authentication

After deploying this branch to the existing Netlify site, configure the existing server-side environment variables used by the Movie Studio bridge:

- `DRAMA_CHATGPT_API_KEY`: random secret of at least 32 characters. The MCP endpoint and the existing screenplay bridge use this same server-side secret.
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `URL`: the deployed Netlify site URL.
- Existing private worker / scheduler configuration remains unchanged.

Do not put the API key in the repository, browser widget, prompts, or public frontend.

Configure a custom MCP app in ChatGPT using this endpoint:

`https://<your-deployed-netlify-host>/.netlify/functions/movie-studio-mcp`

Use the same `DRAMA_CHATGPT_API_KEY` as the Bearer credential in the ChatGPT app connection. The exact MCP URL (including path) must be used consistently when registering the app.

## Intended conversation flow

1. Ask ChatGPT to create a movie or episode in the existing Studio.
2. The app discovers the selected project and episode, submits the screenplay through the existing bridge, and polls the existing job/episode status tools.
3. The existing Studio scene queue, GPU worker, audio pipeline, 600-second finalizer, and private storage remain the production path.
4. When the episode status reports a ready MP4, call `show_movie_episode_player`. ChatGPT renders the player UI in the conversation instead of presenting a URL in its message.
5. The user can play and save the video in the player. For publication, the user must complete playback, explicitly confirm quality and visual review, approve, and then explicitly confirm publishing to the Home feed.

## Security boundaries

- The browser component receives only the short-lived signed media URL needed for playback through widget-only `_meta.privateContent`; model-visible content and `structuredContent` never contain signed playback or download URLs. Storage object paths and service-role credentials remain server-side.
- The app credential sent to the Episode Library is separately scoped to the `approve` and `publish` actions. The scheduler's internal credential remains unable to approve or publish.
- The Episode Library still enforces ready status, media existence, quality review, visual review, prior approval, and publication-state checks.
- No automatic GPU render, approval, or publication is triggered by connecting the app.
- This integration does not deploy itself or change live Netlify environment variables.

## Verification status and limitations

CI tests cover MCP initialization, tool discovery, player resource delivery, ready-episode rendering, no-URL text output, and explicit publication confirmation. A deployed ChatGPT app connection, iOS rendering, live GPU render, MP4 playback, and actual feed publication must still be verified against the deployed site. A widget player is an embedded app surface inside the conversation; it is not a native MP4 attachment in the chat transcript.

## ChatGPT account compatibility

The custom MCP App is the intended in-conversation integration. OpenAI currently documents custom MCP server connections and full write-capable MCP support for ChatGPT Business and Enterprise/Edu on the web. Pro can connect custom MCP servers for read/fetch only; the Movie Studio needs write actions to create screenplays, queue GPU scenes, approve, and publish. Free is not listed as eligible for custom MCP connections. OpenAI also documents that custom MCP connections are not created from the ChatGPT mobile app.

Therefore this app's backend and player can be prepared in this repository, but it cannot be attached to the user's current Free ChatGPT account from the iPhone app. The eligible connection path is ChatGPT Business or Enterprise/Edu on the web, then add the public HTTPS endpoint above with Bearer authentication. A Pro connection would not be sufficient for the Studio's write actions. This is an OpenAI account-access rule, not a limitation of the user's GPU, storage, or Studio.
