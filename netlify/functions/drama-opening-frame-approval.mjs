export function validateOpeningFramePath(projectId, storagePath) {
  if (typeof projectId !== 'string' || typeof storagePath !== 'string') return false;
  const prefix = `admin/drama-opening-frames/${projectId}/`;
  if (!storagePath.startsWith(prefix) || storagePath.includes('..') || storagePath.includes('\\')) return false;
  const filename = storagePath.slice(prefix.length);
  return Boolean(filename) && !filename.includes('/') && filename.toLowerCase().endsWith('.png');
}

export function validateOpeningFrameManifest(projectId, manifest, projectData) {
  if (!Array.isArray(manifest) || manifest.length < 1 || manifest.length > 3) {
    throw new Error('Opening frames require one to three character references.');
  }
  const characters = projectData?.characters && typeof projectData.characters === 'object'
    ? projectData.characters : {};
  const references = projectData?.character_references && typeof projectData.character_references === 'object'
    ? projectData.character_references : {};
  const seen = new Set();
  return manifest.map((item, index) => {
    const name = String(item?.character_name || '').trim();
    if (!name || seen.has(name.toLowerCase())) {
      throw new Error('Opening-frame manifest contains an empty or duplicate character.');
    }
    seen.add(name.toLowerCase());
    const saved = references[name];
    if (!characters[name] || !saved || saved.storage_path !== item.storage_path ||
        saved.mime_type !== item.mime_type) {
      throw new Error(`Character reference ${index + 1} does not match the selected project's saved character and image.`);
    }
    if (!item.character_bible || typeof item.character_bible !== 'object') {
      throw new Error(`Character ${name} is missing its saved identity details.`);
    }
    return {
      character_name: name,
      storage_path: saved.storage_path,
      mime_type: saved.mime_type,
      character_bible: characters[name]
    };
  });
}

export function buildOpeningFrameReviewPatch(frame, decision, rejectionReason, now) {
  if (!frame || frame.status !== 'pending') {
    throw new Error('Only a pending opening frame can be reviewed.');
  }
  if (decision === 'approve') {
    return {
      status: 'approved',
      reviewed_at: now,
      reviewer_label: 'administrator',
      rejection_reason: null,
      updated_at: now
    };
  }
  if (decision === 'reject') {
    const reason = String(rejectionReason || '').trim();
    if (!reason || reason.length > 500) {
      throw new Error('Enter a rejection reason of 1 to 500 characters.');
    }
    return {
      status: 'rejected',
      reviewed_at: now,
      reviewer_label: 'administrator',
      rejection_reason: reason,
      updated_at: now
    };
  }
  throw new Error('Choose approve or reject for the opening frame.');
}
