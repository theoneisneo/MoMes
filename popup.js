// MoMes - Popup
const $ = (id) => document.getElementById(id);

// Where the "support MoMes" button goes (Buy Me a Coffee, Ko-fi, ECPay...). Empty = not set yet.
const SPONSOR_URL = 'https://theoneisneo.github.io/support/';

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Only open http(s) links (bookmarks can come from imported JSON)
function safeUrl(u) {
  try {
    const url = new URL(String(u || ''));
    return (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : '';
  } catch (_) {
    return '';
  }
}

function download(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const reader = new FileReader();
  reader.onloadend = () => {
    chrome.runtime.sendMessage({
      action: 'DOWNLOAD_FILE',
      url: reader.result,
      filename: `MoMes/${filename}`
    });
  };
  reader.readAsDataURL(blob);
}

const SHORTCUTS_URL = navigator.userAgent.includes('Edg/') ? 'edge://extensions/shortcuts' : 'chrome://extensions/shortcuts';

// Update shortcut badge from browser commands
async function updateShortcutDisplay() {
  try {
    if ((await chrome.runtime.getPlatformInfo()).os === 'android') {
      // Phones have no shortcuts to show or set
      for (const id of ['shortcut-badge', 'clipboard-shortcut-badge', 'manager-shortcut-badge']) $(id).style.display = 'none';
      return;
    }
    const commands = await chrome.commands.getAll();
    // A default key is skipped when the browser or another extension already uses it: say so and link to the settings page.
    const names = ['add-bookmark', 'copy-bookmark-image', 'export-bookmarks'];
    const missing = names.some((n) => !commands.find((c) => c.name === n)?.shortcut);
    const warn = $('shortcut-warning');
    if (warn) warn.style.display = missing ? 'flex' : 'none';
    // The warning has been seen here, so the "!" on the icon is done
    await chrome.storage.local.remove('shortcutNotice');
    await chrome.action.setBadgeText({ text: '' });
    const addCmd = commands.find(c => c.name === 'add-bookmark');
    const badge = $('shortcut-badge');
    if (badge) {
      if (addCmd && addCmd.shortcut) {
        badge.textContent = addCmd.shortcut;
      } else {
        badge.textContent = 'None';
        badge.title = SHORTCUTS_URL;
      }
    }

    const mgrCmd = commands.find(c => c.name === 'export-bookmarks');
    const mgrBadge = $('manager-shortcut-badge');
    if (mgrBadge) {
      if (mgrCmd && mgrCmd.shortcut) {
        mgrBadge.textContent = mgrCmd.shortcut;
      } else {
        mgrBadge.textContent = 'None';
        mgrBadge.title = SHORTCUTS_URL;
      }
    }

    const clipCmd = commands.find(c => c.name === 'copy-bookmark-image');
    const clipBadge = $('clipboard-shortcut-badge');
    if (clipBadge) {
      if (clipCmd && clipCmd.shortcut) {
        clipBadge.textContent = clipCmd.shortcut;
      } else {
        clipBadge.textContent = 'None';
        clipBadge.title = SHORTCUTS_URL;
      }
    }
  } catch (_) {}
}

document.addEventListener('DOMContentLoaded', async () => {
  await initI18n();
  await updateShortcutDisplay();
  $('btn-set-shortcuts')?.addEventListener('click', () => chrome.tabs.create({ url: SHORTCUTS_URL }));

  let bookmarks = [];

  // Language selector
  $('select-lang').value = currentLang;
  $('select-lang').addEventListener('change', async (e) => {
    await setLanguage(e.target.value);
    await updateShortcutDisplay();
    render();
  });

  // ---- settings ----
  const { settings = {} } = await chrome.storage.local.get(['settings']);
  // Honor-system supporter flag. Nothing sets it yet (no unlock button for now);
  // when true, the "no watermark" option becomes available.
  const isSupporter = settings.isSupporter === true;
  $('opt-watermark-none').style.display = isSupporter ? 'block' : 'none';
  $('supporter-badge').style.display = isSupporter ? 'inline-block' : 'none';
  const watermarkPos = (isSupporter && settings.watermarkPosition === 'none')
    ? 'none'
    : (settings.watermarkPosition === 'top-left' ? 'top-left' : 'top-right');

  // Sponsor page link (set SPONSOR_URL at the top of this file)
  const sponsorLink = $('link-sponsor');
  if (SPONSOR_URL) {
    sponsorLink.href = SPONSOR_URL;
  } else {
    sponsorLink.classList.add('is-disabled');
    sponsorLink.title = 'SPONSOR_URL not set yet';
  }

  $('opt-toast').checked = settings.showToast !== false;
  $('opt-capture').checked = settings.captureScreenshot !== false;
  $('opt-burn').checked = settings.burnSubtitle === true;
  $('opt-clipboard').checked = settings.copyToClipboard === true; // Default is FALSE!
  $('select-clipboard-type').value = settings.clipboardType || 'withSub';
  $('clipboard-sub-options').style.display = $('opt-clipboard').checked ? 'flex' : 'none';

  $('select-watermark-pos').value = watermarkPos;

  const saveSettings = async () => {
    const copyEnabled = $('opt-clipboard').checked;
    $('clipboard-sub-options').style.display = copyEnabled ? 'flex' : 'none';
    // Read again: the language may have been changed since the popup opened
    const { settings: latest = {} } = await chrome.storage.local.get('settings');
    return chrome.storage.local.set({
      settings: {
        ...latest,
        showToast: $('opt-toast').checked,
        captureScreenshot: $('opt-capture').checked,
        burnSubtitle: $('opt-burn').checked,
        copyToClipboard: copyEnabled,
        clipboardType: $('select-clipboard-type').value,
        watermarkPosition: $('select-watermark-pos').value
      }
    });
  };
  ['opt-toast', 'opt-capture', 'opt-burn', 'opt-clipboard', 'select-clipboard-type', 'select-watermark-pos'].forEach((id) => {
    $(id)?.addEventListener('change', saveSettings);
  });

  // ---- list ----
  async function load() {
    ({ bookmarks = [] } = await chrome.storage.local.get('bookmarks'));
    render();
  }

  function render() {
    if ($('bookmark-num')) {
      $('bookmark-num').textContent = bookmarks.length;
    }
    const empty = bookmarks.length === 0;
    $('empty').classList.toggle('show', empty);
    ['btn-export-json', 'btn-export-md', 'btn-download-images', 'btn-clear'].forEach((id) => ($(id).disabled = empty));

    $('list').innerHTML = bookmarks.slice().reverse().map((b) => `
      <article class="item" data-id="${escapeHtml(b.id)}" title="${escapeHtml(t('jump_to'))}">
        ${b.thumbnail ? `<img class="thumb" src="${escapeHtml(b.thumbnail)}" alt="">` : `<div class="thumb thumb-none">▶</div>`}
        <div class="meta">
          <div class="meta-top">
            <span class="time">${escapeHtml(b.timeFormatted)}</span>
            <span class="site">${escapeHtml(b.site || '')}</span>
            <button class="del" data-id="${escapeHtml(b.id)}" title="${escapeHtml(t('delete'))}">✕</button>
          </div>
          <div class="title">${escapeHtml(b.title)}</div>
          ${b.subtitle ? `<div class="sub">“${escapeHtml(b.subtitle)}”</div>` : ''}
        </div>
      </article>
    `).join('');
  }

  $('list').addEventListener('click', async (e) => {
    const del = e.target.closest('.del');
    if (del) {
      e.stopPropagation();
      if (!confirm(t('confirm_delete_single'))) return;
      const removed = bookmarks.find((b) => b.id === del.dataset.id);
      bookmarks = await mutateBookmarks((list) => list.filter((b) => b.id !== del.dataset.id));
      if (removed) await deleteMedia(removed.id).catch(() => {});
      render();
      return;
    }
    const item = e.target.closest('.item');
    if (item) {
      const b = bookmarks.find((x) => x.id === item.dataset.id);
      const url = b && safeUrl(b.jumpUrl || b.url);
      if (url) chrome.tabs.create({ url });
    }
  });

  // ---- actions ----
  $('btn-add').addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ action: 'BOOKMARK_ACTIVE_TAB' });
    if (res?.status === 'error') {
      const originalText = $('btn-add-text').textContent;
      $('btn-add-text').textContent = t('toast_unsupported');
      setTimeout(() => ($('btn-add-text').textContent = originalText), 1800);
    }
    setTimeout(load, 300);
  });

  function sanitizeName(name, maxLen = 40) {
    const s = String(name || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f~]/g, '')
      .replace(/\s+/g, '_')
      .replace(/^[._]+|[._]+$/g, '');
    return (s || 'untitled').slice(0, maxLen);
  }

  function getExportBaseName() {
    const groups = {};
    for (const b of bookmarks) (groups[b.folder || b.title] ||= []).push(b);
    const keys = Object.keys(groups);
    const now = new Date();
    const timeStr = `${now.toISOString().slice(0, 10).replace(/-/g, '')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;

    if (keys.length === 1) {
      const singleTitle = sanitizeName(groups[keys[0]][0]?.title || 'video');
      return `${singleTitle}_${timeStr}`;
    }
    return `MoMes_All_${timeStr}`;
  }

  $('btn-export-json').addEventListener('click', () => {
    const filename = `${getExportBaseName()}.json`;
    download(filename, bookmarksToJson(bookmarks), 'application/json');
  });

  $('btn-export-md').addEventListener('click', () => {
    const groups = {};
    for (const b of bookmarks) (groups[b.title] ||= []).push(b);
    const md = [`# MoMes`, ''];
    for (const [title, items] of Object.entries(groups)) {
      md.push(`## ${title}`, '');
      for (const b of items.sort((a, c) => a.seconds - c.seconds)) {
        md.push(`- [${b.timeFormatted}](${b.jumpUrl || b.url})${b.subtitle ? ` — “${b.subtitle}”` : ''}`);
      }
      md.push('');
    }
    const filename = `${getExportBaseName()}.md`;
    download(filename, md.join('\n'), 'text/markdown');
  });

  // Download all raw images directly
  $('btn-download-images').addEventListener('click', async () => {
    let count = 0;
    for (const b of bookmarks) {
      try {
        const media = await getMedia(b.id);
        if (media?.clean) {
          const folder = b.folder || 'Default';
          const base = (b.timeFormatted || 'time').replace(/:/g, '-');
          chrome.runtime.sendMessage({
            action: 'DOWNLOAD_FILE',
            url: media.clean,
            filename: `MoMes/${folder}/${base}.png`
          });
          count++;
          if (media?.withSub) {
            chrome.runtime.sendMessage({
              action: 'DOWNLOAD_FILE',
              url: media.withSub,
              filename: `MoMes/${folder}/${base}_sub.png`
            });
            count++;
          }
        }
      } catch (_) {}
    }
    if (count === 0) {
      alert(t('no_screenshot'));
    }
  });

  $('btn-clear').addEventListener('click', async () => {
    if (!confirm(t('confirm_clear_all'))) return;
    bookmarks = await mutateBookmarks(() => []);
    await clearAllMedia().catch(() => {});
    render();
  });

  $('btn-open-manager').addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'OPEN_MANAGER' });
  });

  chrome.storage.onChanged.addListener((changes) => { if (changes.bookmarks) load(); });
  load();
});
