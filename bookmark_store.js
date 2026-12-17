// Safe read-modify-write for the `bookmarks` array in chrome.storage.local.
// Loaded by background.js (importScripts), manager.html and popup.html.
//
// Every writer re-reads the latest list inside a lock before changing it, so
// two writers (e.g. a capture in one tab and a subtitle edit in Studio) can no
// longer overwrite each other's changes with a stale copy.
// navigator.locks is shared by the service worker and all extension pages
// because they run on the same chrome-extension:// origin.

const MOMES_BOOKMARKS_LOCK = 'momes-bookmarks';

// fn(list) may change `list` in place, or return a new array to replace it.
// Resolves to the list that was written.
async function mutateBookmarks(fn) {
  const run = async () => {
    const { bookmarks = [] } = await chrome.storage.local.get('bookmarks');
    const result = await fn(bookmarks);
    const next = Array.isArray(result) ? result : bookmarks;
    await chrome.storage.local.set({ bookmarks: next });
    return next;
  };
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(MOMES_BOOKMARKS_LOCK, run);
  }
  return run();
}

// Replace the stored copy of one bookmark with `bookmark` (matched by id).
// Does nothing if that bookmark was deleted elsewhere in the meantime.
function putBookmark(bookmark) {
  const copy = { ...bookmark };
  return mutateBookmarks((list) => {
    const idx = list.findIndex((b) => b.id === copy.id);
    if (idx !== -1) list[idx] = copy;
  });
}
