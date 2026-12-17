// Universal HTML5 Generic Video Adapter
// Default fallback for Instagram, Twitter/X, Bilibili, TikTok, and any web page with an HTML5 <video>
(function (root) {
  const utils = root.MoMesAdapters?.utils;

  const GenericAdapter = {
    id: 'generic',
    name: 'Universal HTML5',
    version: '1.0.0',
    description: '萬用 HTML5 播放器適配器，支援 Instagram, X, TikTok, Bilibili 等所有標準視頻',
    matches: ['*'],

    findVideo() {
      return utils.findBestVideo();
    },

    getVideoId() {
      const m = location.pathname.match(/\/(\d{5,}|[\w-]{8,})\/?$/);
      return m ? m[1] : '';
    },

    getPlayerTime(video) {
      return utils.getPlayerTimeFromUI(video);
    },

    getTitle(video) {
      let node = video?.parentElement;
      for (let i = 0; node && i < 8; i++, node = node.parentElement) {
        const parts = [...node.querySelectorAll('h1, h2, h3, h4')]
          .map((h) => h.textContent.trim())
          .filter((t) => t && t.length < 120);
        if (parts.length) return utils.uniqueJoin(parts.slice(0, 2)).replace(/\s+/g, ' ');
      }

      const fallback = (document.title || 'Video')
        .replace(/^Watch\s+/i, '')
        .replace(/\s+[-|–]\s+(Netflix|Disney\+|YouTube).*$/i, '')
        .replace(/\s+[-|–]\s+[^-|–]+$/, '')
        .trim();

      return fallback || 'Video';
    },

    async getSubtitle(video) {
      if (video?.textTracks && video.textTracks.length) {
        const activeTracks = [...video.textTracks].filter((t) => t.mode === 'showing' || t.mode === 'hidden');
        for (const track of activeTracks) {
          if (track.activeCues && track.activeCues.length) {
            const cueTexts = [...track.activeCues].map((c) => c.text || '').filter(Boolean);
            if (cueTexts.length) return utils.uniqueJoin(cueTexts);
          }
        }
      }
      return '';
    },

    buildJumpUrl() {
      return location.href;
    }
  };

  if (root.MoMesAdapters) {
    root.MoMesAdapters.register(GenericAdapter);
  }
})(typeof window !== 'undefined' ? window : this);
