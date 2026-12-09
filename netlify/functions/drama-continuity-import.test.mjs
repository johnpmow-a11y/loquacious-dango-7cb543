import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
const start = html.indexOf("async function adminDramaImportScreenplay(mode='queue')");
const end = html.indexOf("\nasync function adminDramaQueueScene()", start);
const importer = html.slice(start, end);

test('continuity-only import is exposed and cannot reach GPU queueing', () => {
  assert.notEqual(start, -1, 'screenplay importer exists');
  assert.ok(html.includes('id="dramaImportContinuity"'), 'separate no-render import control exists');
  assert.ok(html.includes('adminDramaImportScreenplay(&quot;continuity&quot;)'), 'inline handler is safely quoted');
  assert.ok(importer.includes("episodeRow.status==='ready'&&Boolean(episodeRow.media_path)&&Boolean(episodeRow.quality_check_passed_at)&&Boolean(episodeRow.visual_reviewed_at)&&Boolean(episodeRow.approved_at)"), 'canonical import requires stored media, passed QC, visual review and approval evidence');
  assert.ok(importer.includes('if(continuityOnly&&!hasVerifiedApprovedVideo)'), 'unverified or unapproved episodes cannot seed canon');
  assert.ok(importer.includes("source_status:continuityOnly?'canonical_import':'screenplay_prepared'"), 'unsubmitted drafts are not labelled as queued');
  assert.ok(importer.includes("source_status:'screenplay_queued',production_status:'queued',queued_scene_count:queuedCount"), 'archive is marked queued only after all scene submissions succeed');
  assert.ok(importer.includes("source_status:'screenplay_partially_queued',production_status:'partially_queued',queued_scene_count:queuedCount"), 'partial submissions are recorded distinctly');
  assert.ok(importer.includes('allScenesQueued=queuedCount===prepared.length'), 'fully submitted queue is distinguished from partial submission');
  const noRender = importer.indexOf('if(continuityOnly){');
  const gpuWorkflow = importer.indexOf("fetch('/wan21-t2v-1.3b-api.json'");
  const queue = importer.indexOf("fetch('/.netlify/functions/drama-generation-jobs'");
  assert.ok(noRender > -1 && gpuWorkflow > noRender && queue > gpuWorkflow, 'continuity-only return occurs before workflow loading and scene queueing');
  assert.ok(importer.includes('scenes.length!==111'), 'imports require exactly 111 scenes');
  assert.ok(importer.includes('Math.abs(total-600)>0.05'), 'imports require an exact ten-minute runtime');
});

test('future episode generation only trusts canonical continuity imports', () => {
  assert.ok(html.includes("item.source_status==='canonical_import'"), 'queued screenplays are not treated as canonical episode history');
});

test('queueing a new draft cannot downgrade an existing canonical episode snapshot', () => {
  assert.ok(importer.includes("const priorIsCanonical=priorIndex>=0&&storyArcArchive[priorIndex].source_status==='canonical_import'"), 'existing canonical snapshot is detected');
  assert.ok(importer.includes("}else if(!priorIsCanonical){"), 'ordinary screenplay imports preserve existing canonical history');
});

test('every queued scene prompt receives cultural grounding and strict character identity locks', () => {
  assert.ok(importer.includes("const productionBible=script?.production_bible||savedProjectData.production_bible"), 'production bible is loaded');
  assert.ok(importer.includes("requiredProductionFields.some"), 'incomplete cultural grounding is rejected');
  assert.ok(importer.includes("requiredCharacterFields=['age','hair_style','hair_length','hair_texture','hair_colour','skin_tone','build','wardrobe_palette','wardrobe_items','identity_anchor']"), 'missing character design fields are rejected');
  assert.ok(importer.includes("'Cultural grounding: '+productionBible.cultural_grounding"), 'cultural context is injected into visual prompts');
  assert.ok(importer.includes("'Geographic and visual rules: '+productionBible.visual_rules"), 'geographic and visual rules are injected into visual prompts');
  assert.ok(importer.includes("String(c.identity_anchor).trim()"), 'character identity anchor is repeated in scene prompts');
  assert.ok(importer.includes("production_bible:productionBible"), 'production bible is preserved in project continuity data');
});


test('one-prompt generation restores its button when continuity preflight exits early', () => {
  const start = html.indexOf('async function adminDramaGenerateFromIdea()');
  const end = html.indexOf('\\nasync function adminDramaReviseScreenplay()', start);
  const generator = html.slice(start, end);
  assert.notEqual(start, -1, 'one-prompt generator exists');
  const recovery = "button.disabled=false;button.textContent='Create Video from My Text';return;";
  for (const guard of [
    'Could not load the project episode history.',
    'The selected episode is not in this movie project.',
    'canonical continuity record'
  ]) {
    const guardAt = generator.indexOf(guard);
    assert.notEqual(guardAt, -1, 'guard exists: ' + guard);
    const recoveryAt = generator.indexOf(recovery, guardAt);
    assert.notEqual(recoveryAt, -1, 'button is restored after: ' + guard);
  }
});
