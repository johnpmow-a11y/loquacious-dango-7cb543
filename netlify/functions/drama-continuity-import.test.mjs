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
  assert.ok(importer.includes("source_status:continuityOnly?'canonical_import':'screenplay_queued'"), 'archive records distinguish canonical imports from queued scripts');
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
