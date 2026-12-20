(() => {
  'use strict';

  const BETTER_STORAGE_KEY = 'cvc_better_opts';
  const ZFILTER_STORAGE_KEY = 'cvc_saved_zfilter';
  const CAM360_STORAGE_KEY = 'cvc_cam360_opts';
  const SESSION_CAM360_ENABLED_KEY = 'cvc_cam360_enabled';
  const UNIFY_UNDO_MIGRATION_KEY = 'cvc_unify_undo_default_off_v26';

  const DEFAULT_BETTER = {
    smartFocus: true,
    bClickCreate: true,
    doubleClickEdit: true,
    savedZFilter: true,
    smartFrameSelect: true,
    keepFocusOnSave: true,
    simplifyEdit: true,
    smartMinId: true,
    dblRightClickPreview: true,
    sizeUnifyUndo: false,
    sizeWheelAdjust: true,
    marqueeSelect: true,
    compactToast: true,
    oneMouseMode: true,
    oneMouseOpacity: 0.9,
    cameraLoupe: true,
    loupeZoom: 3.0,
    loupeRadius: 110,
    pcdObjectIds: true,
  };

  const DEFAULT_CAM360 = {
    enabled: false,
    mode: 'loop360',
    fillCover: true,
    autoVerticalOnFollow: true,
  };

  let betterOpts = { ...DEFAULT_BETTER };
  let savedZ = { enabled: false, minZ: null, maxZ: null };
  let cam360Opts = { ...DEFAULT_CAM360 };

  function $(id) {
    return document.getElementById(id);
  }

  function normalizeBetterOpts(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    return {
      smartFocus: o.smartFocus !== false,
      bClickCreate: o.bClickCreate !== false,
      doubleClickEdit: o.doubleClickEdit !== false,
      savedZFilter: o.savedZFilter !== false,
      smartFrameSelect: o.smartFrameSelect !== false,
      keepFocusOnSave: o.keepFocusOnSave !== false,
      simplifyEdit: o.simplifyEdit !== false,
      smartMinId: o.smartMinId !== false,
      dblRightClickPreview: o.dblRightClickPreview !== false,
      sizeUnifyUndo: o.sizeUnifyUndo === true,
      sizeWheelAdjust: o.sizeWheelAdjust !== false,
      marqueeSelect: o.marqueeSelect !== false,
      compactToast: o.compactToast !== false,
      oneMouseMode: o.oneMouseMode !== false,
      oneMouseOpacity: clampOneMouseOpacity(o.oneMouseOpacity),
      cameraLoupe: o.cameraLoupe !== false,
      loupeZoom: clampLoupeZoom(o.loupeZoom),
      loupeRadius: clampLoupeRadius(o.loupeRadius),
      pcdObjectIds: o.pcdObjectIds !== false,
    };
  }

  function clampOneMouseOpacity(v) {
    const num = Number(v);
    if (!Number.isFinite(num)) return 0.9;
    return Math.round(Math.min(1, Math.max(0.25, num)) * 100) / 100;
  }

  function clampLoupeZoom(v) {
    const num = Number(v);
    if (!Number.isFinite(num)) return 3.0;
    const clamped = Math.min(20, Math.max(1.5, num));
    return Math.round(clamped * 2) / 2;
  }

  function clampLoupeRadius(v) {
    const num = Number(v);
    if (!Number.isFinite(num)) return 110;
    return Math.round(Math.min(220, Math.max(70, num)));
  }

  function normalizeSavedZ(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const minZ = typeof o.minZ === 'number' && Number.isFinite(o.minZ) ? o.minZ : null;
    const maxZ = typeof o.maxZ === 'number' && Number.isFinite(o.maxZ) ? o.maxZ : null;
    return {
      enabled: Boolean(o.enabled && minZ !== null && maxZ !== null && minZ < maxZ),
      minZ,
      maxZ,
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
    const bCreateEl = $('optBClickCreate');
    const dblEditEl = $('optDoubleClickEdit');
    const zEl = $('optSavedZFilter');
    const zBoxEl = $('zFilterControls');
    const smartFrameEl = $('optSmartFrameSelect');
    const keepSaveEl = $('optKeepFocusOnSave');
    const simplifyEl = $('optSimplifyEdit');
    const smartMinEl = $('optSmartMinId');
    const dblPreviewEl = $('optDblRightClickPreview');
    const unifyUndoEl = $('optSizeUnifyUndo');
    const sizeWheelEl = $('optSizeWheelAdjust');
    const marqueeEl = $('optMarqueeSelect');
    const compactToastEl = $('optCompactToast');
    const pcdIdsEl = $('optPcdObjectIds');
    const oneMouseEl = $('optOneMouseMode');
    const oneMouseBoxEl = $('oneMouseControls');
    const oneMouseOpRangeEl = $('oneMouseOpacityRange');
    const oneMouseOpValEl = $('oneMouseOpacityVal');
    const loupeEl = $('optCameraLoupe');
    const loupeBoxEl = $('loupeControls');
    const loupeRangeEl = $('loupeZoomRange');
    const loupeValEl = $('loupeZoomVal');
    const loupeRadRangeEl = $('loupeRadiusRange');
    const loupeRadValEl = $('loupeRadiusVal');
    if (smartEl) smartEl.checked = betterOpts.smartFocus;
    if (bCreateEl) bCreateEl.checked = betterOpts.bClickCreate;
    if (dblEditEl) dblEditEl.checked = betterOpts.doubleClickEdit;
    if (zEl) zEl.checked = betterOpts.savedZFilter;
    if (zBoxEl) zBoxEl.classList.toggle('is-disabled', !betterOpts.savedZFilter);
    if (smartFrameEl) smartFrameEl.checked = betterOpts.smartFrameSelect;
    if (keepSaveEl) keepSaveEl.checked = betterOpts.keepFocusOnSave;
    if (simplifyEl) simplifyEl.checked = betterOpts.simplifyEdit;
    if (smartMinEl) smartMinEl.checked = betterOpts.smartMinId;
    if (dblPreviewEl) dblPreviewEl.checked = betterOpts.dblRightClickPreview;
    if (unifyUndoEl) unifyUndoEl.checked = betterOpts.sizeUnifyUndo;
    if (sizeWheelEl) sizeWheelEl.checked = betterOpts.sizeWheelAdjust;
    if (marqueeEl) marqueeEl.checked = betterOpts.marqueeSelect;
    if (compactToastEl) compactToastEl.checked = betterOpts.compactToast;
    if (pcdIdsEl) pcdIdsEl.checked = betterOpts.pcdObjectIds;
    if (oneMouseEl) oneMouseEl.checked = betterOpts.oneMouseMode;
    if (oneMouseBoxEl) oneMouseBoxEl.classList.toggle('is-disabled', !betterOpts.oneMouseMode);
    if (oneMouseOpRangeEl && document.activeElement !== oneMouseOpRangeEl) {
      oneMouseOpRangeEl.value = String(Math.round(clampOneMouseOpacity(betterOpts.oneMouseOpacity) * 100));
    }
    if (oneMouseOpValEl) {
      oneMouseOpValEl.textContent = `${Math.round(clampOneMouseOpacity(betterOpts.oneMouseOpacity) * 100)}%`;
    }
    if (loupeEl) loupeEl.checked = betterOpts.cameraLoupe;
    if (loupeBoxEl) loupeBoxEl.classList.toggle('is-disabled', !betterOpts.cameraLoupe);
    if (loupeRangeEl && document.activeElement !== loupeRangeEl) {
      loupeRangeEl.value = String(clampLoupeZoom(betterOpts.loupeZoom));
    }
    if (loupeValEl) {
      loupeValEl.textContent = `${clampLoupeZoom(betterOpts.loupeZoom).toFixed(1)}\u00d7`;
    }
    if (loupeRadRangeEl && document.activeElement !== loupeRadRangeEl) {
      loupeRadRangeEl.value = String(clampLoupeRadius(betterOpts.loupeRadius));
    }
    if (loupeRadValEl) {
      loupeRadValEl.textContent = `${clampLoupeRadius(betterOpts.loupeRadius)}px`;
    }

    const setGroupBadge = (id, vals) => {
      const el = $(id);
      if (!el) return;
      const on = vals.filter(Boolean).length;
      el.textContent = on > 0 ? `${on}/${vals.length}` : 'OFF';
      el.classList.toggle('badge-on', on > 0);
      el.classList.toggle('badge-off', on === 0);
    };
    const editorVals = [
      betterOpts.doubleClickEdit,
      betterOpts.bClickCreate,
      betterOpts.oneMouseMode,
      betterOpts.sizeWheelAdjust,
      betterOpts.marqueeSelect,
    ];
    const cameraVals = [
      betterOpts.smartFocus,
      betterOpts.cameraLoupe,
      betterOpts.pcdObjectIds,
      betterOpts.savedZFilter,
    ];
    const workflowVals = [
      betterOpts.simplifyEdit,
      betterOpts.smartFrameSelect,
      betterOpts.keepFocusOnSave,
      betterOpts.smartMinId,
      betterOpts.compactToast,
    ];
    const batchVals = [
      betterOpts.dblRightClickPreview,
      betterOpts.sizeUnifyUndo,
    ];
    setGroupBadge('badgeEditor', editorVals);
    setGroupBadge('badgeCamera', cameraVals);
    setGroupBadge('badgeWorkflow', workflowVals);
    setGroupBadge('badgeBatch', batchVals);

    const activeCount = [...editorVals, ...cameraVals, ...workflowVals, ...batchVals].filter(Boolean).length;
    const badgeEl = $('betterBadge');
    if (badgeEl) {
      badgeEl.textContent = activeCount > 0 ? `${activeCount}/16 ON` : 'OFF';
      badgeEl.classList.toggle('badge-on', activeCount > 0);
      badgeEl.classList.toggle('badge-off', activeCount === 0);
    }
  }

  function renderSavedZ(fillInputs = true) {
    const minEl = $('zMinInput');
    const maxEl = $('zMaxInput');
    const stEl = $('zStatusLbl');
    if (fillInputs && minEl && maxEl) {
      minEl.value = savedZ.minZ !== null ? String(savedZ.minZ) : '';
      maxEl.value = savedZ.maxZ !== null ? String(savedZ.maxZ) : '';
    }
    if (stEl) {
      if (betterOpts.savedZFilter && savedZ.enabled && savedZ.minZ !== null && savedZ.maxZ !== null) {
        stEl.textContent = `Active across frames: ${savedZ.minZ.toFixed(2)} ~ ${savedZ.maxZ.toFixed(2)} m`;
        stEl.classList.add('is-active');
      } else if (savedZ.minZ !== null && savedZ.maxZ !== null) {
        stEl.textContent = `Saved (Off): ${savedZ.minZ.toFixed(2)} ~ ${savedZ.maxZ.toFixed(2)} m`;
        stEl.classList.remove('is-active');
      } else {
        stEl.textContent = 'Drag Height range in Settings or enter Min/Max here.';
        stEl.classList.remove('is-active');
      }
    }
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

  function saveZFilterAndApply() {
    chrome.storage.local.set({ [ZFILTER_STORAGE_KEY]: savedZ }, () => {
      void chrome.runtime.lastError;
    });
    broadcastToAdoTabs({ action: 'zfilter_update', savedZ });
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
      const n = Number(tabs.length) || 0;
      lbl.textContent = '';
      const strongEl = document.createElement('strong');
      if (n === 0) strongEl.className = 'is-zero';
      strongEl.textContent = String(n);
      lbl.appendChild(strongEl);
      lbl.appendChild(document.createTextNode(` ado.treed.ai tab${n === 1 ? '' : 's'} connected`));
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const verEl = $('extVersionLbl');
    if (verEl && chrome.runtime && chrome.runtime.getManifest) {
      verEl.textContent = `v${chrome.runtime.getManifest().version || '1.0.43'}`;
    }

    wireAccordions();
    renderBetter();
    renderSavedZ(true);
    renderCam360();
    refreshConnectedTabsLabel();

    chrome.storage.local.get([BETTER_STORAGE_KEY, ZFILTER_STORAGE_KEY, CAM360_STORAGE_KEY, UNIFY_UNDO_MIGRATION_KEY], (data) => {
      betterOpts = normalizeBetterOpts(data && data[BETTER_STORAGE_KEY]);
      if (!data || !data[UNIFY_UNDO_MIGRATION_KEY]) {
        betterOpts.sizeUnifyUndo = false;
        chrome.storage.local.set({
          [BETTER_STORAGE_KEY]: { ...betterOpts },
          [UNIFY_UNDO_MIGRATION_KEY]: true,
        });
      }
      savedZ = normalizeSavedZ(data && data[ZFILTER_STORAGE_KEY]);
      renderBetter();
      renderSavedZ(true);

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

    $('optBClickCreate').addEventListener('change', (e) => {
      betterOpts.bClickCreate = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optDoubleClickEdit').addEventListener('change', (e) => {
      betterOpts.doubleClickEdit = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optSavedZFilter').addEventListener('change', (e) => {
      betterOpts.savedZFilter = Boolean(e.target.checked);
      renderBetter();
      renderSavedZ(false);
      saveBetterAndApply();
    });

    $('optSmartFrameSelect').addEventListener('change', (e) => {
      betterOpts.smartFrameSelect = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optKeepFocusOnSave').addEventListener('change', (e) => {
      betterOpts.keepFocusOnSave = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optSimplifyEdit').addEventListener('change', (e) => {
      betterOpts.simplifyEdit = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optSmartMinId').addEventListener('change', (e) => {
      betterOpts.smartMinId = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optDblRightClickPreview').addEventListener('change', (e) => {
      betterOpts.dblRightClickPreview = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optSizeUnifyUndo').addEventListener('change', (e) => {
      betterOpts.sizeUnifyUndo = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optSizeWheelAdjust').addEventListener('change', (e) => {
      betterOpts.sizeWheelAdjust = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optMarqueeSelect').addEventListener('change', (e) => {
      betterOpts.marqueeSelect = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optCompactToast').addEventListener('change', (e) => {
      betterOpts.compactToast = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optPcdObjectIds').addEventListener('change', (e) => {
      betterOpts.pcdObjectIds = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('optOneMouseMode').addEventListener('change', (e) => {
      betterOpts.oneMouseMode = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('oneMouseOpacityRange').addEventListener('input', (e) => {
      betterOpts.oneMouseOpacity = clampOneMouseOpacity(Number(e.target.value) / 100);
      const valEl = $('oneMouseOpacityVal');
      if (valEl) valEl.textContent = `${Math.round(betterOpts.oneMouseOpacity * 100)}%`;
      saveBetterAndApply();
    });

    $('optCameraLoupe').addEventListener('change', (e) => {
      betterOpts.cameraLoupe = Boolean(e.target.checked);
      renderBetter();
      saveBetterAndApply();
    });

    $('loupeZoomRange').addEventListener('input', (e) => {
      betterOpts.loupeZoom = clampLoupeZoom(e.target.value);
      const valEl = $('loupeZoomVal');
      if (valEl) valEl.textContent = `${betterOpts.loupeZoom.toFixed(1)}\u00d7`;
      saveBetterAndApply();
    });

    $('loupeRadiusRange').addEventListener('input', (e) => {
      betterOpts.loupeRadius = clampLoupeRadius(e.target.value);
      const valEl = $('loupeRadiusVal');
      if (valEl) valEl.textContent = `${betterOpts.loupeRadius}px`;
      saveBetterAndApply();
    });

    $('zApplyBtn').addEventListener('click', () => {
      const v1 = parseFloat($('zMinInput').value);
      const v2 = parseFloat($('zMaxInput').value);
      if (!Number.isFinite(v1) || !Number.isFinite(v2) || v1 === v2) {
        const stEl = $('zStatusLbl');
        if (stEl) {
          stEl.textContent = 'Enter valid Min < Max Z values (meters).';
          stEl.classList.remove('is-active');
        }
        return;
      }
      savedZ = {
        enabled: true,
        minZ: Number(Math.min(v1, v2).toFixed(2)),
        maxZ: Number(Math.max(v1, v2).toFixed(2)),
      };
      renderSavedZ(true);
      saveZFilterAndApply();
    });

    $('zOffBtn').addEventListener('click', () => {
      savedZ.enabled = false;
      renderSavedZ(false);
      saveZFilterAndApply();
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
