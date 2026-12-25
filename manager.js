// MoMes Studio - Manager Logic
const $ = (id) => document.getElementById(id);

let allBookmarks = [];
let groupedVideos = {}; // folder -> [bookmarks]
let currentFolder = null;
const cleanImageCache = new Map(); // id -> cleanBase64
const saveDebounceTimers = new Map(); // id -> timer
let editorStep = 5; // Step in pixels for directional movement
let isSelfUpdating = false; // Guard to prevent self-triggered storage.onChanged from re-rendering the DOM

// Bookmarks in chrome.storage.local only carry a small preview image.
// Same size/quality as the thumbnails content.js makes at capture time.
const THUMB_WIDTH = 320;
// A real 320px JPEG thumbnail is ~10–40 KB as a data URL; anything far larger
// is a full-size image that belongs in IndexedDB instead.
const THUMB_MAX_CHARS = 100000;

function makeThumbnail(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl) return resolve(null);
    const img = new Image();
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) return resolve(null);
      const c = document.createElement('canvas');
      c.width = THUMB_WIDTH;
      c.height = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * THUMB_WIDTH));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.7));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

// Only let http(s) links into href attributes (bookmarks can come from imported JSON)
function safeUrl(u) {
  try {
    const url = new URL(String(u || ''));
    return (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : '';
  } catch (_) {
    return '';
  }
}

function hasInlineFullImages(b) {
  return (typeof b.thumbnail === 'string' && b.thumbnail.length > THUMB_MAX_CHARS)
    || 'candidateDataUrls' in b
    || 'cleanDataUrl' in b;
}

// Make sure IndexedDB holds the full-size images, then shrink the bookmark.
async function moveInlineImagesToMedia(b) {
  const media = await getMedia(b.id).catch(() => null);
  const bigThumb = (typeof b.thumbnail === 'string' && b.thumbnail.length > THUMB_MAX_CHARS) ? b.thumbnail : null;
  const cands = Array.isArray(b.candidateDataUrls) && b.candidateDataUrls.length ? b.candidateDataUrls : null;

  const missingClean = !media?.clean;
  const missingCands = cands && !(media?.candidates && media.candidates.length);
  if (missingClean || missingCands) {
    const clean = media?.clean || b.cleanDataUrl || bigThumb || (cands ? cands[Math.floor(cands.length / 2)] : null);
    // `undefined` keeps any existing withSub image
    await saveMedia(b.id, clean, undefined, cands);
  }

  if (bigThumb) b.thumbnail = await makeThumbnail(bigThumb);
  delete b.candidateDataUrls;
  delete b.cleanDataUrl;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getPresetMode(b) {
  const showCover = !b.hideCover;
  const showTitle = !b.hideTitle;
  const showArtist = !b.hideArtist;
  const showAlbum = !b.hideAlbum;

  // 分享: 顯示 顯示 顯示 顯示
  if (showCover && showTitle && showArtist && showAlbum) return 'share';
  // 簡單: 顯示 藏 顯示 藏
  if (showCover && !showTitle && showArtist && !showAlbum) return 'easy';
  // 普通: 藏 藏 顯示 藏
  if (!showCover && !showTitle && showArtist && !showAlbum) return 'normal';
  // 困難: 藏 藏 藏 藏
  if (!showCover && !showTitle && !showArtist && !showAlbum) return 'hard';

  return null;
}

function getSpotifyMode(b) {
  if (b.spotifyMode === 'custom') return 'custom';
  const preset = getPresetMode(b);
  return preset || 'custom';
}

function getSpotifyOpts(b) {
  if (!b || (b.platform !== 'spotify' && !b.site?.includes('spotify'))) return null;
  const currentLyric = (b.customSubtitle && b.customSubtitle.trim())
    ? b.customSubtitle.trim()
    : (b.currentLyric || b.subtitle || '');
  return {
    isSpotify: true,
    trackTitle: b.trackTitle || b.title?.split(' - ')[0] || b.title,
    artist: b.artist || (b.title?.includes(' - ') ? b.title.split(' - ')[1] : ''),
    album: b.album || '',
    hideCover: b.hideCover === true,
    hideTitle: b.hideTitle === true,
    hideArtist: b.hideArtist === true,
    hideAlbum: b.hideAlbum === true,
    currentLyric,
    beforeLyrics: b.prevLyrics || [],
    afterLyrics: b.nextLyrics || [],
    selectedLyrics: Array.isArray(b.selectedLyrics) && b.selectedLyrics.length === 5
      ? b.selectedLyrics
      : [false, false, true, false, false]
  };
}

// Live preview and auto-saving for subtitles and position offsets
async function updateBookmarkSubtitle(id, immediateSave = false) {
  const b = allBookmarks.find((x) => x.id === id);
  if (!b) return;

  const inputSub = $(`input-sub-${id}`);
  const inputX = $(`input-x-${id}`);
  const inputY = $(`input-y-${id}`);
  if (!inputSub || !inputX || !inputY) return;

  const text = inputSub.value;
  const offsetX = Number(inputX.value || 0);
  const offsetY = Number(inputY.value || 0);

  b.customSubtitle = text;
  b.subtitleOffsetX = offsetX;
  b.subtitleOffsetY = offsetY;

  const spotifyOpts = getSpotifyOpts(b);
  const lyricText = (text && text.trim()) ? text.trim() : (spotifyOpts?.currentLyric || '');

  // Keep snippet in sync if on Spotify card
  const curSnip = document.querySelector(`.card[data-id="${id}"] .current-snip`);
  if (curSnip) {
    curSnip.textContent = lyricText || t('lyrics_none');
  }

  // Live Canvas Preview update (0ms latency direct image update)
  const cleanBase64 = cleanImageCache.get(id);
  if (cleanBase64) {
    try {
      let newImg = null;
      if (spotifyOpts) {
        newImg = await renderSubtitleOnImage(cleanBase64, lyricText, offsetX, offsetY, spotifyOpts);
      } else {
        newImg = text.trim() ? await renderSubtitleOnImage(cleanBase64, text.trim(), offsetX, offsetY) : cleanBase64;
      }
      const imgEl = $(`img-${id}`);
      if (imgEl && newImg) {
        imgEl.src = newImg;
      }
    } catch (e) {
      console.warn('Live preview error:', e);
    }
  }

  // Toggle clear button
  const clearBtn = document.querySelector(`[data-clear-sub="${id}"]`);
  if (clearBtn) {
    clearBtn.style.display = (text.trim() || offsetX !== 0 || offsetY !== 0) ? 'inline-block' : 'none';
  }

  // Update markdown preview in real time
  updateMarkdownPreview();

  // Commit to storage (with self-updating guard)
  const commit = async () => {
    isSelfUpdating = true;
    try {
      await putBookmark(b);
      if (cleanBase64) {
        if (spotifyOpts) {
          const newWithSub = await renderSubtitleOnImage(cleanBase64, lyricText, offsetX, offsetY, spotifyOpts);
          await saveMedia(id, cleanBase64, newWithSub);
        } else if (text.trim()) {
          const newWithSub = await renderSubtitleOnImage(cleanBase64, text.trim(), offsetX, offsetY);
          await saveMedia(id, cleanBase64, newWithSub);
        } else {
          await saveMedia(id, cleanBase64, null);
        }
      }
    } catch (err) {
      console.warn('Save subtitle error:', err);
    } finally {
      setTimeout(() => { isSelfUpdating = false; }, 350);
    }
  };

  if (immediateSave) {
    clearTimeout(saveDebounceTimers.get(id));
    await commit();
  } else {
    clearTimeout(saveDebounceTimers.get(id));
    saveDebounceTimers.set(id, setTimeout(commit, 350));
  }
}

async function loadData() {
  const data = await chrome.storage.local.get('bookmarks');
  allBookmarks = data.bookmarks || [];

  // One-time repairs for older data:
  // - backfill `folder` on imported bookmarks that never got one, so that
  //   grouping, delete and rename all see the same value;
  // - move full-size images that older imports left inside the bookmark
  //   (thumbnail / candidateDataUrls / cleanDataUrl) into IndexedDB.
  const needsFolder = (b) => !(typeof b.folder === 'string' && b.folder.trim());
  if (allBookmarks.some((b) => needsFolder(b) || hasInlineFullImages(b))) {
    isSelfUpdating = true;
    try {
      allBookmarks = await mutateBookmarks(async (list) => {
        for (const b of list) {
          ensureBookmarkFolder(b);
          if (hasInlineFullImages(b)) {
            // On failure leave this bookmark as it was; it is retried next time
            const backup = { ...b };
            try {
              await moveInlineImagesToMedia(b);
            } catch (err) {
              console.warn('[MoMes] Could not move images for bookmark', b.id, err);
              Object.assign(b, backup);
            }
          }
        }
      });
    } finally {
      setTimeout(() => { isSelfUpdating = false; }, 350);
    }
  }

  // Group by video folder
  groupedVideos = {};
  for (const b of allBookmarks) {
    const f = b.folder || 'Default_Video';
    if (!groupedVideos[f]) groupedVideos[f] = [];
    groupedVideos[f].push(b);
  }

  const folders = Object.keys(groupedVideos);
  $('video-count-badge').textContent = folders.length;

  if (folders.length === 0) {
    currentFolder = null;
    $('empty-state').style.display = 'block';
    $('card-grid').style.display = 'none';
    if ($('current-video-actions')) $('current-video-actions').style.display = 'none';
    $('btn-edit-title').style.display = 'none';
    $('current-video-title').textContent = t('empty_manager_title');
    $('current-video-sub').textContent = t('select_video_sub');
    $('btn-export-all-zip').disabled = true;
    $('btn-export-all-md').disabled = true;
    $('btn-export-all-json').disabled = true;
    $('btn-clear-all').disabled = true;
    updateMarkdownPreview();
  } else {
    $('empty-state').style.display = 'none';
    $('card-grid').style.display = 'grid';
    $('btn-export-all-zip').disabled = false;
    $('btn-export-all-md').disabled = false;
    $('btn-export-all-json').disabled = false;
    $('btn-clear-all').disabled = false;

    if (!currentFolder || !groupedVideos[currentFolder]) {
      currentFolder = folders[0];
    }
  }

  renderSidebar();
  renderContent();
}

function getCleanDisplayUrl(url) {
  try {
    const u = new URL(url);
    if (u.hostname.includes('netflix.com')) {
      return `${u.origin}${u.pathname}`;
    }
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      return v ? `https://youtu.be/${v}` : `${u.origin}${u.pathname}`;
    }
    return `${u.origin}${u.pathname}`;
  } catch (_) {
    return url;
  }
}

function renderSidebar() {
  const folders = Object.keys(groupedVideos);
  $('video-list').innerHTML = folders.map((f) => {
    const items = groupedVideos[f];
    const title = items[0]?.title || f;
    const count = items.length;
    const active = f === currentFolder ? 'active' : '';

    const actionsHtml = active ? `
      <div class="video-item-actions">
        <button class="mini-btn btn-success" data-video-action="zip" title="${escapeHtml(t('tip_export_video_zip'))}">📦 ZIP</button>
        <button class="mini-btn btn-secondary" data-video-action="md" title="${escapeHtml(t('tip_export_video_md'))}">⬇ MD</button>
        <button class="mini-btn btn-secondary" data-video-action="json" title="${escapeHtml(t('tip_export_video_json'))}">⬇ JSON</button>
        <button class="mini-btn btn-danger-outline btn-icon-del" data-video-action="del" title="${escapeHtml(t('tip_delete_video'))}">🗑</button>
      </div>
    ` : '';

    return `
      <li class="video-item ${active}" data-folder="${escapeHtml(f)}">
        <div class="video-item-title" title="${escapeHtml(title)}">${escapeHtml(title)}</div>
        <div class="video-item-meta">
          <span class="video-item-site">${escapeHtml(items[0]?.site || '')}</span>
          ${actionsHtml}
          <span class="video-item-count">${escapeHtml(t('bookmarks_count', { n: count }))}</span>
        </div>
      </li>
    `;
  }).join('');
}

async function renderContent() {
  if (!currentFolder || !groupedVideos[currentFolder]) return;

  const items = groupedVideos[currentFolder].slice().sort((a, b) => a.seconds - b.seconds);
  const first = items[0];

  const titleEl = $('current-video-title');
  titleEl.textContent = first.title;
  titleEl.classList.remove('expanded');

  const cleanUrl = getCleanDisplayUrl(first.url);
  $('current-video-sub').innerHTML = `
    <a href="${escapeHtml(safeUrl(first.url))}" target="_blank" class="meta-link" title="${escapeHtml(first.url)}">🔗 ${escapeHtml(cleanUrl)} ↗</a>
    <button id="btn-copy-url" class="btn-copy-url" title="${escapeHtml(t('btn_copy_url'))}" data-url="${escapeHtml(first.url)}">📋</button>
  `;
  $('btn-edit-title').style.display = 'inline-block';

  const cardsHtml = await Promise.all(items.map(async (b) => {
    let imgSrc = b.thumbnail;
    let hasClean = false;
    let candidates = [];
    let activeIdx = 0;

    try {
      const media = await getMedia(b.id);
      candidates = (media?.candidates && media.candidates.length)
        ? media.candidates
        : (Array.isArray(b.candidateDataUrls) ? b.candidateDataUrls : []);

      activeIdx = typeof b.selectedCandidateIdx === 'number' && candidates[b.selectedCandidateIdx]
        ? b.selectedCandidateIdx
        : (candidates.length > 2 ? Math.floor(candidates.length / 2) : 0);

      const currentClean = (candidates.length > 0 && candidates[activeIdx])
        ? candidates[activeIdx]
        : (media?.clean || b.thumbnail);

      if (currentClean) {
        cleanImageCache.set(b.id, currentClean);
        hasClean = true;
      }
      if (media?.withSub) {
        imgSrc = media.withSub;
      } else if (currentClean) {
        imgSrc = currentClean;
      }
    } catch (_) {}

    const customSub = b.customSubtitle || '';
    const offsetX = b.subtitleOffsetX || 0;
    const offsetY = b.subtitleOffsetY || 0;
    const hasModifications = customSub || offsetX !== 0 || offsetY !== 0;

    const isSpotify = b.platform === 'spotify' || b.site?.includes('spotify');
    const hideCover = b.hideCover === true;
    const hideTitle = b.hideTitle === true;
    const hideArtist = b.hideArtist === true;
    const hideAlbum = b.hideAlbum === true;
    const currentMode = getSpotifyMode(b);

    const rawBefore = Array.isArray(b.prevLyrics) ? b.prevLyrics : [];
    const rawAfter = Array.isArray(b.nextLyrics) ? b.nextLyrics : [];
    const curLyric = (b.customSubtitle !== undefined && b.customSubtitle !== '') ? b.customSubtitle : (b.currentLyric || b.subtitle || '');

    const all5 = [
      rawBefore.length >= 2 ? rawBefore[rawBefore.length - 2] : '',
      rawBefore.length >= 1 ? rawBefore[rawBefore.length - 1] : '',
      curLyric,
      rawAfter.length >= 1 ? rawAfter[0] : '',
      rawAfter.length >= 2 ? rawAfter[1] : ''
    ];

    let selectedLyrics = Array.isArray(b.selectedLyrics) && b.selectedLyrics.length === 5
      ? b.selectedLyrics
      : [false, false, true, false, false];

    if (!selectedLyrics.some(Boolean)) {
      selectedLyrics = [false, false, true, false, false];
      b.selectedLyrics = selectedLyrics;
    }

    const candidatesBarHtml = candidates.length > 1 ? `
      <div class="card-candidates-bar">
        <span class="candidates-title">🎭 ${escapeHtml(t('candidate_frames_title') || '微表情候選')}:</span>
        <div class="candidate-pills">
          ${candidates.map((_, i) => {
            const isCenter = i === Math.floor(candidates.length / 2);
            const isActive = i === activeIdx;
            const label = isCenter ? `★ #${i + 1}` : `#${i + 1}`;
            return `<button type="button" class="cand-btn ${isActive ? 'active' : ''}" data-cand-idx="${i}" data-id="${b.id}" title="#${i + 1}">${escapeHtml(label)}</button>`;
          }).join('')}
        </div>
      </div>
    ` : '';

    return `
      <div class="card" data-id="${b.id}">
        <div class="card-img-wrap">
          ${imgSrc ? `<img class="card-img" id="img-${b.id}" src="${escapeHtml(imgSrc)}" alt="">` : `<div class="card-no-img">${escapeHtml(t('no_screenshot'))}</div>`}
          <span class="card-time-badge">⏱ ${escapeHtml(b.timeFormatted)}</span>
        </div>
        ${candidatesBarHtml}
        <div class="card-body">
          <!-- Spotify Quiz & Lyrics Controls -->
          ${isSpotify ? `
          <div class="card-spotify-section">
            <div class="spotify-mode-row">
              <span class="spotify-label">${escapeHtml(t('spotify_mode_label'))}</span>
              <div class="spotify-btn-group">
                <button type="button" class="spotify-btn ${currentMode === 'share' ? 'active' : ''}" data-spotify-mode="share" data-id="${b.id}" title="${escapeHtml(t('tip_spotify_share'))}">${escapeHtml(t('spotify_mode_share'))}</button>
                <button type="button" class="spotify-btn ${currentMode === 'easy' ? 'active' : ''}" data-spotify-mode="easy" data-id="${b.id}" title="${escapeHtml(t('tip_spotify_easy'))}">${escapeHtml(t('spotify_mode_easy'))}</button>
                <button type="button" class="spotify-btn ${currentMode === 'normal' ? 'active' : ''}" data-spotify-mode="normal" data-id="${b.id}" title="${escapeHtml(t('tip_spotify_normal'))}">${escapeHtml(t('spotify_mode_normal'))}</button>
                <button type="button" class="spotify-btn ${currentMode === 'hard' ? 'active' : ''}" data-spotify-mode="hard" data-id="${b.id}" title="${escapeHtml(t('tip_spotify_hard'))}">${escapeHtml(t('spotify_mode_hard'))}</button>
                <button type="button" class="spotify-btn ${currentMode === 'custom' ? 'active' : ''}" data-spotify-mode="custom" data-id="${b.id}" title="${escapeHtml(t('tip_spotify_custom'))}">${escapeHtml(t('spotify_mode_custom'))}</button>
              </div>
            </div>

            <div class="spotify-items-row">
              <span class="spotify-sub-label">${escapeHtml(t('spotify_items_label'))}</span>
              <div class="spotify-items-checkboxes">
                <label class="spotify-item-cb" title="${escapeHtml(t('tip_toggle_cover'))}">
                  <input type="checkbox" class="cb-item-input" data-item-type="cover" data-id="${b.id}" ${!hideCover ? 'checked' : ''}>
                  <span>${escapeHtml(t('spotify_item_cover'))}</span>
                </label>
                <label class="spotify-item-cb" title="${escapeHtml(t('tip_toggle_title'))}">
                  <input type="checkbox" class="cb-item-input" data-item-type="title" data-id="${b.id}" ${!hideTitle ? 'checked' : ''}>
                  <span>${escapeHtml(t('spotify_item_title'))}</span>
                </label>
                <label class="spotify-item-cb" title="${escapeHtml(t('tip_toggle_artist'))}">
                  <input type="checkbox" class="cb-item-input" data-item-type="artist" data-id="${b.id}" ${!hideArtist ? 'checked' : ''}>
                  <span>${escapeHtml(t('spotify_item_artist'))}</span>
                </label>
                <label class="spotify-item-cb" title="${escapeHtml(t('tip_toggle_album'))}">
                  <input type="checkbox" class="cb-item-input" data-item-type="album" data-id="${b.id}" ${!hideAlbum ? 'checked' : ''}>
                  <span>${escapeHtml(t('spotify_item_album'))}</span>
                </label>
              </div>
            </div>
            <div class="spotify-lyrics-checklist-box">
              <div class="spotify-checklist-header">
                <span class="spotify-label">${escapeHtml(t('lyrics_pick_label'))}</span>
              </div>
              <div class="spotify-checklist-grid">
                <label class="cb-lyric-item ${all5[0] ? '' : 'no-text'}">
                  <input type="checkbox" class="cb-lyric-input" data-lyric-idx="0" data-id="${b.id}" ${selectedLyrics[0] ? 'checked' : ''} ${all5[0] ? '' : 'disabled'}>
                  <span class="cb-lyric-tag">${escapeHtml(t('lyrics_prev2'))}</span>
                  <span class="cb-lyric-snip">${escapeHtml(all5[0] || t('lyrics_none'))}</span>
                </label>
                <label class="cb-lyric-item ${all5[1] ? '' : 'no-text'}">
                  <input type="checkbox" class="cb-lyric-input" data-lyric-idx="1" data-id="${b.id}" ${selectedLyrics[1] ? 'checked' : ''} ${all5[1] ? '' : 'disabled'}>
                  <span class="cb-lyric-tag">${escapeHtml(t('lyrics_prev1'))}</span>
                  <span class="cb-lyric-snip">${escapeHtml(all5[1] || t('lyrics_none'))}</span>
                </label>
                <label class="cb-lyric-item current-line ${selectedLyrics[2] ? 'checked' : 'mask-mode'}">
                  <input type="checkbox" class="cb-lyric-input" data-lyric-idx="2" data-id="${b.id}" ${selectedLyrics[2] ? 'checked' : ''}>
                  <span class="cb-lyric-tag current">${escapeHtml(t('lyrics_now'))}</span>
                  <span class="cb-lyric-snip current-snip">${escapeHtml(all5[2] || t('lyrics_none'))}</span>
                  ${!selectedLyrics[2] ? `<span class="cb-mask-indicator">${escapeHtml(t('lyrics_hidden'))}</span>` : ''}
                </label>
                <label class="cb-lyric-item ${all5[3] ? '' : 'no-text'}">
                  <input type="checkbox" class="cb-lyric-input" data-lyric-idx="3" data-id="${b.id}" ${selectedLyrics[3] ? 'checked' : ''} ${all5[3] ? '' : 'disabled'}>
                  <span class="cb-lyric-tag">${escapeHtml(t('lyrics_next1'))}</span>
                  <span class="cb-lyric-snip">${escapeHtml(all5[3] || t('lyrics_none'))}</span>
                </label>
                <label class="cb-lyric-item ${all5[4] ? '' : 'no-text'}">
                  <input type="checkbox" class="cb-lyric-input" data-lyric-idx="4" data-id="${b.id}" ${selectedLyrics[4] ? 'checked' : ''} ${all5[4] ? '' : 'disabled'}>
                  <span class="cb-lyric-tag">${escapeHtml(t('lyrics_next2'))}</span>
                  <span class="cb-lyric-snip">${escapeHtml(all5[4] || t('lyrics_none'))}</span>
                </label>
              </div>
            </div>
          </div>
          ` : ''}

          <!-- Part 1: Text input only, default empty, click directly to type -->
          <div class="card-sub-input-section">
            <div class="sub-input-header">
              <span class="sub-label-title">💬 ${escapeHtml(t('subtitle_input_hint'))}</span>
              ${b.subtitle ? `<span class="orig-sub-badge" data-use-orig="${b.id}" title="${escapeHtml(t('tip_fill_original'))}">${escapeHtml(t('orig_sub_prefix'))} “${escapeHtml(b.subtitle)}” 📥</span>` : ''}
            </div>
            <div class="sub-input-box">
              <input 
                type="text" 
                class="card-sub-input" 
                id="input-sub-${b.id}" 
                data-id="${b.id}" 
                placeholder="${escapeHtml(t('placeholder_sub_input'))}" 
                value="${escapeHtml(customSub)}"
              />
              <button 
                type="button" 
                class="btn-clear-sub" 
                data-clear-sub="${b.id}" 
                title="${escapeHtml(t('reset_subtitle'))}"
                style="${hasModifications ? '' : 'display:none;'}"
              >✕</button>
            </div>
          </div>

          <!-- Part 2: Subtitle position movement only, directly on UI without clicking to expand -->
          <div class="card-pos-section">
            <div class="pos-control-container">
              <div class="dpad-grid">
                <div></div>
                <button type="button" class="dpad-btn" data-dpad="up" data-id="${b.id}" title="${escapeHtml(t('dpad_up'))}">⬆</button>
                <div></div>
                <button type="button" class="dpad-btn" data-dpad="left" data-id="${b.id}" title="${escapeHtml(t('dpad_left'))}">⬅</button>
                <button type="button" class="dpad-btn dpad-center" data-dpad="center" data-id="${b.id}" title="${escapeHtml(t('dpad_center'))}">⌖</button>
                <button type="button" class="dpad-btn" data-dpad="right" data-id="${b.id}" title="${escapeHtml(t('dpad_right'))}">➡</button>
                <div></div>
                <button type="button" class="dpad-btn" data-dpad="down" data-id="${b.id}" title="${escapeHtml(t('dpad_down'))}">⬇</button>
                <div></div>
              </div>

              <div class="pos-info-box">
                <div class="pos-info-row">
                  <div class="pos-field">
                    <span class="pos-label">X</span>
                    <input type="number" class="pos-input" id="input-x-${b.id}" data-id="${b.id}" value="${offsetX}">
                    <span class="pos-unit">px</span>
                  </div>
                  <div class="pos-field">
                    <span class="pos-label">Y</span>
                    <input type="number" class="pos-input" id="input-y-${b.id}" data-id="${b.id}" value="${offsetY}">
                    <span class="pos-unit">px</span>
                  </div>
                </div>
                <div class="pos-step-row">
                  <div class="step-btn-group">
                    <button type="button" class="step-btn ${editorStep === 5 ? 'active' : ''}" data-step="5">5</button>
                    <button type="button" class="step-btn ${editorStep === 15 ? 'active' : ''}" data-step="15">15</button>
                    <button type="button" class="step-btn ${editorStep === 30 ? 'active' : ''}" data-step="30">30</button>
                    <button type="button" class="step-btn ${editorStep === 60 ? 'active' : ''}" data-step="60">60</button>
                  </div>
                  <span class="pos-unit">px</span>
                </div>
              </div>
            </div>
          </div>

          <div class="card-actions">
            <a class="card-link" href="${escapeHtml(safeUrl(b.jumpUrl || b.url))}" target="_blank">${escapeHtml(t('open_and_jump'))}</a>
            <button class="btn btn-danger-outline btn-card-del" data-del="${b.id}" title="${escapeHtml(t('delete'))}">🗑</button>
          </div>
        </div>
      </div>
    `;
  }));

  $('card-grid').innerHTML = cardsHtml.join('');
  updateMarkdownPreview();
}

// Copy Video URL button
$('current-video-sub').addEventListener('click', async (e) => {
  const copyBtn = e.target.closest('#btn-copy-url');
  if (copyBtn) {
    e.stopPropagation();
    const urlToCopy = copyBtn.dataset.url;
    if (!urlToCopy) return;
    try {
      await navigator.clipboard.writeText(urlToCopy);
      copyBtn.textContent = '✓';
      copyBtn.classList.add('copied');
      setTimeout(() => {
        copyBtn.textContent = '📋';
        copyBtn.classList.remove('copied');
      }, 1500);
    } catch (err) {
      console.warn('Copy URL error:', err);
    }
  }
});

// Edit Video Title
$('btn-edit-title').addEventListener('click', async () => {
  if (!currentFolder || !groupedVideos[currentFolder]) return;
  const currentTitle = groupedVideos[currentFolder][0]?.title || '';
  const newTitle = prompt(t('prompt_edit_title'), currentTitle);
  if (!newTitle || !newTitle.trim() || newTitle.trim() === currentTitle) return;

  const trimmed = newTitle.trim();
  const folder = currentFolder;
  await mutateBookmarks((list) => {
    for (const b of list) {
      if (b.folder === folder) b.title = trimmed;
    }
  });
  loadData();
});

// Sidebar click & video actions
$('video-list').addEventListener('click', async (e) => {
  const actionBtn = e.target.closest('[data-video-action]');
  if (actionBtn) {
    e.stopPropagation();
    const action = actionBtn.dataset.videoAction;
    const folder = actionBtn.closest('.video-item')?.dataset.folder || currentFolder;
    if (action === 'zip') exportSingleZip(folder, actionBtn);
    else if (action === 'md') exportSingleMd(folder);
    else if (action === 'json') exportSingleJson(folder);
    else if (action === 'del') deleteSingleVideo(folder);
    return;
  }

  const item = e.target.closest('.video-item');
  if (item) {
    currentFolder = item.dataset.folder;
    renderSidebar();
    renderContent();
  }
});

// Card action events (D-Pad, Step, Use Original, Clear, Delete)
$('card-grid').addEventListener('click', async (e) => {
  const delBtn = e.target.closest('[data-del]');
  if (delBtn) {
    if (!confirm(t('confirm_delete_single'))) return;
    const id = delBtn.dataset.del;
    isSelfUpdating = true;
    try {
      allBookmarks = await mutateBookmarks((list) => list.filter((b) => b.id !== id));
      await deleteMedia(id).catch(() => {});
      cleanImageCache.delete(id);
      loadData();
    } finally {
      setTimeout(() => { isSelfUpdating = false; }, 350);
    }
    return;
  }

  // Spotify Quiz Mode toggle
  const modeBtn = e.target.closest('[data-spotify-mode]');
  if (modeBtn) {
    const id = modeBtn.dataset.id;
    const mode = modeBtn.dataset.spotifyMode;
    const b = allBookmarks.find((x) => x.id === id);
    if (!b) return;

    if (mode === 'share') {
      b.hideCover = false;
      b.hideTitle = false;
      b.hideArtist = false;
      b.hideAlbum = false;
      b.spotifyMode = 'share';
    } else if (mode === 'easy') {
      b.hideCover = false;
      b.hideTitle = true;
      b.hideArtist = false;
      b.hideAlbum = true;
      b.spotifyMode = 'easy';
    } else if (mode === 'normal') {
      b.hideCover = true;
      b.hideTitle = true;
      b.hideArtist = false;
      b.hideAlbum = true;
      b.spotifyMode = 'normal';
    } else if (mode === 'hard') {
      b.hideCover = true;
      b.hideTitle = true;
      b.hideArtist = true;
      b.hideAlbum = true;
      b.spotifyMode = 'hard';
    } else if (mode === 'custom') {
      b.spotifyMode = 'custom';
    }

    const cardEl = modeBtn.closest('.card');
    if (cardEl) {
      cardEl.querySelectorAll('.spotify-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.spotifyMode === b.spotifyMode);
      });
      const cbCover = cardEl.querySelector('.cb-item-input[data-item-type="cover"]');
      const cbTitle = cardEl.querySelector('.cb-item-input[data-item-type="title"]');
      const cbArtist = cardEl.querySelector('.cb-item-input[data-item-type="artist"]');
      const cbAlbum = cardEl.querySelector('.cb-item-input[data-item-type="album"]');
      if (cbCover) cbCover.checked = !b.hideCover;
      if (cbTitle) cbTitle.checked = !b.hideTitle;
      if (cbArtist) cbArtist.checked = !b.hideArtist;
      if (cbAlbum) cbAlbum.checked = !b.hideAlbum;
    }
    await updateBookmarkSubtitle(id, true);
    return;
  }

  // D-pad button click (Up/Down/Left/Right/Reset)
  const dpadBtn = e.target.closest('[data-dpad]');
  if (dpadBtn) {
    const id = dpadBtn.dataset.id;
    const action = dpadBtn.dataset.dpad;
    const inputX = $(`input-x-${id}`);
    const inputY = $(`input-y-${id}`);
    if (!inputX || !inputY) return;

    let x = Number(inputX.value || 0);
    let y = Number(inputY.value || 0);

    if (action === 'up') y -= editorStep;
    else if (action === 'down') y += editorStep;
    else if (action === 'left') x -= editorStep;
    else if (action === 'right') x += editorStep;
    else if (action === 'center') { x = 0; y = 0; }

    inputX.value = x;
    inputY.value = y;
    await updateBookmarkSubtitle(id, false);
    return;
  }

  // Step button click
  const stepBtn = e.target.closest('[data-step]');
  if (stepBtn) {
    editorStep = Number(stepBtn.dataset.step) || 5;
    document.querySelectorAll('.step-btn').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.step) === editorStep);
    });
    return;
  }

  // Use original subtitle
  const origBtn = e.target.closest('[data-use-orig]');
  if (origBtn) {
    const id = origBtn.dataset.useOrig;
    const b = allBookmarks.find((x) => x.id === id);
    if (!b || !b.subtitle) return;
    const inputSub = $(`input-sub-${id}`);
    if (inputSub) {
      inputSub.value = b.subtitle;
      await updateBookmarkSubtitle(id, true);
    }
    return;
  }

  // Clear / Reset custom subtitle
  const clearBtn = e.target.closest('[data-clear-sub]');
  if (clearBtn) {
    const id = clearBtn.dataset.clearSub;
    const inputSub = $(`input-sub-${id}`);
    const inputX = $(`input-x-${id}`);
    const inputY = $(`input-y-${id}`);
    if (inputSub) inputSub.value = '';
    if (inputX) inputX.value = 0;
    if (inputY) inputY.value = 0;
    await updateBookmarkSubtitle(id, true);
    return;
  }
});

// Instant live preview when typing subtitle text or changing X/Y numbers
$('card-grid').addEventListener('input', (e) => {
  const id = e.target.dataset.id;
  if (!id) return;
  if (
    e.target.id === `input-sub-${id}` ||
    e.target.id === `input-x-${id}` ||
    e.target.id === `input-y-${id}`
  ) {
    updateBookmarkSubtitle(id, false);
  }
});

// Commit immediately on blur / change
$('card-grid').addEventListener('change', async (e) => {
  // 4 items toggle checkbox (Cover, Title, Artist, Album)
  const itemCb = e.target.closest('[data-item-type]');
  if (itemCb) {
    const id = itemCb.dataset.id;
    const type = itemCb.dataset.itemType;
    const b = allBookmarks.find((x) => x.id === id);
    if (!b) return;

    if (type === 'cover') b.hideCover = !itemCb.checked;
    else if (type === 'title') b.hideTitle = !itemCb.checked;
    else if (type === 'artist') b.hideArtist = !itemCb.checked;
    else if (type === 'album') b.hideAlbum = !itemCb.checked;

    const preset = getPresetMode(b);
    b.spotifyMode = preset || 'custom';

    const cardEl = itemCb.closest('.card');
    if (cardEl) {
      cardEl.querySelectorAll('.spotify-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.spotifyMode === b.spotifyMode);
      });
    }

    await updateBookmarkSubtitle(id, true);
    return;
  }

  const cb = e.target.closest('[data-lyric-idx]');
  if (cb) {
    const id = cb.dataset.id;
    const idx = Number(cb.dataset.lyricIdx);
    const b = allBookmarks.find((x) => x.id === id);
    if (!b) return;

    if (!Array.isArray(b.selectedLyrics) || b.selectedLyrics.length !== 5) {
      b.selectedLyrics = [false, false, true, false, false];
    }

    b.selectedLyrics[idx] = cb.checked;

    // Rule: "五句中有勾選的才會顯示 都沒有勾選時 強制勾選第三句(當前句)"
    if (!b.selectedLyrics.some(Boolean)) {
      b.selectedLyrics[2] = true;
      const cbCurrent = document.querySelector(`.cb-lyric-input[data-id="${id}"][data-lyric-idx="2"]`);
      if (cbCurrent) cbCurrent.checked = true;
    }

    // Update row visual styling if current line is unchecked
    const cardEl = cb.closest('.card');
    if (cardEl) {
      const curRow = cardEl.querySelector('.cb-lyric-item.current-line');
      if (curRow) {
        curRow.classList.toggle('checked', b.selectedLyrics[2]);
        curRow.classList.toggle('mask-mode', !b.selectedLyrics[2]);
        let hint = curRow.querySelector('.cb-mask-indicator');
        if (!b.selectedLyrics[2]) {
          if (!hint) {
            hint = document.createElement('span');
            hint.className = 'cb-mask-indicator';
            hint.textContent = t('lyrics_hidden');
            curRow.appendChild(hint);
          }
        } else {
          hint?.remove();
        }
      }
    }

    await updateBookmarkSubtitle(id, true);
    return;
  }

  const id = e.target.dataset.id;
  if (!id) return;
  if (
    e.target.id === `input-sub-${id}` ||
    e.target.id === `input-x-${id}` ||
    e.target.id === `input-y-${id}`
  ) {
    updateBookmarkSubtitle(id, true);
  }
});

// Delete single video
async function deleteSingleVideo(folder = currentFolder) {
  if (!folder || !groupedVideos[folder]) return;
  const title = groupedVideos[folder][0]?.title || folder;
  if (confirm(t('confirm_delete_video', { title }))) {
    const ids = groupedVideos[folder].map((b) => b.id);
    isSelfUpdating = true;
    try {
      allBookmarks = await mutateBookmarks((list) => list.filter((b) => b.folder !== folder));
      for (const id of ids) await deleteMedia(id).catch(() => {});
      currentFolder = null;
      loadData();
    } finally {
      setTimeout(() => { isSelfUpdating = false; }, 350);
    }
  }
}

// Clear all
$('btn-clear-all').addEventListener('click', async () => {
  if (confirm(t('confirm_clear_all'))) {
    isSelfUpdating = true;
    try {
      allBookmarks = await mutateBookmarks(() => []);
      await clearAllMedia().catch(() => {});
      currentFolder = null;
      loadData();
    } finally {
      setTimeout(() => { isSelfUpdating = false; }, 350);
    }
  }
});

// Export Markdown helper
// imageNames: Map(bookmark id -> file names) when the pictures are exported along with it
function generateMarkdown(items, imageNames = null) {
  const first = items[0];
  const lines = [
    `# ${first.title}`,
    '',
    `- Site: ${first.site}`,
    `- URL: ${(first.url || '').split('&t=')[0]}`,
    `- Mes: ${items.length}`,
    '',
    '| Time | Link | Subtitle | Image |',
    '|---|---|---|---|'
  ];
  for (const b of items) {
    const names = imageNames ? (imageNames.get(b.id) || []) : [b.files?.clean, b.files?.withSub];
    const shots = names.filter(Boolean).join(', ') || 'No screenshot';
    const subText = b.customSubtitle !== undefined ? b.customSubtitle : (b.subtitle || '');
    const cleanSub = subText.replace(/\|/g, '\\|').trim() || '-';
    lines.push(`| ${b.timeFormatted} | [▶ Seek](${b.jumpUrl}) | ${cleanSub} | ${shots} |`);
  }
  return lines.join('\n') + '\n';
}

function triggerDownload(blob, filename) {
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

// Export single Markdown
function exportSingleMd(folder = currentFolder) {
  if (!folder || !groupedVideos[folder]) return;
  const items = groupedVideos[folder];
  const md = generateMarkdown(items);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, `${folder}/bookmarks.md`);
}

// Export single JSON
function exportSingleJson(folder = currentFolder) {
  if (!folder || !groupedVideos[folder]) return;
  const items = groupedVideos[folder];
  const blob = new Blob([bookmarksToJson(items)], { type: 'application/json;charset=utf-8' });
  triggerDownload(blob, `${folder}/bookmarks.json`);
}

// Base of a bookmark's image names inside an export ZIP.
// Import rebuilds the same names to put screenshots back, so keep the two in step.
// The id keeps moments from the same second with the same subtitle apart.
function zipImageBase(b) {
  return `${legacyZipImageBase(b)}_${b.id}`;
}

// Names used by MoMes 1.0.0 (no id); still needed to import those ZIPs.
function legacyZipImageBase(b) {
  const cleanTime = (b.timeFormatted || '00-00').replace(/[:/]/g, '-');
  const cleanSub = (b.subtitle || 'frame').replace(/[\\/:*?"<>|]/g, '_').slice(0, 30);
  const candTag = typeof b.selectedCandidateIdx === 'number' ? `_f${b.selectedCandidateIdx + 1}` : '';
  return `${cleanTime}_${cleanSub}${candTag}`;
}

// "01:44:55" -> 6295, or null
function clockToSeconds(text) {
  return /^\d+(:\d+)+$/.test(text || '') ? text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : null;
}

// The time in a picture's file name ("04-12.png", "01-44-55_line.png") in seconds, or null
function secondsInFileName(name) {
  const m = name.match(/(?<!\d|\d[-_:])(\d{1,2})([-_:])(\d{2})(?:\2(\d{2}))?(?!\2?\d)/);
  return m ? clockToSeconds([m[1], m[3], m[4]].filter(Boolean).join(':')) : null;
}

// Find the bookmark each loose picture belongs to: by its exact file name, else by
// the time in the name. A picture that fits several bookmarks is left out, because a
// wrong picture is worse than none.
// images: [{ name, dataUrl }]. Returns Map(bookmark -> { image, byName }).
function matchImages(bookmarks, images) {
  const byFileName = new Map();
  const bySeconds = new Map();
  const add = (map, key, b) => map.set(key, (map.get(key) || new Set()).add(b));
  for (const b of bookmarks) {
    if (!b || typeof b !== 'object') continue;
    const names = [`${zipImageBase(b)}_clean.png`, `${legacyZipImageBase(b)}_clean.png`];
    if (b.screenshot_path) names.push(String(b.screenshot_path).split(/[\\/]/).pop());
    names.forEach((n) => add(byFileName, n.toLowerCase(), b));
    const seconds = clockToSeconds(b.timeFormatted);
    if (seconds !== null) add(bySeconds, seconds, b);
  }

  const result = new Map();
  for (const image of images) {
    const named = byFileName.get(image.name);
    const fits = named || bySeconds.get(secondsInFileName(image.name));
    if (fits?.size !== 1) continue;
    const [b] = fits;
    if (named || !result.get(b)?.byName) result.set(b, { image, byName: !!named });
  }
  return result;
}

// Helper: Add folder items to JSZip
async function addItemsToZip(zipFolder, items) {
  const imageNames = new Map();
  zipFolder.file('bookmarks.json', bookmarksToJson(items));

  const now = new Date();
  const timeTag = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;

  for (const b of items) {
    try {
      const media = await getMedia(b.id);
      const base = zipImageBase(b);
      const names = [];
      imageNames.set(b.id, names);

      // 1. Original clean plate (100% untouched raw frame)
      if (media?.clean) {
        const base64Data = media.clean.replace(/^data:image\/\w+;base64,/, '');
        zipFolder.file(`${base}_clean.png`, base64Data, { base64: true });
        names.push(`${base}_clean.png`);
      }
      // 2. Rendered subtitle meme frame with export timestamp
      if (media?.withSub) {
        const base64Sub = media.withSub.replace(/^data:image\/\w+;base64,/, '');
        zipFolder.file(`${base}_sub_${timeTag}.png`, base64Sub, { base64: true });
        names.push(`${base}_sub_${timeTag}.png`);
      }
    } catch (e) {
      console.warn('Zip add image error:', e);
    }
  }
  zipFolder.file('bookmarks.md', generateMarkdown(items, imageNames));
}

// Export single Video ZIP
async function exportSingleZip(folder = currentFolder, btn = null) {
  if (!folder || !groupedVideos[folder]) return;
  const origText = btn ? btn.textContent : '📦 ZIP';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '...';
  }

  try {
    const zip = new JSZip();
    const items = groupedVideos[folder];
    await addItemsToZip(zip, items);

    const content = await zip.generateAsync({ type: 'blob' });
    triggerDownload(content, `${folder}.zip`);
  } catch (err) {
    alert('Export error: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }
}

// Export ALL Videos as single ZIP
$('btn-export-all-zip').addEventListener('click', async () => {
  const folders = Object.keys(groupedVideos);
  if (!folders.length) return;

  const btn = $('btn-export-all-zip');
  btn.disabled = true;
  btn.textContent = t('exporting_all');

  try {
    const zip = new JSZip();
    for (const f of folders) {
      const subFolder = zip.folder(f);
      await addItemsToZip(subFolder, groupedVideos[f]);
    }
    const content = await zip.generateAsync({ type: 'blob' });
    const dateStr = new Date().toISOString().slice(0, 10);
    triggerDownload(content, `MoMes_All_${dateStr}.zip`);
  } catch (err) {
    alert('Export error: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = t('btn_export_all_zip');
  }
});

// Export ALL Videos as single Markdown
$('btn-export-all-md').addEventListener('click', () => {
  const folders = Object.keys(groupedVideos);
  if (!folders.length) return;
  const mdSections = ['# MoMes - All Video Bookmarks', ''];
  for (const f of folders) {
    const items = groupedVideos[f];
    if (items && items.length) {
      mdSections.push(generateMarkdown(items));
      mdSections.push('---', '');
    }
  }
  const now = new Date();
  const timeStr = `${now.toISOString().slice(0, 10).replace(/-/g, '')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const blob = new Blob([mdSections.join('\n')], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, `MoMes_All_${timeStr}.md`);
});

// Export ALL Videos as single JSON
$('btn-export-all-json').addEventListener('click', () => {
  if (!allBookmarks.length) return;
  const now = new Date();
  const timeStr = `${now.toISOString().slice(0, 10).replace(/-/g, '')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const blob = new Blob([bookmarksToJson(allBookmarks)], { type: 'application/json;charset=utf-8' });
  triggerDownload(blob, `MoMes_All_${timeStr}.json`);
});

// --- Import Functionality (JSON and/or Screenshots) ---
function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file, 'utf-8');
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// Bookmarks from a MoMes export ZIP, with their screenshots attached as data URLs
async function readExportZip(file) {
  const zip = await JSZip.loadAsync(file);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const items = [];
  for (const jsonName of names.filter((n) => /(^|\/)bookmarks\.json$/i.test(n))) {
    const dir = jsonName.slice(0, jsonName.length - 'bookmarks.json'.length);
    let list;
    try { list = JSON.parse(await zip.file(jsonName).async('string')); } catch (_) { continue; }
    if (!Array.isArray(list)) list = Array.isArray(list?.bookmarks) ? list.bookmarks : [list];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const inZip = (base) => names.some((n) => n === `${base}_clean.png` || n.startsWith(`${base}_sub_`));
      let base = dir + zipImageBase(item);
      if (!inZip(base)) base = dir + legacyZipImageBase(item);
      const toDataUrl = async (n) => `data:image/png;base64,${await zip.file(n).async('base64')}`;
      if (zip.file(`${base}_clean.png`)) item.cleanDataUrl = await toDataUrl(`${base}_clean.png`);
      // The subtitle version's name ends with the export time: take the newest
      const subName = names.filter((n) => n.startsWith(`${base}_sub_`) && n.endsWith('.png')).sort().pop();
      if (subName) item.withSubDataUrl = await toDataUrl(subName);
      items.push(item);
    }
  }
  return items;
}

async function handleImportFiles(files) {
  if (!files || !files.length) return;

  const btn = $('btn-import-all');
  if (btn) btn.disabled = true;

  try {
    const jsonFiles = [];
    const imageFiles = [];
    const zipFiles = [];

    for (const f of files) {
      if (f.name.toLowerCase().endsWith('.zip')) {
        zipFiles.push(f);
      } else if (f.name.toLowerCase().endsWith('.json')) {
        jsonFiles.push(f);
      } else if (f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name)) {
        imageFiles.push(f);
      }
    }

    // 1. Read all image files
    const images = [];
    for (const img of imageFiles) {
      images.push({ name: img.name.toLowerCase(), dataUrl: await readFileAsDataUrl(img) });
    }
    const usedImages = new Set();

    // 2. Read and parse all JSON files (and the JSON inside export ZIPs)
    let importedItems = [];
    for (const zf of zipFiles) {
      try {
        importedItems.push(...await readExportZip(zf));
      } catch (err) {
        console.error('Error reading ZIP file:', zf.name, err);
      }
    }
    for (const jf of jsonFiles) {
      try {
        const text = await readFileAsText(jf);
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          importedItems.push(...parsed);
        } else if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed.bookmarks)) {
            importedItems.push(...parsed.bookmarks);
          } else {
            importedItems.push(parsed);
          }
        }
      } catch (err) {
        console.error('Error reading JSON file:', jf.name, err);
      }
    }

    let importedBookmarksCount = 0;
    let importedImagesCount = 0;
    const toMerge = [];
    const idless = new Set(); // items that came without a usable id

    // Case A: Bookmarks provided via JSON
    if (importedItems.length > 0) {
      const imageMatches = matchImages(importedItems, images);
      // Two videos can have candidate pictures with the same file name: use those for neither
      const candidateOwners = new Map();
      for (const item of importedItems) {
        if (!Array.isArray(item?.candidate_screenshots)) continue;
        item.candidate_screenshots = withoutLocalPaths(item).candidate_screenshots;
        for (const n of new Set(item.candidate_screenshots.map((c) => c.toLowerCase()))) {
          candidateOwners.set(n, (candidateOwners.get(n) || 0) + 1);
        }
      }
      for (const item of importedItems) {
        if (!item || typeof item !== 'object') continue;

        // Ensure baseline fields
        // ids end up in HTML attributes and element ids; only accept plain ones
        const rawId = item.id == null ? '' : String(item.id);
        const hasOwnId = /^[\w-]{1,64}$/.test(rawId);
        const bId = hasOwnId ? rawId : String(Date.now() + Math.floor(Math.random() * 1000));
        item.id = bId;
        if (!hasOwnId) idless.add(item);

        // Candidates list from JSON
        let candidateUrls = Array.isArray(item.candidateDataUrls) ? item.candidateDataUrls.slice() : [];

        // If candidates are not in JSON, match against uploaded image files
        if (candidateUrls.length === 0 && Array.isArray(item.candidate_screenshots)) {
          for (const candName of item.candidate_screenshots) {
            const name = candName.toLowerCase();
            const image = candidateOwners.get(name) === 1 && images.find((i) => i.name === name);
            if (image) {
              candidateUrls.push(image.dataUrl);
              usedImages.add(image);
            }
          }
        }

        // Clean image discovery
        const match = imageMatches.get(item);
        let cleanImage = item.cleanDataUrl
          || (match?.byName ? match.image.dataUrl : null)
          || (candidateUrls.length > 0 ? candidateUrls[Math.floor(candidateUrls.length / 2)] : null)
          || (item.thumbnail && !item.thumbnail.startsWith('data:image/svg') ? item.thumbnail : null);

        // A time is only a guess, so it never replaces a picture that is already there
        if (!cleanImage && match && !(await getMedia(bId).catch(() => null))?.clean) {
          cleanImage = match.image.dataUrl;
        }
        if (match && cleanImage === match.image.dataUrl) usedImages.add(match.image);
        Object.assign(item, withoutLocalPaths(item));

        const withSubImage = item.withSubDataUrl || null;
        delete item.withSubDataUrl;
        if (cleanImage) {
          // Full-size images live only in IndexedDB; the bookmark keeps a small thumbnail
          await saveMedia(bId, cleanImage, withSubImage, candidateUrls);
          item.thumbnail = await makeThumbnail(cleanImage);
          delete item.candidateDataUrls;
          delete item.cleanDataUrl;
          item.drm = false; // Resolved with clean plate!
          importedImagesCount++;
        }

        toMerge.push(item);
        importedBookmarksCount++;
      }
    }
    const linkImagesOnly = importedItems.length === 0 && imageFiles.length > 0;

    // Merge into the latest stored list (not our possibly stale in-memory copy)
    if (toMerge.length > 0 || linkImagesOnly) {
      isSelfUpdating = true;
      try {
        allBookmarks = await mutateBookmarks(async (list) => {
          // Case A: update existing or add new
          for (const item of toMerge) {
            // Match by id. Guess by URL + time only for items without an id: two
            // moments with their own ids can be in the same second.
            let existingIdx = list.findIndex(b => b.id === item.id);
            if (existingIdx === -1 && idless.has(item)) {
              existingIdx = list.findIndex(b => item.url && b.url === item.url && Math.abs((b.seconds || 0) - (item.seconds || 0)) < 2);
            }
            if (existingIdx !== -1) {
              const merged = { ...list[existingIdx], ...item };
              const oldId = list[existingIdx].id;
              if (oldId !== item.id) {
                // Matched without an id: keep the old one, and move a new picture over to it
                const media = await getMedia(item.id).catch(() => null);
                if (media) {
                  await saveMedia(oldId, media.clean, media.withSub, media.candidates);
                  await deleteMedia(item.id);
                }
                merged.id = oldId;
              }
              // An older file may say "no picture" about a bookmark that has one by now
              if (merged.drm && (await getMedia(merged.id).catch(() => null))?.clean) merged.drm = false;
              ensureBookmarkFolder(merged);
              list[existingIdx] = merged;
            } else {
              ensureBookmarkFolder(item);
              list.push(item);
            }
          }

          // Case B: Only images uploaded, link to existing bookmarks by filename or timestamp
          if (linkImagesOnly) {
            for (const [b, { image, byName }] of matchImages(list, images)) {
              if (!byName && (await getMedia(b.id).catch(() => null))?.clean) continue;
              await saveMedia(b.id, image.dataUrl, null);
              b.thumbnail = await makeThumbnail(image.dataUrl);
              b.drm = false;
              usedImages.add(image);
              importedImagesCount++;
            }
          }
        });
      } finally {
        setTimeout(() => { isSelfUpdating = false; }, 350);
      }
    }

    const skipped = images.length - usedImages.size;
    const skippedNote = skipped ? `\n\n${t('import_images_skipped', { n: skipped })}` : '';

    if (importedBookmarksCount === 0 && importedImagesCount === 0) {
      alert(skipped ? skippedNote.trim() : t('import_no_data'));
      return;
    }

    // Refresh UI
    await loadData();

    alert(t('import_success', { n: importedBookmarksCount, m: importedImagesCount }) + skippedNote);
  } catch (err) {
    console.error('Import error:', err);
    alert(t('import_error', { err: err.message || String(err) }));
  } finally {
    if (btn) btn.disabled = false;
    const fileInput = $('input-import-files');
    if (fileInput) fileInput.value = '';
  }
}

// Bind Import triggers
const importBtn = $('btn-import-all');
const emptyImportBtn = $('btn-empty-import');
const fileInput = $('input-import-files');

if (importBtn && fileInput) {
  importBtn.addEventListener('click', () => fileInput.click());
}
if (emptyImportBtn && fileInput) {
  emptyImportBtn.addEventListener('click', () => fileInput.click());
}
if (fileInput) {
  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length) {
      handleImportFiles(e.target.files);
    }
  });
}

// Support Drag & Drop anywhere on MoMes Studio
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
    handleImportFiles(e.dataTransfer.files);
  }
});

// Candidate Frame Switcher click event
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('.cand-btn');
  if (!btn) return;
  const id = btn.dataset.id;
  const idx = parseInt(btn.dataset.candIdx, 10);
  const b = allBookmarks.find((x) => x.id === id);
  if (!b) return;

  const media = await getMedia(id);
  const candidates = (media?.candidates && media.candidates.length)
    ? media.candidates
    : (Array.isArray(b.candidateDataUrls) ? b.candidateDataUrls : []);

  if (!candidates[idx]) return;

  // 1. Update active candidate index (leaves original files untouched)
  b.selectedCandidateIdx = idx;
  const newClean = candidates[idx];
  cleanImageCache.set(id, newClean);

  // 2. Update active pill UI state
  const bar = btn.closest('.candidate-pills');
  if (bar) {
    bar.querySelectorAll('.cand-btn').forEach((el) => el.classList.remove('active'));
    btn.classList.add('active');
  }

  // 3. Save selected clean frame in IndexedDB without modifying candidate raw data
  await saveMedia(id, newClean, undefined, candidates);

  // 4. Re-render custom subtitle on top of newly chosen candidate frame
  await updateBookmarkSubtitle(id, true);
  await putBookmark(b);
});

// Markdown Preview Updater
function updateMarkdownPreview() {
  const panel = $('preview-panel');
  if (!panel) return;
  if (!currentFolder || !groupedVideos[currentFolder] || !groupedVideos[currentFolder].length) {
    $('preview-rendered').innerHTML = `<div class="preview-empty-hint">${escapeHtml(t('select_video_sub'))}</div>`;
    $('preview-raw').value = '';
    return;
  }

  const items = groupedVideos[currentFolder].slice().sort((a, b) => a.seconds - b.seconds);
  const first = items[0];

  // 1. Raw Markdown
  const md = generateMarkdown(items);
  $('preview-raw').value = md;

  // 2. Rendered HTML Table
  const rows = items.map((b) => {
    const isCustom = b.customSubtitle && b.customSubtitle.trim();
    const displaySub = isCustom ? b.customSubtitle.trim() : (b.subtitle || '');
    const origSub = (isCustom && b.subtitle && b.subtitle !== b.customSubtitle) ? b.subtitle : '';
    const shotInfo = (b.files?.clean || b.files?.withSub) ? '📸 PNG' : (b.drm ? '🔒 DRM' : '-');

    return `
      <tr data-preview-card-id="${b.id}">
        <td class="preview-time-cell">
          <a class="preview-time-link" href="${escapeHtml(safeUrl(b.jumpUrl || b.url))}" target="_blank" title="${escapeHtml(t('open_and_jump'))}">
            ⏱ ${escapeHtml(b.timeFormatted)}
          </a>
        </td>
        <td>
          <div class="preview-sub-text ${isCustom ? 'preview-sub-custom' : ''}">
            ${displaySub ? escapeHtml(displaySub) : '<span class="preview-sub-empty">-</span>'}
          </div>
          ${origSub ? `<div class="preview-sub-orig">${escapeHtml(t('orig_sub_prefix'))} “${escapeHtml(origSub)}”</div>` : ''}
        </td>
        <td>
          <span class="preview-shot-badge">${escapeHtml(shotInfo)}</span>
        </td>
      </tr>
    `;
  }).join('');

  $('preview-rendered').innerHTML = `
    <table class="preview-table">
      <thead>
        <tr>
          <th style="width:75px;">${escapeHtml(t('preview_col_time'))}</th>
          <th>${escapeHtml(t('subtitle_input_hint'))}</th>
          <th style="width:55px;">${escapeHtml(t('preview_col_shot'))}</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;
}

// Click preview row to scroll card into view
$('preview-rendered').addEventListener('click', (e) => {
  // Clicking the time link opens the video; don't also scroll to the card
  if (e.target.closest('.preview-time-link')) return;
  const tr = e.target.closest('[data-preview-card-id]');
  if (tr) {
    const id = tr.dataset.previewCardId;
    const card = document.querySelector(`.card[data-id="${id}"]`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('card-highlight');
      setTimeout(() => card.classList.remove('card-highlight'), 1200);
    }
  }
});

// Copy preview Markdown
$('btn-copy-preview-md').addEventListener('click', async () => {
  if (!currentFolder || !groupedVideos[currentFolder]) return;
  const items = groupedVideos[currentFolder].slice().sort((a, b) => a.seconds - b.seconds);
  const md = generateMarkdown(items);
  try {
    await navigator.clipboard.writeText(md);
    const btn = $('btn-copy-preview-md');
    const orig = btn.textContent;
    btn.textContent = '✅';
    setTimeout(() => (btn.textContent = orig), 1500);
  } catch (err) {
    console.warn('Copy markdown error:', err);
  }
});

// Toggle raw / rendered view
let isPreviewRaw = false;
$('btn-toggle-preview-mode').addEventListener('click', () => {
  isPreviewRaw = !isPreviewRaw;
  $('preview-rendered').style.display = isPreviewRaw ? 'none' : 'block';
  $('preview-raw').style.display = isPreviewRaw ? 'block' : 'none';
  $('btn-toggle-preview-mode').textContent = isPreviewRaw ? '👁️' : '🔀';
});

// Toggle preview panel (close / open)
function togglePreviewPanel() {
  const panel = $('preview-panel');
  if (!panel) return;
  const isCollapsed = panel.classList.toggle('collapsed');
  $('btn-toggle-preview')?.classList.toggle('active', !isCollapsed);
  chrome.storage.local.set({ previewPanelCollapsed: isCollapsed });
}

$('btn-close-preview').addEventListener('click', togglePreviewPanel);
$('btn-toggle-preview').addEventListener('click', togglePreviewPanel);

// Auto-refresh ONLY when new bookmarks are captured or deleted from other tabs/popup
chrome.storage.onChanged.addListener((changes) => {
  if (isSelfUpdating) return;
  if (changes.bookmarks) {
    const oldLen = changes.bookmarks.oldValue?.length || 0;
    const newLen = changes.bookmarks.newValue?.length || 0;
    if (oldLen !== newLen) {
      loadData();
    }
  }
});

// Ext-Extensions (Site Adapters) Manager in Studio
function getAdapterIcon(id) {
  if (id === 'disneyplus') return '🎬';
  if (id === 'netflix') return '🍿';
  if (id === 'youtube') return '▶️';
  if (id === 'spotify') return '🎵';
  if (id === 'generic') return '🌐';
  return '🧩';
}

async function renderAdaptersModal() {
  if (window.MoMesAdapters?.loadCustomAdapters) {
    await window.MoMesAdapters.loadCustomAdapters();
  }
  const adapters = window.MoMesAdapters ? window.MoMesAdapters.list() : [];
  const listEl = $('adapters-list');
  if (!listEl) return;

  listEl.innerHTML = adapters.map((ad) => {
    const icon = getAdapterIcon(ad.id);
    const badge = ad.isCustom
      ? `<span class="adapter-badge-custom">${escapeHtml(t('ad_badge_custom'))}</span>`
      : `<span class="adapter-badge-builtin">${escapeHtml(t('ad_badge_builtin'))}</span>`;
    const matchesStr = (ad.matches || []).join(', ') || '*';
    const delBtn = ad.isCustom
      ? `<button class="mini-btn btn-danger-outline" data-del-adapter="${escapeHtml(ad.id)}">${escapeHtml(t('ad_delete'))}</button>`
      : '';

    return `
      <div class="adapter-card">
        <div class="adapter-card-main">
          <div class="adapter-icon">${icon}</div>
          <div class="adapter-info">
            <h4>${escapeHtml(ad.name)} <span class="adapter-ver">v${escapeHtml(ad.version || '1.0.0')}</span> ${badge}</h4>
            <div class="adapter-desc">${escapeHtml((!ad.isCustom && I18N_STRINGS.en['ad_desc_' + ad.id]) ? t('ad_desc_' + ad.id) : (ad.description || t('ad_desc_default')))}</div>
            <div class="adapter-matches">${escapeHtml(t('ad_matches'))} ${escapeHtml(matchesStr)}</div>
          </div>
        </div>
        <div class="adapter-card-actions">
          ${delBtn}
        </div>
      </div>
    `;
  }).join('');

  // Handle custom adapter deletion
  listEl.querySelectorAll('[data-del-adapter]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delAdapter;
      if (confirm(t('ad_confirm_delete'))) {
        await window.MoMesAdapters.deleteCustomAdapter(id);
        renderAdaptersModal();
      }
    });
  });
}

// Modal open & close
const adaptersModal = $('adapters-modal');
if (adaptersModal) {
  $('btn-open-adapters')?.addEventListener('click', () => {
    adaptersModal.style.display = 'flex';
    renderAdaptersModal();
  });
  $('btn-close-adapters')?.addEventListener('click', () => {
    adaptersModal.style.display = 'none';
  });
  adaptersModal.addEventListener('click', (e) => {
    if (e.target === adaptersModal) adaptersModal.style.display = 'none';
  });

  // Import custom adapter (.json)
  const importBtn = $('btn-import-adapter');
  const fileInput = $('input-adapter-file');
  importBtn?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const def = JSON.parse(text);
      if (!def.name || !def.matches) {
        alert(t('ad_invalid'));
        return;
      }
      await window.MoMesAdapters.saveCustomAdapter(def);
      alert(t('ad_imported', { name: def.name }));
      renderAdaptersModal();
    } catch (err) {
      alert(t('ad_import_failed', { msg: err.message }));
    } finally {
      fileInput.value = '';
    }
  });

  // Export adapters list (.json)
  $('btn-export-adapters')?.addEventListener('click', () => {
    const adapters = window.MoMesAdapters ? window.MoMesAdapters.list() : [];
    const exportData = adapters.map((a) => ({
      id: a.id,
      name: a.name,
      version: a.version,
      description: a.description,
      matches: a.matches,
      isCustom: !!a.isCustom
    }));
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    triggerDownload(blob, 'momes_adapters.json');
  });
}

// Init
document.addEventListener('DOMContentLoaded', async () => {
  await initI18n();
  $('select-lang').value = currentLang;
  $('select-lang').addEventListener('change', async (e) => {
    await setLanguage(e.target.value);
    renderSidebar();
    renderContent();
  });
  await loadData();
  const { previewPanelCollapsed = false } = await chrome.storage.local.get('previewPanelCollapsed');
  if (previewPanelCollapsed) {
    $('preview-panel')?.classList.add('collapsed');
    $('btn-toggle-preview')?.classList.remove('active');
  } else {
    $('btn-toggle-preview')?.classList.add('active');
  }
});
