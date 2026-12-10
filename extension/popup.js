(() => {
  'use strict';

  const BETTER_STORAGE_KEY = 'cvc_better_opts';
  const CAM360_STORAGE_KEY = 'cvc_cam360_opts';
  const SESSION_CAM360_ENABLED_KEY = 'cvc_cam360_enabled';

  const DEFAULT_BETTER = {
    smartFocus: true,
  };

  const DEFAULT_CAM360 = {
    enabled: false,
    mode: 'loop360',
    fillCover: true,
    autoVerticalOnFollow: true,
  };

  let betterOpts = { ...DEFAULT_BETTER };
  let cam360Opts = { ...DEFAULT_CAM360 };

  function $(id) {
    return document.getElementById(id);
  }

  function normalizeBetterOpts(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    return {
      smartFocus: o.smartFocus !== false,
    };
  }

  function normalizeCam360Opts(raw, sessionEnabled) {
    const o = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: typeof sessionEnabled === 'boolean' ? sessionEnabled : false,
      mode: o.mode === 'strip' ? 'strip' : 'loop360',
      fillCover: o.fillCover !== false,
      autoVerticalOnFollow: o.autoVerticalOnFollow !== false,
    };
  }

  function setStatusBadge(el, isOn) {
    if (!el) return;
    el.textContent = isOn ? 'ON' : 'OFF';
    el.classList.toggle('badge-on', isOn);
    el.classList.toggle('badge-off', !isOn);
  }

  function renderBetter() {
    const smartEl = $('optSmartFocus');
    if (smartEl) smartEl.checked = betterOpts.smartFocus;
    setStatusBadge($('betterBadge'), betterOpts.smartFocus);
  }

  function renderCam360() {
    const enabledEl = $('optEnabled');
    const subOptsEl = $('subOpts');
    const fillEl = $('optFillCover');
    const autoVertEl = $('optAutoVertical');
    const stripCard = $('modeStripCard');
    const loopCard = $('modeLoopCard');

    if (enabledEl) enabledEl.checked = cam360Opts.enabled;
    if (subOptsEl) subOptsEl.classList.toggle('is-disabled', !cam360Opts.enabled);
    if (fillEl) fillEl.checked = cam360Opts.fillCover;
    if (autoVertEl) autoVertEl.checked = cam360Opts.autoVerticalOnFollow;
    setStatusBadge($('cam360Badge'), cam360Opts.enabled);

    if (stripCard) {
      stripCard.classList.toggle('is-selected', cam360Opts.mode === 'strip');
      const r = stripCard.querySelector('input');
      if (r) r.checked = cam360Opts.mode === 'strip';
    }
    if (loopCard) {
      loopCard.classList.toggle('is-selected', cam360Opts.mode === 'loop360');
      const r = loopCard.querySelector('input');
      if (r) r.checked = cam360Opts.mode === 'loop360';
    }
  }

  function broadcastToAdoTabs(payload) {
    chrome.tabs.query({ url: ['https://ado.treed.ai/*'] }, (tabs) => {
      if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
      for (const tab of tabs) {
        chrome.tabs.sendMessage(tab.id, payload, () => {
          void chrome.runtime.lastError;
        });
      }
    });
  }

  function saveBetterAndApply() {
    chrome.storage.local.set({ [BETTER_STORAGE_KEY]: betterOpts }, () => {
      void chrome.runtime.lastError;
    });
    broadcastToAdoTabs({ action: 'better_update_options', options: betterOpts });
  }

  function saveCam360SessionEnabled() {
    if (chrome.storage && chrome.storage.session) {
      chrome.storage.session.set({ [SESSION_CAM360_ENABLED_KEY]: Boolean(cam360Opts.enabled) }, () => {
        void chrome.runtime.lastError;
      });
    } else {
      chrome.runtime.sendMessage({ action: 'set_cam360_enabled', enabled: Boolean(cam360Opts.enabled) }, () => {
        void chrome.runtime.lastError;
      });
    }
  }

  function saveCam360PrefsOnly() {
    chrome.storage.local.set({
      [CAM360_STORAGE_KEY]: {
        mode: cam360Opts.mode,
        fillCover: cam360Opts.fillCover,
        autoVerticalOnFollow: cam360Opts.autoVerticalOnFollow,
      },
    }, () => {
      void chrome.runtime.lastError;
    });
  }

  function saveCam360AndApply(saveSessionToo = false) {
    if (saveSessionToo) {
      saveCam360SessionEnabled();
    }
    saveCam360PrefsOnly();
    broadcastToAdoTabs({ action: 'cam360_update_options', options: cam360Opts });
  }

  function wireAccordions() {
    document.querySelectorAll('[data-acc-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const accId = btn.getAttribute('data-acc-toggle');
        const acc = accId ? $(accId) : null;
        if (!acc) return;
        const willOpen = !acc.classList.contains('is-open');
        acc.classList.toggle('is-open', willOpen);
        btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      });
    });
  }

  function refreshConnectedTabsLabel() {
    const lbl = $('tabsStatusLbl');
    if (!lbl) return;
    chrome.tabs.query({ url: ['https://ado.treed.ai/*'] }, (tabs) => {
      if (chrome.runtime.lastError || !Array.isArray(tabs)) {
        lbl.textContent = '0 ado.treed.ai tabs open';
        return;
      }
      const n = tabs.length;
      lbl.innerHTML = `<strong class="${n === 0 ? 'is-zero' : ''}">${n}</strong> ado.treed.ai tab${n === 1 ? '' : 's'} connected`;
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const verEl = $('extVersionLbl');
    if (verEl && chrome.runtime && chrome.runtime.getManifest) {
      verEl.textContent = `v${chrome.runtime.getManifest().version || '1.0.12'}`;
    }

    wireAccordions();
    renderBetter();
    renderCam360();
    refreshConnectedTabsLabel();

    chrome.storage.local.get([BETTER_STORAGE_KEY, CAM360_STORAGE_KEY], (data) => {
      betterOpts = normalizeBetterOpts(data && data[BETTER_STORAGE_KEY]);
      renderBetter();

      const localPrefs = data && data[CAM360_STORAGE_KEY];
      if (chrome.storage && chrome.storage.session) {
        chrome.storage.session.get(SESSION_CAM360_ENABLED_KEY, (sData) => {
          const sessEnabled = Boolean(sData && sData[SESSION_CAM360_ENABLED_KEY]);
          cam360Opts = normalizeCam360Opts(localPrefs, sessEnabled);
          renderCam360();
        });
      } else {
        cam360Opts = normalizeCam360Opts(localPrefs, false);
        renderCam360();
      }
    });

    $('optSmartFocus').addEventListener('change', (e) => {
      betterOpts.smartFocus = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optEnabled').addEventListener('change', (e) => {
      cam360Opts.enabled = Boolean(e.target.checked);
      renderCam360();
      saveCam360AndApply(true);
    });

    document.querySelectorAll('input[name="camMode"]').forEach((radio) => {
      radio.addEventListener('change', (e) => {
        cam360Opts.mode = e.target.value === 'strip' ? 'strip' : 'loop360';
        renderCam360();
        saveCam360AndApply(false);
      });
    });

    $('optFillCover').addEventListener('change', (e) => {
      cam360Opts.fillCover = Boolean(e.target.checked);
      renderCam360();
      saveCam360AndApply(false);
    });

    $('optAutoVertical').addEventListener('change', (e) => {
      cam360Opts.autoVerticalOnFollow = Boolean(e.target.checked);
      renderCam360();
      saveCam360AndApply(false);
    });
  });
})();
