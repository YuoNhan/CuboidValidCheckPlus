(() => {
  'use strict';

  if (window.__CVC_WEB_BRIDGE_LOADED__) return;
  window.__CVC_WEB_BRIDGE_LOADED__ = true;

  const EXT_VERSION = (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '1.0.39';
  const ALLOWED_ACTIONS = new Set(['list_ado_tabs', 'open_sequence', 'focus_ado_tab', 'jump_to_object', 'sync_frame_filters', 'sync_hud_layout']);
  document.documentElement.dataset.cvcAdoBridge = EXT_VERSION;

  function postToPage(payload) {
    window.postMessage(
      Object.assign({ source: 'cvc-ado-ext', version: EXT_VERSION }, payload),
      window.location.origin
    );
  }

  postToPage({ type: 'bridge_ready' });

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const msg = event.data;
    if (!msg || msg.source !== 'cvc-web' || !msg.requestId || !msg.action) return;
    if (!ALLOWED_ACTIONS.has(msg.action)) {
      postToPage({
        type: 'response',
        requestId: msg.requestId,
        data: { ok: false, error: 'Unsupported bridge action.' },
      });
      return;
    }

    try {
      chrome.runtime.sendMessage(
        { action: msg.action, payload: msg.payload || {} },
        (response) => {
          const err = chrome.runtime.lastError;
          if (err) {
            postToPage({
              type: 'response',
              requestId: msg.requestId,
              data: { ok: false, error: err.message || 'Extension background unavailable.' },
            });
            return;
          }
          postToPage({
            type: 'response',
            requestId: msg.requestId,
            data: response || { ok: false, error: 'Empty response from extension.' },
          });
        }
      );
    } catch (e) {
      postToPage({
        type: 'response',
        requestId: msg.requestId,
        data: { ok: false, error: (e && e.message) || 'Failed to communicate with extension.' },
      });
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'ado_tabs_state') {
      postToPage({
        type: 'ado_tabs_state',
        tabs: Array.isArray(msg.tabs) ? msg.tabs : [],
      });
    } else if (msg.type === 'hud_layout_changed' && msg.layout && typeof msg.layout === 'object') {
      postToPage({
        type: 'hud_layout_changed',
        layout: msg.layout,
      });
    }
  });
})();
