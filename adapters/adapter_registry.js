// MoMes Ext-Extension Registry & Adapter Manager
// Shared between Content Script (Host Engine) and Studio (Management UI)
(function (root) {
  const builtInAdapters = [];
  let customAdapters = [];

  // Shared DOM & playback utilities for all site adapters and host core
  const utils = {
    querySelectorAllDeep(selector, elRoot = document) {
      const list = [];
      if (!elRoot) return list;
      try {
        if (elRoot.querySelectorAll) list.push(...elRoot.querySelectorAll(selector));
      } catch (_) {}
      try {
        const all = elRoot.querySelectorAll ? elRoot.querySelectorAll('*') : [];
        for (const node of all) {
          if (node.shadowRoot) list.push(...utils.querySelectorAllDeep(selector, node.shadowRoot));
        }
      } catch (_) {}
      return list;
    },

    uniqueJoin(texts) {
      const out = [];
      for (const t of texts.map((x) => x.trim()).filter(Boolean)) {
        if (out[out.length - 1] !== t) out.push(t);
      }
      return out.join(' ');
    },

    isVisible(el) {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const hasSize = (r.width > 0 && r.height > 0) || (el.getClientRects && el.getClientRects().length > 0);
      if (!hasSize) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity || 1) > 0;
    },

    parseTimeString(str) {
      if (!str) return -1;
      const clean = str.trim().replace(/^[-–—]/, '');
      const parts = clean.split(':').map(Number);
      if (parts.some(isNaN)) return -1;
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      return -1;
    },

    findBestVideo() {
      const videos = utils.querySelectorAllDeep('video').filter((v) => v.readyState > 0);
      if (!videos.length) return null;
      const area = (v) => { const r = v.getBoundingClientRect(); return r.width * r.height; };
      const dur = (v) => (v.duration && !isNaN(v.duration) && isFinite(v.duration) ? v.duration : 0);

      return videos.sort((a, b) => {
        const aLong = dur(a) > 180 ? 1 : 0;
        const bLong = dur(b) > 180 ? 1 : 0;
        if (bLong !== aLong) return bLong - aLong;

        const playDiff = Number(!b.paused) - Number(!a.paused);
        if (playDiff !== 0) return playDiff;

        const durDiff = dur(b) - dur(a);
        if (Math.abs(durDiff) > 60) return durDiff;

        return area(b) - area(a);
      })[0];
    },

    getPlayerTimeFromUI(video) {
      const clockSelectors = [
        '.time-display',
        '.time-indicator',
        '[class*="time-display"]',
        '[class*="time-indicator"]',
        '[class*="timecode"]',
        '[data-testid*="time"]',
        '.control-bar',
        '.playback-controls'
      ].join(', ');
      const clockNodes = utils.querySelectorAllDeep(clockSelectors);
      for (const node of clockNodes) {
        const txt = (node.textContent || '').trim();
        const m = txt.match(/((?:\d{1,2}:)?\d{1,2}:\d{2})\s*[\/|\\]\s*((?:\d{1,2}:)?\d{1,2}:\d{2})/);
        if (m) {
          const sec = utils.parseTimeString(m[1]);
          if (sec >= 0) return sec;
        }
      }

      const sliders = utils.querySelectorAllDeep('[role="slider"], input[type="range"], [aria-label*="seek" i], [aria-label*="progress" i]');
      for (const s of sliders) {
        // Never read the volume slider as the playback position
        const what = `${s.getAttribute('aria-label') || ''} ${s.className || ''}`;
        if (/volume|音量|ボリューム/i.test(what)) continue;
        const valText = s.getAttribute('aria-valuetext') || '';
        if (valText) {
          const m = valText.match(/((?:\d{1,2}:)?\d{1,2}:\d{2})/);
          if (m) {
            const sec = utils.parseTimeString(m[1]);
            if (sec >= 0) return sec;
          }
        }
        const valNow = parseFloat(s.getAttribute('aria-valuenow') || s.value);
        const valMax = parseFloat(s.getAttribute('aria-valuemax') || s.max);
        if (valMax > 120 && !isNaN(valNow) && valNow >= 0 && valNow <= valMax) {
          return valNow;
        }
        if (valMax === 100 && !isNaN(valNow) && valNow > 0 && video?.duration > 120) {
          return (valNow / 100) * video.duration;
        }
      }

      if (video && typeof video.currentTime === 'number' && !isNaN(video.currentTime) && video.currentTime > 0) {
        return video.currentTime;
      }
      return 0;
    }
  };

  // Turn a user-written pattern into a bare domain:
  // "https://www.example.com/watch/*" -> "example.com", "*.example.com" -> "example.com"
  function normalizeDomainPattern(pattern) {
    return String(pattern || '')
      .trim()
      .toLowerCase()
      .replace(/^[a-z*]+:\/\//, '') // scheme
      .replace(/[/?#].*$/, '')      // path, query, hash
      .replace(/:\d+$/, '')         // port
      .replace(/^\*\./, '')         // leading wildcard
      .replace(/^www\./, '');       // www. is covered by the subdomain rule
  }

  function serializeCustomAdapter(a) {
    return {
      id: a.id,
      name: a.name,
      version: a.version || '1.0.0',
      description: a.description || '',
      matches: a.matches || [],
      idRegex: a.idRegex || '',
      titleSelector: a.titleSelector || '',
      subtitleSelector: a.subtitleSelector || '',
      enabled: a.enabled !== false,
      isCustom: true,
      updatedAt: a.updatedAt || new Date().toISOString()
    };
  }

  const Registry = {
    utils,

    // Register an adapter definition
    register(adapter) {
      if (!adapter || !adapter.id) return;
      const idx = builtInAdapters.findIndex((a) => a.id === adapter.id);
      if (idx >= 0) {
        builtInAdapters[idx] = adapter;
      } else {
        builtInAdapters.push(adapter);
      }
    },

    // Get all registered adapters (built-in + custom)
    list() {
      return [...builtInAdapters, ...customAdapters];
    },

    // Find the best adapter for a given URL
    getAdapter(urlStr) {
      let urlObj;
      try {
        urlObj = new URL(urlStr || (typeof location !== 'undefined' ? location.href : ''));
      } catch (_) {
        urlObj = { hostname: '', pathname: '', href: '' };
      }

      const host = urlObj.hostname.toLowerCase();

      // 1. Check custom user-defined adapters first (allows user overrides)
      for (const adapter of customAdapters) {
        if (adapter.enabled !== false && this._matches(adapter, host, urlObj)) {
          return adapter;
        }
      }

      // 2. Check built-in specialized adapters (skip 'generic' in first pass)
      for (const adapter of builtInAdapters) {
        if (adapter.id !== 'generic' && this._matches(adapter, host, urlObj)) {
          return adapter;
        }
      }

      // 3. Fallback to generic adapter
      return builtInAdapters.find((a) => a.id === 'generic') || null;
    },

    _matches(adapter, host, urlObj) {
      if (!adapter.matches) return false;
      // Custom JSON may give a single string instead of an array
      const patterns = Array.isArray(adapter.matches) ? adapter.matches : [adapter.matches];
      return patterns.some((pattern) => {
        if (typeof pattern === 'string') {
          const domain = normalizeDomainPattern(pattern);
          if (!domain || domain === '*') return false;
          // Exact domain or a subdomain of it: "x.com" matches "x.com" and
          // "mobile.x.com", but not "netflix.com".
          return host === domain || host.endsWith(`.${domain}`);
        }
        if (pattern instanceof RegExp) {
          return pattern.test(urlObj.href);
        }
        return false;
      });
    },

    // Load user-defined custom adapters from chrome.storage.local
    async loadCustomAdapters() {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) return [];
      try {
        const data = await chrome.storage.local.get('momes_custom_adapters');
        customAdapters = (data.momes_custom_adapters || []).map((raw) => this._hydrateCustomAdapter(raw));
      } catch (err) {
        console.warn('[MoMes] Failed to load custom adapters:', err);
      }
      return customAdapters;
    },

    // Save or update a custom adapter definition
    async saveCustomAdapter(adapterDef) {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) return false;
      if (!adapterDef.id) adapterDef.id = `custom_${Date.now()}`;
      adapterDef.isCustom = true;
      adapterDef.updatedAt = new Date().toISOString();

      const existingIdx = customAdapters.findIndex((a) => a.id === adapterDef.id);
      if (existingIdx >= 0) {
        customAdapters[existingIdx] = this._hydrateCustomAdapter(adapterDef);
      } else {
        customAdapters.push(this._hydrateCustomAdapter(adapterDef));
      }

      await chrome.storage.local.set({ momes_custom_adapters: customAdapters.map(serializeCustomAdapter) });
      return true;
    },

    // Delete a custom adapter
    async deleteCustomAdapter(adapterId) {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) return false;
      customAdapters = customAdapters.filter((a) => a.id !== adapterId);
      await chrome.storage.local.set({ momes_custom_adapters: customAdapters.map(serializeCustomAdapter) });
      return true;
    },

    // Hydrate declarative JSON rules into runnable adapter methods
    _hydrateCustomAdapter(def) {
      return {
        ...def,
        matches: Array.isArray(def.matches) ? def.matches : (def.matches ? [def.matches] : []),
        isCustom: true,
        getVideoId(url = location) {
          if (def.idRegex) {
            const m = url.href.match(new RegExp(def.idRegex));
            if (m) return m[1] || m[0];
          }
          const m = url.pathname.match(/\/(\d{5,}|[\w-]{8,})\/?$/);
          return m ? m[1] : '';
        },
        getTitle(video) {
          if (def.titleSelector) {
            const el = document.querySelector(def.titleSelector);
            if (el && el.textContent.trim()) return el.textContent.trim();
          }
          return document.title || 'Video';
        },
        getSubtitle(video) {
          if (def.subtitleSelector) {
            const el = document.querySelector(def.subtitleSelector);
            if (el && el.textContent.trim()) return el.textContent.trim();
          }
          return '';
        },
        getPlayerTime(video) {
          return video ? video.currentTime : 0;
        },
        buildJumpUrl(videoId, seconds) {
          return location.href;
        }
      };
    }
  };

  root.MoMesAdapters = Registry;
})(typeof window !== 'undefined' ? window : this);

