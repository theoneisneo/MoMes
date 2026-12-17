// Disney+ Site Adapter (Ext-Extension)
// Specialized in:
// 1. In-Memory Player Criteria Bridge (direct read of subtitleTts and mediaElementTitle, 0ms latency, zero HUD overlay)
// 2. UUID Episode Identification (/play/<uuid>)
// 3. DSS / Shaka Player Shadow DOM subtitle layer extraction
// 4. Playback time from the seek bar (the <video> time is segment-relative on Disney+)
(function (root) {
  const utils = root.MoMesAdapters?.utils;
  let disneyMemoryData = null;
  const knownTitlesByVideoId = {};

  if (typeof window !== 'undefined' && location.hostname.includes('disneyplus.com')) {
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'MOMES_DISNEY_META_UPDATE' && e.data.payload) {
        disneyMemoryData = e.data.payload;
      }
    });

    // Request initial data from Main World bridge
    window.postMessage({ type: 'MOMES_REQ_DISNEY_META' }, '*');
  }

  function readSeekBar() {
    const bar = utils.querySelectorAllDeep('.progress-bar__seekable-range')[0];
    if (!bar) return -1;
    const now = parseFloat(bar.getAttribute('aria-valuenow'));
    if (!isNaN(now) && now >= 0) return now;
    return utils.parseTimeString((bar.getAttribute('aria-valuetext') || '').split(/\s+of\s+/i)[0]);
  }

  // Same as the user moving the mouse over the player: Disney+ shows its controls
  function wakeControls(video) {
    const targets = [
      video,
      document.querySelector('disney-web-player-ui'),
      document.querySelector('disney-web-player'),
      document
    ].filter(Boolean);
    const r = (video || document.documentElement).getBoundingClientRect();
    const init = { bubbles: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const el of targets) {
      for (const type of ['pointermove', 'mousemove']) {
        try {
          el.dispatchEvent(type === 'pointermove' ? new PointerEvent(type, init) : new MouseEvent(type, init));
        } catch (_) {}
      }
    }
  }

  const DisneyPlusAdapter = {
    id: 'disneyplus',
    name: 'Disney+',
    version: '1.0.0',
    description: '專用 Disney+ 適配器：In-Memory 播放引擎橋接 (subtitleTts)、精準季集提取、Shaka Shadow DOM 字幕',
    matches: ['disneyplus.com'],

    getVideoId() {
      const m = location.pathname.match(/(?:play|video|browse)\/([a-zA-Z0-9-]+)/i);
      return m ? m[1] : '';
    },

    // Checked on the real player (2026-12): the seek bar
    // (.progress-bar__seekable-range, aria-label "時間軸") has aria-valuenow in seconds
    // and aria-valuetext "1:44:55 of 3:08:24". The on-screen clock only shows the
    // REMAINING time, <video>.currentTime is relative to the stream segment
    // (e.g. 54 s at 1:44:55), and the player keeps its position in private fields.
    // While the controls are hidden the seek bar is removed from the page, so
    // nudge the player with a mouse move to bring the controls back, then read it.
    async getPlayerTime(video) {
      const t0 = performance.now();
      let sec = readSeekBar();
      if (sec < 0) {
        wakeControls(video);
        for (let i = 0; i < 12 && sec < 0; i++) {
          await new Promise((r) => setTimeout(r, 50));
          sec = readSeekBar();
        }
        // The bar was read a moment later than the key press: take that back out
        if (sec >= 0 && video && !video.paused) sec = Math.max(0, sec - (performance.now() - t0) / 1000);
      }
      if (sec >= 0) return sec;
      // Fallback without the <video> element, so a wrong segment time is never used
      return utils.getPlayerTimeFromUI(null);
    },

    async getTitle(video) {
      // Content scripts are injected on the first key press, so the Main World
      // bridge may not have answered yet: ask and wait briefly.
      if (!disneyMemoryData) {
        window.postMessage({ type: 'MOMES_REQ_DISNEY_META' }, '*');
        for (let i = 0; i < 6 && !disneyMemoryData; i++) await new Promise((r) => setTimeout(r, 50));
      }
      const vId = this.getVideoId();

      // Priority 1: Direct from in-memory player criteria (Zero HUD/DOM dependency, 100% reliable even when idle)
      if (disneyMemoryData) {
        const { title, subtitle } = disneyMemoryData;
        if (title && subtitle) {
          const res = `${title} - ${subtitle}`;
          if (vId) knownTitlesByVideoId[vId] = res;
          return res;
        }
        if (subtitle) {
          const docT = (document.title || '').replace(/^Watch\s+/i, '').replace(/\s*\|\s*Disney\+.*$/i, '').trim();
          const res = docT && docT.toLowerCase() !== 'disney+' ? `${docT} - ${subtitle}` : subtitle;
          if (vId) knownTitlesByVideoId[vId] = res;
          return res;
        }
      }

      // Priority 2: In-memory cache check
      if (vId && knownTitlesByVideoId[vId]) {
        return knownTitlesByVideoId[vId];
      }

      // Priority 3: DOM Title / Subtitle selectors
      const titleSelectors = [
        '[data-testid="content-title"]',
        '[data-testid="video-title"]',
        '.title-field',
        '[class*="player-metadata"] h1',
        '[class*="title-treatment"]',
        '.metadata-container h1',
        '.title-treatment'
      ].join(', ');
      const subSelectors = [
        '[data-testid="content-subtitle"]',
        '[data-testid="video-subtitle"]',
        '.subtitle-field',
        '[class*="player-metadata"] h2',
        '.metadata-container h2',
        '.metadata-container p'
      ].join(', ');

      const titleEl = utils.querySelectorAllDeep(titleSelectors)[0];
      const subEl = utils.querySelectorAllDeep(subSelectors)[0];
      const mainTitle = titleEl?.textContent?.trim();
      const subTitle = subEl?.textContent?.trim();

      if (mainTitle && subTitle && !mainTitle.includes(subTitle)) {
        const res = `${mainTitle} - ${subTitle}`;
        if (vId) knownTitlesByVideoId[vId] = res;
        return res;
      }

      // Check document.title (Disney+ puts e.g. "幻視任務 - 第 1 季：第 1 集 | Disney+")
      let docT = (document.title || '').trim();
      docT = docT.replace(/^Watch\s+/i, '').replace(/\s*\|\s*Disney\+.*$/i, '').trim();
      if (docT && docT.toLowerCase() !== 'disney+' && docT.toLowerCase() !== 'disney plus') {
        if (mainTitle && docT.includes(mainTitle) && docT.length > mainTitle.length) {
          if (vId) knownTitlesByVideoId[vId] = docT;
          return docT;
        }
        if (!mainTitle) {
          if (vId) knownTitlesByVideoId[vId] = docT;
          return docT;
        }
      }

      return mainTitle || 'Disney+ Video';
    },

    async getSubtitle(video) {
      const disneySelectors = [
        '.dss-subtitle-renderer-line',
        '.dss-subtitle-renderer-cue span',
        '.dss-subtitle-renderer-cue',
        '[class*="subtitle-renderer-line"]',
        '[class*="subtitle-renderer-cue"] span',
        '.shaka-text-container span',
        'div[class*="subtitle-rendered"] span',
        '[class*="dss-hls-subtitle"] span'
      ].join(', ');

      const disneyNodes = utils.querySelectorAllDeep(disneySelectors).filter((el) => {
        const cs = getComputedStyle(el);
        return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity || 1) > 0;
      });

      const sub = disneyNodes.map((e) => e.textContent.trim()).filter(Boolean).join(' ');
      return sub || '';
    },

    buildJumpUrl(videoId, seconds) {
      return location.href;
    }
  };

  if (root.MoMesAdapters) {
    root.MoMesAdapters.register(DisneyPlusAdapter);
  }
})(typeof window !== 'undefined' ? window : this);

