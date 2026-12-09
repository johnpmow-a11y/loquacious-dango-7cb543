import { createDecipheriv, timingSafeEqual } from "node:crypto";
const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  body: JSON.stringify(body)
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers = (key, extra = {}) => ({
  apikey: key,
  ...(key.startsWith("sb_secret_") ? {} : { Authorization: `Bearer ${key}` }),
  ...extra
});
function dbConfig() {
  const url = String(process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) throw new Error("Movie Studio server configuration is missing.");
  return { url, key };
}
async function requireAdmin(token, internalSecret = "") {
  const expectedSecret = String(process.env.DRAMA_SCHEDULER_SECRET || "");
  const suppliedSecret = String(internalSecret || "");
  if (expectedSecret.length >= 32 && suppliedSecret.length === expectedSecret.length &&
      timingSafeEqual(Buffer.from(suppliedSecret), Buffer.from(expectedSecret))) return true;
  if (!UUID.test(token)) return false;
  const { url, key } = dbConfig();
  const response = await fetch(`${url}/rest/v1/admin_sessions?select=token&token=eq.${encodeURIComponent(token)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`, {
    headers: headers(key), signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("Could not verify administrator session.");
  const rows = await response.json();
  return Array.isArray(rows) && rows.length > 0;
}
async function configuredOpenAIKey() {
  const environmentKey = String(process.env.OPENAI_API_KEY || "").trim();
  let encryptedRowFound = false;
  try {
    const { url, key } = dbConfig();
    const response = await fetch(
      `${url}/rest/v1/aam_ai_studio_provider_secrets?select=ciphertext,iv,auth_tag&provider=eq.openai&limit=1`,
      { headers: headers(key), signal: AbortSignal.timeout(7000), cache: "no-store" }
    );
    if (response.status === 404) return environmentKey;
    if (!response.ok) throw new Error("Could not read the encrypted OpenAI Studio key.");
    const rows = await response.json();
    if (!Array.isArray(rows) || !rows.length) return environmentKey;
    encryptedRowFound = true;
    const encryptionHex = String(process.env.AAM_STUDIO_SECRETS_ENCRYPTION_KEY || "");
    if (!/^[a-f0-9]{64}$/i.test(encryptionHex)) {
      throw new Error("AAM_STUDIO_SECRETS_ENCRYPTION_KEY is missing or invalid.");
    }
    const row = rows[0];
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(encryptionHex, "hex"), Buffer.from(row.iv, "base64"));
    decipher.setAuthTag(Buffer.from(row.auth_tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(row.ciphertext, "base64")),
      decipher.final()
    ]).toString("utf8").trim();
  } catch (error) {
    if (encryptedRowFound) throw error;
    if (environmentKey) {
      console.warn("Encrypted OpenAI key lookup unavailable; using the server environment key:", error.message);
      return environmentKey;
    }
    throw error;
  }
}
function extractOutputText(data) {
  if (typeof data.output_text === "string" && data.output_text.trim()) return data.output_text.trim();
  const chunks = [];
  for (const item of data.output || []) {
    if (item.type !== "message") continue;
    for (const part of item.content || []) if (part.type === "output_text" && part.text) chunks.push(part.text);
  }
  return chunks.join("\n").trim();
}
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
function validateSceneStructure(screenplay, characters) {
  const scenes = screenplay?.scenes;
  if (!Array.isArray(scenes) || scenes.length !== 111) {
    return "The episode must contain exactly 111 scenes.";
  }
  const sceneDuration = 600 / 111;
  const ordered = [...scenes].sort((a, b) => Number(a?.scene_number) - Number(b?.scene_number));
  const malformedScene = ordered.some((scene, index) => {
    if (!scene || typeof scene !== "object" || Array.isArray(scene)) return true;
    const duration = Number(scene.duration_seconds);
    const dialogue = scene.dialogue;
    const sceneCharacters = scene.characters;
    const requiredSceneText = [scene.location, scene.action, scene.time_of_day, scene.continuity_notes];
    const hasMissingSceneText = requiredSceneText.some(value => !String(value || "").trim());
    const placeholderPattern = /\b(?:tbd|todo|placeholder|insert scene|scene description here|to be determined)\b/i;
    const hasPlaceholder = requiredSceneText.some(value => placeholderPattern.test(String(value || "")))
      || (Array.isArray(dialogue) && dialogue.some(line => placeholderPattern.test(String(line?.text || ""))));
    const validSceneCharacters = Array.isArray(sceneCharacters)
      && sceneCharacters.length > 0
      && sceneCharacters.every(name => typeof name === "string" && name.trim() && Object.hasOwn(characters, name.trim()))
      && new Set(sceneCharacters.map(name => String(name).trim().toLocaleLowerCase("en-US"))).size === sceneCharacters.length;
    const sceneCharacterSet = validSceneCharacters ? new Set(sceneCharacters.map(name => name.trim())) : new Set();
    return Number(scene.scene_number) !== index + 1
      || !Number.isFinite(duration)
      || Math.abs(duration - sceneDuration) > 0.01
      || hasMissingSceneText
      || hasPlaceholder
      || !validSceneCharacters
      || !Array.isArray(dialogue)
      || dialogue.length === 0
      || dialogue.some(line => !line || typeof line !== "object"
        || !String(line.speaker || "").trim()
        || !String(line.text || "").trim()
        || !sceneCharacterSet.has(String(line.speaker || "").trim())
        || !Object.hasOwn(characters, String(line.speaker || "").trim()));
  });
  const total = ordered.reduce((sum, scene) => sum + Number(scene?.duration_seconds), 0);
  if (malformedScene || !Number.isFinite(total) || Math.abs(total - 600) > 0.1) {
    return "One or more scenes failed completeness, cast/dialogue, numbering, placeholder or exact ten-minute timing validation.";
  }
  return null;
}
export async function handler(event) {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    const body = JSON.parse(event.body || "{}");
    if (!await requireAdmin(String(body.token || ""), String(body.internal_scheduler_secret || ""))) return json(401, { error: "Administrator login required." });
    const idea = String(body.story_idea || "").trim();
    if (idea.length < 5 || idea.length > 12000) return json(400, { error: "Enter at least five characters describing the video you want (maximum 12,000)." });
    const apiKey = await configuredOpenAIKey();
    if (!apiKey) return json(503, { error: "Studio AI is not connected yet. Save an OpenAI key in Admin → AI Studio Provider Keys or configure OPENAI_API_KEY in the server environment." });
    const model = String(process.env.DRAMA_SCREENPLAY_MODEL || "gpt-6.2-astra").trim();
    const baseScreenplay = body.base_screenplay && typeof body.base_screenplay === "object" && !Array.isArray(body.base_screenplay)
      ? body.base_screenplay : null;
    const revisionMode = Boolean(baseScreenplay);
    if (revisionMode) {
      const projectId = String(body.movie_project_id || "");
      const episodeId = String(body.episode_id || "");
      if (!UUID.test(projectId) || !UUID.test(episodeId)) {
        return json(400, { error: "Select a valid movie project and episode before revising this screenplay. Nothing was changed." });
      }
      const { url, key } = dbConfig();
      const episodeResponse = await fetch(
        `${url}/rest/v1/aam_drama_episodes?select=id,movie_project_id,episode_number&id=eq.${encodeURIComponent(episodeId)}&limit=1`,
        { headers: headers(key), signal: AbortSignal.timeout(10000) }
      );
      if (!episodeResponse.ok) return json(502, { error: "Could not verify the selected episode. Nothing was changed." });
      const episodeRows = await episodeResponse.json();
      const episode = Array.isArray(episodeRows) ? episodeRows[0] : null;
      if (!episode || String(episode.movie_project_id) !== projectId) {
        return json(403, { error: "The selected episode does not belong to this movie project. Nothing was changed." });
      }
      if (Number(episode.episode_number) !== Number(baseScreenplay.episode_number)) {
        return json(409, { error: "The screenplay episode number does not match the selected episode. Nothing was changed." });
      }
    }
    const revisionSceneNumbers = revisionMode
      ? [...new Set([...idea.matchAll(/\bscene\s*#?\s*(\d{1,3})\b/gi)].map(match => Number(match[1])))].filter(number => number >= 1 && number <= 111)
      : [];
    const revisionIsGlobal = revisionMode && (
      !revisionSceneNumbers.length
      || /\b(all scenes|every scene|throughout the episode|entire episode|whole episode|all the way through)\b/i.test(idea)
      || /\b(music|soundtrack|ambience|sound effects|sfx|audio mix)\b/i.test(idea)
    );
    if (revisionMode && stableJson(baseScreenplay).length > 180000) {
      return json(413, { error: "The screenplay is too large to revise safely in one request. Nothing was changed." });
    }
    if (revisionMode) {
      const baseCharacters = baseScreenplay?.character_bible?.characters;
      const baseValidationError = baseCharacters && typeof baseCharacters === "object"
        ? validateSceneStructure(baseScreenplay, baseCharacters)
        : "The source screenplay has no valid character bible.";
      if (!Number.isInteger(Number(baseScreenplay.episode_number)) || Number(baseScreenplay.episode_number) < 1
          || !baseScreenplay.production_bible || !baseCharacters || typeof baseCharacters !== "object" || baseValidationError) {
        return json(400, { error: "The source screenplay is incomplete or invalid. Load a complete, valid 111-scene screenplay before requesting a revision. Nothing was changed." });
      }
    }
    const profile = body.production_profile && typeof body.production_profile === "object" ? body.production_profile : {};
    const country = String(profile.country || "Choose the most suitable country").slice(0, 120);
    const language = String(profile.language || "English").slice(0, 120);
    const accent = String(profile.accent || "natural local accent").slice(0, 120);
    const subtitles = String(profile.subtitle_language || language).slice(0, 120);
    const instructions = [
      "You are the All Ads Manager Movie Studio's senior story-development and production-planning intelligence.",
      "Turn the user's plain-language idea into a complete, coherent, original, production-ready ten-minute live-action episode. Do not merely summarize the idea.",
      ...(revisionMode ? [
        "SCREENPLAY REVISION MODE: the user supplied an existing complete screenplay and a new edit instruction. Return the complete revised screenplay JSON, not a summary or patch.",
        "Treat the supplied screenplay as the locked source of truth. Apply the user's requested edit exactly and minimally. Preserve every unaffected scene, event, character, dialogue line, location, shot instruction, wardrobe detail, prop, timing, and continuity fact. Do not rewrite, improve, shorten, expand, reorder or regenerate unrelated content.",
        "Keep the episode number, complete production_bible and complete character_bible byte-for-byte equivalent in meaning to the source. Do not change character identity, appearance, age, voice, wardrobe definitions or the production setting. If the user explicitly requests a change to one of these locked items, do not silently apply it: report that the request conflicts with the current identity/production lock and require an explicit project-level update instead.",
        "If the instruction names a scene number, edit only that scene unless the user explicitly requests related changes elsewhere. If no scene number is named, apply the requested change across the episode only in scenes where the named character, object or element is actually present; leave unrelated scenes unchanged. If the instruction says remove an element, ensure it is absent from the revised visual prompts, action and dialogue, not merely described as removed. Preserve all unrelated details.",
        "If the requested edit cannot be applied without changing protected facts or if the target is ambiguous, return the source screenplay unchanged. Do not guess.",
      ] : []),
      "LANGUAGE UNDERSTANDING: understand the user's request even when it is written in any language, dialect, Nigerian Pidgin, code-switching, informal speech or broken English. Infer the intended meaning without making the user rewrite it, do not mock or flatten their voice, and do not force the story into English. If the production settings language is empty or says Auto-detect, infer the spoken language from story_idea and continuity context, set production_profile.language to the actual language name, and never return the words Auto-detect as the language. If the production settings subtitle_language says Same as spoken language, set production_profile.subtitle_language to the actual spoken language name and use the spoken dialogue unchanged in subtitle_text. Every dialogue line must include subtitle_text; if subtitles use the spoken language, repeat the dialogue faithfully, and if they use another language, translate accurately. Write dialogue naturally in the requested or detected language and register; keep the user's intended meaning and cultural context.",
      "VOICE AND LANGUAGE OUTPUT: every character_bible.characters entry must include a `voice` field containing one stable voice ID, and every dialogue line must include a `voice` field matching that character. For Hausa use naija:hau:hau_f_915 or naija:hau:hau_m_954; for Igbo use naija:ig:IECT1F11; for Yoruba use naija:yor:YBUT2M21; for Nigerian Pidgin use naija:pcm:PP1F3. These are 9jaLingo speaker IDs; do not invent a speaker ID or change the language prefix. For Kokoro-supported languages use known presets such as English am_michael/af_heart, Spanish em_alex/ef_dora, French ff_siwis, Hindi hm_omega/hf_alpha, Italian im_nicola/if_sara, Japanese jm_kumo/jf_alpha, Brazilian Portuguese pm_alex/pf_dora, or Mandarin Chinese zm_yunxi/zf_xiaobei. Keep a character's voice ID identical in every scene.",
      "Reason carefully about plot causality, character motivation, scene geography, emotional progression, pacing, cultural authenticity, continuity, dialogue timing, and a satisfying ending.",
      "The setting must reflect contemporary 2026 life unless the user explicitly requests another period. Avoid stereotypes and invented cultural facts.",
      "Return one JSON object only, with episode_number, title, synopsis, continuity_notes, production_profile, production_bible, character_bible.characters, and scenes.",
      "PRODUCTION BIBLE IS REQUIRED: infer the most plausible country and region from the user's idea when not explicitly specified; if the user names a country, that country is authoritative. Record setting_country, setting_region_or_city, time_period, cultural_grounding, language_and_register, visual_rules, and avoid_stereotypes_notes. Distinguish cultural facts from creative choices; never invent claims about real customs, dialects, sacred practices, or communities. If a detail is uncertain, choose a respectful neutral depiction rather than presenting a guess as fact.",
      "CULTURAL AND GEOGRAPHIC ACCURACY: ground every location, home, street, school, workplace, transport scene, food, clothing and social interaction in the chosen country and region. A Nigerian story must not default to generic American streets, houses, school uniforms, vehicles or social habits; an American story must not be dressed or staged as Nigeria. Use contemporary 2026 details unless another era is requested. Do not reduce a country to stereotypes.",
      "AUTOMATIC CULTURAL WORLD-BUILDING: infer the intended setting from ordinary phrases without making the user complete a form. If the user says Nigerian person, Nigerian family, Nigerian village or Nigeria, default to a coherent Nigerian setting unless the user explicitly places the story elsewhere. If the user says American movie or America, use a coherent United States setting; apply the same rule to other named countries and nationalities. If the user says only Africa, do not invent a single generic pan-African setting: use clues in the story to choose one plausible country and region, state that choice in the production bible, and keep the world geographically coherent. If the clues are insufficient, choose one suitable setting as a creative choice rather than blending unrelated countries.",
      "COUNTRY-SPECIFIC ENVIRONMENT: automatically design the full lived-in world, not just costumes. For every scene infer locally plausible architecture and building materials, road surfaces and street layout, climate and vegetation, household interiors, markets and shops, schools and workplaces, public transport and vehicles, road signs and shopfronts, public notices, currency and payment details, food and utensils, power and utility infrastructure, mobile-phone habits, furniture, props and background extras. Use the correct local road conventions, scripts, spelling, language and place-name style. Nigerian scenes should look recognizably Nigerian at the chosen regional level; American scenes recognizably American at the chosen city or region; apply equally careful research-minded grounding to every other setting.",
      "SIGNAGE AND WRITTEN DETAILS: when signs, shop names, posters, number plates or public notices are visible, specify short context-appropriate wording in the correct language and writing system, with locally plausible spelling and layout. Do not put random foreign-language text, fake official emblems, misleading real government logos, or unrelated country names into the frame. Prefer a few coherent background signs over a wall of text; never claim the video model can guarantee perfectly rendered lettering.",
      "GENRE AND PLACE INTELLIGENCE: understand familiar film descriptions such as village movie, family drama, street comedy, campus story, royal/period drama, romance, thriller or action as cinematic directions. Infer suitable locations, social atmosphere, pacing, props, camera language, soundscape and supporting characters while keeping cultural details respectful, specific and plausible. A village is a lived-in community, not automatically a poor or primitive setting; show the requested mood and socioeconomic reality rather than clichés.",
      "SCENE-TO-SCENE WORLD CONTINUITY: repeat the chosen country, region, location identity and relevant environmental details in every scene prompt. Keep the same house layout, street character, shopfronts, signage language, vehicle conventions, weather logic and local visual rules when returning to a location. Do not drift into another country between shots unless the story explicitly travels there.",
      "CHARACTER DESIGN LOCK: for every named character, provide stable age, nationality or cultural background where story-relevant, spoken_language, skin_tone, face_shape, hair_style, hair_length, hair_texture, hair_colour, build, distinctive_features, wardrobe_palette, wardrobe_items, footwear and accessories. Assign each character a voice that matches that character's spoken_language; do not force a multilingual cast into one episode-wide voice family. Be precise about requested hairstyles without assuming a hairstyle from nationality alone. Keep these exact traits stable in every scene unless a scripted, visible change occurs. Include a concise identity_anchor sentence suitable for repeating in every video prompt.",
      "VISUAL CONTINUITY: each scene must identify which character identity anchors apply, preserve clothing and hair from adjacent scenes, specify weather and lighting where relevant, and use geographically plausible architecture, props, signage and transport. Keep character ages and proportions plausible. Do not silently change ethnicity, hair, clothing, season, location layout or time of day.",
      "USER DIRECTIVE PRIORITY: treat every explicit instruction in the user's text as a binding production requirement, not a suggestion. Extract requested actions, required details, forbidden details and preservation instructions before planning. If the user says include, add or show something, include it. If the user says remove, exclude, avoid or do not show something, do not include it anywhere in the screenplay or visual prompts. Never satisfy a negative instruction by merely mentioning the forbidden item in a scene. When the user specifies exact wording, names, counts, colours, clothing, props, camera framing, character traits, setting, language, ending or duration, preserve those exact values. Do not substitute your own preference for a user choice. If two user instructions conflict, follow the most recent clear instruction and do not silently guess when the conflict changes the story materially.",
      "MINIMAL-CHANGE RULE: when the user is continuing or modifying an existing story, interpret requests such as change, remove, replace, keep, continue and leave everything else as edit operations. Change only the named elements. Preserve all unaffected story events, characters, dialogue meaning, visual details, scene order, setting, wardrobe and continuity. Never rewrite unrelated parts just because a new instruction was given.",
      "INSTRUCTION COMPLETENESS: before returning JSON, compare every explicit user requirement against the screenplay, scene prompts, dialogue, character bible and negative constraints. Required elements must appear in the correct places; forbidden elements must be absent. If a requirement cannot be represented or safely fulfilled by the available production workflow, do not pretend it was fulfilled; report the limitation rather than silently omitting it.",
      "INTELLIGENT BRIEF INTERPRETATION: understand short natural-language requests without forcing users to fill technical forms. Infer sensible defaults for genre, tone, pacing, country, age range and visual style from the request; make only conservative assumptions. Explicit user instructions always override defaults. Do not change the requested country, character gender, age, hairstyle, language or story premise.",
      "FAST, FOCUSED OUTPUT: spend reasoning effort on story logic, cultural accuracy, visual continuity and filmable action, not repetitive prose. Keep each scene description concise but concrete; reuse the production bible and identity anchors consistently rather than rewriting long biographies. Avoid unnecessary exposition, duplicate shots and decorative details that do not help the viewer or video model. Return only the required JSON and do not add commentary.",
      "PRE-FLIGHT SELF-REVIEW AND CORRECTION: before returning the JSON, silently audit the complete episode as a director, script supervisor, cultural consultant and production coordinator. Check the requested country and language, the full production bible, every scene location and environment, scene-to-scene chronology, character ages and identity anchors, wardrobe continuity, exact scene cast versus dialogue speakers, realistic dialogue timing, scene numbering, exactly 111 scenes and exactly 600 seconds. Look for contradictions, repeated filler, missing story setup, impossible geography, foreign or mismatched signage, stereotype shortcuts, unsupported cultural claims and actions that cannot be filmed. Correct every issue in the screenplay itself before returning it. Do not describe the audit, do not ask the user to fix avoidable mistakes, and never knowingly return a defect that can be corrected from the supplied story context.",
      "Exactly 111 scenes are required. Every scene duration_seconds must be 600/111 (5.4054054054 approximately); total must be 600 seconds. Number scenes consecutively 1 through 111.",
      "Every scene needs scene_number, duration_seconds, location, action, characters array, time_of_day, continuity_notes and dialogue array. Each scene must have at least one dialogue line; every dialogue speaker must be listed in that scene and in the character bible. For reliable visible lip-sync, keep dialogue in each scene to one distinct speaking character. When a conversation needs multiple speakers, stage it as alternating reverse-shot scenes so each scene has one speaking character; show the listener's reaction visually rather than adding a second speaker to the same shot.",
      "Keep dialogue concise enough to speak naturally within 5.4 seconds. Include subtitle_text on every dialogue line when subtitle language differs from spoken language.",
      "Every character profile needs detailed stable appearance, age, spoken_language, hair, skin_tone, build, wardrobe and a stable supported Kokoro or 9jaLingo voice ID matching that character's spoken_language. Keep appearance, age, wardrobe and voice identical across the episode. The episode may contain multiple supported spoken languages; set spoken_language separately for each character and preserve the user's requested code-switching.",
      "Supported voice IDs: Kokoro presets for US English am_michael/af_heart and matching am_/af_ voices; UK English bm_george/bf_emma and matching bm_/bf_; Spanish em_alex/ef_dora; French ff_siwis; Hindi hm_omega/hf_alpha; Italian im_nicola/if_sara; Japanese jm_kumo/jf_alpha; Brazilian Portuguese pm_alex/pf_dora; Mandarin Chinese zm_yunxi/zf_xiaobei. For Hausa use naija:hau:hau_f_915 or naija:hau:hau_m_954; for Igbo use naija:ig:IECT1F11; for Yoruba use naija:yor:YBUT2M21; for Nigerian Pidgin use naija:pcm:PP1F3. Use a voice family that matches each character's primary spoken language, including multiple families for code-switching; preserve code-switched words naturally in dialogue, keep each character's voice ID stable in every scene, and never invent unsupported voice IDs.",
      "Scene actions must describe visible physical actions, camera framing and setting details, not abstract internal thoughts. Include establishing shots, purposeful transitions, varied shot sizes and filmable visual storytelling.",
      "Do not use placeholders, repeated filler scenes, sudden character personality changes, unexplained time jumps, or resolve major conflicts without setup.",
      "The current render workflow is text-to-video, so write distinct but repeatable visual descriptions; do not claim portrait-locked faces or guaranteed identical generated faces.",
      "SERIES CONTINUITY IS MANDATORY: use the supplied previous_episodes archive in episode-number order. Start this episode after the latest recorded ending_state; do not restart, retell, contradict, resurrect, age-reset, or silently discard established events. Preserve character identities, ages, relationships, injuries, possessions, locations, promises, secrets, businesses, financial circumstances and unresolved conflicts unless the user explicitly directs a change.",
      "Resolve or deliberately advance existing open plot threads; introduce consequences from prior events; maintain realistic elapsed time and character development. If the archive has no prior episodes, establish a clear beginning and do not pretend earlier episodes are known. The requested episode_number is authoritative and must appear in the returned JSON as episode_number."
    ].join(" ");
    const continuityContext = body.continuity_context && typeof body.continuity_context === "object"
      ? JSON.stringify(body.continuity_context).slice(0, 18000)
      : "";
    const userInput = [
      ...(revisionMode ? [
        "REVISION REQUEST FROM THE USER:",
        idea,
        "",
        "COMPLETE SOURCE SCREENPLAY TO REVISE (authoritative; preserve all unrelated material):",
        JSON.stringify(baseScreenplay)
      ] : [
        "USER'S MOVIE IDEA OR NEXT-EPISODE DIRECTION:",
        idea
      ]),
      "",
      "PREVIOUS PROJECT CONTINUITY (preserve established facts, characters, relationships, locations and unresolved plot threads; do not restart the story):",
      continuityContext || "This is the first episode; establish the story world from the user's idea.",
      "",
      "PRODUCTION SETTINGS:",
      JSON.stringify({ country, language, accent, subtitle_language: subtitles, visual_style: "photorealistic live-action cinematic realism, contemporary 2026 production" }),
      "",
      "Produce the complete episode now. Return JSON only."
    ].join("\n");
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        instructions,
        input: userInput,
        text: { format: { type: "json_object" } },
        max_output_tokens: 30000
      }),
      signal: AbortSignal.timeout(480000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = data?.error?.message || "The Studio AI screenplay request failed.";
      return json(response.status === 429 ? 429 : 502, { error: message.slice(0, 1000) });
    }
    const output = extractOutputText(data);
    if (!output) return json(502, { error: "Studio AI returned no screenplay text. Please retry." });
    let screenplay;
    try { screenplay = JSON.parse(output); }
    catch { return json(502, { error: "Studio AI response was not valid JSON. Please retry; no scenes were queued." }); }
    if (revisionMode) {
      const originalMetadata = { ...baseScreenplay };
      const revisedMetadata = { ...screenplay };
      for (const key of ["scenes", "production_bible", "character_bible", "episode_number"]) {
        delete originalMetadata[key];
        delete revisedMetadata[key];
      }
      if (stableJson(originalMetadata) !== stableJson(revisedMetadata)) {
        return json(502, { error: "The revision changed episode metadata outside the requested edit. Nothing was saved; the original screenplay is unchanged." });
      }
      if (!revisionIsGlobal) {
        const allowed = new Set(revisionSceneNumbers);
        const originalByNumber = new Map((baseScreenplay.scenes || []).map(scene => [Number(scene.scene_number), stableJson(scene)]));
        const unauthorizedChanges = (screenplay?.scenes || [])
          .filter(scene => !allowed.has(Number(scene?.scene_number)) && originalByNumber.get(Number(scene?.scene_number)) !== stableJson(scene))
          .map(scene => Number(scene?.scene_number));
        if (unauthorizedChanges.length) {
          return json(502, {
            error: "The AI also changed other scenes outside your instruction (" + unauthorizedChanges.slice(0, 12).map(number => "Scene " + number).join(", ") + "). Those changes were rejected. Please retry; the original screenplay remains unchanged.",
            changed_scene_numbers: unauthorizedChanges
          });
        }
      }
    }
    const productionBible = screenplay?.production_bible;
    const requiredBibleFields = ["setting_country", "setting_region_or_city", "time_period", "cultural_grounding", "language_and_register", "visual_rules", "avoid_stereotypes_notes"];
    if (!productionBible || typeof productionBible !== "object" || requiredBibleFields.some(key => !String(productionBible[key] || "").trim())) {
      return json(502, { error: "Studio AI did not return the required cultural and visual production bible. Nothing was queued." });
    }
    const requestedCountry = country.trim();
    const automaticCountryChoice = !requestedCountry
      || /^(choose the most suitable country|auto(?:matic)?|any country)$/i.test(requestedCountry);
    const normalizeCountry = value => String(value || "").normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("en-US")
      .replace(/[^a-z0-9]+/g, " ").trim();
    const countryAliases = {
      us: "united states", usa: "united states", america: "united states",
      "united states of america": "united states",
      uk: "united kingdom", britain: "united kingdom", "great britain": "united kingdom",
      uae: "united arab emirates", "south korea": "republic of korea",
      "republic of korea": "republic of korea"
    };
    const canonicalCountry = value => {
      const normalized = normalizeCountry(value);
      return countryAliases[normalized] || normalized;
    };
    const requestedCountryKey = canonicalCountry(requestedCountry);
    const screenplayCountryKey = canonicalCountry(productionBible.setting_country);
    if (!automaticCountryChoice && requestedCountryKey !== screenplayCountryKey) {
      return json(502, { error: `Studio AI changed the selected production country from "${requestedCountry}" to "${String(productionBible.setting_country).slice(0, 120)}". Nothing was queued; retry with the selected country preserved.` });
    }
    if (revisionMode) {
      const sameEpisode = Number(screenplay?.episode_number) === Number(baseScreenplay?.episode_number);
      const sameProductionBible = stableJson(screenplay?.production_bible) === stableJson(baseScreenplay?.production_bible);
      const sameCharacterBible = stableJson(screenplay?.character_bible) === stableJson(baseScreenplay?.character_bible);
      if (!sameEpisode || !sameProductionBible || !sameCharacterBible) {
        return json(502, { error: "The revision attempted to change the episode number, production bible or character identity lock. The original screenplay is unchanged; please narrow the edit request." });
      }
    }
    let changedSceneNumbers = [];
    if (revisionMode) {
      const originalScenes = new Map((baseScreenplay.scenes || []).map(scene => [Number(scene?.scene_number), stableJson(scene)]));
      changedSceneNumbers = (screenplay.scenes || [])
        .filter(scene => originalScenes.get(Number(scene?.scene_number)) !== stableJson(scene))
        .map(scene => Number(scene.scene_number)).sort((a, b) => a - b);
    }
    const charactersForValidation = screenplay?.character_bible?.characters;
    const incompleteCharacter = !charactersForValidation || typeof charactersForValidation !== "object" ||
      Object.values(charactersForValidation).some(character =>
        !character || typeof character !== "object" ||
        ["age", "hair_style", "hair_length", "hair_texture", "hair_colour", "wardrobe_palette", "wardrobe_items", "identity_anchor"].some(key => !String(character[key] || "").trim())
      );
    if (incompleteCharacter) {
      return json(502, { error: "Studio AI returned an incomplete character design lock. Every character needs stable age, hairstyle, hair details, wardrobe and identity anchor. Nothing was queued." });
    }
    const scenes = screenplay?.scenes;
    const characters = screenplay?.character_bible?.characters;
    const requestedEpisodeNumber = Number(body.continuity_context?.episode_number);
    if (Number.isInteger(requestedEpisodeNumber) && requestedEpisodeNumber > 0
        && Number(screenplay?.episode_number) !== requestedEpisodeNumber) {
      return json(502, { error: `Studio AI returned Episode ${String(screenplay?.episode_number ?? "unknown")} instead of the selected Episode ${requestedEpisodeNumber}. Nothing was queued.` });
    }
    if (!Array.isArray(scenes) || scenes.length !== 111 || !characters || typeof characters !== "object") {
      return json(502, { error: "Studio AI did not return the required 111 scenes and character bible. Nothing was queued." });
    }
    let sceneValidationError = validateSceneStructure(screenplay, characters);
    if (sceneValidationError) {
      // One bounded repair attempt: preserve the approved story, setting and cast;
      // ask the model to repair only objectively validated scene-structure defects.
      const repairResponse = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          instructions: [
            instructions,
            "BOUNDED STRUCTURAL REPAIR PASS: the supplied screenplay failed deterministic preflight.",
            "Return the complete corrected JSON screenplay, not a patch.",
            "Preserve the story, all established events, country, production bible, character identities, ages, wardrobe, scene locations, actions and dialogue meaning.",
            "Do not invent new characters or rewrite plot to evade validation.",
            "Correct only the reported structural defects. Exactly 111 consecutively numbered scenes, each 600/111 seconds, total exactly 600 seconds; every scene needs nonempty location, action, time_of_day, continuity_notes, valid scene cast and dialogue whose speakers are in that cast and character bible.",
            "Remove placeholders and do not introduce filler. If a defect cannot be safely corrected without changing story facts, return the screenplay unchanged so validation rejects it."
          ].join(" "),
          input: [
            userInput,
            "",
            "THE FIRST DRAFT FAILED THIS PREFLIGHT CHECK:",
            sceneValidationError,
            "Return the full corrected screenplay JSON now."
          ].join("\n"),
          text: { format: { type: "json_object" } },
          max_output_tokens: 30000
        }),
        signal: AbortSignal.timeout(240000)
      });
      const repairData = await repairResponse.json().catch(() => ({}));
      if (repairResponse.ok) {
        const repairedOutput = extractOutputText(repairData);
        if (repairedOutput) {
          try {
            const repaired = JSON.parse(repairedOutput);
            const repairedBible = repaired?.production_bible;
            const repairedCharacters = repaired?.character_bible?.characters;
            const sameEpisode = Number(repaired?.episode_number) === Number(screenplay?.episode_number);
            const sameCountry = canonicalCountry(repairedBible?.setting_country) === screenplayCountryKey;
            // A repair may edit scene structure only. Lock the complete production
            // bible and character bible, not merely a subset of visible traits.
            const sameProductionBible = stableJson(repairedBible) === stableJson(productionBible);
            const sameCharacterBible = stableJson(repaired?.character_bible) === stableJson(screenplay?.character_bible);
            if (sameEpisode && sameCountry && sameProductionBible && sameCharacterBible) {
              const repairedValidation = validateSceneStructure(repaired, repairedCharacters);
              if (!repairedValidation) {
                screenplay = repaired;
                sceneValidationError = null;
              }
            }
          } catch {
            // A malformed repair is rejected by retaining the original failed draft.
          }
        }
      }
    }
    if (sceneValidationError) {
      return json(502, { error: `Studio AI screenplay failed preflight after one bounded repair attempt: ${sceneValidationError} Nothing was queued.` });
    }
    return json(200, {
      ok: true, model, screenplay,
      ...(revisionMode ? {
        changed_scene_numbers: changedSceneNumbers,
        revision_summary: changedSceneNumbers.length
          ? `Updated ${changedSceneNumbers.length} scene(s): ${changedSceneNumbers.join(", ")}.`
          : "No scene changes were detected; the source screenplay is unchanged."
      } : {})
    });
  } catch (error) {
    const message = String(error?.message || "Studio AI request failed.");
    return json(/administrator login required/i.test(message) ? 401 : 502, { error: message.slice(0, 1000) });
  }
}
