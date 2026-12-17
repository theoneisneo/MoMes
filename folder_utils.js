// Shared folder naming rules for bookmarks.
// Loaded by background.js (importScripts) and manager.html, so every place that
// assigns a bookmark to a video group uses exactly the same rule.

const MOMES_FOLDER_ROOT = 'MoMes';

function sanitizeFolderPart(name, maxLen) {
  const s = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f~]/g, '')
    .replace(/\s+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return (s || 'untitled').slice(0, maxLen);
}

function folderForBookmark(rec) {
  // Ads captured from a site's player all go to one group per site, e.g. "MoMes/YouTube_Ads"
  if (rec.isAd) return `${MOMES_FOLDER_ROOT}/${sanitizeFolderPart(rec.adGroup || 'Ads', 50)}`;
  const title = sanitizeFolderPart(rec.title, 50);
  return `${MOMES_FOLDER_ROOT}/${rec.videoId ? `${title}_${sanitizeFolderPart(rec.videoId, 40)}` : title}`;
}

// Fill in `folder` only when it is missing; never overwrite an existing one.
// Returns true when the record was changed.
function ensureBookmarkFolder(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (typeof rec.folder === 'string' && rec.folder.trim()) return false;
  rec.folder = folderForBookmark(rec);
  return true;
}
