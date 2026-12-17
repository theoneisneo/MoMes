// MoMes - Host Core Engine (content script)
// Works seamlessly on YouTube, Netflix, Disney+, Spotify, Instagram, and any web page with an HTML5 <video>
// Delegates site-specific metadata, subtitles, and timelines to Ext-Extension Site Adapters.
(function () {
  // The background only injects this file when no live copy answers in the tab.
  // A copy left over from before an extension reload/update keeps running but can
  // no longer talk to the extension, so don't bail out just because one exists:
  // the newest copy takes over and older copies ignore messages.
  const instanceId = Symbol('momes');
  window.__momesInstance = instanceId;
  const isCurrent = () => window.__momesInstance === instanceId;

  const THUMB_WIDTH = 320;

  // Initialize custom user-defined adapters from storage.
  // addBookmark() awaits this so an early shortcut press still sees them.
  let customAdaptersReady = Promise.resolve();
  if (window.MoMesAdapters?.loadCustomAdapters) {
    customAdaptersReady = window.MoMesAdapters.loadCustomAdapters();
    // Pick up adapters added or deleted in Studio without reloading the page
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.momes_custom_adapters) {
        customAdaptersReady = window.MoMesAdapters.loadCustomAdapters();
      }
    });
  }

  function getActiveAdapter() {
    return window.MoMesAdapters ? window.MoMesAdapters.getAdapter(location.href) : null;
  }

  // ---------- helpers ----------
  const pad = (n) => String(n).padStart(2, '0');
  function formatSeconds(total) {
    const s = Math.floor(total % 60);
    const m = Math.floor((total / 60) % 60);
    const h = Math.floor(total / 3600);
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function defaultFindVideo() {
    return window.MoMesAdapters?.utils?.findBestVideo ? window.MoMesAdapters.utils.findBestVideo() : document.querySelector('video');
  }

  // The MoMes icon (viewfinder + M) drawn as vectors on a 128 grid, so no image has to load.
  // Same shapes as icons/logo_small.svg; the digital rain is left out at this size.
  const ICON_M = [[33, 92], [33, 38], [51, 38], [64, 54.6], [77, 38], [95, 38], [95, 92], [78, 92], [78, 64.3], [69.1, 71.6], [58.9, 71.6], [50, 64.3], [50, 92]];
  function drawIcon(ctx, x, y, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 128, size / 128);
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = '#171c24';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(0, 0, 128, 128, 28); else ctx.rect(0, 0, 128, 128);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#29abe0';
    ctx.lineWidth = 15;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(14, 44); ctx.lineTo(14, 14); ctx.lineTo(44, 14);
    ctx.moveTo(84, 14); ctx.lineTo(114, 14); ctx.lineTo(114, 44);
    ctx.moveTo(114, 84); ctx.lineTo(114, 114); ctx.lineTo(84, 114);
    ctx.moveTo(44, 114); ctx.lineTo(14, 114); ctx.lineTo(14, 84);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ICON_M.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawWatermark(ctx, w, h, settings = {}) {
    // Supporters (honor system) may turn the watermark off
    if (settings.isSupporter === true && settings.watermarkPosition === 'none') return;
    const pos = settings.watermarkPosition === 'top-left' ? 'top-left' : 'top-right';

    ctx.save();
    // 1.5x the original size (was max(16, h * 0.026))
    const fontSize = Math.max(24, Math.round(h * 0.039));
    ctx.font = `600 ${fontSize}px "Noto Sans TC", "Segoe UI", sans-serif`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 12;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const marginX = Math.max(20, Math.round(w * 0.025));
    const marginY = Math.max(16, Math.round(h * 0.03));
    const text = 'MoMes';
    const iconSize = Math.round(fontSize * 1.3);
    const gap = Math.round(fontSize * 0.35);
    const total = iconSize + gap + ctx.measureText(text).width;
    const x = pos === 'top-left' ? marginX : w - marginX - total;

    drawIcon(ctx, x, marginY, iconSize);
    ctx.fillText(text, x + iconSize + gap, marginY + iconSize / 2);
    ctx.restore();
  }

  // ---------- screenshot ----------
  // Step 1: copy the current video frame right away, before anything slow
  // (e.g. waiting for a subtitle), so the picture matches the captured time.
  function grabFrame(video, settings = {}) {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return { error: 'no-frame' };

    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    try {
      ctx.drawImage(video, 0, 0, w, h);
      const sample = ctx.getImageData(0, 0, w, h).data;
      let lit = 0;
      for (let i = 0; i < sample.length; i += 4 * 997) if (sample[i] + sample[i + 1] + sample[i + 2] > 30) lit++;
      if (lit === 0) return { error: 'blank' };

      // Apply watermark before generating clean & sub frames
      drawWatermark(ctx, w, h, settings);
      return { canvas, ctx, w, h };
    } catch (_) {
      return { error: 'protected' };
    }
  }

  // Step 2: encode the grabbed frame, optionally with the subtitle burned in
  function finishFrame(grab, subtitle, wantSubVersion) {
    if (grab.error) return grab;
    const { canvas, ctx, w, h } = grab;
    try {
      const clean = canvas.toDataURL('image/png');

      const tc = document.createElement('canvas');
      tc.width = THUMB_WIDTH; tc.height = Math.round((h / w) * THUMB_WIDTH);
      tc.getContext('2d').drawImage(canvas, 0, 0, tc.width, tc.height);
      const thumb = tc.toDataURL('image/jpeg', 0.7);

      let withSub = null;
      if (wantSubVersion && subtitle) {
        drawSubtitle(ctx, subtitle, w, h);
        withSub = canvas.toDataURL('image/png');
      }
      return { clean, withSub, thumb };
    } catch (_) {
      return { error: 'protected' };
    }
  }

  function drawSubtitle(ctx, text, w, h) {
    const size = Math.round(h * 0.055);
    ctx.font = `700 ${size}px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineJoin = 'round';

    const maxW = w * 0.86, lines = [];
    let line = '';
    for (const ch of text) {
      if (ctx.measureText(line + ch).width > maxW && line) { lines.push(line); line = ''; }
      line += ch;
    }
    if (line) lines.push(line);

    let y = h - h * 0.07;
    for (const l of lines.reverse()) {
      ctx.lineWidth = size * 0.18;
      ctx.strokeStyle = 'rgba(0,0,0,0.9)';
      ctx.strokeText(l, w / 2, y);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(l, w / 2, y);
      y -= size * 1.25;
    }
  }

  // ---------- toast UI ----------
  function ensureStyles() {
    if (document.getElementById('sbm-style')) return;
    const style = document.createElement('style');
    style.id = 'sbm-style';
    style.textContent = `
      #sbm-toasts{position:fixed;top:16px;right:16px;z-index:2147483647;display:flex;flex-direction:column;gap:6px;pointer-events:none;font-family:"Segoe UI",system-ui,sans-serif}
      .sbm-toast{display:flex;align-items:center;gap:8px;max-width:280px;padding:6px 10px 6px 6px;border-radius:10px;color:#fff;
        background:rgba(20,20,35,.78);border:1px solid rgba(167,139,250,.35);box-shadow:0 6px 20px rgba(0,0,0,.4);
        backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);
        transform:translateX(16px);opacity:0;transition:all .3s cubic-bezier(.2,.9,.3,1.2)}
      .sbm-toast.show{transform:none;opacity:1}
      .sbm-thumb{width:56px;height:32px;object-fit:cover;border-radius:5px;flex-shrink:0}
      .sbm-dot{width:26px;height:26px;border-radius:7px;flex-shrink:0;display:grid;place-items:center;font-size:13px;
        background:linear-gradient(135deg,#8b5cf6,#06b6d4)}
      .sbm-body{min-width:0;line-height:1.25}
      .sbm-time{font-size:12px;font-weight:700;color:#67e8f9;font-variant-numeric:tabular-nums}
      .sbm-note{font-size:10.5px;color:#d4d4d8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    `;
    document.documentElement.appendChild(style);
  }

  function showToast({ timeFormatted, thumb, note }) {
    ensureStyles();
    const host = document.fullscreenElement || document.body;
    let box = document.getElementById('sbm-toasts');
    if (!box || box.parentElement !== host) {
      box?.remove();
      box = document.createElement('div');
      box.id = 'sbm-toasts';
      host.appendChild(box);
    }
    const el = document.createElement('div');
    el.className = 'sbm-toast';
    el.innerHTML = `
      ${thumb ? `<img class="sbm-thumb" src="${thumb}" alt="">` : `<span class="sbm-dot">🔖</span>`}
      <div class="sbm-body">
        <div class="sbm-time">${escapeHtml(timeFormatted)}</div>
        ${note ? `<div class="sbm-note" title="${escapeHtml(note)}">${escapeHtml(note)}</div>` : ''}
      </div>
    `;
    box.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 350); }, 2200);
  }

  async function copyDataUrlToClipboard(dataUrl) {
    if (!dataUrl) return false;
    try {
      if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
        console.warn('[MoMes] Clipboard API or ClipboardItem not supported.');
        return false;
      }
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return true;
    } catch (err) {
      console.warn('[MoMes] Clipboard copy error:', err);
      return false;
    }
  }

  // ---------- Audio-Only (Spotify) Card Generator ----------
  async function generateSpotifyCardImages(trackDetails, record, settings = {}) {
    const w = 1280, h = 720;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');

    let coverImg = null;
    if (trackDetails.coverUrl) {
      try {
        coverImg = await new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = trackDetails.coverUrl;
          if (img.complete && img.naturalWidth) resolve(img);
        });
      } catch (_) {}
    }

    if (coverImg && coverImg.naturalWidth) {
      ctx.save();
      ctx.filter = 'blur(42px) brightness(0.38) saturate(1.35)';
      ctx.drawImage(coverImg, -60, -60, w + 120, h + 120);
      ctx.filter = 'none';
      ctx.restore();
    } else {
      const bgGrad = ctx.createLinearGradient(0, 0, w, h);
      bgGrad.addColorStop(0, '#13141f');
      bgGrad.addColorStop(1, '#090a0f');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);
    }

    const overlay = ctx.createLinearGradient(0, 0, 0, h);
    overlay.addColorStop(0, 'rgba(10, 10, 16, 0.45)');
    overlay.addColorStop(0.65, 'rgba(10, 10, 16, 0.72)');
    overlay.addColorStop(1, 'rgba(7, 7, 10, 0.94)');
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, w, h);

    drawWatermark(ctx, w, h, settings);

    const thumbSize = 80, thumbX = 40, thumbY = h - 40 - thumbSize;
    if (coverImg && coverImg.naturalWidth) {
      ctx.save();
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(thumbX, thumbY, thumbSize, thumbSize, 10);
      else ctx.rect(thumbX, thumbY, thumbSize, thumbSize);
      ctx.clip();
      ctx.drawImage(coverImg, thumbX, thumbY, thumbSize, thumbSize);
      ctx.restore();
    }

    const clean = canvas.toDataURL('image/png');
    const spotifyOpts = {
      isSpotify: true,
      trackTitle: record.trackTitle,
      artist: record.artist,
      album: record.album,
      hideCover: false,
      hideTitle: false,
      hideArtist: false,
      hideAlbum: false,
      currentLyric: record.currentLyric,
      beforeLyrics: record.prevLyrics,
      afterLyrics: record.nextLyrics,
      selectedLyrics: record.selectedLyrics || [false, false, true, false, false]
    };

    let withSub = null;
    if (typeof renderSubtitleOnImage === 'function') {
      withSub = await renderSubtitleOnImage(clean, record.currentLyric, 0, 0, spotifyOpts);
    } else {
      withSub = clean;
    }

    const tc = document.createElement('canvas');
    tc.width = THUMB_WIDTH; tc.height = Math.round((h / w) * THUMB_WIDTH);
    const tcImg = await new Promise((res) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = withSub || clean;
    });
    if (tcImg) tc.getContext('2d').drawImage(tcImg, 0, 0, tc.width, tc.height);
    const thumb = tc.toDataURL('image/jpeg', 0.8);

    return { clean, withSub, thumb };
  }

  async function addAudioBookmark(adapter, options, settings, flags) {
    const { notify, captureEnabled, copyRequested, copyEnabled, shouldCopy, clipboardType } = flags;
    const details = adapter.getTrackDetails ? adapter.getTrackDetails() : {};
    if (!details.title) {
      if (notify) showToast({ timeFormatted: '--:--', note: typeof t === 'function' ? t('toast_spotify_no_track') : 'No playing track detected' });
      return { status: 'no-track' };
    }

    const tSec = Number(adapter.getPlayerTime ? await adapter.getPlayerTime() : 0) || 0;
    const timeFormatted = formatSeconds(tSec);
    const currentLyric = details.currentLyric || '';

    const record = {
      id: `${Date.now()}`,
      site: location.hostname.replace(/^www\./, ''),
      adapterId: adapter.id,
      platform: 'spotify',
      videoId: adapter.getVideoId() || 'audio_track',
      url: location.href,
      jumpUrl: adapter.buildJumpUrl ? adapter.buildJumpUrl(adapter.getVideoId(), tSec) : location.href,
      title: `${details.title} - ${details.artist}`,
      trackTitle: details.title,
      artist: details.artist,
      album: details.album || '',
      albumCover: details.coverUrl,
      seconds: tSec,
      exactSeconds: tSec,
      timeFormatted,
      subtitle: currentLyric,
      currentLyric,
      prevLyrics: details.prevLyrics || [],
      nextLyrics: details.nextLyrics || [],
      selectedLyrics: [false, false, true, false, false],
      hideCover: false,
      hideTitle: false,
      hideArtist: false,
      hideAlbum: false,
      spotifyMode: 'share',
      drm: false,
      createdAt: new Date().toISOString()
    };

    let images = null;
    let note = '';
    if (captureEnabled) {
      const shot = await generateSpotifyCardImages(details, record, settings);
      if (shot?.clean) {
        record.thumbnail = shot.thumb;
        images = { clean: shot.clean, withSub: shot.withSub };

        if (shouldCopy && copyEnabled) {
          const targetImg = (clipboardType === 'clean' || !shot.withSub) ? shot.clean : shot.withSub;
          const ok = await copyDataUrlToClipboard(targetImg);
          if (ok) {
            const key = (targetImg === shot.withSub) ? 'toast_clipboard_copied_sub' : 'toast_clipboard_copied_clean';
            note = typeof t === 'function' ? t(key) : '📸 Captured & copied to clipboard';
          }
        } else if (copyRequested) {
          note = typeof t === 'function' ? t('toast_clipboard_disabled') : 'Clipboard copy is disabled';
        }
      }
    }

    let res = null;
    try {
      res = await chrome.runtime.sendMessage({ action: 'SAVE_BOOKMARK', record, images });
      if (!note) {
        if (!res || res.status !== 'ok') note = typeof t === 'function' ? t('toast_note_save_failed', { msg: res?.message || 'error' }) : `Failed to save: ${res?.message || 'error'}`;
        else note = `🎵 ${record.trackTitle}`;
      }
    } catch (err) {
      note = `Failed: ${err.message}`;
    }

    if (notify) showToast({ timeFormatted: record.timeFormatted, thumb: record.thumbnail, note });
    return res || { status: 'ok' };
  }

  // ---------- Main Host Flow ----------
  let isCapturing = false;

  async function addBookmark(options = {}) {
    if (isCapturing) {
      console.warn('[MoMes] Capture already in progress, skipping duplicate call.');
      return { status: 'busy' };
    }
    isCapturing = true;

    try {
      const { settings = {} } = await chrome.storage.local.get('settings');
      if (typeof currentLang !== 'undefined' && settings.language) {
        currentLang = settings.language;
      }
      const notify = settings.showToast !== false;
      const captureEnabled = settings.captureScreenshot !== false;
      const copyRequested = options.copyClipboard === true;
      const copyEnabled = settings.copyToClipboard === true;
      const shouldCopy = copyRequested || copyEnabled;
      const clipboardType = settings.clipboardType || 'withSub';

      // 1. Resolve Site Adapter
      await customAdaptersReady;
      const adapter = getActiveAdapter();

      // 2. Audio-only sites (Spotify)
      if (adapter?.isAudioOnly) {
        return await addAudioBookmark(adapter, options, settings, {
          notify,
          captureEnabled,
          copyRequested,
          copyEnabled,
          shouldCopy,
          clipboardType
        });
      }

      // 3. Locate Video Element
      const video = adapter?.findVideo ? adapter.findVideo() : defaultFindVideo();
      if (!video) {
        if (notify) {
          const msg = typeof t === 'function' ? t('toast_unsupported') : 'No video element detected';
          showToast({ timeFormatted: '--:--', note: msg });
        }
        return { status: 'no-video' };
      }

      // 4. Freeze the moment first: time and picture, before any slow lookups
      // getPlayerTime may be async (Disney+ has to bring its controls back first),
      // so start it, grab the picture right away, then wait for the time.
      const tPending = adapter?.getPlayerTime ? adapter.getPlayerTime(video) : video.currentTime;
      const grab = captureEnabled ? grabFrame(video, settings) : null;
      const tSec = Number(await tPending) || 0;

      // 5. Extract site-specific metadata via Adapter
      // An ad playing in the site's player (e.g. a YouTube pre-roll) goes to its own group
      const ad = adapter?.getAdInfo ? adapter.getAdInfo(video) : null;
      const videoId = adapter?.getVideoId ? adapter.getVideoId() : '';
      const videoTitle = adapter?.getTitle ? await adapter.getTitle(video) : (document.title || 'Video');
      const subtitle = (!ad && adapter?.getSubtitle) ? await adapter.getSubtitle(video) : '';
      const jumpUrl = ad
        ? (ad.landingUrl || location.href)
        : (adapter?.buildJumpUrl ? adapter.buildJumpUrl(videoId, Math.floor(tSec)) : location.href);

      const record = {
        id: `${Date.now()}`,
        site: location.hostname.replace(/^www\./, ''),
        adapterId: adapter?.id || 'generic',
        videoId: ad ? '' : videoId,
        url: location.href,
        jumpUrl,
        title: ad ? ad.groupTitle : videoTitle,
        seconds: Math.floor(tSec),
        exactSeconds: Number(tSec.toFixed(2)),
        timeFormatted: formatSeconds(tSec),
        subtitle,
        drm: false,
        createdAt: new Date().toISOString()
      };
      if (ad) {
        Object.assign(record, {
          isAd: true,
          adGroup: ad.group,
          adAdvertiser: ad.advertiser || '',
          adLandingUrl: ad.landingUrl || '',
          adShownOnTitle: videoTitle,
          adShownOnVideoId: videoId
        });
      }

      const wantSubForClipboard = (shouldCopy && copyEnabled && clipboardType === 'withSub');
      const wantSubVersion = settings.burnSubtitle === true || wantSubForClipboard;

      let images = null;
      let note = '';
      if (captureEnabled) {
        const shot = finishFrame(grab, record.subtitle, wantSubVersion);
        if (shot.clean) {
          record.thumbnail = shot.thumb;
          images = {
            clean: shot.clean,
            withSub: settings.burnSubtitle === true ? shot.withSub : null
          };

          if (shouldCopy && copyEnabled) {
            const targetImg = (clipboardType === 'clean' || !shot.withSub) ? shot.clean : shot.withSub;
            const ok = await copyDataUrlToClipboard(targetImg);
            if (ok) {
              const key = (targetImg === shot.withSub) ? 'toast_clipboard_copied_sub' : 'toast_clipboard_copied_clean';
              note = typeof t === 'function' ? t(key) : '📸 Captured & copied to clipboard';
            } else {
              note = typeof t === 'function' ? t('toast_clipboard_failed') : '⚠️ Failed to copy to clipboard';
            }
          } else if (copyRequested) {
            note = typeof t === 'function' ? t('toast_clipboard_disabled') : 'Clipboard copy is disabled';
          }
        } else {
          if (shot.error === 'protected' || shot.error === 'blank') record.drm = true;
          if (shouldCopy && copyEnabled) {
            note = typeof t === 'function' ? t('toast_clipboard_drm') : '⚠️ DRM protected, cannot copy frame';
          } else {
            note = typeof t === 'function' ? t('toast_note_drm') : 'Protected video: saved the time and subtitle only';
          }
        }
      } else {
        if (video.mediaKeys) record.drm = true;
      }

      let res = null;
      try {
        res = await chrome.runtime.sendMessage({ action: 'SAVE_BOOKMARK', record, images });
        if (!note) {
          if (!res || res.status !== 'ok') note = typeof t === 'function' ? t('toast_note_save_failed', { msg: res?.message || 'error' }) : `Failed to save: ${res?.message || 'error'}`;
          else if (images) note = typeof t === 'function' ? t(images.withSub ? 'toast_note_captured_sub' : 'toast_note_captured') : 'Captured';
        }
      } catch (sendErr) {
        note = `Failed: ${sendErr.message}`;
      }

      if (notify) showToast({ timeFormatted: record.timeFormatted, thumb: record.thumbnail, note });
      return res || { status: 'ok' };
    } finally {
      setTimeout(() => {
        isCapturing = false;
      }, 500);
    }
  }

  chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {
    if (!isCurrent()) return;
    if (req.action === 'ADD_BOOKMARK') {
      addBookmark({ copyClipboard: req.copyClipboard === true }).then(sendResponse);
      return true;
    }
    if (req.action === 'SHOW_TOAST') {
      showToast({ timeFormatted: 'Notice', note: req.message });
      sendResponse({ status: 'ok' });
      return true;
    }
  });
})();
