(() => {
  'use strict';

  if (window.__CVC_ADO_BRIDGE_LOADED__) return;
  window.__CVC_ADO_BRIDGE_LOADED__ = true;

  const D = window.__CVC_ADO_DOM__;
  const A = window.__CVC_ADO_ACTIONS__;
  if (!D || !A) return;

  let lastSig = '';
  let stateTimer = null;
  let observedToolbarEl = null;

  function pushStateUpdate(explicitState, force = false) {
    const st = explicitState || D.readAdoState();
    const sig = `${st.sequenceName}|${st.frameText}|${st.hasIdentityModal ? 1 : 0}`;
    if (!force && sig === lastSig) return;
    lastSig = sig;
    try {
      chrome.runtime.sendMessage({ action: 'ado_state_update', state: st }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // Extension context may have reloaded.
    }
  }

  window.__CVC_ADO_PUSH_STATE__ = pushStateUpdate;

  function scheduleStateSync() {
    if (stateTimer) return;
    stateTimer = setTimeout(() => {
      stateTimer = null;
      pushStateUpdate();
    }, 400);
  }

  // Scoped MutationObserver: watch only the small sub-toolbar element rather than document.body
  // so 3D WebGL/React edits do not trigger continuous observer wakes across open tabs.
  const observer = new MutationObserver(() => {
    if (!document.hidden) scheduleStateSync();
  });

  function ensureScopedObserverAttached() {
    const bar = D.findSubToolbarEl();
    if (bar && bar !== observedToolbarEl) {
      observer.disconnect();
      observedToolbarEl = bar;
      observer.observe(bar, { childList: true, subtree: true, characterData: true });
    }
  }

  ensureScopedObserverAttached();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      ensureScopedObserverAttached();
      pushStateUpdate(null, true);
    }
  });
  setInterval(() => {
    if (!document.hidden) {
      ensureScopedObserverAttached();
      pushStateUpdate();
    }
  }, 5000);
  setTimeout(() => {
    ensureScopedObserverAttached();
    pushStateUpdate(null, true);
  }, 300);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.action) return false;
    if (msg.action === 'ado_ping') {
      ensureScopedObserverAttached();
      const st = D.readAdoState();
      pushStateUpdate(st);
      sendResponse({ ok: true, state: st });
      return false;
    }
    if (msg.action === 'ado_open_sequence') {
      A.executeOpenSequence(msg)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({
          ok: false,
          code: 'EXEC_ERROR',
          error: (err && err.message) || 'Unexpected error executing open sequence.',
        }));
      return true;
    }
    if (msg.action === 'ado_jump_to_object') {
      A.executeJumpToObject(msg)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({
          ok: false,
          code: 'JUMP_ERROR',
          error: (err && err.message) || 'Unexpected error jumping to object.',
        }));
      return true;
    }
    return false;
  });
})();
