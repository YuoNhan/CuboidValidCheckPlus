(() => {
  'use strict';

  const STORAGE_KEY = 'cvc_cam360_opts';
  const DEFAULT_OPTS = {
    enabled: false,
    mode: 'loop360',
    fillCover: true,
    autoVerticalOnFollow: true,
  };

  let curOpts = { ...DEFAULT_OPTS };

  function $(id) {
    return document.getElementById(id);
  }

  function normalizeOpts(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: Boolean(o.enabled),
      mode: o.mode === 'strip' ? 'strip' : 'loop360',
      fillCover: o.fillCover !== false,
      autoVerticalOnFollow: o.autoVerticalOnFollow !== false,
    };
  }

  function render() {
    const enabledEl = $('optEnabled');
    const subOptsEl = $('subOpts');
    const fillEl = $('optFillCover');
    const autoVertEl = $('optAutoVertical');
    const stripCard = $('modeStripCard');
    const loopCard = $('modeLoopCard');

    if (enabledEl) enabledEl.checked = curOpts.enabled;
    if (subOptsEl) subOptsEl.classList.toggle('is-disabled', !curOpts.enabled);
    if (fillEl) fillEl.checked = curOpts.fillCover;
    if (autoVertEl) autoVertEl.checked = curOpts.autoVerticalOnFollow;

    if (stripCard) {
      stripCard.classList.toggle('is-selected', curOpts.mode === 'strip');
      const r = stripCard.querySelector('input');
      if (r) r.checked = curOpts.mode === 'strip';
    }
    if (loopCard) {
      loopCard.classList.toggle('is-selected', curOpts.mode === 'loop360');
      const r = loopCard.querySelector('input');
      if (r) r.checked = curOpts.mode === 'loop360';
    }
  }

  function broadcastToAdoTabs(opts) {
    chrome.tabs.query({ url: ['https://ado.treed.ai/*'] }, (tabs) => {
      if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
      for (const tab of tabs) {
        chrome.tabs.sendMessage(tab.id, { action: 'cam360_update_options', options: opts }, () => {
          void chrome.runtime.lastError;
        });
      }
    });
  }

  function saveAndApply() {
    chrome.storage.local.set({ [STORAGE_KEY]: curOpts }, () => {
      void chrome.runtime.lastError;
    });
    broadcastToAdoTabs(curOpts);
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
      verEl.textContent = `v${chrome.runtime.getManifest().version || '1.0.7'}`;
    }

    chrome.storage.local.get(STORAGE_KEY, (data) => {
      curOpts = normalizeOpts(data && data[STORAGE_KEY]);
      render();
    });
    refreshConnectedTabsLabel();

    $('optEnabled').addEventListener('change', (e) => {
      curOpts.enabled = Boolean(e.target.checked);
      render();
      saveAndApply();
    });

    document.querySelectorAll('input[name="camMode"]').forEach((radio) => {
      radio.addEventListener('change', (e) => {
        curOpts.mode = e.target.value === 'strip' ? 'strip' : 'loop360';
        render();
        saveAndApply();
      });
    });

    $('optFillCover').addEventListener('change', (e) => {
      curOpts.fillCover = Boolean(e.target.checked);
      render();
      saveAndApply();
    });

    $('optAutoVertical').addEventListener('change', (e) => {
      curOpts.autoVerticalOnFollow = Boolean(e.target.checked);
      render();
      saveAndApply();
    });
  });
})();
