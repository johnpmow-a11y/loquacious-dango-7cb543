import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpeningFrameReviewPatch,
  validateOpeningFrameManifest,
  validateOpeningFramePath
} from './drama-opening-frame-approval.mjs';

const projectId = '22222222-2222-4222-8222-222222222222';
const projectData = {
  characters: { Stanley: { name: 'Stanley', identity_anchor: 'blue shirt' } },
  character_references: {
    Stanley: {
      storage_path: `admin/drama-character-references/${projectId}/stanley.png`,
      mime_type: 'image/png'
    }
  }
};
const manifest = [{
  character_name: 'Stanley',
  storage_path: projectData.character_references.Stanley.storage_path,
  mime_type: 'image/png',
  character_bible: { name: 'Stanley' }
}];

test('opening frame path must be a project-scoped PNG object', () => {
  assert.equal(validateOpeningFramePath(projectId, `admin/drama-opening-frames/${projectId}/scene-1.png`), true);
  assert.equal(validateOpeningFramePath(projectId, 'admin/drama-opening-frames/other/scene-1.png'), false);
  assert.equal(validateOpeningFramePath(projectId, `admin/drama-opening-frames/${projectId}/../escape.png`), false);
  assert.equal(validateOpeningFramePath(projectId, `admin/drama-opening-frames/${projectId}/scene-1.jpg`), false);
});

test('manifest must match saved project characters and exact saved reference objects', () => {
  const result = validateOpeningFrameManifest(projectId, manifest, projectData);
  assert.equal(result[0].character_name, 'Stanley');
  assert.equal(result[0].character_bible.identity_anchor, 'blue shirt');
  assert.throws(() => validateOpeningFrameManifest(projectId, [{ ...manifest[0], storage_path: 'wrong/path.png' }], projectData), /does not match/);
  assert.throws(() => validateOpeningFrameManifest(projectId, [manifest[0], manifest[0]], projectData), /duplicate/);
  assert.throws(() => validateOpeningFrameManifest(projectId, [], projectData), /one to three/);
});

test('approval patch only approves a pending frame', () => {
  const patch = buildOpeningFrameReviewPatch({ status: 'pending' }, 'approve', '', '2026-12-08T00:00:00Z');
  assert.equal(patch.status, 'approved');
  assert.equal(patch.reviewer_label, 'administrator');
  assert.throws(() => buildOpeningFrameReviewPatch({ status: 'approved' }, 'approve', '', 'now'), /pending/);
});

test('rejection requires a bounded reason', () => {
  const patch = buildOpeningFrameReviewPatch({ status: 'pending' }, 'reject', 'Wrong face', 'now');
  assert.equal(patch.status, 'rejected');
  assert.equal(patch.rejection_reason, 'Wrong face');
  assert.throws(() => buildOpeningFrameReviewPatch({ status: 'pending' }, 'reject', '', 'now'), /rejection reason/);
  assert.throws(() => buildOpeningFrameReviewPatch({ status: 'pending' }, 'reject', 'x'.repeat(501), 'now'), /rejection reason/);
});
