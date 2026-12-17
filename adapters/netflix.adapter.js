// Netflix Site Adapter (Ext-Extension)
// Specialized in:
// 1. Numeric video ID (/watch/12345678)
// 2. Dual-element title & episode extraction (.video-title h4 + span)
// 3. Timed text overlay subtitle layer (.player-timedtext span)
// 4. Netflix direct seek URL generation (netflix.com/watch/ID?t=XX)
(function (root) {
  const utils = root.MoMesAdapters?.utils;

  const NetflixAdapter = {
    id: 'netflix',
    name: 'Netflix',
    version: '1.0.0',
    description: '專用 Netflix 適配器：集數與單元名提取、.player-timedtext 深度字幕萃取、直通時間跳轉連結',
    matches: ['netflix.com'],

    getVideoId() {
      const m = location.pathname.match(/watch\/(\d+)/i);
      return m ? m[1] : '';
    },

    getPlayerTime(video) {
      return video ? video.currentTime : 0;
    },

    getTitle(video) {
      const nflxTitleEl = document.querySelector('.video-title h4, [data-uia="video-title"] h4');
      const nflxSubEl = document.querySelector('.video-title span, [data-uia="video-title"] span');
      const mainTitle = nflxTitleEl?.textContent?.trim();
      const subTitle = nflxSubEl?.textContent?.trim();

      if (mainTitle && subTitle) {
        return `${mainTitle} - ${subTitle}`;
      }
      if (mainTitle) return mainTitle;

      let fallback = (document.title || 'Netflix Video')
        .replace(/\s+-\s+Netflix$/i, '')
        .trim();
      return fallback || 'Netflix Video';
    },

    async getSubtitle(video) {
      const container = document.querySelector('.player-timedtext');
      if (!container) return '';

      const spans = [...container.querySelectorAll('span')].filter(utils.isVisible);
      const text = spans.map((e) => e.textContent.trim()).filter(Boolean).join(' ');
      return text || '';
    },

    buildJumpUrl(videoId, seconds) {
      return videoId ? `https://www.netflix.com/watch/${videoId}?t=${seconds}` : location.href;
    }
  };

  if (root.MoMesAdapters) {
    root.MoMesAdapters.register(NetflixAdapter);
  }
})(typeof window !== 'undefined' ? window : this);

