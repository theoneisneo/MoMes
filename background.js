// MoMes - Background Service Worker
importScripts('db.js', 'folder_utils.js', 'bookmark_store.js');

// Ask the content script in a tab to add a bookmark.
// Content scripts are not preloaded on every site: they are injected here on the
// first shortcut press or popup click, which grants `activeTab` for that tab.
// Disney+ keeps the title and episode name inside its player, readable only from
// the page's own JavaScript world. Put a small reader there at capture time
// (allowed by activeTab), so MoMes needs no Disney+ site permission.
async function injectDisneyBridge(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  let host = '';
  try { host = new URL(tab?.url || '').hostname; } catch (_) {}
  if (host !== 'disneyplus.com' && !host.endsWith('.disneyplus.com')) return;
  await chrome.scripting.executeScript({ target: { tabId }, files: ['disney_bridge.js'], world: 'MAIN' })
    .catch((err) => console.warn('[MoMes] Could not read Disney+ player info:', err));
}

async function bookmarkTab(tabId, options = {}) {
  await injectDisneyBridge(tabId);
  try {
    return await chrome.tabs.sendMessage(tabId, { action: 'ADD_BOOKMARK', ...options });
  } catch (err) {
    if (err?.message?.includes('Receiving end does not exist') || err?.message?.includes('Could not establish connection')) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: [
            'i18n.js',
            'renderer.js',
            'adapters/adapter_registry.js',
            'adapters/generic.adapter.js',
            'adapters/youtube.adapter.js',
            'adapters/netflix.adapter.js',
            'adapters/disneyplus.adapter.js',
            'adapters/spotify.adapter.js',
            'content.js'
          ]
        });
        return await chrome.tabs.sendMessage(tabId, { action: 'ADD_BOOKMARK', ...options });
      } catch (scriptErr) {
        const t = await chrome.tabs.get(tabId).catch(() => null);
        console.warn('[MoMes] Cannot run on this tab:', scriptErr, { tabId, url: t?.url, title: t?.title });
        return { status: 'error', message: scriptErr.message };
      }
    }
    console.warn('[MoMes] Bookmark tab message failed:', err);
    return { status: 'error', message: err?.message };
  }
}

// Open MoMes Studio, or switch to it if it is already open.
// Without the "tabs" permission or host access, tabs.query({ url }) can't see tab
// URLs, so find our own page with runtime.getContexts instead.
async function openManagerTab() {
  const url = chrome.runtime.getURL('manager.html');
  try {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });
    const open = contexts.find((c) => c.tabId >= 0);
    if (open) {
      await chrome.tabs.update(open.tabId, { active: true });
      if (open.windowId >= 0) await chrome.windows.update(open.windowId, { focused: true });
      return;
    }
  } catch (err) {
    console.warn('[MoMes] Could not look for an open Studio tab:', err);
  }
  await chrome.tabs.create({ url });
}

// The browser skips a default shortcut that something else already uses, and says
// nothing. After installing, show "!" on the icon until the popup (which explains it)
// is opened or the shortcuts are set.
async function updateShortcutNotice() {
  const { shortcutNotice } = await chrome.storage.local.get('shortcutNotice');
  if (!shortcutNotice) return;
  const commands = await chrome.commands.getAll();
  const missing = commands.some((c) => c.name !== '_execute_action' && !c.shortcut);
  if (!missing) await chrome.storage.local.remove('shortcutNotice');
  await chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
  await chrome.action.setBadgeText({ text: missing ? '!' : '' });
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'install') return;
  if ((await chrome.runtime.getPlatformInfo()).os === 'android') return; // no shortcuts on phones
  await chrome.storage.local.set({ shortcutNotice: true });
  await updateShortcutNotice();
});
updateShortcutNotice().catch(() => {}); // the badge is lost when the browser restarts

chrome.commands?.onCommand.addListener(async (command, cmdTab) => {
  updateShortcutNotice().catch(() => {});
  // Use the tab the shortcut was pressed in (that is the tab activeTab was granted for);
  // querying the "current window" can pick another window, e.g. an open DevTools window.
  const tab = cmdTab?.id >= 0 ? cmdTab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (command === 'add-bookmark') {
    if (tab?.id) bookmarkTab(tab.id);
  } else if (command === 'copy-bookmark-image') {
    if (tab?.id) bookmarkTab(tab.id, { copyClipboard: true });
  } else if (command === 'export-bookmarks') {
    openManagerTab();
  }
});

async function saveBookmark(record, images) {
  const folder = folderForBookmark(record);
  record.folder = folder;

  if (images?.clean) {
    const base = sanitizeFolderPart(record.timeFormatted.replace(/:/g, '-'), 12);
    record.files = {
      clean: `${base}.png`,
      withSub: images.withSub ? `${base}_sub.png` : null
    };
    // Persist full-res pictures into IndexedDB
    await saveMedia(record.id, images.clean, images.withSub);
  }

  await mutateBookmarks((list) => { list.push(record); });

  // 100% silent - Zero file download!
  return { status: 'ok', folder };
}

chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {
  if (req.action === 'BOOKMARK_ACTIVE_TAB') {
    chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
      sendResponse(tab?.id ? await bookmarkTab(tab.id) : { status: 'error' });
    });
    return true;
  }

  if (req.action === 'SAVE_BOOKMARK') {
    saveBookmark(req.record, req.images)
      .then((res) => sendResponse(res))
      .catch((err) => {
        console.error('[MoMes Background] saveBookmark error:', err);
        sendResponse({ status: 'error', message: err.message });
      });
    return true;
  }

  if (req.action === 'OPEN_MANAGER') {
    openManagerTab();
    sendResponse({ status: 'ok' });
    return true;
  }

  if (req.action === 'DOWNLOAD_FILE') {
    chrome.downloads.download({
      url: req.url,
      // Bookmark folders already start with "MoMes/", so don't add it twice
      filename: req.filename.replace(/^(MoMes\/)+/, 'MoMes/'),
      saveAs: false,
      conflictAction: 'uniquify'
    }, (downloadId) => {
      sendResponse({ status: downloadId ? 'ok' : 'error', downloadId });
    });
    return true;
  }
});
