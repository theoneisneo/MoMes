// Spotify Site Adapter (Ext-Extension)
// Specialized in:
// 1. Music track, artist, album, and HD album art extraction
// 2. Multi-strategy synchronized dynamic lyrics capture (5-line context window)
// 3. Synthesized high-resolution aesthetic music cards (1280x720) with blurred glass aesthetics
(function (root) {
  function getSpotifyTrackInfo() {
    const titleEl = document.querySelector('[data-testid="context-item-info-title"] a, [data-testid="now-playing-widget"] [data-testid="track-info-name"] a, [data-testid="track-info-name"]');
    const artistEls = document.querySelectorAll('[data-testid="context-item-info-artist"] a, [data-testid="now-playing-widget"] [data-testid="track-info-artists"] a, [data-testid="track-info-artists"] a');
    const coverEl = document.querySelector('[data-testid="cover-art-image"], [data-testid="now-playing-widget"] img, img[data-testid="image"]');

    let title = titleEl?.textContent?.trim() || '';
    const artists = [...artistEls].map((e) => e.textContent.trim()).filter(Boolean);
    let artist = artists.join(', ') || '';

    let album = '';
    const albumLink = document.querySelector('[data-testid="context-item-info-title"] a[href*="/album/"], a[href*="/album/"]');
    if (albumLink) album = albumLink.textContent.trim();

    let coverUrl = coverEl?.src || '';

    // Spotify's page structure changes often. The Media Session info (what the OS
    // media controls show) is a standard API and much more stable, so fill gaps from it.
    const meta = (typeof navigator !== 'undefined' && navigator.mediaSession?.metadata) || null;
    if (meta) {
      if (!title) title = (meta.title || '').trim();
      if (!artist) artist = (meta.artist || '').trim();
      if (!album) album = (meta.album || '').trim();
      if (!coverUrl && meta.artwork?.length) {
        const best = [...meta.artwork].sort((a, b) => (parseInt(b.sizes, 10) || 0) - (parseInt(a.sizes, 10) || 0))[0];
        coverUrl = best?.src || '';
      }
    }
    // Last resort: while a song plays the tab title is "Song • Artist"
    if (!title) {
      const m = (document.title || '').match(/^(.+?)\s+[•·]\s+(.+)$/);
      if (m && !/^spotify/i.test(m[1])) {
        title = m[1].trim();
        if (!artist) artist = m[2].trim();
      }
    }

    if (coverUrl.includes('image/')) {
      coverUrl = coverUrl.replace(/\/image\/ab67616d0000[a-f0-9]{4}/, '/image/ab67616d0000b273');
    }

    return { title, artist, album, coverUrl };
  }

  function getSpotifyLyrics() {
    const lineEls = [...document.querySelectorAll('[data-testid="fullscreen-lyric"], [data-testid="lyrics-line"], div[class*="LyricsLine"]')];
    if (!lineEls.length) {
      return { currentLyric: '', prevLyrics: [], nextLyrics: [] };
    }

    let activeIdx = -1;
    // Strategy 1: Explicit active class/attribute
    activeIdx = lineEls.findIndex((el) => {
      const c = el.className || '';
      return el.hasAttribute('data-active') || el.getAttribute('aria-current') === 'true' || c.includes('active') || c.includes('current') || c.includes('highlight');
    });

    // Strategy 2: RGB opacity score
    if (activeIdx === -1) {
      let maxScore = -1;
      let bestIdx = -1;
      lineEls.forEach((el, idx) => {
        const cs = window.getComputedStyle(el);
        const op = parseFloat(cs.opacity || '1');
        const col = cs.color || '';
        const isWhite = col.includes('255, 255, 255') || col === 'white' || col === 'rgb(255, 255, 255)';
        const score = (isWhite ? 2 : 0) + op;
        if (score > maxScore) {
          maxScore = score;
          bestIdx = idx;
        }
      });
      if (maxScore >= 2) activeIdx = bestIdx;
    }

    // Strategy 3: Center position in lyrics scroll container
    if (activeIdx === -1 && lineEls.length > 0) {
      const container = lineEls[0].closest('[data-testid="lyrics-container"], [data-testid="fullscreen-lyric"], div[class*="lyrics"]') || window;
      const cRect = container === window
        ? { top: 0, height: window.innerHeight }
        : container.getBoundingClientRect();
      const centerY = cRect.top + cRect.height / 2;

      let minDiff = Infinity;
      lineEls.forEach((el, idx) => {
        const r = el.getBoundingClientRect();
        const lineCenter = r.top + r.height / 2;
        const diff = Math.abs(lineCenter - centerY);
        if (diff < minDiff) {
          minDiff = diff;
          activeIdx = idx;
        }
      });
    }

    if (activeIdx === -1) activeIdx = 0;

    const activeEl = lineEls[activeIdx];
    const currentLyric = activeEl ? (activeEl.innerText || activeEl.textContent || '').trim() : '';

    const prevLyrics = [];
    if (activeIdx >= 2) {
      const t = (lineEls[activeIdx - 2].innerText || lineEls[activeIdx - 2].textContent || '').trim();
      if (t) prevLyrics.push(t);
    }
    if (activeIdx >= 1) {
      const t = (lineEls[activeIdx - 1].innerText || lineEls[activeIdx - 1].textContent || '').trim();
      if (t) prevLyrics.push(t);
    }

    const nextLyrics = [];
    if (activeIdx + 1 < lineEls.length) {
      const t = (lineEls[activeIdx + 1].innerText || lineEls[activeIdx + 1].textContent || '').trim();
      if (t) nextLyrics.push(t);
    }
    if (activeIdx + 2 < lineEls.length) {
      const t = (lineEls[activeIdx + 2].innerText || lineEls[activeIdx + 2].textContent || '').trim();
      if (t) nextLyrics.push(t);
    }

    return { currentLyric, prevLyrics, nextLyrics };
  }

  function getSpotifySeconds() {
    // "1:23" or "1:02:03"
    const parseClock = (txt) => {
      const parts = String(txt || '').trim().split(':').map(Number);
      if (parts.length < 2 || parts.length > 3 || parts.some(isNaN)) return null;
      return parts.reduce((acc, p) => acc * 60 + p, 0);
    };
    const curTimeEl = document.querySelector('[data-testid="playback-position"]');
    const fromLabel = curTimeEl ? parseClock(curTimeEl.textContent) : null;
    if (fromLabel !== null) return fromLabel;

    // Fallback: the progress slider in the playback bar
    const slider = document.querySelector('[data-testid="playback-progressbar"] input[type="range"], [data-testid="progress-bar"] input[type="range"]');
    if (slider) {
      const v = Number(slider.value);
      const max = Number(slider.max);
      // The slider counts milliseconds when its max is a song length in ms
      if (!isNaN(v)) return Math.floor(max > 10000 ? v / 1000 : v);
    }
    return 0;
  }

  const SpotifyAdapter = {
    id: 'spotify',
    name: 'Spotify',
    version: '1.0.0',
    description: '專用 Spotify 適配器：音樂曲目抓取、動態五行歌詞比對、高解析玻璃擬態歌詞卡片合成',
    matches: ['spotify.com'],
    isAudioOnly: true,

    getVideoId() {
      const trackLink = document.querySelector('[data-testid="context-item-info-title"] a[href*="/track/"], a[href*="/track/"]');
      if (trackLink) {
        const m = trackLink.href.match(/track\/([a-zA-Z0-9]+)/);
        if (m) return m[1];
      }
      return '';
    },

    getPlayerTime() {
      return getSpotifySeconds();
    },

    getTitle() {
      const info = getSpotifyTrackInfo();
      return info.title ? `${info.title} - ${info.artist}` : (document.title || 'Spotify');
    },

    async getSubtitle() {
      const lyrics = getSpotifyLyrics();
      return lyrics.currentLyric || '';
    },

    getTrackDetails() {
      const info = getSpotifyTrackInfo();
      const lyrics = getSpotifyLyrics();
      return { ...info, ...lyrics };
    },

    buildJumpUrl(videoId, seconds) {
      return videoId ? `https://open.spotify.com/track/${videoId}` : location.href;
    }
  };

  if (root.MoMesAdapters) {
    root.MoMesAdapters.register(SpotifyAdapter);
  }
})(typeof window !== 'undefined' ? window : this);

