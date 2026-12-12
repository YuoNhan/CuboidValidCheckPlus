(() => {
  'use strict';

  if (window.__CVC_ADO_BETTER__) return;

  const D = window.__CVC_ADO_DOM__;
  if (!D) return;

  const STORAGE_KEY = 'cvc_better_opts';
  const ZFILTER_STORAGE_KEY = 'cvc_saved_zfilter';
  const UNIFY_UNDO_MIGRATION_KEY = 'cvc_unify_undo_default_off_v26';
  const MAIN_HOOK_VER = '1.0.26';
  const DEFAULT_OPTS = {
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
  };
  const ZFILTER_ROW_HINTS = ['height (z) filter', '높이(z) 필터'];
  const ZRANGE_HINTS = ['height range', '높이 범위'];
  const WHEEL_ZOOM_SENSITIVITY = 0.0015;
  const MIN_SCALE = 1.05;
  const MAX_SCALE = 8;
  const DBLCLICK_MAX_MS = 450;
  const DBLCLICK_MAX_DIST_PX = 6;
  const RDBLCLICK_MAX_MS = 420;
  const RDBLCLICK_MAX_DIST_PX = 12;
  const RCLICK_MAX_DRAG_PX = 6;

  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

  let opts = { ...DEFAULT_OPTS };
  let savedZ = { enabled: false, minZ: null, maxZ: null };

  // Smart Focus state
  let heldLabels = null;
  let heldSeqName = '';
  let holdToken = 0;
  let stripObserver = null;
  let seqCheckTimer = null;
  let styleEl = null;
  let pillEl = null;

  // B + Left Click create cuboid state (actual shiftKey hook runs in ado-main-hook.js MAIN world)
  let isKeyBDown = false;
  let bArmed = false;
  let bUsedWhileHeld = false;
  let bPillEl = null;

  // Double-click to Move / Resize & Reverse Delete & Auto-unlock state
  let editUnlocked = false;
  let editUnlockSeq = '';
  let editUnlockFrame = '';
  let lastHitClick = null;
  let pendingLidarGuard = null;
  let pendingEmptyUnlockCheck = null;
  let pendingCreateUnlockPointerId = null;
  let activeLidarLeftPress = null;
  let suppressNextBKeyUp = false;
  let suppressNextCamDblClickUntil = 0;
  let isDispatchingCancel = false;
  let editPillEl = null;
  let editWatchTimer = null;

  // Saved Height Filter pill
  let zPillEl = null;

  // Double Right-Click Preview (M) state
  let activeRightPress = null;
  let lastRightClick = null;
  let suppressNextContextMenuUntil = 0;

  // Size Unify (M) Undo state
  let unifyUndoState = { count: 0, restoring: false, progress: null, top: null };
  let dismissedUndoId = '';
  let unifyUndoPillEl = null;
  let unifyUndoToastEl = null;
  let unifyUndoToastTimer = 0;
  let unifyPanelObserver = null;
  let unifyObservedAside = null;
  let unifyRenderRaf = 0;
  let isRenderingUnifyUndo = false;

  function ensureMainHookLoaded() {
    if (document.documentElement.dataset.cvcMainHookReady === MAIN_HOOK_VER) return;
    try {
      chrome.runtime.sendMessage({ action: 'ensure_main_hook' }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // Ignore if extension context invalidated.
    }
  }

  function isIn2DBoxMode() {
    const main = document.querySelector('main');
    if (!main) return false;
    for (const sp of main.querySelectorAll('span')) {
      if (sp.isConnected && D.normText(sp.textContent) === '2D BOX' && D.isVisible(sp)) {
        return true;
      }
    }
    return false;
  }

  function syncMainHookFlags() {
    document.documentElement.dataset.cvcBClickCreate = opts.bClickCreate ? '1' : '0';
    document.documentElement.dataset.cvcSmartFrameSelect = opts.smartFrameSelect ? '1' : '0';
    document.documentElement.dataset.cvcKeepFocusOnSave = opts.keepFocusOnSave ? '1' : '0';
    document.documentElement.dataset.cvcSmartMinId = opts.smartMinId ? '1' : '0';
    document.documentElement.dataset.cvcSizeUnifyUndo = opts.sizeUnifyUndo ? '1' : '0';
    syncBCreateState();
  }

  function normalizeOpts(raw) {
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
    };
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

  syncMainHookFlags();

  function ensureStyles() {
    if (styleEl && styleEl.isConnected) return;
    styleEl = document.getElementById('cvc-smart-focus-style');
    if (styleEl) return;
    styleEl = document.createElement('style');
    styleEl.id = 'cvc-smart-focus-style';
    styleEl.textContent = `
      [data-cvc-sf-hidden="1"] {
        display: none !important;
      }
      #cvc-sf-pill {
        position: fixed;
        z-index: 44;
        display: none;
        align-items: center;
        gap: 6px;
        padding: 4px 9px;
        border-radius: 999px;
        border: 1px solid rgba(56, 189, 248, 0.45);
        background: rgba(15, 23, 42, 0.9);
        backdrop-filter: blur(6px);
        color: #bae6fd;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.45);
        user-select: none;
      }
      #cvc-sf-pill:hover {
        border-color: #38bdf8;
        background: rgba(30, 41, 59, 0.96);
        color: #f0f9ff;
      }
      #cvc-sf-pill[data-visible="true"] {
        display: inline-flex;
      }
      #cvc-edit-pill {
        position: fixed;
        z-index: 44;
        display: none;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        border: 1px solid rgba(251, 191, 36, 0.55);
        background: rgba(15, 23, 42, 0.92);
        backdrop-filter: blur(6px);
        color: #fde68a;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.45);
        user-select: none;
      }
      #cvc-edit-pill:hover {
        border-color: #fbbf24;
        background: rgba(30, 41, 59, 0.98);
        color: #fef3c7;
      }
      #cvc-edit-pill[data-visible="true"] {
        display: inline-flex;
      }
      #cvc-bcreate-pill {
        position: fixed;
        z-index: 44;
        display: none;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        border: 1px solid rgba(52, 211, 153, 0.55);
        background: rgba(6, 78, 59, 0.92);
        backdrop-filter: blur(6px);
        color: #d1fae5;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.45);
        user-select: none;
      }
      #cvc-bcreate-pill:hover {
        border-color: #34d399;
        background: rgba(6, 95, 70, 0.98);
        color: #ecfdf5;
      }
      #cvc-bcreate-pill[data-visible="true"] {
        display: inline-flex;
      }
      #cvc-zfilter-pill {
        position: fixed;
        z-index: 44;
        display: none;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        border: 1px solid rgba(34, 211, 238, 0.55);
        background: rgba(12, 74, 110, 0.92);
        backdrop-filter: blur(6px);
        color: #cffafe;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.45);
        user-select: none;
      }
      #cvc-zfilter-pill:hover {
        border-color: #22d3ee;
        background: rgba(14, 116, 144, 0.98);
        color: #ecfeff;
      }
      #cvc-zfilter-pill[data-visible="true"] {
        display: inline-flex;
      }
      #cvc-unify-undo-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 8px;
        border-radius: 5px;
        border: 1px solid rgba(251, 191, 36, 0.55);
        background: rgba(120, 53, 15, 0.55);
        color: #fde68a;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
      }
      #cvc-unify-undo-btn:hover:not(:disabled) {
        border-color: #fbbf24;
        background: rgba(180, 83, 9, 0.72);
        color: #fef3c7;
      }
      #cvc-unify-undo-btn:disabled {
        opacity: 0.55;
        cursor: wait;
      }
      #cvc-unify-undo-pill {
        position: fixed;
        right: 14px;
        bottom: 14px;
        z-index: 48;
        display: none;
        align-items: center;
        gap: 6px;
        padding: 5px 8px 5px 10px;
        border-radius: 999px;
        border: 1px solid rgba(251, 191, 36, 0.55);
        background: rgba(15, 23, 42, 0.94);
        backdrop-filter: blur(8px);
        color: #fde68a;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11.5px;
        font-weight: 600;
        box-shadow: 0 8px 22px rgba(0, 0, 0, 0.55);
      }
      #cvc-unify-undo-pill[data-visible="true"] {
        display: inline-flex;
      }
      #cvc-unify-undo-pill-btn {
        border: none;
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
        padding: 0;
      }
      #cvc-unify-undo-pill-btn:hover:not(:disabled) {
        color: #fef3c7;
      }
      #cvc-unify-undo-pill-btn:disabled {
        opacity: 0.6;
        cursor: wait;
      }
      #cvc-unify-undo-pill-close {
        border: none;
        background: rgba(51, 65, 85, 0.6);
        color: #cbd5e1;
        width: 17px;
        height: 17px;
        border-radius: 999px;
        font-size: 11px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
      }
      #cvc-unify-undo-pill-close:hover {
        background: rgba(100, 116, 139, 0.85);
        color: #fff;
      }
      #cvc-unify-undo-toast {
        position: fixed;
        right: 14px;
        bottom: 50px;
        z-index: 49;
        display: none;
        max-width: 340px;
        padding: 7px 12px;
        border-radius: 8px;
        border: 1px solid rgba(52, 211, 153, 0.5);
        background: rgba(6, 78, 59, 0.94);
        color: #ecfdf5;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11.5px;
        font-weight: 600;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55);
      }
      #cvc-unify-undo-toast.is-error {
        border-color: rgba(248, 113, 113, 0.55);
        background: rgba(127, 29, 29, 0.94);
        color: #fee2e2;
      }
      #cvc-unify-undo-toast[data-visible="true"] {
        display: block;
      }
    `;
    (document.head || document.documentElement).appendChild(styleEl);
  }

  function ensurePill() {
    ensureStyles();
    if (pillEl && pillEl.isConnected) return pillEl;
    pillEl = document.getElementById('cvc-sf-pill');
    if (pillEl) return pillEl;
    pillEl = document.createElement('button');
    pillEl.id = 'cvc-sf-pill';
    pillEl.type = 'button';
    pillEl.title = 'Showing held camera view(s) from Smart Focus — click to show all cameras';
    pillEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      releaseHold();
    });
    document.body.appendChild(pillEl);
    return pillEl;
  }

  function hidePill() {
    if (pillEl && pillEl.isConnected) {
      pillEl.removeAttribute('data-visible');
    }
  }

  function positionPill(strip, visibleCount, totalCount) {
    if (!strip || !strip.isConnected) {
      hidePill();
      return;
    }
    const r = strip.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      hidePill();
      return;
    }
    const pill = ensurePill();
    pill.textContent = `${visibleCount}/${totalCount} view · Show all`;
    pill.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right + 10))}px`;
    pill.style.bottom = `${Math.max(8, Math.round(window.innerHeight - r.bottom + 10))}px`;
    pill.setAttribute('data-visible', 'true');
  }

  function ensureEditPill() {
    ensureStyles();
    if (editPillEl && editPillEl.isConnected) return editPillEl;
    editPillEl = document.getElementById('cvc-edit-pill');
    if (editPillEl) return editPillEl;
    editPillEl = document.createElement('button');
    editPillEl.id = 'cvc-edit-pill';
    editPillEl.type = 'button';
    editPillEl.title = 'Move/Resize unlocked by double-click — click to lock again';
    editPillEl.textContent = 'Edit Unlocked · Lock';
    editPillEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      lockEdit();
    });
    document.body.appendChild(editPillEl);
    return editPillEl;
  }

  function ensureZPill() {
    ensureStyles();
    if (zPillEl && zPillEl.isConnected) return zPillEl;
    zPillEl = document.getElementById('cvc-zfilter-pill');
    if (zPillEl) return zPillEl;
    zPillEl = document.createElement('button');
    zPillEl.id = 'cvc-zfilter-pill';
    zPillEl.type = 'button';
    zPillEl.title = 'Saved Height (Z) Filter locked across frames — click to turn Off';
    zPillEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      savedZ.enabled = false;
      persistSavedZ();
      syncSavedZFilterToMain(true);
    });
    document.body.appendChild(zPillEl);
    return zPillEl;
  }

  function isZFilterActiveNow() {
    return Boolean(
      opts.savedZFilter
      && savedZ.enabled
      && savedZ.minZ !== null
      && savedZ.maxZ !== null
      && savedZ.minZ < savedZ.maxZ
    );
  }

  function isBCreateActiveNow() {
    return Boolean(opts.bClickCreate && (isKeyBDown || bArmed) && !isIn2DBoxMode());
  }

  function repositionBottomLeftPills() {
    const main = document.querySelector('main');
    const r = main && main.isConnected ? main.getBoundingClientRect() : null;
    const validRect = Boolean(r && r.width > 0 && r.height > 0);
    const items = [];

    if (editUnlocked) {
      items.push(ensureEditPill());
    } else if (editPillEl && editPillEl.isConnected) {
      editPillEl.removeAttribute('data-visible');
    }

    if (isBCreateActiveNow()) {
      items.push(ensureBPill());
    } else if (bPillEl && bPillEl.isConnected) {
      bPillEl.removeAttribute('data-visible');
    }

    if (isZFilterActiveNow() && !opts.simplifyEdit) {
      const zp = ensureZPill();
      zp.textContent = `Z: ${savedZ.minZ.toFixed(2)} ~ ${savedZ.maxZ.toFixed(2)}m · Off`;
      items.push(zp);
    } else if (zPillEl && zPillEl.isConnected) {
      zPillEl.removeAttribute('data-visible');
    }

    if (!validRect) {
      items.forEach((p) => p.removeAttribute('data-visible'));
      return;
    }

    let offset = 12;
    for (const p of items) {
      p.style.left = `${Math.max(8, Math.round(r.left + 12))}px`;
      p.style.bottom = `${Math.max(8, Math.round(window.innerHeight - r.bottom + offset))}px`;
      p.setAttribute('data-visible', 'true');
      offset += 28;
    }
  }

  function positionEditPill() {
    repositionBottomLeftPills();
  }

  function ensureBPill() {
    ensureStyles();
    if (bPillEl && bPillEl.isConnected) return bPillEl;
    bPillEl = document.getElementById('cvc-bcreate-pill');
    if (bPillEl) return bPillEl;
    bPillEl = document.createElement('button');
    bPillEl.id = 'cvc-bcreate-pill';
    bPillEl.type = 'button';
    bPillEl.title = 'Click 3D LiDAR to place a cuboid — click here or press Esc to cancel';
    bPillEl.textContent = 'B Create · Click LiDAR (Esc)';
    bPillEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      cancelBCreate();
    });
    document.body.appendChild(bPillEl);
    return bPillEl;
  }

  function syncBCreateState() {
    document.documentElement.dataset.cvcBActive = isBCreateActiveNow() ? '1' : '0';
    repositionBottomLeftPills();
  }

  function cancelBCreate() {
    isKeyBDown = false;
    bArmed = false;
    bUsedWhileHeld = false;
    syncBCreateState();
  }

  function persistSavedZ() {
    try {
      chrome.storage.local.set({ [ZFILTER_STORAGE_KEY]: savedZ }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // Ignore storage failures.
    }
  }

  function syncSavedZFilterToMain(triggerApply = true) {
    const active = isZFilterActiveNow();
    document.documentElement.dataset.cvcSavedZFilter = JSON.stringify(
      active
        ? { active: true, minZ: savedZ.minZ, maxZ: savedZ.maxZ }
        : { active: false }
    );
    repositionBottomLeftPills();
    if (triggerApply) {
      ensureMainHookLoaded();
      window.dispatchEvent(new CustomEvent('cvc-apply-zfilter'));
    }
  }

  function findHeightRangeSliders() {
    const aside = document.querySelector('aside');
    if (!aside) return null;
    for (const sp of aside.querySelectorAll('span')) {
      if (!sp.isConnected) continue;
      const txt = D.normLow(sp.textContent);
      if (!ZRANGE_HINTS.some((h) => txt.includes(h))) continue;
      const block = sp.closest('div.flex-col') || (sp.parentElement && sp.parentElement.parentElement);
      if (!block) continue;
      const sliders = Array.from(block.querySelectorAll('[role="slider"]'));
      if (sliders.length >= 2) {
        const v1 = parseFloat(sliders[0].getAttribute('aria-valuenow'));
        const v2 = parseFloat(sliders[1].getAttribute('aria-valuenow'));
        if (Number.isFinite(v1) && Number.isFinite(v2)) {
          const lo = Math.min(v1, v2);
          const hi = Math.max(v1, v2);
          if (lo < hi) return [lo, hi];
        }
      }
    }
    return null;
  }

  function captureZSliderFromSettings() {
    if (!opts.savedZFilter) return;
    const vals = findHeightRangeSliders();
    if (!vals) return;
    savedZ = {
      enabled: true,
      minZ: Number(vals[0].toFixed(2)),
      maxZ: Number(vals[1].toFixed(2)),
    };
    persistSavedZ();
    syncSavedZFilterToMain(true);
  }

  function findAsideRowByHints(btn, hints) {
    let cur = btn ? btn.parentElement : null;
    for (let depth = 0; cur && depth < 4; depth++) {
      if (cur.tagName === 'ASIDE') break;
      const txt = D.normLow(cur.textContent);
      if (txt && hints.some((h) => txt.includes(h))) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function isCrossSectionCanvas(el) {
    return Boolean(el && el.tagName === 'CANVAS' && el.closest && el.closest('main .grid.grid-cols-6'));
  }

  function isLidar3DCanvas(el) {
    if (!el || el.tagName !== 'CANVAS' || !el.isConnected) return false;
    if (!el.closest || !el.closest('main') || isCrossSectionCanvas(el)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 200 && r.height > 150;
  }

  function isCamera2DBboxRect(el) {
    if (!el || String(el.tagName || '').toLowerCase() !== 'rect' || !el.isConnected) return false;
    if (!el.closest || !el.closest('main svg[role="img"][aria-label]')) return false;
    const inlineCur = String((el.style && el.style.cursor) || '').trim();
    const cur = inlineCur || String(window.getComputedStyle(el).cursor || '').trim();
    return cur === 'move' || cur === 'nwse-resize' || cur === 'nesw-resize';
  }

  function isSameSpotSecondClick(surface, x, y) {
    if (!lastHitClick || lastHitClick.surface !== surface) return false;
    if ((Date.now() - lastHitClick.t) > DBLCLICK_MAX_MS) return false;
    return Math.hypot(x - lastHitClick.x, y - lastHitClick.y) <= DBLCLICK_MAX_DIST_PX;
  }

  function unlockEdit() {
    const st = D.readAdoState();
    editUnlocked = true;
    editUnlockSeq = st.sequenceName || '';
    editUnlockFrame = st.frameText || '';
    lastHitClick = null;
    pendingLidarGuard = null;
    positionEditPill();
    if (editWatchTimer) clearInterval(editWatchTimer);
    editWatchTimer = setInterval(() => {
      if (!editUnlocked) {
        clearInterval(editWatchTimer);
        editWatchTimer = null;
        return;
      }
      const now = D.readAdoState();
      if ((editUnlockSeq && now.sequenceName !== editUnlockSeq)
        || (editUnlockFrame && now.frameText !== editUnlockFrame)) {
        lockEdit();
      }
    }, 1000);
  }

  function lockEdit() {
    editUnlocked = false;
    editUnlockSeq = '';
    editUnlockFrame = '';
    lastHitClick = null;
    pendingLidarGuard = null;
    pendingEmptyUnlockCheck = null;
    activeLidarLeftPress = null;
    if (editWatchTimer) {
      clearInterval(editWatchTimer);
      editWatchTimer = null;
    }
    repositionBottomLeftPills();
  }

  function readCameraTileLabel(tileEl) {
    if (!tileEl) return '';
    const svg = tileEl.querySelector('svg[role="img"][aria-label]');
    if (svg) {
      const lbl = D.normText(svg.getAttribute('aria-label')).toUpperCase();
      if (lbl) return lbl;
    }
    const chip = tileEl.querySelector('button.rounded-full');
    if (chip) {
      const lbl = D.normText(chip.textContent).toUpperCase();
      if (lbl) return lbl;
    }
    const img = tileEl.querySelector('img[alt]');
    if (img) {
      const lbl = D.normText(img.getAttribute('alt')).toUpperCase();
      if (lbl) return lbl;
    }
    const spans = tileEl.querySelectorAll('span');
    for (const sp of spans) {
      if (sp.children.length > 0) continue;
      const txt = D.normText(sp.textContent).toUpperCase();
      if (!txt || txt === '2D BOX' || txt.length > 24) continue;
      return txt;
    }
    return '';
  }

  function findCameraStrip() {
    const sample = document.querySelector('main svg[role="img"][aria-label]')
      || document.querySelector('main img[alt]');
    if (sample) {
      let cur = sample.parentElement;
      while (cur && cur.tagName !== 'MAIN') {
        const cls = String(cur.className || '');
        if (cls.includes('overflow-y-auto') && cls.includes('flex-col')) {
          return cur;
        }
        cur = cur.parentElement;
      }
    }

    const main = document.querySelector('main');
    if (!main) return null;
    const sep = main.querySelector('[role="separator"][aria-orientation="vertical"]');
    const cameraPane = sep && sep.nextElementSibling;
    if (!cameraPane) return null;

    const candidates = Array.from(cameraPane.querySelectorAll('div')).filter((d) => {
      const cls = String(d.className || '');
      return cls.includes('overflow-y-auto') && cls.includes('flex-col');
    });
    return candidates.find((c) => c.children.length > 0 && Array.from(c.children).some((ch) => readCameraTileLabel(ch) !== ''))
      || candidates[0]
      || null;
  }

  function parseCssNumberList(str) {
    return str.split(',').map((s) => parseFloat(s.trim()));
  }

  function readElementTransform(el) {
    if (!el || !el.isConnected) return null;
    try {
      const tr = window.getComputedStyle(el).transform;
      if (!tr || tr === 'none') {
        return { x: 0, y: 0, scale: 1 };
      }
      const mMat = /^matrix\(([^)]+)\)$/.exec(tr.trim());
      if (mMat) {
        const vals = parseCssNumberList(mMat[1]);
        if (vals.length === 6 && vals.every(Number.isFinite)) {
          return { scale: vals[0], x: vals[4], y: vals[5] };
        }
      }
    } catch {
      // Fallback to inline style transform below.
    }

    const inlineTr = String((el.style && el.style.transform) || '');
    const mInline = /translate\(\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)(?:px)?(?:\s*,\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)(?:px)?)?\s*\)\s*scale\(\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*\)/.exec(inlineTr);
    if (mInline) {
      const x = parseFloat(mInline[1]);
      const y = mInline[2] !== undefined ? parseFloat(mInline[2]) : 0;
      const scale = parseFloat(mInline[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(scale)) {
        return { x, y, scale };
      }
    }
    return null;
  }

  function parseViewBoxDims(svgEl) {
    if (!svgEl) return null;
    try {
      const bv = svgEl.viewBox && svgEl.viewBox.baseVal;
      if (bv && Number.isFinite(bv.width) && Number.isFinite(bv.height) && bv.width > 0 && bv.height > 0) {
        return { imgW: bv.width, imgH: bv.height };
      }
    } catch {
      // Fallback to attribute parsing below.
    }
    const rawVb = svgEl.getAttribute('viewBox') || svgEl.getAttribute('viewbox') || '';
    const vb = String(rawVb).trim().split(/\s+/);
    if (vb.length < 4) return null;
    const w = parseFloat(vb[2]);
    const h = parseFloat(vb[3]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
    return { imgW: w, imgH: h };
  }

  function findLoadedCameraTiles() {
    const svgs = document.querySelectorAll('main svg[role="img"][aria-label]');
    const tiles = [];
    for (const svg of svgs) {
      if (!svg.isConnected) continue;
      const label = D.normText(svg.getAttribute('aria-label')).toUpperCase();
      if (!label) continue;
      const dims = parseViewBoxDims(svg);
      if (!dims) continue;
      const transformEl = svg.parentElement;
      const containerEl = transformEl && transformEl.parentElement;
      if (!transformEl || !transformEl.isConnected || !containerEl || !containerEl.isConnected) continue;
      tiles.push({
        label,
        transformEl,
        containerEl,
        imgW: dims.imgW,
        imgH: dims.imgH,
        transform: readElementTransform(transformEl),
      });
    }
    return tiles;
  }

  function getInnerBox(el) {
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    const cl = el.clientLeft || 0;
    const ct = el.clientTop || 0;
    const width = Math.max(0, r.width - 2 * cl);
    const height = Math.max(0, r.height - 2 * ct);
    if (width <= 0 || height <= 0) return null;
    return { width, height, left: r.left + cl, top: r.top + ct };
  }

  function snapshotCurrentCameraState() {
    const strip = findCameraStrip();
    const visibleLabels = new Set();
    if (strip) {
      for (const child of strip.children) {
        if (child.hasAttribute('data-cvc-sf-hidden')) continue;
        const lbl = readCameraTileLabel(child);
        if (lbl) visibleLabels.add(lbl);
      }
    }

    const zoomedViews = [];
    for (const t of findLoadedCameraTiles()) {
      if (!t.transform || t.transform.scale <= 1.01) continue;
      const box = getInnerBox(t.containerEl);
      if (!box) continue;
      const fit1 = Math.min(box.width / t.imgW, box.height / t.imgH);
      if (fit1 <= 0) continue;
      const offX1 = (box.width - t.imgW * fit1) / 2;
      const offY1 = (box.height - t.imgH * fit1) / 2;
      const cx = ((box.width / 2 - t.transform.x) / t.transform.scale - offX1) / fit1;
      const cy = ((box.height / 2 - t.transform.y) / t.transform.scale - offY1) / fit1;
      zoomedViews.push({
        label: t.label,
        cx,
        cy,
        scale: t.transform.scale,
        imgW: t.imgW,
        imgH: t.imgH,
      });
    }

    return {
      visibleLabels,
      zoomedViews,
      seqName: D.readAdoState().sequenceName || '',
    };
  }

  function applyHiddenMask() {
    ensureStyles();
    if (!heldLabels || heldLabels.size === 0) {
      document.querySelectorAll('[data-cvc-sf-hidden="1"]').forEach((el) => {
        el.removeAttribute('data-cvc-sf-hidden');
      });
      hidePill();
      return { hiddenCount: 0, visibleCount: 0, totalCount: 0 };
    }

    const strip = findCameraStrip();
    if (!strip) {
      hidePill();
      return { hiddenCount: 0, visibleCount: 0, totalCount: 0 };
    }

    let hiddenCount = 0;
    let visibleCount = 0;
    let totalCount = 0;
    for (const child of strip.children) {
      const lbl = readCameraTileLabel(child);
      if (!lbl) continue;
      totalCount++;
      if (!heldLabels.has(lbl)) {
        child.setAttribute('data-cvc-sf-hidden', '1');
        hiddenCount++;
      } else {
        child.removeAttribute('data-cvc-sf-hidden');
        visibleCount++;
      }
    }

    if (hiddenCount > 0) {
      positionPill(strip, visibleCount, totalCount);
    } else {
      hidePill();
    }
    return { hiddenCount, visibleCount, totalCount };
  }

  function stopStripObserver() {
    if (stripObserver) {
      stripObserver.disconnect();
      stripObserver = null;
    }
    if (seqCheckTimer) {
      clearInterval(seqCheckTimer);
      seqCheckTimer = null;
    }
  }

  function startStripObserver() {
    stopStripObserver();
    const strip = findCameraStrip();
    if (!strip) return;
    stripObserver = new MutationObserver(() => {
      if (heldLabels && heldLabels.size > 0) {
        applyHiddenMask();
      }
    });
    stripObserver.observe(strip, { childList: true });
    seqCheckTimer = setInterval(() => {
      if (!heldLabels) {
        stopStripObserver();
        return;
      }
      const seqNow = D.readAdoState().sequenceName || '';
      if (heldSeqName && seqNow !== heldSeqName) {
        releaseHold();
      }
    }, 1500);
  }

  function releaseHold() {
    holdToken++;
    stopStripObserver();
    heldLabels = null;
    heldSeqName = '';

    const hiddenEls = document.querySelectorAll('[data-cvc-sf-hidden="1"]');
    const hadHidden = hiddenEls.length > 0;
    hiddenEls.forEach((el) => el.removeAttribute('data-cvc-sf-hidden'));
    hidePill();

    if (hadHidden && document.documentElement.dataset.cvcJumpInProgress !== '1') {
      window.dispatchEvent(new Event('resize'));
    }
  }

  function applyCameraZoomSnapshot(snap) {
    const live = findLoadedCameraTiles().find((t) => t.label === snap.label);
    if (!live || !live.containerEl) return false;
    if (live.transform && live.transform.scale > 1.01) return true;

    const box = getInnerBox(live.containerEl);
    if (!box) return false;
    const fit2 = Math.min(box.width / snap.imgW, box.height / snap.imgH);
    if (fit2 <= 0) return false;
    const offX2 = (box.width - snap.imgW * fit2) / 2;
    const offY2 = (box.height - snap.imgH * fit2) / 2;
    const S2 = Math.min(MAX_SCALE, Math.max(MIN_SCALE, snap.scale));
    const sx = offX2 + snap.cx * fit2;
    const sy = offY2 + snap.cy * fit2;
    const Px2 = Math.min(0, Math.max(box.width * (1 - S2), box.width / 2 - S2 * sx));
    const Py2 = Math.min(0, Math.max(box.height * (1 - S2), box.height / 2 - S2 * sy));

    const deltaY = -Math.log(S2) / WHEEL_ZOOM_SENSITIVITY;
    const clientX = box.left + Px2 / (1 - S2);
    const clientY = box.top + Py2 / (1 - S2);
    live.containerEl.dispatchEvent(new WheelEvent('wheel', {
      deltaY,
      deltaMode: 0,
      clientX,
      clientY,
      bubbles: true,
      cancelable: true,
    }));
    return true;
  }

  async function preserveOnManualFollowOff(snapshot) {
    if (!opts.smartFocus || !snapshot) return;
    if (snapshot.visibleLabels.size === 0 && snapshot.zoomedViews.length === 0) return;

    const myToken = ++holdToken;
    heldLabels = snapshot.visibleLabels.size > 0 ? new Set(snapshot.visibleLabels) : null;
    heldSeqName = snapshot.seqName || '';
    if (heldLabels) {
      startStripObserver();
      applyHiddenMask();
    }

    // 1. Confirm Follow actually flipped from ON -> OFF
    const offDeadline = Date.now() + 250;
    while (D.readAdoFollowSetting() === true && Date.now() < offDeadline) {
      if (myToken !== holdToken) return;
      await D.sleep(15);
    }
    if (myToken !== holdToken || D.readAdoFollowSetting() === true) {
      if (myToken === holdToken) releaseHold();
      return;
    }

    // 2. Ensure non-held camera tiles remain hidden on the re-rendered 4-view strip
    const maskInfo = heldLabels ? applyHiddenMask() : { hiddenCount: 0 };

    // 3. Preserve zoom & pan natively after ado.treed.ai's `useEffect(() => { u || R() })` reset
    if (snapshot.zoomedViews.length > 0) {
      const savedLabels = snapshot.zoomedViews.map((v) => v.label);
      const resetDeadline = Date.now() + 400;
      while (Date.now() < resetDeadline) {
        if (myToken !== holdToken || D.readAdoFollowSetting() === true) return;
        const live = findLoadedCameraTiles();
        const allReset = savedLabels.every((lbl) => {
          const t = live.find((item) => item.label === lbl);
          return Boolean(t && t.transform && t.transform.scale <= 1.01);
        });
        if (allReset) break;
        await D.sleep(25);
      }

      await nextFrame();
      await nextFrame();
      if (myToken !== holdToken || D.readAdoFollowSetting() === true) return;

      for (const snap of snapshot.zoomedViews) {
        applyCameraZoomSnapshot(snap);
      }

      for (const retryDelay of [80, 200]) {
        await D.sleep(retryDelay);
        if (myToken !== holdToken || D.readAdoFollowSetting() === true) break;
        if (heldLabels) applyHiddenMask();
        const liveNow = findLoadedCameraTiles();
        for (const snap of snapshot.zoomedViews) {
          const t = liveNow.find((item) => item.label === snap.label);
          if (t && (!t.transform || t.transform.scale <= 1.01)) {
            applyCameraZoomSnapshot(snap);
          }
        }
      }
    }

    // 4. If all cameras were already visible (nothing hidden), release strip lock while keeping restored zoom
    if (myToken === holdToken && heldLabels && maskInfo.hiddenCount === 0) {
      const finalMask = applyHiddenMask();
      if (finalMask.hiddenCount === 0) {
        stopStripObserver();
        heldLabels = null;
        heldSeqName = '';
        hidePill();
      }
    }
  }

  function findFollowRowFromButton(btn) {
    let cur = btn ? btn.parentElement : null;
    for (let depth = 0; cur && depth < 4; depth++) {
      if (cur.tagName === 'ASIDE') break;
      const txt = D.normLow(cur.textContent);
      if (txt && D.FOLLOW_SELECTION_HINTS.some((h) => txt.includes(h))) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;

    const isShiftPress = e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.key === 'Shift';
    const isBKey = (e.code === 'KeyB' || e.key === 'b' || e.key === 'B') && !e.ctrlKey && !e.altKey && !e.metaKey;

    // Reverse Delete: Hold Left Click on LiDAR + Shift/B while Edit Unlocked -> cancel drag + Delete cuboid
    if (editUnlocked && activeLidarLeftPress && !e.ctrlKey && !e.altKey && !e.metaKey && (isShiftPress || isBKey)) {
      if (!e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (isBKey) {
          suppressNextBKeyUp = true;
        }
        const { canvas, pointerId } = activeLidarLeftPress;
        activeLidarLeftPress = null;
        pendingEmptyUnlockCheck = null;
        pendingLidarGuard = null;

        isDispatchingCancel = true;
        try {
          canvas.dispatchEvent(new PointerEvent('pointercancel', {
            bubbles: true,
            cancelable: false,
            pointerId,
            pointerType: 'mouse',
            isPrimary: true,
          }));
        } finally {
          isDispatchingCancel = false;
        }

        window.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Delete',
          code: 'Delete',
          keyCode: 46,
          which: 46,
          bubbles: true,
          cancelable: true,
        }));
        lockEdit();
      } else {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      return;
    }

    if (isBKey) {
      if (opts.bClickCreate && !isIn2DBoxMode()) {
        if (!e.repeat) {
          if (bArmed && !isKeyBDown) {
            bArmed = false;
          } else {
            bArmed = true;
            bUsedWhileHeld = false;
            ensureMainHookLoaded();
          }
        }
        isKeyBDown = true;
        syncBCreateState();
      }
      return;
    }

    if ((bArmed || isKeyBDown) && e.code === 'Escape') {
      cancelBCreate();
    }

    if (editUnlocked && (e.code === 'Escape' || e.code === 'KeyK' || e.code === 'Tab')) {
      lockEdit();
    }

    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;

    if (e.code === 'KeyP') {
      if (!opts.smartFocus) return;
      const wasOn = D.readAdoFollowSetting();
      if (wasOn === true) {
        const snap = snapshotCurrentCameraState();
        void preserveOnManualFollowOff(snap);
      } else if (wasOn === false) {
        releaseHold();
      }
      return;
    }

    if (e.code === 'KeyX' || /^F[1-4]$/.test(e.code)) {
      if (heldLabels) releaseHold();
    }
  }, true);

  window.addEventListener('keyup', (e) => {
    const isBKey = e.code === 'KeyB' || e.key === 'b' || e.key === 'B';
    if (isBKey) {
      if (suppressNextBKeyUp) {
        suppressNextBKeyUp = false;
        isKeyBDown = false;
        syncBCreateState();
        return;
      }
      isKeyBDown = false;
      if (bUsedWhileHeld) {
        bArmed = false;
        bUsedWhileHeld = false;
      }
      syncBCreateState();
    }

    if (e.target && e.target.closest && e.target.closest('aside [role="slider"]')) {
      setTimeout(captureZSliderFromSettings, 40);
    }
  }, true);

  window.addEventListener('blur', () => {
    isKeyBDown = false;
    activeLidarLeftPress = null;
    suppressNextBKeyUp = false;
    syncBCreateState();
  });

  document.addEventListener('pointerdown', (e) => {
    if (isDispatchingCancel) return;
    const target = e.target;
    if (!target || e.button !== 0) return;

    // Auto-unlock Edit after creating a cuboid via B + Left Click or Shift + Left Click
    const isBCreateAttempt = Boolean(
      opts.bClickCreate
      && (isKeyBDown || bArmed || document.documentElement.dataset.cvcBCreating === String(e.pointerId))
      && !isIn2DBoxMode()
    );
    if (isLidar3DCanvas(target) && !e.ctrlKey && !e.altKey && !e.metaKey && (isBCreateAttempt || e.shiftKey)) {
      if (isBCreateAttempt && isKeyBDown) bUsedWhileHeld = true;
      pendingCreateUnlockPointerId = e.pointerId;
      return;
    }

    // Double-Click to Move / Resize guard & unlocked Left-Press tracking
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;

    if (isLidar3DCanvas(target)) {
      if (editUnlocked) {
        activeLidarLeftPress = { pointerId: e.pointerId, canvas: target };
        pendingEmptyUnlockCheck = { pointerId: e.pointerId, canvas: target, x: e.clientX, y: e.clientY };
        return;
      }

      if (!opts.doubleClickEdit) return;

      if (isSameSpotSecondClick('lidar', e.clientX, e.clientY)) {
        unlockEdit();
        activeLidarLeftPress = { pointerId: e.pointerId, canvas: target };
        return;
      }

      lastHitClick = { x: e.clientX, y: e.clientY, t: Date.now(), surface: 'lidar' };
      pendingLidarGuard = {
        pointerId: e.pointerId,
        canvas: target,
        downX: e.clientX,
        downY: e.clientY,
        state: 'checking',
        isProbing: false,
      };
      return;
    }

    if (!opts.doubleClickEdit) return;

    if (isCamera2DBboxRect(target)) {
      if (editUnlocked) return;

      if (isSameSpotSecondClick('cam2d', e.clientX, e.clientY)) {
        unlockEdit();
        suppressNextCamDblClickUntil = Date.now() + 280;
        return;
      }

      lastHitClick = { x: e.clientX, y: e.clientY, t: Date.now(), surface: 'cam2d' };
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }

    if (isCrossSectionCanvas(target)) {
      if (editUnlocked) return;

      if (isSameSpotSecondClick('section', e.clientX, e.clientY)) {
        unlockEdit();
        return;
      }

      lastHitClick = { x: e.clientX, y: e.clientY, t: Date.now(), surface: 'section' };
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, true);

  window.addEventListener('pointermove', (e) => {
    if (!pendingLidarGuard || e.pointerId !== pendingLidarGuard.pointerId) return;
    if (pendingLidarGuard.state === 'panning') return;
    if (pendingLidarGuard.state === 'blocked') {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    if (pendingLidarGuard.state === 'checking') {
      const dist = Math.hypot(e.clientX - pendingLidarGuard.downX, e.clientY - pendingLidarGuard.downY);
      if (dist < 4.5) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      pendingLidarGuard.isProbing = true;
    }
  }, true);

  window.addEventListener('pointermove', (e) => {
    if (!pendingLidarGuard || e.pointerId !== pendingLidarGuard.pointerId || !pendingLidarGuard.isProbing) return;
    pendingLidarGuard.isProbing = false;

    const curNow = String((pendingLidarGuard.canvas.style && pendingLidarGuard.canvas.style.cursor) || '').trim();
    if (curNow === 'grabbing') {
      pendingLidarGuard.state = 'panning';
      lastHitClick = null;
      return;
    }

    // Hit an annotation body or handle (`activeOp`): cancel drag synchronously before paint
    pendingLidarGuard.state = 'blocked';
    isDispatchingCancel = true;
    try {
      pendingLidarGuard.canvas.dispatchEvent(new PointerEvent('pointercancel', {
        bubbles: true,
        cancelable: false,
        pointerId: e.pointerId,
        pointerType: e.pointerType || 'mouse',
        isPrimary: e.isPrimary !== false,
      }));
    } finally {
      isDispatchingCancel = false;
    }
  }, false);

  function handlePointerFinish(e) {
    if (isDispatchingCancel) return;

    if (activeLidarLeftPress && e.pointerId === activeLidarLeftPress.pointerId) {
      activeLidarLeftPress = null;
    }

    if (e.target && e.target.closest && e.target.closest('aside [role="slider"]')) {
      setTimeout(captureZSliderFromSettings, 40);
    }

    if (pendingCreateUnlockPointerId !== null && e.pointerId === pendingCreateUnlockPointerId) {
      pendingCreateUnlockPointerId = null;
      if (e.type === 'pointerup' && opts.doubleClickEdit) {
        queueMicrotask(() => {
          if (opts.doubleClickEdit) unlockEdit();
        });
      }
    }

    if (pendingEmptyUnlockCheck && e.pointerId === pendingEmptyUnlockCheck.pointerId) {
      const { x, y } = pendingEmptyUnlockCheck;
      pendingEmptyUnlockCheck = null;
      if (e.type === 'pointerup' && Math.hypot(e.clientX - x, e.clientY - y) <= 5) {
        setTimeout(() => {
          if (!editUnlocked) return;
          const anySelected = Array.from(document.querySelectorAll('aside ul li button')).some(
            (b) => b.isConnected && String(b.className || '').includes('ring-amber-300')
          );
          if (!anySelected) lockEdit();
        }, 50);
      }
    }

    if (pendingLidarGuard && e.pointerId === pendingLidarGuard.pointerId) {
      const g = pendingLidarGuard;
      pendingLidarGuard = null;
      if (g.state === 'blocked' && e.type === 'pointerup') {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    }

    if (bArmed && !isKeyBDown && (document.documentElement.dataset.cvcBCreating === String(e.pointerId) || isLidar3DCanvas(e.target))) {
      queueMicrotask(() => {
        if (!isKeyBDown) {
          bArmed = false;
          syncBCreateState();
        }
      });
    }
  }

  window.addEventListener('pointerup', handlePointerFinish, true);
  window.addEventListener('pointercancel', handlePointerFinish, true);

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!target || !target.closest) return;

    const asideBtn = target.closest('aside button');
    if (asideBtn) {
      const lbl = D.normLow(asideBtn.textContent);
      if ((lbl === 'on' || lbl === 'off') && findFollowRowFromButton(asideBtn)) {
        if (lbl === 'off') {
          if (opts.smartFocus && D.readAdoFollowSetting() === true) {
            const snap = snapshotCurrentCameraState();
            void preserveOnManualFollowOff(snap);
          }
        } else if (lbl === 'on') {
          releaseHold();
        }
        return;
      }
      if ((lbl === 'on' || lbl === 'off') && findAsideRowByHints(asideBtn, ZFILTER_ROW_HINTS)) {
        if (lbl === 'off') {
          savedZ.enabled = false;
          persistSavedZ();
          syncSavedZFilterToMain(true);
        } else if (lbl === 'on' && opts.savedZFilter) {
          if (savedZ.minZ !== null && savedZ.maxZ !== null && savedZ.minZ < savedZ.maxZ) {
            savedZ.enabled = true;
            persistSavedZ();
            setTimeout(() => syncSavedZFilterToMain(true), 60);
          } else {
            setTimeout(captureZSliderFromSettings, 120);
          }
        }
        return;
      }
    }

    if (editUnlocked && target.closest('aside ul li button')) {
      lockEdit();
    }

    if (heldLabels) {
      const strip = findCameraStrip();
      const chipBtn = target.closest('button.rounded-full');
      if (strip && chipBtn && strip.contains(chipBtn)) {
        releaseHold();
      }
    }
  }, true);

  document.addEventListener('dblclick', (e) => {
    if (Date.now() < suppressNextCamDblClickUntil) {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    if (!heldLabels) return;
    const target = e.target;
    const strip = findCameraStrip();
    if (strip && target && strip.contains(target)) {
      releaseHold();
    }
  }, true);

  window.addEventListener('resize', () => {
    if (heldLabels) applyHiddenMask();
    repositionBottomLeftPills();
  });

  function findSizeUnifyAside() {
    for (const as of document.querySelectorAll('aside')) {
      const cls = String(as.className || '');
      if (cls.includes('w-[520px]') && cls.includes('border-l')) {
        return as;
      }
    }
    return null;
  }

  function findSizeUnifyActionBar(aside) {
    if (!aside) return null;
    const bars = aside.querySelectorAll('div.border-b');
    for (const bar of bars) {
      if (bar.querySelector('header')) continue;
      const btns = bar.querySelectorAll('button');
      if (btns.length >= 2 && !bar.querySelector('section')) {
        return bar;
      }
    }
    return null;
  }

  function formatFrameListBrief(nums) {
    if (!Array.isArray(nums) || nums.length === 0) return '';
    const labels = nums.slice(0, 12).map((n) => `Fr ${n}`);
    return nums.length > 12 ? `${labels.join(', ')} (+${nums.length - 12})` : labels.join(', ');
  }

  function triggerUnifyUndoWithConfirm() {
    if (!unifyUndoState || unifyUndoState.restoring || !unifyUndoState.top) return;
    const top = unifyUndoState.top;
    const idLabel = top.trackingId != null ? `#${top.trackingId}` : 'target ID';
    const lines = [
      `Undo last Size Unify (M) Apply for ${idLabel}?`,
      '',
    ];
    if (Array.isArray(top.unifyFrames) && top.unifyFrames.length > 0) {
      lines.push(`• Restore sizes on ${top.unifyFrames.length} frame(s): ${formatFrameListBrief(top.unifyFrames)}`);
    }
    if (Array.isArray(top.retagFrames) && top.retagFrames.length > 0) {
      const movedLabel = top.newTrackingId != null ? ` (from new ID #${top.newTrackingId} back to ${idLabel})` : '';
      lines.push(`• Revert ID split on ${top.retagFrames.length} frame(s)${movedLabel}: ${formatFrameListBrief(top.retagFrames)}`);
    }
    if (top.missingBeforeCount > 0) {
      lines.push('');
      lines.push(`Warning: ${top.missingBeforeCount} frame(s) lacked a pre-apply snapshot and will be skipped.`);
    }
    lines.push('');
    lines.push('This will overwrite the affected annotation files on Bridge with their exact pre-apply JSONs.');
    if (!window.confirm(lines.join('\n'))) return;
    window.dispatchEvent(new CustomEvent('cvc-unify-undo-run'));
  }

  function showUnifyUndoToast(message, isError = false) {
    ensureStyles();
    if (!unifyUndoToastEl || !unifyUndoToastEl.isConnected) {
      unifyUndoToastEl = document.getElementById('cvc-unify-undo-toast');
      if (!unifyUndoToastEl) {
        unifyUndoToastEl = document.createElement('div');
        unifyUndoToastEl.id = 'cvc-unify-undo-toast';
        document.body.appendChild(unifyUndoToastEl);
      }
    }
    unifyUndoToastEl.textContent = String(message || '');
    unifyUndoToastEl.classList.toggle('is-error', Boolean(isError));
    unifyUndoToastEl.setAttribute('data-visible', 'true');
    if (unifyUndoToastTimer) clearTimeout(unifyUndoToastTimer);
    unifyUndoToastTimer = window.setTimeout(() => {
      if (unifyUndoToastEl && unifyUndoToastEl.isConnected) {
        unifyUndoToastEl.removeAttribute('data-visible');
      }
    }, 4500);
  }

  function ensureUnifyUndoPill() {
    ensureStyles();
    if (unifyUndoPillEl && unifyUndoPillEl.isConnected) return unifyUndoPillEl;
    unifyUndoPillEl = document.getElementById('cvc-unify-undo-pill');
    if (unifyUndoPillEl) return unifyUndoPillEl;

    unifyUndoPillEl = document.createElement('div');
    unifyUndoPillEl.id = 'cvc-unify-undo-pill';

    const actBtn = document.createElement('button');
    actBtn.id = 'cvc-unify-undo-pill-btn';
    actBtn.type = 'button';
    actBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      triggerUnifyUndoWithConfirm();
    });

    const closeBtn = document.createElement('button');
    closeBtn.id = 'cvc-unify-undo-pill-close';
    closeBtn.type = 'button';
    closeBtn.title = 'Hide floating Undo pill (still available inside M panel)';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (unifyUndoState && unifyUndoState.top) {
        dismissedUndoId = unifyUndoState.top.id || '';
      }
      renderUnifyUndoUI();
    });

    unifyUndoPillEl.appendChild(actBtn);
    unifyUndoPillEl.appendChild(closeBtn);
    document.body.appendChild(unifyUndoPillEl);
    return unifyUndoPillEl;
  }

  function disconnectUnifyPanelObserver() {
    if (unifyPanelObserver) {
      unifyPanelObserver.disconnect();
      unifyPanelObserver = null;
    }
    unifyObservedAside = null;
    if (unifyRenderRaf) {
      cancelAnimationFrame(unifyRenderRaf);
      unifyRenderRaf = 0;
    }
  }

  function scheduleRenderUnifyUndoUI() {
    if (unifyRenderRaf) return;
    unifyRenderRaf = requestAnimationFrame(() => {
      unifyRenderRaf = 0;
      renderUnifyUndoUI();
    });
  }

  function isSelfUnifyUndoMutation(mutations) {
    if (!Array.isArray(mutations) || mutations.length === 0) return false;
    for (const m of mutations) {
      const tgt = m && m.target;
      const tgtEl = tgt && tgt.nodeType === 1 ? tgt : (tgt && tgt.parentElement);
      if (tgtEl && tgtEl.id === 'cvc-unify-undo-btn') continue;
      if (tgtEl && tgtEl.closest && tgtEl.closest('#cvc-unify-undo-btn')) continue;
      const changed = [
        ...(m.addedNodes ? Array.from(m.addedNodes) : []),
        ...(m.removedNodes ? Array.from(m.removedNodes) : []),
      ];
      if (
        changed.length > 0 &&
        changed.every((n) => n && (n.id === 'cvc-unify-undo-btn' || (n.parentElement && n.parentElement.id === 'cvc-unify-undo-btn')))
      ) {
        continue;
      }
      return false;
    }
    return true;
  }

  function renderUnifyUndoUI() {
    if (isRenderingUnifyUndo) return;
    isRenderingUnifyUndo = true;
    try {
      const top = unifyUndoState && unifyUndoState.top ? unifyUndoState.top : null;
      const active = Boolean(opts.sizeUnifyUndo && top);
      const aside = findSizeUnifyAside();
      const existingPanelBtn = document.getElementById('cvc-unify-undo-btn');

      if (!active) {
        disconnectUnifyPanelObserver();
        if (existingPanelBtn && existingPanelBtn.parentNode) {
          existingPanelBtn.parentNode.removeChild(existingPanelBtn);
        }
        if (unifyUndoPillEl && unifyUndoPillEl.isConnected) {
          unifyUndoPillEl.removeAttribute('data-visible');
        }
        return;
      }

      const idPart = top.trackingId != null ? `#${top.trackingId}` : 'ID';
      const prog = Array.isArray(unifyUndoState.progress) ? unifyUndoState.progress : null;
      const busyText = unifyUndoState.restoring
        ? `Undoing ${prog ? `${prog[0]}/${prog[1]}` : '...'}...`
        : `↩ Undo Apply (${idPart} · ${top.totalFrames} fr)`;

      if (aside) {
        if (unifyObservedAside !== aside) {
          if (unifyPanelObserver) unifyPanelObserver.disconnect();
          unifyObservedAside = aside;
          unifyPanelObserver = new MutationObserver((mutations) => {
            if (isRenderingUnifyUndo || isSelfUnifyUndoMutation(mutations)) return;
            scheduleRenderUnifyUndoUI();
          });
          unifyPanelObserver.observe(aside, { childList: true, subtree: true });
        }
        const bar = findSizeUnifyActionBar(aside);
        if (bar) {
          ensureStyles();
          let btn = bar.querySelector('#cvc-unify-undo-btn');
          if (!btn) {
            btn = document.createElement('button');
            btn.id = 'cvc-unify-undo-btn';
            btn.type = 'button';
            btn.title = 'Restore exact pre-Apply annotation JSONs (sizes and original IDs)';
            btn.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              triggerUnifyUndoWithConfirm();
            });
            bar.appendChild(btn);
          }
          const hasRightCounter = Array.from(bar.children).some(
            (ch) => ch !== btn && String(ch.className || '').includes('ml-auto')
          );
          const nextMarginLeft = hasRightCounter ? '6px' : 'auto';
          const nextDisabled = Boolean(unifyUndoState.restoring);
          if (btn.style.marginLeft !== nextMarginLeft) btn.style.marginLeft = nextMarginLeft;
          if (btn.disabled !== nextDisabled) btn.disabled = nextDisabled;
          if (btn.textContent !== busyText) btn.textContent = busyText;
        }
        if (unifyUndoPillEl && unifyUndoPillEl.isConnected && unifyUndoPillEl.hasAttribute('data-visible')) {
          unifyUndoPillEl.removeAttribute('data-visible');
        }
        return;
      }

      disconnectUnifyPanelObserver();

      const collapsedTab = Array.from(document.querySelectorAll('button')).find((b) => {
        const cls = String(b.className || '');
        return cls.includes('w-9') && cls.includes('border-l');
      });

      if (dismissedUndoId && top.id === dismissedUndoId && !collapsedTab) {
        if (unifyUndoPillEl && unifyUndoPillEl.isConnected && unifyUndoPillEl.hasAttribute('data-visible')) {
          unifyUndoPillEl.removeAttribute('data-visible');
        }
        return;
      }

      const pill = ensureUnifyUndoPill();
      const actBtn = pill.querySelector('#cvc-unify-undo-pill-btn');
      if (actBtn) {
        const pillDisabled = Boolean(unifyUndoState.restoring);
        const pillText = unifyUndoState.restoring ? busyText : `↩ Undo M (${idPart} · ${top.totalFrames} fr)`;
        const pillTitle = 'Undo last Size Unify (M) Apply — restores sizes and reverted IDs across all affected frames';
        if (actBtn.disabled !== pillDisabled) actBtn.disabled = pillDisabled;
        if (actBtn.textContent !== pillText) actBtn.textContent = pillText;
        if (actBtn.title !== pillTitle) actBtn.title = pillTitle;
      }
      if (pill.getAttribute('data-visible') !== 'true') {
        pill.setAttribute('data-visible', 'true');
      }
    } finally {
      isRenderingUnifyUndo = false;
    }
  }

  window.addEventListener('cvc-unify-undo-state', (ev) => {
    if (ev && ev.detail && typeof ev.detail === 'object') {
      const prevTopId = unifyUndoState && unifyUndoState.top ? unifyUndoState.top.id : '';
      unifyUndoState = ev.detail;
      const nextTopId = unifyUndoState && unifyUndoState.top ? unifyUndoState.top.id : '';
      if (nextTopId && nextTopId !== prevTopId) {
        dismissedUndoId = '';
      }
      renderUnifyUndoUI();
    }
  });

  window.addEventListener('cvc-unify-undo-result', (ev) => {
    const d = (ev && ev.detail) || {};
    if (d.error) {
      showUnifyUndoToast(d.error, true);
      return;
    }
    if (d.ok) {
      const idStr = d.trackingId != null ? `#${d.trackingId}` : '';
      const extra = d.skippedNoSnapshot > 0 ? ` (${d.skippedNoSnapshot} skipped)` : '';
      showUnifyUndoToast(`Restored ${d.restoredCount} frame(s) for ${idStr}${extra}.`);
    } else {
      const failList = Array.isArray(d.failedFrames) ? d.failedFrames.slice(0, 4).join(', ') : '';
      showUnifyUndoToast(
        `Undo partial: ${d.restoredCount || 0} restored, ${(d.failedFrames || []).length} failed (${failList}).`,
        true
      );
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.action) return false;
    if (msg.action === 'better_update_options') {
      opts = normalizeOpts(msg.options);
      syncMainHookFlags();
      syncSavedZFilterToMain(true);
      if (!opts.smartFocus) {
        releaseHold();
      }
      if (!opts.bClickCreate) {
        cancelBCreate();
      }
      if (!opts.doubleClickEdit) {
        lockEdit();
      }
      renderUnifyUndoUI();
      sendResponse({ ok: true });
      return false;
    }
    if (msg.action === 'zfilter_update') {
      savedZ = normalizeSavedZ(msg.savedZ);
      syncSavedZFilterToMain(true);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  function isLidarOrSectionCanvas(el) {
    return isLidar3DCanvas(el) || isCrossSectionCanvas(el);
  }

  function hasSelectedObjectNow() {
    return document.documentElement.dataset.cvcHasSelection === '1'
      || Boolean(document.querySelector('aside input[inputmode="numeric"]'));
  }

  function triggerPreviewShortcutM() {
    window.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'm',
      code: 'KeyM',
      keyCode: 77,
      which: 77,
      bubbles: true,
      cancelable: true,
    }));
  }

  window.addEventListener('pointerdown', (e) => {
    if (!opts.dblRightClickPreview || e.button !== 2 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) {
      if (e.button !== 2) activeRightPress = null;
      return;
    }
    if (!isLidarOrSectionCanvas(e.target) || isIn2DBoxMode()) {
      activeRightPress = null;
      return;
    }
    activeRightPress = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      time: Date.now(),
    };
  }, true);

  window.addEventListener('pointerup', (e) => {
    if (!activeRightPress || e.button !== 2 || e.pointerId !== activeRightPress.pointerId) return;
    const press = activeRightPress;
    activeRightPress = null;

    if (!opts.dblRightClickPreview || isIn2DBoxMode() || !isLidarOrSectionCanvas(e.target)) {
      lastRightClick = null;
      return;
    }
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > RCLICK_MAX_DRAG_PX) {
      lastRightClick = null;
      return;
    }
    if (!hasSelectedObjectNow()) {
      lastRightClick = null;
      return;
    }

    const now = Date.now();
    if (
      lastRightClick
      && (now - lastRightClick.time) <= RDBLCLICK_MAX_MS
      && Math.hypot(e.clientX - lastRightClick.x, e.clientY - lastRightClick.y) <= RDBLCLICK_MAX_DIST_PX
    ) {
      lastRightClick = null;
      suppressNextContextMenuUntil = now + 500;
      triggerPreviewShortcutM();
    } else {
      lastRightClick = { x: e.clientX, y: e.clientY, time: now };
    }
  }, true);

  window.addEventListener('pointercancel', (e) => {
    if (activeRightPress && e.pointerId === activeRightPress.pointerId) {
      activeRightPress = null;
    }
  }, true);

  window.addEventListener('contextmenu', (e) => {
    if (!isLidarOrSectionCanvas(e.target)) return;
    const now = Date.now();
    if (now <= suppressNextContextMenuUntil || (opts.dblRightClickPreview && !isIn2DBoxMode() && hasSelectedObjectNow())) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_KEY]) {
      opts = normalizeOpts(changes[STORAGE_KEY].newValue);
      syncMainHookFlags();
      syncSavedZFilterToMain(true);
      if (!opts.smartFocus) {
        releaseHold();
      }
      if (!opts.bClickCreate) {
        cancelBCreate();
      }
      if (!opts.doubleClickEdit) {
        lockEdit();
      }
      renderUnifyUndoUI();
    }
    if (changes[ZFILTER_STORAGE_KEY]) {
      savedZ = normalizeSavedZ(changes[ZFILTER_STORAGE_KEY].newValue);
      syncSavedZFilterToMain(true);
    }
  });

  ensureMainHookLoaded();
  chrome.storage.local.get([STORAGE_KEY, ZFILTER_STORAGE_KEY, UNIFY_UNDO_MIGRATION_KEY], (data) => {
    opts = normalizeOpts(data && data[STORAGE_KEY]);
    if (!data || !data[UNIFY_UNDO_MIGRATION_KEY]) {
      opts.sizeUnifyUndo = false;
      chrome.storage.local.set({
        [STORAGE_KEY]: { ...opts },
        [UNIFY_UNDO_MIGRATION_KEY]: true,
      });
    }
    savedZ = normalizeSavedZ(data && data[ZFILTER_STORAGE_KEY]);
    syncMainHookFlags();
    syncSavedZFilterToMain(true);
    ensureMainHookLoaded();
    if (!opts.smartFocus) {
      releaseHold();
    }
    if (!opts.bClickCreate) {
      cancelBCreate();
    }
    if (!opts.doubleClickEdit) {
      lockEdit();
    }
    renderUnifyUndoUI();
    window.dispatchEvent(new CustomEvent('cvc-unify-undo-request-state'));
  });

  setInterval(() => {
    if (opts.sizeUnifyUndo && unifyUndoState && unifyUndoState.top) {
      renderUnifyUndoUI();
    }
  }, 700);

  window.__CVC_ADO_BETTER__ = {
    isSmartFocusEnabled: () => Boolean(opts.smartFocus),
    releaseHold,
    lockEdit,
    getOptions: () => ({ ...opts }),
    debugSnapshot: () => ({
      opts: { ...opts },
      savedZ: { ...savedZ },
      follow: D.readAdoFollowSetting(),
      editUnlocked,
      heldLabels: heldLabels ? Array.from(heldLabels) : null,
      tiles: findLoadedCameraTiles().map((t) => ({ label: t.label, transform: t.transform })),
    }),
  };
})();
