// Disney+ Main World Metadata Bridge
// Runs in the page's MAIN JavaScript world to directly read in-memory player criteria
// with zero DOM manipulation and zero HUD overlay impact.
(function () {
  // Injected on every capture: install once, later injections just send fresh info
  if (window.__momesDisneyBridge) { window.__momesDisneyBridge(); return; }

  function getDisneyMetadata() {
    try {
      const p = document.querySelector('disney-web-player');
      const pUi = document.querySelector('disney-web-player-ui');
      const criteria = p?.mediaPlayer?.mediaPlaybackCriteria?.metadata || pUi?.mediaPlayerApi?.mediaPlaybackCriteria?.metadata;
      const title = p?.mediaElementTitle || criteria?.title || '';
      const subtitle = criteria?.subtitleTts || criteria?.subtitle || '';
      return { title: title.trim(), subtitle: subtitle.trim() };
    } catch (_) {
      return { title: '', subtitle: '' };
    }
  }

  function broadcast() {
    const meta = getDisneyMetadata();
    if (meta.title || meta.subtitle) {
      window.postMessage({ type: 'MOMES_DISNEY_META_UPDATE', payload: meta }, '*');
    }
  }

  // Periodic poll to catch episode transitions smoothly
  setInterval(broadcast, 1000);

  // On-demand request listener from isolated content script
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'MOMES_REQ_DISNEY_META') {
      broadcast();
    }
  });

  window.__momesDisneyBridge = broadcast;
  broadcast();
})();

