(() => {
  'use strict';

  if (window.__CVC_ADO_BETTER__) return;

  const D = window.__CVC_ADO_DOM__;
  if (!D) return;

  const STORAGE_KEY = 'cvc_better_opts';
  const ZFILTER_STORAGE_KEY = 'cvc_saved_zfilter';
  const UNIFY_UNDO_MIGRATION_KEY = 'cvc_unify_undo_default_off_v26';
  const MAIN_HOOK_VER = (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '1.0.33';
  const {
    isIn2DBoxMode,
    normalizeSavedZ,
    isCrossSectionCanvas,
    isLidar3DCanvas,
    readCameraTileLabel,
    findCameraStrip,
  } = D;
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
    sizeWheelAdjust: true,
    marqueeSelect: true,
    compactToast: true,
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
  let heldFrameText = '';
  let preservedZoomActive = false;
  let preservedZoomFrameKey = '';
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
  let lastHitClick = null;
  let lastEditOnClick = null;
  let pendingLidarGuard = null;
  let pendingCreateUnlockPointerId = null;
  let activeLidarLeftPress = null;
  let suppressNextBKeyUp = false;
  let suppressNextCamDblClickUntil = 0;
  let isDispatchingCancel = false;
  let editPillEl = null;
  let editWatchTimer = null;

  // Review BBox B+Drag draw & Editor Move/Resize overlay state
  let hoveredSurface = '';
  let activeReviewDraw = null;
  let activeReviewEdit = null;
  let latestReviewState = {
    available: false,
    isReviewer: false,
    frameNo: null,
    visible: true,
    armedType: null,
    armedSubclass: null,
    armedText: '',
    selectedId: null,
    errorTypes: [],
    boxes: [],
  };

  // Saved Height Filter pill
  let zPillEl = null;

  // Smart Focus manual interaction timestamp
  let lastUserCameraInteractAt = 0;

  // LiDAR Marquee / Box Select state
  let marqueeArmed = false;
  let activeMarqueeDrag = null;
  let marqueeBoxEl = null;
  let marqueePillEl = null;
  let marqueeSelectedCount = 0;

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

  function syncMainHookFlags() {
    document.documentElement.dataset.cvcSmartFocus = opts.smartFocus ? '1' : '0';
    document.documentElement.dataset.cvcBClickCreate = opts.bClickCreate ? '1' : '0';
    document.documentElement.dataset.cvcSmartFrameSelect = opts.smartFrameSelect ? '1' : '0';
    document.documentElement.dataset.cvcKeepFocusOnSave = opts.keepFocusOnSave ? '1' : '0';
    document.documentElement.dataset.cvcSmartMinId = opts.smartMinId ? '1' : '0';
    document.documentElement.dataset.cvcSizeUnifyUndo = opts.sizeUnifyUndo ? '1' : '0';
    document.documentElement.dataset.cvcSizeWheelAdjust = opts.sizeWheelAdjust ? '1' : '0';
    document.documentElement.dataset.cvcMarqueeSelect = opts.marqueeSelect ? '1' : '0';
    document.documentElement.dataset.cvcCompactToast = opts.compactToast ? '1' : '0';
    ensureStyles();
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
      sizeWheelAdjust: o.sizeWheelAdjust !== false,
      marqueeSelect: o.marqueeSelect !== false,
      compactToast: o.compactToast !== false,
    };
  }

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
        padding: 3px 5px 3px 9px;
        border-radius: 999px;
        border: 1px solid rgba(251, 191, 36, 0.58);
        background: rgba(15, 23, 42, 0.94);
        backdrop-filter: blur(6px);
        color: #fde68a;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11px;
        font-weight: 600;
        cursor: default;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.45);
        user-select: none;
      }
      #cvc-edit-pill[data-visible="true"] {
        display: inline-flex;
      }
      .cvc-edit-pill-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: #fbbf24;
        box-shadow: 0 0 6px rgba(251, 191, 36, 0.9);
        flex-shrink: 0;
      }
      .cvc-edit-pill-close {
        width: 17px;
        height: 17px;
        padding: 0;
        border-radius: 999px;
        border: 1px solid rgba(251, 191, 36, 0.35);
        background: rgba(30, 41, 59, 0.9);
        color: #fde68a;
        font-size: 12px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: border-color 0.12s ease, background-color 0.12s ease, color 0.12s ease;
      }
      .cvc-edit-pill-close:hover {
        border-color: #fb7185;
        background: rgba(190, 18, 60, 0.42);
        color: #fff1f2;
      }
      main svg[role="img"][aria-label] rect[style*="crosshair"] {
        pointer-events: none !important;
      }
      html[data-cvc-rev-b-ready="1"] main svg[role="img"][aria-label] {
        cursor: crosshair !important;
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
      #cvc-marquee-box {
        position: fixed;
        display: none;
        pointer-events: none;
        z-index: 46;
        border: 1.5px dashed #38bdf8;
        background: rgba(56, 189, 248, 0.14);
        border-radius: 3px;
        box-shadow: 0 0 0 1px rgba(2, 6, 23, 0.45);
      }
      #cvc-marquee-pill {
        position: fixed;
        z-index: 44;
        display: none;
        align-items: center;
        gap: 4px;
        padding: 3px 6px;
        border-radius: 999px;
        border: 1px solid rgba(51, 65, 85, 0.9);
        background: rgba(15, 23, 42, 0.88);
        backdrop-filter: blur(6px);
        color: #cbd5e1;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11px;
        font-weight: 600;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.45);
        user-select: none;
      }
      #cvc-marquee-pill[data-visible="true"] {
        display: inline-flex;
      }
      #cvc-marquee-pill.is-armed {
        border-color: rgba(56, 189, 248, 0.8);
        background: rgba(12, 74, 110, 0.92);
        color: #e0f2fe;
      }
      #cvc-marquee-pill.is-multi {
        border-color: rgba(52, 211, 153, 0.7);
        background: rgba(6, 78, 59, 0.9);
        color: #d1fae5;
      }
      #cvc-marquee-pill-btn {
        border: none;
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
        padding: 1px 4px;
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      #cvc-marquee-pill-btn:hover {
        color: #ffffff;
      }
      #cvc-marquee-pill-clear {
        display: none;
        border: none;
        background: rgba(51, 65, 85, 0.65);
        color: #e2e8f0;
        width: 16px;
        height: 16px;
        border-radius: 999px;
        font-size: 11px;
        line-height: 1;
        cursor: pointer;
        align-items: center;
        justify-content: center;
        padding: 0;
      }
      #cvc-marquee-pill.is-multi #cvc-marquee-pill-clear {
        display: inline-flex;
      }
      #cvc-marquee-pill-clear:hover {
        background: rgba(244, 63, 94, 0.75);
        color: #fff;
      }
      html[data-cvc-compact-toast="1"] [data-sonner-toaster][data-y-position="top"][data-x-position="center"] [data-sonner-toast] {
        padding: 6px 12px !important;
        min-height: 30px !important;
        max-height: 38px !important;
        align-items: center !important;
        gap: 6px !important;
        width: min(560px, calc(100vw - 32px)) !important;
        pointer-events: auto !important;
        overflow: hidden !important;
      }
      html[data-cvc-compact-toast="1"] [data-sonner-toaster][data-y-position="top"][data-x-position="center"] [data-sonner-toast] [data-icon] {
        align-self: center !important;
        flex-shrink: 0 !important;
      }
      html[data-cvc-compact-toast="1"] [data-sonner-toaster][data-y-position="top"][data-x-position="center"] [data-sonner-toast] [data-content] {
        flex: 1 1 auto !important;
        min-width: 0 !important;
        max-height: 22px !important;
        overflow-y: auto !important;
        overflow-x: hidden !important;
        overscroll-behavior: contain !important;
        gap: 2px !important;
        padding-right: 4px !important;
        touch-action: pan-y !important;
        scrollbar-width: thin !important;
        scrollbar-color: rgba(148, 163, 184, 0.55) transparent !important;
      }
      html[data-cvc-compact-toast="1"] [data-sonner-toaster][data-y-position="top"][data-x-position="center"] [data-sonner-toast] [data-content]::-webkit-scrollbar {
        width: 4px;
      }
      html[data-cvc-compact-toast="1"] [data-sonner-toaster][data-y-position="top"][data-x-position="center"] [data-sonner-toast] [data-content]::-webkit-scrollbar-thumb {
        background: rgba(148, 163, 184, 0.55);
        border-radius: 999px;
      }
      html[data-cvc-compact-toast="1"] [data-sonner-toaster][data-y-position="top"][data-x-position="center"] [data-sonner-toast] [data-title] {
        font-size: 12px !important;
        line-height: 1.35 !important;
        white-space: pre-wrap !important;
        word-break: break-word !important;
      }
      html[data-cvc-compact-toast="1"] [data-sonner-toaster][data-y-position="top"][data-x-position="center"] [data-sonner-toast] [data-description] {
        font-size: 11.5px !important;
        line-height: 1.35 !important;
        white-space: pre-wrap !important;
        word-break: break-word !important;
      }
    `;
    (document.head || document.documentElement).appendChild(styleEl);
  }

  syncMainHookFlags();

  function ensureMarqueeBox() {
    ensureStyles();
    if (marqueeBoxEl && marqueeBoxEl.isConnected) return marqueeBoxEl;
    marqueeBoxEl = document.getElementById('cvc-marquee-box');
    if (marqueeBoxEl) return marqueeBoxEl;
    marqueeBoxEl = document.createElement('div');
    marqueeBoxEl.id = 'cvc-marquee-box';
    document.body.appendChild(marqueeBoxEl);
    return marqueeBoxEl;
  }

  function updateMarqueeBox(x1, y1, x2, y2) {
    const box = ensureMarqueeBox();
    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const width = Math.max(0, Math.abs(x2 - x1));
    const height = Math.max(0, Math.abs(y2 - y1));
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;
    box.style.width = `${Math.round(width)}px`;
    box.style.height = `${Math.round(height)}px`;
    box.style.display = 'block';
  }

  function hideMarqueeBox() {
    if (marqueeBoxEl && marqueeBoxEl.isConnected) {
      marqueeBoxEl.style.display = 'none';
    }
  }

  function ensureMarqueePill() {
    ensureStyles();
    if (marqueePillEl && marqueePillEl.isConnected) return marqueePillEl;
    marqueePillEl = document.getElementById('cvc-marquee-pill');
    if (marqueePillEl) return marqueePillEl;

    marqueePillEl = document.createElement('div');
    marqueePillEl.id = 'cvc-marquee-pill';

    const btn = document.createElement('button');
    btn.id = 'cvc-marquee-pill-btn';
    btn.type = 'button';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!opts.marqueeSelect || isIn2DBoxMode()) return;
      marqueeArmed = !marqueeArmed;
      if (marqueeArmed && (isKeyBDown || bArmed)) {
        cancelBCreate();
      }
      repositionMarqueePill();
    });

    const clr = document.createElement('button');
    clr.id = 'cvc-marquee-pill-clear';
    clr.type = 'button';
    clr.title = 'Clear multi-selection';
    clr.textContent = '×';
    clr.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ensureMainHookLoaded();
      window.dispatchEvent(new CustomEvent('cvc-lidar-clear-selection'));
      marqueeSelectedCount = 0;
      repositionMarqueePill();
    });

    marqueePillEl.appendChild(btn);
    marqueePillEl.appendChild(clr);
    document.body.appendChild(marqueePillEl);
    return marqueePillEl;
  }

  function findActiveLidarCanvas() {
    const canvases = document.querySelectorAll('main canvas');
    for (const c of canvases) {
      if (isLidar3DCanvas(c)) return c;
    }
    return null;
  }

  function repositionMarqueePill() {
    const canvas = opts.marqueeSelect && !isIn2DBoxMode() ? findActiveLidarCanvas() : null;
    if (!canvas) {
      if (marqueePillEl && marqueePillEl.isConnected) {
        marqueePillEl.removeAttribute('data-visible');
      }
      return;
    }
    const r = canvas.getBoundingClientRect();
    if (r.width <= 120 || r.height <= 120) {
      if (marqueePillEl && marqueePillEl.isConnected) {
        marqueePillEl.removeAttribute('data-visible');
      }
      return;
    }

    const dsCount = Number(document.documentElement.dataset.cvcSelectedCount || '0');
    const selCount = Number.isFinite(dsCount) && dsCount > 0 ? dsCount : marqueeSelectedCount;
    const pill = ensureMarqueePill();
    const btn = pill.querySelector('#cvc-marquee-pill-btn');

    pill.classList.toggle('is-armed', marqueeArmed);
    pill.classList.toggle('is-multi', !marqueeArmed && selCount > 1);
    if (btn) {
      if (marqueeArmed) {
        btn.textContent = '▭ Drag box on PCD · Esc';
        btn.title = 'Drag on 3D LiDAR to select multiple cuboids (Shift keeps existing, Esc cancels)';
      } else if (selCount > 1) {
        btn.textContent = `▭ ${selCount} selected · Drag to move`;
        btn.title = 'Drag any selected cuboid on PCD to move all together · Click to box-select again';
      } else {
        btn.textContent = '▭ Box';
        btn.title = 'Box-select cuboids on 3D LiDAR (or hold Alt + Left Drag)';
      }
    }

    pill.style.top = `${Math.max(8, Math.round(r.top + 10))}px`;
    pill.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right + 10))}px`;
    pill.setAttribute('data-visible', 'true');
  }

  function cancelMarqueeDrag() {
    activeMarqueeDrag = null;
    marqueeArmed = false;
    hideMarqueeBox();
    repositionMarqueePill();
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
    editPillEl = document.createElement('div');
    editPillEl.id = 'cvc-edit-pill';
    editPillEl.setAttribute('role', 'status');
    editPillEl.title = 'Editor mode ON (Cuboid / 2D BBox / Review). Click × or double-click canvas to turn OFF.';

    const dot = document.createElement('span');
    dot.className = 'cvc-edit-pill-dot';
    const lbl = document.createElement('span');
    lbl.className = 'cvc-edit-pill-lbl';
    lbl.textContent = 'Edit Cuboid/BBox/Review: ON';
    const closeBtn = document.createElement('button');
    closeBtn.id = 'cvc-edit-pill-close';
    closeBtn.type = 'button';
    closeBtn.className = 'cvc-edit-pill-close';
    closeBtn.title = 'Turn off Editor mode';
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      lockEdit();
    });

    editPillEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    editPillEl.addEventListener('click', (e) => e.stopPropagation());
    editPillEl.appendChild(dot);
    editPillEl.appendChild(lbl);
    editPillEl.appendChild(closeBtn);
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

  function getArmedReviewDrawSpec() {
    const rev = latestReviewState;
    if (!rev || !rev.isReviewer || !rev.visible || rev.frameNo == null || !rev.armedType) return null;
    const list = Array.isArray(rev.errorTypes) ? rev.errorTypes : [];
    const et = list.find((item) => item && item.name === rev.armedType) || {
      name: rev.armedType,
      color: '#38bdf8',
      detail: rev.armedType === 'other' ? 'text' : (rev.armedType === 'subclass error' ? 'subclass' : null),
    };
    const detailKind = et.detail || null;
    if (detailKind === 'subclass' && !rev.armedSubclass) return null;
    const detail = detailKind === 'subclass'
      ? String(rev.armedSubclass)
      : (detailKind === 'text' ? (String(rev.armedText || '').trim().slice(0, 100) || null) : null);
    return {
      frameNo: rev.frameNo,
      errorType: et.name,
      color: et.color || '#38bdf8',
      detailKind,
      detail,
    };
  }

  function isBCreateActiveNow() {
    return Boolean(opts.bClickCreate && (isKeyBDown || bArmed) && (!isIn2DBoxMode() || Boolean(getArmedReviewDrawSpec())));
  }

  function updateBPillText() {
    if (!bPillEl || !bPillEl.isConnected) return;
    const spec = getArmedReviewDrawSpec();
    if (spec && (hoveredSurface === 'camera' || isIn2DBoxMode())) {
      bPillEl.textContent = `B + Drag · Review: ${spec.errorType} (Esc)`;
      bPillEl.title = 'Drag on camera image to create review bbox — click here or press Esc to cancel';
    } else if (spec) {
      bPillEl.textContent = 'B + Click LiDAR / B + Drag Camera (Esc)';
      bPillEl.title = 'Click 3D LiDAR for cuboid, or drag on camera for review bbox — press Esc to cancel';
    } else {
      bPillEl.textContent = 'B Create · Click LiDAR (Esc)';
      bPillEl.title = 'Click 3D LiDAR to place a cuboid — click here or press Esc to cancel';
    }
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
    const canLidar = Boolean(opts.bClickCreate && (isKeyBDown || bArmed) && !isIn2DBoxMode());
    const canReview = Boolean(opts.bClickCreate && (isKeyBDown || bArmed) && Boolean(getArmedReviewDrawSpec()));
    document.documentElement.dataset.cvcBActive = canLidar ? '1' : '0';
    document.documentElement.dataset.cvcRevBReady = canReview ? '1' : '0';
    repositionBottomLeftPills();
    updateBPillText();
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

  function detectEditSurface(target) {
    if (!target || !target.closest) return '';
    if (target.closest('[data-cvc-rev-editor="1"]')) return 'rev-edit';
    if (isCamera2DBboxRect(target) || target.closest('main svg[role="img"][aria-label]')) return 'cam2d';
    if (isLidar3DCanvas(target)) return 'lidar';
    if (isCrossSectionCanvas(target)) return 'section';
    return '';
  }

  function parseSvgImageSize(svg) {
    if (!svg) return null;
    const vb = String(svg.getAttribute('viewBox') || '').trim();
    if (!vb) return null;
    const parts = vb.split(/[\s,]+/).map(Number);
    if (parts.length >= 4 && parts[2] > 0 && parts[3] > 0) {
      return { imgW: parts[2], imgH: parts[3] };
    }
    return null;
  }

  function clientToSvgImageCoords(svg, clientX, clientY, imgW, imgH) {
    if (!svg || typeof svg.getScreenCTM !== 'function') return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint ? svg.createSVGPoint() : null;
    let ix = 0;
    let iy = 0;
    if (pt) {
      pt.x = clientX;
      pt.y = clientY;
      const mapped = pt.matrixTransform(ctm.inverse());
      ix = mapped.x;
      iy = mapped.y;
    } else {
      const m = ctm.inverse();
      ix = m.a * clientX + m.c * clientY + m.e;
      iy = m.b * clientX + m.d * clientY + m.f;
    }
    if (!Number.isFinite(ix) || !Number.isFinite(iy)) return null;
    return [
      Math.max(0, Math.min(imgW, ix)),
      Math.max(0, Math.min(imgH, iy)),
    ];
  }

  function getCameraTileSvgInfo(target) {
    if (!target || !target.closest) return null;
    const svg = target.closest('main svg[role="img"][aria-label]');
    if (!svg) return null;
    const sz = parseSvgImageSize(svg);
    if (!sz) return null;
    const tileEl = svg.closest('div.touch-none.overflow-hidden') || svg.parentElement;
    const lbl = tileEl ? readCameraTileLabel(tileEl) : '';
    const cameraName = lbl ? lbl.toLowerCase() : '';
    if (!cameraName) return null;
    return { svg, cameraName, imgW: sz.imgW, imgH: sz.imgH };
  }

  function clearAllReviewEditOverlays() {
    document.querySelectorAll('main svg[role="img"][aria-label] [data-cvc-rev-editor="1"]').forEach((el) => el.remove());
  }

  function renderReviewEditOverlays() {
    if (!editUnlocked || !latestReviewState || !latestReviewState.isReviewer || !latestReviewState.visible || latestReviewState.frameNo == null) {
      if (!activeReviewEdit) clearAllReviewEditOverlays();
      return;
    }
    const boxes = Array.isArray(latestReviewState.boxes) ? latestReviewState.boxes : [];
    const selectedId = latestReviewState.selectedId != null ? String(latestReviewState.selectedId) : '';
    const tiles = findLoadedCameraTiles();
    const seenSvgs = new Set();

    for (const tile of tiles) {
      const svg = tile.containerEl ? tile.containerEl.querySelector('svg[role="img"][aria-label]') : null;
      if (!svg) continue;
      seenSvgs.add(svg);
      if (activeReviewEdit && activeReviewEdit.svg === svg) continue;

      const camBoxes = boxes.filter((b) => b && String(b.cameraName || '').toLowerCase() === String(tile.label || '').toLowerCase() && Array.isArray(b.bbox) && b.bbox.length >= 4);
      const oldGroup = svg.querySelector('[data-cvc-rev-editor="1"]');
      if (oldGroup) oldGroup.remove();
      if (camBoxes.length === 0) continue;

      const sz = parseSvgImageSize(svg) || { imgW: Number(tile.imgW) || 1920, imgH: Number(tile.imgH) || 1080 };
      const zoomScale = (tile.transform && tile.transform.scale > 0) ? tile.transform.scale : 1;
      const hs = Math.max(8, Math.min(28, (Math.max(sz.imgW, sz.imgH) / 105) / zoomScale));

      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('data-cvc-rev-editor', '1');
      g.setAttribute('data-cvc-injected', '1');
      g.style.pointerEvents = 'none';

      for (const box of camBoxes) {
        const x1 = Number(box.bbox[0]);
        const y1 = Number(box.bbox[1]);
        const x2 = Number(box.bbox[2]);
        const y2 = Number(box.bbox[3]);
        const w = Math.max(0, x2 - x1);
        const h = Math.max(0, y2 - y1);
        const boxIdStr = String(box.id);

        const mvRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        mvRect.setAttribute('x', String(x1));
        mvRect.setAttribute('y', String(y1));
        mvRect.setAttribute('width', String(w));
        mvRect.setAttribute('height', String(h));
        mvRect.setAttribute('fill', 'transparent');
        mvRect.setAttribute('data-cvc-rev-editor', '1');
        mvRect.setAttribute('data-cvc-injected', '1');
        mvRect.setAttribute('data-cvc-rev-id', boxIdStr);
        mvRect.setAttribute('data-cvc-rev-op', 'move');
        mvRect.setAttribute('data-cvc-rev-cam', String(box.cameraName || '').toLowerCase());
        mvRect.style.pointerEvents = 'all';
        mvRect.style.cursor = 'move';
        g.appendChild(mvRect);

        if (selectedId && boxIdStr === selectedId) {
          const corners = [
            [x1, y1, 0, 'nwse-resize'],
            [x2, y1, 1, 'nesw-resize'],
            [x1, y2, 2, 'nesw-resize'],
            [x2, y2, 3, 'nwse-resize'],
          ];
          for (const [cx, cy, idx, cur] of corners) {
            const hRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            hRect.setAttribute('x', String(cx - hs / 2));
            hRect.setAttribute('y', String(cy - hs / 2));
            hRect.setAttribute('width', String(hs));
            hRect.setAttribute('height', String(hs));
            hRect.setAttribute('rx', String(hs * 0.16));
            hRect.setAttribute('fill', '#f8fafc');
            hRect.setAttribute('stroke', '#fbbf24');
            hRect.setAttribute('stroke-width', '1.8');
            hRect.setAttribute('vector-effect', 'non-scaling-stroke');
            hRect.setAttribute('data-cvc-rev-editor', '1');
            hRect.setAttribute('data-cvc-injected', '1');
            hRect.setAttribute('data-cvc-rev-id', boxIdStr);
            hRect.setAttribute('data-cvc-rev-op', 'resize');
            hRect.setAttribute('data-cvc-rev-corner', String(idx));
            hRect.setAttribute('data-cvc-rev-cam', String(box.cameraName || '').toLowerCase());
            hRect.style.pointerEvents = 'all';
            hRect.style.cursor = cur;
            g.appendChild(hRect);
          }
        }
      }
      svg.appendChild(g);
    }

    document.querySelectorAll('main svg[role="img"][aria-label] > [data-cvc-rev-editor="1"]').forEach((g) => {
      if (!seenSvgs.has(g.parentElement)) g.remove();
    });
  }

  function unlockEdit() {
    const st = D.readAdoState();
    editUnlocked = true;
    editUnlockSeq = st.sequenceName || '';
    lastHitClick = null;
    lastEditOnClick = null;
    pendingLidarGuard = null;
    repositionBottomLeftPills();
    renderReviewEditOverlays();
    if (editWatchTimer) clearInterval(editWatchTimer);
    editWatchTimer = setInterval(() => {
      if (document.hidden) return;
      if (!editUnlocked) {
        clearInterval(editWatchTimer);
        editWatchTimer = null;
        return;
      }
      const now = D.readAdoState();
      if (editUnlockSeq && now.sequenceName && now.sequenceName !== editUnlockSeq) {
        lockEdit();
      }
    }, 1000);
  }

  function lockEdit() {
    editUnlocked = false;
    editUnlockSeq = '';
    lastHitClick = null;
    lastEditOnClick = null;
    pendingLidarGuard = null;
    activeLidarLeftPress = null;
    if (activeReviewEdit) {
      if (activeReviewEdit.previewRect) activeReviewEdit.previewRect.remove();
      activeReviewEdit = null;
    }
    if (editWatchTimer) {
      clearInterval(editWatchTimer);
      editWatchTimer = null;
    }
    clearAllReviewEditOverlays();
    repositionBottomLeftPills();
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
        panX: t.transform.x,
        panY: t.transform.y,
        width: box.width,
        height: box.height,
        imgW: t.imgW,
        imgH: t.imgH,
      });
    }

    const stNow = D.readAdoState();
    return {
      visibleLabels,
      zoomedViews,
      seqName: stNow.sequenceName || '',
      frameText: stNow.frameText || '',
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
      if (document.hidden) return;
      if (!heldLabels && !preservedZoomActive) {
        stopStripObserver();
        return;
      }
      handleFrameOrSequenceChange();
    }, 1000);
  }

  function currentFrameKey() {
    const st = D.readAdoState();
    return `${st.sequenceName || ''}::${st.frameText || ''}`;
  }

  function handleFrameOrSequenceChange() {
    if (!heldLabels && !preservedZoomActive) return;
    const st = D.readAdoState();
    const seqChanged = Boolean(heldSeqName && st.sequenceName && st.sequenceName !== heldSeqName);
    const frameChanged = Boolean(heldFrameText && st.frameText && st.frameText !== heldFrameText);
    if (heldLabels && (seqChanged || frameChanged)) {
      releaseHold();
      if (D.readAdoFollowSetting() !== true) {
        ensureMainHookLoaded();
        window.dispatchEvent(new CustomEvent('cvc-sf-reset-camera-zoom'));
      }
      return;
    }
    if (preservedZoomActive && preservedZoomFrameKey && currentFrameKey() !== preservedZoomFrameKey) {
      preservedZoomActive = false;
      preservedZoomFrameKey = '';
      if (D.readAdoFollowSetting() !== true) {
        ensureMainHookLoaded();
        window.dispatchEvent(new CustomEvent('cvc-sf-reset-camera-zoom'));
      }
    }
  }

  function releaseHold() {
    holdToken++;
    stopStripObserver();
    heldLabels = null;
    heldSeqName = '';
    heldFrameText = '';
    preservedZoomActive = false;
    preservedZoomFrameKey = '';

    const hiddenEls = document.querySelectorAll('[data-cvc-sf-hidden="1"]');
    const hadHidden = hiddenEls.length > 0;
    hiddenEls.forEach((el) => el.removeAttribute('data-cvc-sf-hidden'));
    hidePill();

    if (hadHidden && !D.isJumpLocked()) {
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

  function restoreCameraZoomViaMain(entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
      return Promise.resolve({ appliedCount: 0, fallbackLabels: [] });
    }
    ensureMainHookLoaded();
    const reqId = `sf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('cvc-sf-restore-camera-zoom-done', onDone);
        resolve(res);
      };
      const onDone = (ev) => {
        const d = (ev && ev.detail) || {};
        if (d.reqId !== reqId) return;
        finish({
          appliedCount: Number(d.appliedCount) || 0,
          fallbackLabels: Array.isArray(d.fallbackLabels) ? d.fallbackLabels : [],
        });
      };
      const timer = setTimeout(() => {
        finish({ appliedCount: 0, fallbackLabels: entries.map((e) => e.label) });
      }, 260);
      window.addEventListener('cvc-sf-restore-camera-zoom-done', onDone);
      window.dispatchEvent(new CustomEvent('cvc-sf-restore-camera-zoom', {
        detail: { reqId, entries },
      }));
    });
  }

  async function preserveOnManualFollowOff(snapshot) {
    if (!opts.smartFocus || !snapshot) return;
    if (snapshot.visibleLabels.size === 0 && snapshot.zoomedViews.length === 0) return;

    const myToken = ++holdToken;
    const startedAt = Date.now();
    heldLabels = snapshot.visibleLabels.size > 0 ? new Set(snapshot.visibleLabels) : null;
    heldSeqName = snapshot.seqName || '';
    heldFrameText = snapshot.frameText || D.readAdoState().frameText || '';
    preservedZoomActive = false;
    preservedZoomFrameKey = '';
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

    // 3. Wait 2 animation frames for layout + ResizeObserver to settle, then restore exact React zoom state via MAIN hook
    if (snapshot.zoomedViews.length > 0) {
      const savedLabels = snapshot.zoomedViews.map((v) => v.label);
      const resetDeadline = Date.now() + 300;
      while (Date.now() < resetDeadline) {
        if (myToken !== holdToken || D.readAdoFollowSetting() === true) return;
        const live = findLoadedCameraTiles();
        const allReset = savedLabels.every((lbl) => {
          const t = live.find((item) => item.label === lbl);
          return Boolean(t && t.transform && t.transform.scale <= 1.01);
        });
        if (allReset) break;
        await D.sleep(20);
      }

      await nextFrame();
      await nextFrame();
      if (myToken !== holdToken || D.readAdoFollowSetting() === true) return;
      if (heldLabels) applyHiddenMask();

      const mainRes = await restoreCameraZoomViaMain(snapshot.zoomedViews);
      if (myToken !== holdToken || D.readAdoFollowSetting() === true) return;

      if (mainRes.fallbackLabels && mainRes.fallbackLabels.length > 0) {
        const fbSet = new Set(mainRes.fallbackLabels);
        for (const snap of snapshot.zoomedViews) {
          if (fbSet.has(snap.label)) applyCameraZoomSnapshot(snap);
        }
      }

      // Single delayed verification only if a late React commit reset any tile back to 1x
      await D.sleep(120);
      if (myToken === holdToken && D.readAdoFollowSetting() !== true && lastUserCameraInteractAt < startedAt) {
        if (heldLabels) applyHiddenMask();
        const liveNow = findLoadedCameraTiles();
        const resetEntries = snapshot.zoomedViews.filter((snap) => {
          const t = liveNow.find((item) => item.label === snap.label);
          return Boolean(t && (!t.transform || t.transform.scale <= 1.005));
        });
        if (resetEntries.length > 0) {
          const retryRes = await restoreCameraZoomViaMain(resetEntries);
          if (retryRes.fallbackLabels && retryRes.fallbackLabels.length > 0) {
            const fbSet2 = new Set(retryRes.fallbackLabels);
            for (const snap of resetEntries) {
              if (fbSet2.has(snap.label)) applyCameraZoomSnapshot(snap);
            }
          }
        }
      }
      if (myToken === holdToken && D.readAdoFollowSetting() !== true) {
        preservedZoomActive = true;
        preservedZoomFrameKey = currentFrameKey();
      }
    }

    // 4. If all cameras were already visible (nothing hidden), release strip lock while keeping restored zoom
    if (myToken === holdToken && heldLabels && maskInfo.hiddenCount === 0) {
      const finalMask = applyHiddenMask();
      if (finalMask.hiddenCount === 0) {
        stopStripObserver();
        heldLabels = null;
        heldSeqName = '';
        heldFrameText = '';
        hidePill();
      }
    }
  }

  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;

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
      } else {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      return;
    }

    if (isBKey) {
      if (opts.bClickCreate && (!isIn2DBoxMode() || Boolean(getArmedReviewDrawSpec()))) {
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

    if (activeMarqueeDrag && e.code === 'Escape') {
      cancelMarqueeDrag();
    } else if (marqueeArmed && e.code === 'Escape') {
      marqueeArmed = false;
      repositionMarqueePill();
    }

    if ((bArmed || isKeyBDown || activeReviewDraw) && e.code === 'Escape') {
      if (activeReviewDraw) {
        if (activeReviewDraw.previewRect) activeReviewDraw.previewRect.remove();
        activeReviewDraw = null;
      }
      cancelBCreate();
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
    if (activeReviewDraw) {
      if (activeReviewDraw.previewRect) activeReviewDraw.previewRect.remove();
      activeReviewDraw = null;
    }
    if (activeReviewEdit) {
      if (activeReviewEdit.previewRect) activeReviewEdit.previewRect.remove();
      activeReviewEdit = null;
    }
    syncBCreateState();
    if (activeMarqueeDrag || marqueeArmed) {
      cancelMarqueeDrag();
    }
  });

  document.addEventListener('pointerdown', (e) => {
    if (isDispatchingCancel) return;
    const target = e.target;
    if (!target) return;

    if (e.isTrusted) {
      const strip = findCameraStrip();
      if (strip && strip.contains(target)) {
        lastUserCameraInteractAt = Date.now();
      }
    }

    if (e.button !== 0) return;

    // Disable native Shift+Drag review drawing on camera crosshair rect
    if (
      e.shiftKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      target.closest &&
      target.closest('main svg[role="img"][aria-label]') &&
      String((target.style && target.style.cursor) || '').trim() === 'crosshair'
    ) {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }

    // Box / Marquee select on 3D LiDAR (Armed pill OR Alt + Left Drag)
    const isMarqueeTrigger = Boolean(
      opts.marqueeSelect &&
      !isIn2DBoxMode() &&
      isLidar3DCanvas(target) &&
      !e.ctrlKey &&
      !e.metaKey &&
      (marqueeArmed || e.altKey)
    );
    if (isMarqueeTrigger) {
      e.stopImmediatePropagation();
      e.preventDefault();
      if (bArmed || isKeyBDown) cancelBCreate();
      activeMarqueeDrag = {
        pointerId: e.pointerId,
        canvas: target,
        startX: e.clientX,
        startY: e.clientY,
        curX: e.clientX,
        curY: e.clientY,
        additive: e.shiftKey,
        fromArmed: marqueeArmed,
      };
      updateMarqueeBox(e.clientX, e.clientY, e.clientX, e.clientY);
      return;
    }

    // B/b + Left Drag on Camera to create Review BBox
    const revSpec = getArmedReviewDrawSpec();
    if (
      opts.bClickCreate &&
      (isKeyBDown || bArmed) &&
      revSpec &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey
    ) {
      const camInfo = getCameraTileSvgInfo(target);
      if (camInfo) {
        const startPt = clientToSvgImageCoords(camInfo.svg, e.clientX, e.clientY, camInfo.imgW, camInfo.imgH);
        if (startPt) {
          e.stopImmediatePropagation();
          e.preventDefault();
          if (isKeyBDown) bUsedWhileHeld = true;
          const previewRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          previewRect.setAttribute('class', 'cvc-rev-draw-preview');
          previewRect.setAttribute('data-cvc-injected', '1');
          previewRect.setAttribute('x', String(startPt[0]));
          previewRect.setAttribute('y', String(startPt[1]));
          previewRect.setAttribute('width', '0');
          previewRect.setAttribute('height', '0');
          previewRect.setAttribute('fill', `${revSpec.color}26`);
          previewRect.setAttribute('stroke', revSpec.color);
          previewRect.setAttribute('stroke-width', '2');
          previewRect.setAttribute('stroke-dasharray', '8 5');
          previewRect.setAttribute('vector-effect', 'non-scaling-stroke');
          previewRect.style.pointerEvents = 'none';
          camInfo.svg.appendChild(previewRect);
          activeReviewDraw = {
            pointerId: e.pointerId,
            svg: camInfo.svg,
            cameraName: camInfo.cameraName,
            imgW: camInfo.imgW,
            imgH: camInfo.imgH,
            spec: revSpec,
            start: startPt,
            cur: startPt,
            previewRect,
          };
          return;
        }
      }
    }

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

    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;

    // Double left-click while Editor is ON toggles it OFF (only if first click had no drag)
    if (editUnlocked) {
      const surf = detectEditSurface(target);
      if (surf) {
        if (
          lastEditOnClick &&
          lastEditOnClick.surface === surf &&
          !lastEditOnClick.moved &&
          (Date.now() - lastEditOnClick.t) <= DBLCLICK_MAX_MS &&
          Math.hypot(e.clientX - lastEditOnClick.x, e.clientY - lastEditOnClick.y) <= DBLCLICK_MAX_DIST_PX
        ) {
          lockEdit();
          suppressNextCamDblClickUntil = Date.now() + 280;
          e.stopImmediatePropagation();
          e.preventDefault();
          return;
        }
        lastEditOnClick = { x: e.clientX, y: e.clientY, t: Date.now(), surface: surf, moved: false };
      }

      // Move / 4-corner Resize Review BBox while Editor is ON
      const revEditTarget = target.closest ? target.closest('[data-cvc-rev-op]') : null;
      if (revEditTarget && latestReviewState && latestReviewState.isReviewer && latestReviewState.frameNo != null) {
        const boxId = revEditTarget.getAttribute('data-cvc-rev-id') || '';
        const op = revEditTarget.getAttribute('data-cvc-rev-op') || 'move';
        const corner = Number(revEditTarget.getAttribute('data-cvc-rev-corner'));
        const boxObj = (latestReviewState.boxes || []).find((b) => b && String(b.id) === String(boxId));
        const camInfo = getCameraTileSvgInfo(revEditTarget);
        if (boxObj && Array.isArray(boxObj.bbox) && camInfo) {
          const startPt = clientToSvgImageCoords(camInfo.svg, e.clientX, e.clientY, camInfo.imgW, camInfo.imgH);
          if (startPt) {
            e.stopImmediatePropagation();
            e.preventDefault();
            ensureMainHookLoaded();
            window.dispatchEvent(new CustomEvent('cvc-review-select', { detail: { id: boxObj.id } }));
            const origin = boxObj.bbox.slice(0, 4).map(Number);
            const previewRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            previewRect.setAttribute('data-cvc-injected', '1');
            previewRect.setAttribute('x', String(origin[0]));
            previewRect.setAttribute('y', String(origin[1]));
            previewRect.setAttribute('width', String(Math.max(0, origin[2] - origin[0])));
            previewRect.setAttribute('height', String(Math.max(0, origin[3] - origin[1])));
            previewRect.setAttribute('fill', 'rgba(251, 191, 36, 0.16)');
            previewRect.setAttribute('stroke', '#fbbf24');
            previewRect.setAttribute('stroke-width', '2');
            previewRect.setAttribute('stroke-dasharray', '6 4');
            previewRect.setAttribute('vector-effect', 'non-scaling-stroke');
            previewRect.style.pointerEvents = 'none';
            camInfo.svg.appendChild(previewRect);
            activeReviewEdit = {
              pointerId: e.pointerId,
              svg: camInfo.svg,
              imgW: camInfo.imgW,
              imgH: camInfo.imgH,
              frameNo: latestReviewState.frameNo,
              boxId: boxObj.id,
              op,
              corner,
              start: startPt,
              origin,
              curBbox: origin.slice(),
              startClientX: e.clientX,
              startClientY: e.clientY,
              lastEmitAt: 0,
              moved: false,
              previewRect,
            };
            return;
          }
        }
      }

      if (isLidar3DCanvas(target)) {
        activeLidarLeftPress = { pointerId: e.pointerId, canvas: target };
      }
      return;
    }

    // Editor is OFF: allow single-click select (tô vàng) everywhere, block drag/resize, double-click turns ON
    if (isLidar3DCanvas(target)) {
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
      if (isSameSpotSecondClick('cam2d', e.clientX, e.clientY)) {
        unlockEdit();
        suppressNextCamDblClickUntil = Date.now() + 280;
        return;
      }

      lastHitClick = { x: e.clientX, y: e.clientY, t: Date.now(), surface: 'cam2d' };
      ensureMainHookLoaded();
      window.dispatchEvent(new CustomEvent('cvc-select-camera-2d-bbox', {
        detail: { clientX: e.clientX, clientY: e.clientY },
      }));
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }

    if (target.closest && target.closest('main svg[role="img"][aria-label]')) {
      if (isSameSpotSecondClick('cam2d', e.clientX, e.clientY)) {
        unlockEdit();
        suppressNextCamDblClickUntil = Date.now() + 280;
        return;
      }
      lastHitClick = { x: e.clientX, y: e.clientY, t: Date.now(), surface: 'cam2d' };
      return;
    }

    if (isCrossSectionCanvas(target)) {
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
    // Track hovered surface for dynamic B-pill text
    const nextHover = e.target && e.target.closest && e.target.closest('main svg[role="img"][aria-label]')
      ? 'camera'
      : (isLidar3DCanvas(e.target) ? 'lidar' : '');
    if (nextHover && nextHover !== hoveredSurface) {
      hoveredSurface = nextHover;
      if (isBCreateActiveNow()) updateBPillText();
    }

    if (lastEditOnClick && !lastEditOnClick.moved) {
      if (Math.hypot(e.clientX - lastEditOnClick.x, e.clientY - lastEditOnClick.y) > 4) {
        lastEditOnClick.moved = true;
      }
    }

    if (activeReviewDraw && e.pointerId === activeReviewDraw.pointerId) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const pt = clientToSvgImageCoords(activeReviewDraw.svg, e.clientX, e.clientY, activeReviewDraw.imgW, activeReviewDraw.imgH);
      if (pt) {
        activeReviewDraw.cur = pt;
        const x1 = Math.min(activeReviewDraw.start[0], pt[0]);
        const y1 = Math.min(activeReviewDraw.start[1], pt[1]);
        const x2 = Math.max(activeReviewDraw.start[0], pt[0]);
        const y2 = Math.max(activeReviewDraw.start[1], pt[1]);
        activeReviewDraw.previewRect.setAttribute('x', String(x1));
        activeReviewDraw.previewRect.setAttribute('y', String(y1));
        activeReviewDraw.previewRect.setAttribute('width', String(Math.max(0, x2 - x1)));
        activeReviewDraw.previewRect.setAttribute('height', String(Math.max(0, y2 - y1)));
      }
      return;
    }

    if (activeReviewEdit && e.pointerId === activeReviewEdit.pointerId) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const ed = activeReviewEdit;
      if (Math.hypot(e.clientX - ed.startClientX, e.clientY - ed.startClientY) > 4) {
        ed.moved = true;
        if (lastEditOnClick) lastEditOnClick.moved = true;
      }
      const pt = clientToSvgImageCoords(ed.svg, e.clientX, e.clientY, ed.imgW, ed.imgH);
      if (pt) {
        const [ox1, oy1, ox2, oy2] = ed.origin;
        let nx1 = ox1;
        let ny1 = oy1;
        let nx2 = ox2;
        let ny2 = oy2;
        if (ed.op === 'move') {
          const bw = ox2 - ox1;
          const bh = oy2 - oy1;
          const dx = pt[0] - ed.start[0];
          const dy = pt[1] - ed.start[1];
          nx1 = Math.max(0, Math.min(ed.imgW - bw, ox1 + dx));
          ny1 = Math.max(0, Math.min(ed.imgH - bh, oy1 + dy));
          nx2 = nx1 + bw;
          ny2 = ny1 + bh;
        } else {
          const minSz = 6;
          if (ed.corner === 0) {
            nx1 = Math.max(0, Math.min(ox2 - minSz, pt[0]));
            ny1 = Math.max(0, Math.min(oy2 - minSz, pt[1]));
          } else if (ed.corner === 1) {
            nx2 = Math.min(ed.imgW, Math.max(ox1 + minSz, pt[0]));
            ny1 = Math.max(0, Math.min(oy2 - minSz, pt[1]));
          } else if (ed.corner === 2) {
            nx1 = Math.max(0, Math.min(ox2 - minSz, pt[0]));
            ny2 = Math.min(ed.imgH, Math.max(oy1 + minSz, pt[1]));
          } else {
            nx2 = Math.min(ed.imgW, Math.max(ox1 + minSz, pt[0]));
            ny2 = Math.min(ed.imgH, Math.max(oy1 + minSz, pt[1]));
          }
        }
        ed.curBbox = [nx1, ny1, nx2, ny2];
        ed.previewRect.setAttribute('x', String(nx1));
        ed.previewRect.setAttribute('y', String(ny1));
        ed.previewRect.setAttribute('width', String(Math.max(0, nx2 - nx1)));
        ed.previewRect.setAttribute('height', String(Math.max(0, ny2 - ny1)));
        const nowTs = Date.now();
        if (ed.moved && nowTs - ed.lastEmitAt >= 45) {
          ed.lastEmitAt = nowTs;
          window.dispatchEvent(new CustomEvent('cvc-review-update-box', {
            detail: { frameNo: ed.frameNo, id: ed.boxId, bbox: ed.curBbox.slice() },
          }));
        }
      }
      return;
    }

    if (activeMarqueeDrag && e.pointerId === activeMarqueeDrag.pointerId) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const cr = activeMarqueeDrag.canvas.getBoundingClientRect();
      activeMarqueeDrag.curX = Math.max(cr.left, Math.min(cr.right, e.clientX));
      activeMarqueeDrag.curY = Math.max(cr.top, Math.min(cr.bottom, e.clientY));
      updateMarqueeBox(activeMarqueeDrag.startX, activeMarqueeDrag.startY, activeMarqueeDrag.curX, activeMarqueeDrag.curY);
      return;
    }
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

    if (activeReviewDraw && e.pointerId === activeReviewDraw.pointerId) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const draw = activeReviewDraw;
      activeReviewDraw = null;
      if (draw.previewRect) draw.previewRect.remove();
      const x1 = Math.min(draw.start[0], draw.cur[0]);
      const y1 = Math.min(draw.start[1], draw.cur[1]);
      const x2 = Math.max(draw.start[0], draw.cur[0]);
      const y2 = Math.max(draw.start[1], draw.cur[1]);
      if (e.type === 'pointerup' && (x2 - x1) >= 4 && (y2 - y1) >= 4) {
        ensureMainHookLoaded();
        window.dispatchEvent(new CustomEvent('cvc-review-add-box', {
          detail: {
            frameNo: draw.spec.frameNo,
            cameraName: draw.cameraName,
            errorType: draw.spec.errorType,
            detail: draw.spec.detail,
            bbox: [x1, y1, x2, y2],
            autoEditNote: draw.spec.detailKind === 'text',
          },
        }));
        if (opts.doubleClickEdit) unlockEdit();
      }
      if (bArmed && !isKeyBDown) {
        bArmed = false;
        syncBCreateState();
      }
      return;
    }

    if (activeReviewEdit && e.pointerId === activeReviewEdit.pointerId) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const ed = activeReviewEdit;
      activeReviewEdit = null;
      if (ed.previewRect) ed.previewRect.remove();
      if (e.type === 'pointerup' && ed.moved) {
        window.dispatchEvent(new CustomEvent('cvc-review-update-box', {
          detail: { frameNo: ed.frameNo, id: ed.boxId, bbox: ed.curBbox.slice() },
        }));
      }
      requestAnimationFrame(() => renderReviewEditOverlays());
      return;
    }

    if (activeMarqueeDrag && e.pointerId === activeMarqueeDrag.pointerId) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const drag = activeMarqueeDrag;
      activeMarqueeDrag = null;
      hideMarqueeBox();

      const dx = drag.curX - drag.startX;
      const dy = drag.curY - drag.startY;
      if (e.type === 'pointerup' && Math.hypot(dx, dy) >= 6) {
        marqueeArmed = false;
        ensureMainHookLoaded();
        window.dispatchEvent(new CustomEvent('cvc-lidar-marquee-select', {
          detail: {
            left: Math.min(drag.startX, drag.curX),
            top: Math.min(drag.startY, drag.curY),
            right: Math.max(drag.startX, drag.curX),
            bottom: Math.max(drag.startY, drag.curY),
            additive: drag.additive,
          },
        }));
      } else if (drag.fromArmed) {
        marqueeArmed = false;
      }
      repositionMarqueePill();
      return;
    }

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
      if ((lbl === 'on' || lbl === 'off') && findAsideRowByHints(asideBtn, D.FOLLOW_SELECTION_HINTS)) {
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

  window.addEventListener('wheel', (e) => {
    if (e.isTrusted) {
      const strip = findCameraStrip();
      if (strip && e.target && strip.contains(e.target)) {
        lastUserCameraInteractAt = Date.now();
      }
    }
  }, true);

  window.addEventListener('resize', () => {
    if (heldLabels) applyHiddenMask();
    repositionBottomLeftPills();
    repositionMarqueePill();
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

      const collapsedTab = document.querySelector('button.w-9.border-l');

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

  window.addEventListener('cvc-frame-switched', () => {
    window.setTimeout(handleFrameOrSequenceChange, 30);
  });

  window.addEventListener('cvc-lidar-marquee-result', (ev) => {
    const d = (ev && ev.detail) || {};
    marqueeSelectedCount = Number(d.count) || 0;
    if (marqueeSelectedCount >= 1 && opts.doubleClickEdit) {
      unlockEdit();
    }
    repositionMarqueePill();
  });

  window.addEventListener('cvc-simplify-state', (ev) => {
    if (ev && ev.detail && typeof ev.detail.selectedCount === 'number') {
      marqueeSelectedCount = ev.detail.selectedCount;
      repositionMarqueePill();
    }
    handleFrameOrSequenceChange();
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
      if (!opts.marqueeSelect) {
        cancelMarqueeDrag();
      } else {
        repositionMarqueePill();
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

  window.addEventListener('wheel', (e) => {
    if (!opts.compactToast) return;
    const toast = e.target && e.target.closest
      ? e.target.closest('[data-sonner-toaster][data-y-position="top"][data-x-position="center"] [data-sonner-toast]')
      : null;
    if (!toast) return;
    const scroller = toast.querySelector('[data-content]') || toast;
    if (scroller.scrollHeight > scroller.clientHeight + 1 && e.deltaY) {
      scroller.scrollTop += e.deltaY;
      e.preventDefault();
    }
    e.stopPropagation();
  }, { capture: true, passive: false });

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
      if (!opts.marqueeSelect) {
        cancelMarqueeDrag();
      } else {
        repositionMarqueePill();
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
    if (!opts.marqueeSelect) {
      cancelMarqueeDrag();
    } else {
      repositionMarqueePill();
    }
    renderUnifyUndoUI();
    window.dispatchEvent(new CustomEvent('cvc-unify-undo-request-state'));
  });

  let reviewFocusToken = 0;

  window.addEventListener('cvc-focus-review-bbox', (ev) => {
    const d = (ev && ev.detail) || {};
    const force = Boolean(d.force);
    if (!force && !opts.smartFocus && D.readAdoFollowSetting() !== true) return;
    const rawCam = String(d.cameraName || '').trim().toUpperCase();
    const targetLabel = (rawCam === 'FRONT' || rawCam === 'REAR' || rawCam === 'LEFT' || rawCam === 'RIGHT')
      ? rawCam
      : '';
    const bbox = d.bbox;
    if (!targetLabel || !Array.isArray(bbox) || bbox.length < 4) return;
    const x1 = Number(bbox[0]);
    const y1 = Number(bbox[1]);
    const x2 = Number(bbox[2]);
    const y2 = Number(bbox[3]);
    if (![x1, y1, x2, y2].every(Number.isFinite)) return;

    const myTok = ++reviewFocusToken;
    const stNow = D.readAdoState();
    heldLabels = new Set([targetLabel]);
    heldSeqName = stNow.sequenceName || '';
    heldFrameText = stNow.frameText || '';
    const maskRes = applyHiddenMask();
    startStripObserver();
    if (maskRes.hiddenCount > 0 && !D.isJumpLocked()) {
      window.dispatchEvent(new Event('resize'));
    }

    const runZoom = async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (myTok !== reviewFocusToken) return;
      const tile = findLoadedCameraTiles().find((t) => t.label === targetLabel);
      if (!tile) return;

      let imgW = Number(tile.imgW) || 0;
      let imgH = Number(tile.imgH) || 0;
      if ((imgW <= 0 || imgH <= 0) && tile.containerEl) {
        const svg = tile.containerEl.querySelector('svg');
        const vb = svg ? String(svg.getAttribute('viewBox') || '').trim() : '';
        if (vb) {
          const parts = vb.split(/[\s,]+/).map(Number);
          if (parts.length >= 4 && parts[2] > 0 && parts[3] > 0) {
            imgW = parts[2];
            imgH = parts[3];
          }
        }
      }
      if (imgW <= 0 || imgH <= 0) return;

      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const bw = Math.max(24, maxX - minX);
      const bh = Math.max(24, maxY - minY);
      const scale = Math.min(5.5, Math.max(1.35, Math.min(imgW / (bw * 2.4), imgH / (bh * 2.4))));

      const entry = { label: targetLabel, cx, cy, scale, imgW, imgH };
      const res = await restoreCameraZoomViaMain([entry]);
      if (myTok !== reviewFocusToken) return;
      if (res && Array.isArray(res.fallbackLabels) && res.fallbackLabels.includes(targetLabel)) {
        ensureMainHookLoaded();
        window.dispatchEvent(new CustomEvent('cvc-sf-reset-camera-zoom'));
        requestAnimationFrame(() => {
          if (myTok !== reviewFocusToken) return;
          applyCameraZoomSnapshot(entry);
        });
      }
      preservedZoomActive = true;
      preservedZoomFrameKey = currentFrameKey();
    };
    void runZoom();
  });

  window.addEventListener('cvc-simplify-state', (ev) => {
    if (ev && ev.detail && ev.detail.review && typeof ev.detail.review === 'object') {
      latestReviewState = ev.detail.review;
      syncBCreateState();
      renderReviewEditOverlays();
    }
  });

  setInterval(() => {
    if (document.hidden) return;
    if (opts.sizeUnifyUndo && unifyUndoState && unifyUndoState.top) {
      renderUnifyUndoUI();
    }
    if (editUnlocked) renderReviewEditOverlays();
    repositionMarqueePill();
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
