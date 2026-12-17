// YouTube Site Adapter (Ext-Extension)
// Specialized in:
// 1. Dual-format video ID (Watch v= / Shorts)
// 2. Subtitles:
//    a. CC on: read the line on screen;
//    b. CC off: download the whole caption track and pick the line for the current time;
//    c. neither works (no captions, or YouTube won't hand out the track): leave it empty.
// 3. Short URL timecode jump links (youtu.be/ID?t=XX)
(function (root) {
  const utils = root.MoMesAdapters?.utils;

  // Per-video result of the background download:
  //   cues    - [{ startMs, endMs, text }] when the download worked
  //   blocked - true when the video has captions but YouTube returned an empty body
  let ytCaptionCache = { videoId: null, cues: [], blocked: false };

  if (typeof window !== 'undefined') {
    window.addEventListener('yt-navigate-finish', () => {
      ytCaptionCache = { videoId: null, cues: [], blocked: false };
    });
  }

  function parseCaptionTracks(text) {
    const m = text.match(/"captionTracks":\s*(\[.*?\])/);
    if (!m) return null;
    try {
      return JSON.parse(m[1]);
    } catch (_) {
      return null;
    }
  }

  function trackVideoId(track) {
    try {
      return new URL(track.baseUrl, location.origin).searchParams.get('v');
    } catch (_) {
      return null;
    }
  }

  async function findCaptionTracks(videoId) {
    // 1. Scripts embedded in the page. After in-app navigation (clicking another
    //    video) they still describe the first video, so only use them if they match.
    for (const s of document.scripts) {
      if (!s.textContent || !s.textContent.includes('captionTracks')) continue;
      const tracks = parseCaptionTracks(s.textContent);
      if (tracks?.length && trackVideoId(tracks[0]) === videoId) return tracks;
    }

    // 2. Fetch the current video's watch page
    const res = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, { credentials: 'omit' });
    return parseCaptionTracks(await res.text()) || [];
  }

  async function downloadCaptions(videoId) {
    if (ytCaptionCache.videoId === videoId) return ytCaptionCache;

    const result = { videoId, cues: [], blocked: false };
    try {
      const tracks = await findCaptionTracks(videoId);
      // Prioritize Traditional Chinese (zh-TW, zh-Hant), Chinese (zh), English (en), or first track
      const preferredTrack = tracks.find((t) => t.languageCode?.startsWith('zh-TW') || t.languageCode?.startsWith('zh-Hant'))
        || tracks.find((t) => t.languageCode?.startsWith('zh'))
        || tracks.find((t) => t.languageCode?.startsWith('en'))
        || tracks[0];

      if (preferredTrack?.baseUrl) {
        const timedTextUrl = preferredTrack.baseUrl + (preferredTrack.baseUrl.includes('?') ? '&' : '?') + 'fmt=json3';
        const body = await (await fetch(timedTextUrl)).text();

        if (!body.trim()) {
          // YouTube now often requires a PO token that only its own player can generate
          result.blocked = true;
        } else {
          const subJson = JSON.parse(body);
          for (const evt of (subJson.events || [])) {
            if (!evt.segs || typeof evt.tStartMs !== 'number') continue;
            const text = evt.segs.map((s) => s.utf8 || '').join('').trim();
            if (!text) continue;
            const startMs = evt.tStartMs;
            result.cues.push({ startMs, endMs: startMs + (evt.dDurationMs || 3000), text });
          }
        }
      }
      // No track at all: the video has no captions; nothing more to try
    } catch (_) {
      // Network or parse error: don't cache, try again on the next capture
      return result;
    }

    ytCaptionCache = result;
    return result;
  }

  // Visible caption text, ignoring the "English / Click ⚙ for settings" notice
  // that YouTube shows for a few seconds after CC is turned on (it contains the gear <svg>).
  function readVisibleCaptions(player) {
    const windows = [...player.querySelectorAll('.caption-window')].filter((w) => !w.querySelector('svg'));
    const segs = windows.flatMap((w) => [...w.querySelectorAll('.ytp-caption-segment')]).filter(utils.isVisible);
    return segs.map((e) => e.textContent.trim()).filter(Boolean).join(' ');
  }

  const YouTubeAdapter = {
    id: 'youtube',
    name: 'YouTube',
    version: '1.0.0',
    description: '專用 YouTube 適配器：有開 CC 讀畫面字幕、沒開 CC 下載字幕檔對時間、Shorts 雙軌、短網址跳轉',
    matches: ['youtube.com', 'youtu.be'],

    getVideoId() {
      const u = new URL(location.href);
      return u.searchParams.get('v') || (location.pathname.match(/\/shorts\/([\w-]+)/) || [])[1] || '';
    },

    getTitle(video) {
      const t = document.querySelector('h1.ytd-watch-metadata, ytd-reel-video-renderer[is-active] h2')?.textContent?.trim();
      if (t) return t;

      let fallback = (document.title || 'YouTube Video')
        .replace(/\s+-\s+YouTube$/i, '')
        .trim();
      return fallback || 'YouTube Video';
    },

    getPlayerTime(video) {
      return video ? video.currentTime : 0;
    },

    // While an ad plays, YouTube reuses the same <video> element. Captures made
    // then are kept, but filed under a separate "YouTube 廣告" group.
    getAdInfo(video) {
      const player = video?.closest('#movie_player, .html5-video-player') || document.getElementById('movie_player');
      if (!player?.classList.contains('ad-showing')) return null;
      // Sometimes shows the advertiser's domain, sometimes just "Visit advertiser's site"
      const linkText = player.querySelector('.ytp-visit-advertiser-link__text')?.textContent?.trim() || '';
      const advertiser = /^[\w-]+(\.[\w-]+)+$/.test(linkText) ? linkText : '';
      return { group: 'YouTube_Ads', groupTitle: 'YouTube 廣告', advertiser, landingUrl: '' };
    },

    async getSubtitle(video) {
      const player = video?.closest('#movie_player, .html5-video-player') || document.getElementById('movie_player');
      if (!player) return '';
      const ccOn = player.querySelector('.ytp-subtitles-button')?.getAttribute('aria-pressed') === 'true';

      // 1. CC is on: read the line on screen
      if (ccOn) {
        const text = readVisibleCaptions(player);
        if (text) return text;
      }

      const vId = this.getVideoId();
      if (!vId) return '';

      // 2. Background download of the caption track
      const captions = await downloadCaptions(vId);
      if (captions.cues.length) {
        const curMs = (video ? video.currentTime : 0) * 1000;
        // Match the cue overlapping the current time (with a 350 ms buffer)
        const matchedCue = captions.cues.find((c) => curMs >= (c.startMs - 350) && curMs <= (c.endMs + 350));
        return matchedCue?.text || '';
      }

      // 3. No captions, or YouTube won't hand out the track: leave it empty
      return '';
    },

    buildJumpUrl(videoId, seconds) {
      return videoId ? `https://youtu.be/${videoId}?t=${seconds}` : location.href;
    }
  };

  if (root.MoMesAdapters) {
    root.MoMesAdapters.register(YouTubeAdapter);
  }
})(typeof window !== 'undefined' ? window : this);
