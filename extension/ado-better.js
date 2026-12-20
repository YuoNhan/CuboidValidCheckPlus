(() => {
  'use strict';

  if (window.__CVC_ADO_BETTER__) return;

  const D = window.__CVC_ADO_DOM__;
  if (!D) return;

  const STORAGE_KEY = 'cvc_better_opts';
  const ZFILTER_STORAGE_KEY = 'cvc_saved_zfilter';
  const UNIFY_UNDO_MIGRATION_KEY = 'cvc_unify_undo_default_off_v26';
  const MAIN_HOOK_VER = (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '1.0.43';
  const {
    isIn2DBoxMode,
    normalizeSavedZ,
    isCrossSectionCanvas,
    isLidar3DCanvas,
    readCameraTileLabel,
    findCameraStrip,
  } = D;
  const ONE_MOUSE_STEP_KEY = 'cvc_onemouse_step';
  const LOUPE_POS_KEY = 'cvc_loupe_pos';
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
    oneMouseMode: true,
    oneMouseOpacity: 0.9,
    cameraLoupe: true,
    loupeZoom: 3.0,
    loupeRadius: 110,
    pcdObjectIds: true,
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

  // B + Left Click / Drag create state (dual Hold + One-Shot Arm, decoupled from floating loupe)
  let isKeyBDown = false;
  let bArmed = false;
  let bUsedWhileHeld = false;
  let bDownAt = 0;
  let suppressNextBKeyUp = false;
  let bPillEl = null;

  // Double-click to Move / Resize & Reverse Delete & Auto-unlock state
  let editUnlocked = false;
  let editUnlockSeq = '';
  let lastHitClick = null;
  let lastEditOnClick = null;
  let pendingLidarGuard = null;
  let pendingCreateUnlockPointerId = null;
  let activeLidarLeftPress = null;
  let activeCam2DLeftPress = null;
  let isDispatching2DBoxDelete = false;
  let suppressNextCamDblClickUntil = 0;
  let isDispatchingCancel = false;
  let editPillEl = null;
  let editWatchTimer = null;

  // Review BBox & 2D BBox B+Click/Drag draw & Editor Move/Resize overlay state
  let hoveredSurface = '';
  let activeReviewDraw = null;
  let active2DBboxDraw = null;
  let activeReviewEdit = null;
  let lastPointerClient = { x: 0, y: 0, target: null };

  // One-Mouse precision cuboid controls (4 edge arrows + 2 front-corner rotate handles + slim micro-pad)
  let oneMousePadEl = null;
  let oneMouseHandlesEl = null;
  let oneMouseHandleBtns = null;
  let oneMouseStep = 0.05;
  let oneMouseYawDeg = 1;
  let oneMouseRect = null;
  let oneMouseSelectedCount = 0;
  let oneMouseHoldTimer = 0;
  let oneMouseRepeatTimer = 0;
  let oneMouseQueryRaf = 0;

  // Floating Draggable & Rim-Resizable Camera Magnifier / Loupe state
  let loupeFabEl = null;
  let loupeEl = null;
  let loupeLensEl = null;
  let loupeSvgHost = null;
  let loupeEmptyEl = null;
  let loupeBadgeEl = null;
  let loupeCloseBtn = null;
  let loupeOpen = false;
  let loupeVisible = false;
  let loupeSrcSvg = null;
  let loupeCloneDirty = true;
  let loupeRaf = 0;
  let loupeCenter = { x: null, y: null };
  let loupeInteraction = null;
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
    document.documentElement.dataset.cvcPcdObjectIds = opts.pcdObjectIds ? '1' : '0';
    ensureStyles();
    syncBCreateState();
    if (opts.pcdObjectIds) ensureMainHookLoaded();
    window.dispatchEvent(new CustomEvent('cvc-pcd-ids-refresh'));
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
      oneMouseMode: o.oneMouseMode !== false,
      oneMouseOpacity: clampOneMouseOpacity(o.oneMouseOpacity),
      cameraLoupe: o.cameraLoupe !== false,
      loupeZoom: clampLoupeZoom(o.loupeZoom),
      loupeRadius: clampLoupeRadius(o.loupeRadius),
      pcdObjectIds: o.pcdObjectIds !== false,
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
        gap: 7px;
        padding: 3px 4px 3px 10px;
        border-radius: 999px;
        border: 1px solid rgba(251, 191, 36, 0.44);
        background: rgba(15, 23, 42, 0.94);
        backdrop-filter: blur(8px);
        color: #f1f5f9;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11px;
        font-weight: 600;
        cursor: default;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.05);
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
        box-shadow: 0 0 7px rgba(251, 191, 36, 0.95);
        flex-shrink: 0;
      }
      .cvc-edit-pill-lbl {
        color: #e2e8f0;
        letter-spacing: 0.01em;
      }
      .cvc-edit-pill-on {
        color: #fcd34d;
        font-weight: 700;
      }
      .cvc-edit-pill-sep {
        width: 1px;
        height: 12px;
        background: rgba(148, 163, 184, 0.28);
        flex-shrink: 0;
      }
      .cvc-edit-pill-close {
        width: 20px;
        height: 20px;
        padding: 0;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: #94a3b8;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .cvc-edit-pill-close:hover {
        background: rgba(244, 63, 94, 0.28);
        color: #fda4af;
      }
      .cvc-edit-pill-close:active {
        background: rgba(244, 63, 94, 0.42);
      }
      main svg[role="img"][aria-label] rect[style*="crosshair"] {
        pointer-events: none !important;
      }
      html[data-cvc-rev-b-ready="1"] main svg[role="img"][aria-label] {
        cursor: crosshair !important;
      }
      /* One-Mouse Micro Pad (Z±, ±90° quick rotate, Step, ID) */
      #cvc-onemouse-pad {
        position: fixed;
        z-index: 44;
        display: none;
        flex-direction: column;
        gap: 3px;
        width: 108px;
        padding: 4px 5px;
        border-radius: 8px;
        border: 1px solid rgba(56, 189, 248, 0.44);
        background: rgba(2, 6, 23, 0.92);
        backdrop-filter: blur(6px);
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.56);
        font-family: "Segoe UI", system-ui, sans-serif;
        color: #e2e8f0;
        user-select: none;
      }
      #cvc-onemouse-pad[data-visible="true"] {
        display: flex;
      }
      .cvc-om-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 2px;
        height: 15px;
      }
      .cvc-om-tid {
        color: #fde68a;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-weight: 700;
        font-size: 9.5px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .cvc-om-deg {
        height: 15px;
        padding: 0 4px;
        border-radius: 3px;
        border: 1px solid #334155;
        background: rgba(15, 23, 42, 0.92);
        color: #fcd34d;
        font-size: 8px;
        font-weight: 700;
        line-height: 1;
        cursor: pointer;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .cvc-om-deg:hover {
        border-color: #fbbf24;
      }
      .cvc-om-zrow,
      .cvc-om-qrow {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 3px;
      }
      .cvc-om-trow {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 2px;
      }
      .cvc-om-btn {
        height: 21px;
        padding: 0 2px;
        border-radius: 4px;
        border: 1px solid rgba(51, 65, 85, 0.95);
        background: rgba(15, 23, 42, 0.92);
        color: #e2e8f0;
        font-size: 9.5px;
        font-weight: 700;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 2px;
        transition: background-color 0.08s ease, border-color 0.08s ease, color 0.08s ease;
      }
      .cvc-om-btn:hover {
        border-color: #38bdf8;
        background: rgba(14, 116, 144, 0.42);
        color: #f8fafc;
      }
      .cvc-om-btn:active {
        background: rgba(56, 189, 248, 0.45);
      }
      .cvc-om-btn.is-z {
        color: #67e8f9;
        border-color: rgba(34, 211, 238, 0.42);
      }
      .cvc-om-btn.is-q90 {
        color: #fde68a;
        border-color: rgba(251, 191, 36, 0.4);
      }
      .cvc-om-btn.is-q90:hover {
        border-color: #fbbf24;
        background: rgba(180, 83, 9, 0.38);
      }
      .cvc-om-btn.is-tilt {
        height: 20px;
        font-size: 9px;
        color: #ddd6fe;
        border-color: rgba(167, 139, 250, 0.42);
        background: rgba(76, 29, 149, 0.34);
      }
      .cvc-om-btn.is-tilt:hover {
        border-color: #c4b5fd;
        background: rgba(109, 40, 217, 0.52);
        color: #ffffff;
      }
      .cvc-om-steps {
        display: flex;
        align-items: center;
        gap: 2px;
      }
      .cvc-om-preset {
        flex: 1;
        height: 16px;
        padding: 0 1px;
        border-radius: 3px;
        border: 1px solid #1e293b;
        background: rgba(15, 23, 42, 0.85);
        color: #94a3b8;
        font-size: 7.5px;
        font-weight: 600;
        cursor: pointer;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .cvc-om-preset.is-active {
        border-color: #38bdf8;
        background: rgba(14, 116, 144, 0.35);
        color: #e0f2fe;
      }
      .cvc-om-step-inp {
        width: 30px;
        height: 16px;
        border-radius: 3px;
        border: 1px solid #334155;
        background: rgba(2, 6, 23, 0.95);
        color: #7dd3fc;
        font-size: 8px;
        font-weight: 600;
        text-align: center;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        outline: none;
        padding: 0;
      }
      .cvc-om-step-inp::-webkit-inner-spin-button,
      .cvc-om-step-inp::-webkit-outer-spin-button {
        -webkit-appearance: none;
        margin: 0;
      }
      /* Cuboid-Anchored 4 Edge Arrows + 2 Front-Corner Fine-Rotate Handles */
      #cvc-onemouse-handles {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 44;
        display: none;
      }
      #cvc-onemouse-handles[data-visible="true"] {
        display: block;
      }
      .cvc-om-handle {
        position: fixed;
        width: 22px;
        height: 22px;
        margin: -11px 0 0 -11px;
        padding: 0;
        border-radius: 999px;
        border: 1px solid rgba(56, 189, 248, 0.65);
        background: rgba(2, 6, 23, 0.88);
        color: #e0f2fe;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.55);
        cursor: pointer;
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        user-select: none;
        transition: border-color 0.08s ease, background-color 0.08s ease, color 0.08s ease;
      }
      .cvc-om-handle:hover {
        border-color: #38bdf8;
        background: rgba(14, 116, 144, 0.8);
        color: #ffffff;
      }
      .cvc-om-handle:active {
        background: rgba(56, 189, 248, 0.9);
        color: #020617;
      }
      .cvc-om-handle.is-rot {
        border-color: rgba(251, 191, 36, 0.72);
        color: #fde68a;
        background: rgba(24, 16, 6, 0.88);
      }
      .cvc-om-handle.is-rot:hover {
        border-color: #fbbf24;
        background: rgba(180, 83, 9, 0.82);
        color: #fef3c7;
      }
      /* Hide native top-right corner X delete button on Review BBoxes */
      main svg[role="img"][aria-label] g:has(> text[dominant-baseline="central"]) {
        display: none !important;
        pointer-events: none !important;
      }
      /* Floating Camera Magnifier Icon (FAB) & Draggable / Rim-Resizable Lens */
      #cvc-loupe-fab {
        position: fixed;
        z-index: 65;
        width: 36px;
        height: 36px;
        border-radius: 50%;
        border: 1.5px solid rgba(56, 189, 248, 0.8);
        background: rgba(15, 23, 42, 0.90);
        color: #7dd3fc;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.55);
        display: none;
        align-items: center;
        justify-content: center;
        cursor: grab;
        pointer-events: auto;
        touch-action: none;
        user-select: none;
        padding: 0;
        transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
      }
      #cvc-loupe-fab[data-visible="true"] {
        display: inline-flex;
      }
      #cvc-loupe-fab:hover {
        border-color: #38bdf8;
        background: rgba(14, 116, 144, 0.45);
        color: #e0f2fe;
        box-shadow: 0 8px 22px rgba(2, 132, 199, 0.35);
      }
      #cvc-loupe-fab.is-dragging {
        cursor: grabbing;
      }
      #cvc-cam-loupe {
        position: fixed;
        z-index: 65;
        pointer-events: none;
        overflow: visible;
        display: none;
      }
      #cvc-cam-loupe[data-visible="true"] {
        display: block;
      }
      #cvc-cam-loupe-lens {
        position: absolute;
        inset: 0;
        border-radius: 50%;
        border: 2px solid rgba(56, 189, 248, 0.9);
        background: rgba(2, 6, 23, 0.94);
        box-shadow: 0 0 0 1px rgba(2, 6, 23, 0.9), 0 16px 38px rgba(0, 0, 0, 0.72);
        overflow: hidden;
        pointer-events: auto;
        touch-action: none;
        user-select: none;
        cursor: grab;
      }
      #cvc-cam-loupe-lens[data-rim-hover="1"] {
        border-color: #fde047;
        box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.35), 0 16px 38px rgba(0, 0, 0, 0.72);
      }
      #cvc-cam-loupe-svg-host,
      #cvc-cam-loupe-svg-host * {
        pointer-events: none !important;
      }
      #cvc-cam-loupe-svg-host {
        position: absolute;
        inset: 0;
      }
      #cvc-cam-loupe-empty {
        position: absolute;
        inset: 0;
        display: none;
        align-items: center;
        justify-content: center;
        text-align: center;
        padding: 14px;
        color: #94a3b8;
        font: 600 11px/1.35 system-ui, sans-serif;
        pointer-events: none;
        user-select: none;
      }
      #cvc-cam-loupe-empty[data-visible="true"] {
        display: flex;
      }
      #cvc-cam-loupe-close {
        position: absolute;
        width: 22px;
        height: 22px;
        border-radius: 50%;
        border: 1.5px solid rgba(148, 163, 184, 0.72);
        background: rgba(15, 23, 42, 0.94);
        color: #e2e8f0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        pointer-events: auto;
        transform: translate(-50%, -50%);
        padding: 0;
        z-index: 2;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.65);
        transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      #cvc-cam-loupe-close:hover {
        background: rgba(220, 38, 38, 0.95);
        border-color: #fca5a5;
        color: #ffffff;
      }
      .cvc-loupe-cross-h,
      .cvc-loupe-cross-v {
        position: absolute;
        background: rgba(251, 191, 36, 0.65);
        pointer-events: none;
      }
      .cvc-loupe-cross-h {
        left: calc(50% - 10px);
        top: 50%;
        width: 20px;
        height: 1px;
      }
      .cvc-loupe-cross-v {
        top: calc(50% - 10px);
        left: 50%;
        height: 20px;
        width: 1px;
      }
      #cvc-cam-loupe-badge {
        position: absolute;
        bottom: 9px;
        left: 50%;
        transform: translateX(-50%);
        padding: 1px 7px;
        border-radius: 999px;
        border: 1px solid rgba(56, 189, 248, 0.55);
        background: rgba(2, 6, 23, 0.86);
        color: #7dd3fc;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10px;
        font-weight: 700;
        white-space: nowrap;
        pointer-events: none;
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
    lbl.textContent = 'Edit Cuboid/BBox/Review: ';
    const onSpan = document.createElement('span');
    onSpan.className = 'cvc-edit-pill-on';
    onSpan.textContent = 'ON';
    lbl.appendChild(onSpan);

    const sep = document.createElement('span');
    sep.className = 'cvc-edit-pill-sep';

    const closeBtn = document.createElement('button');
    closeBtn.id = 'cvc-edit-pill-close';
    closeBtn.type = 'button';
    closeBtn.className = 'cvc-edit-pill-close';
    closeBtn.title = 'Turn off Editor mode';
    closeBtn.setAttribute('aria-label', 'Turn off Editor mode');
    const xSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    xSvg.setAttribute('width', '12');
    xSvg.setAttribute('height', '12');
    xSvg.setAttribute('viewBox', '0 0 24 24');
    xSvg.setAttribute('fill', 'none');
    xSvg.setAttribute('stroke', 'currentColor');
    xSvg.setAttribute('stroke-width', '2.4');
    xSvg.setAttribute('stroke-linecap', 'round');
    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'M18 6 6 18');
    const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p2.setAttribute('d', 'm6 6 12 12');
    xSvg.appendChild(p1);
    xSvg.appendChild(p2);
    closeBtn.appendChild(xSvg);

    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      lockEdit();
    });

    editPillEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    editPillEl.addEventListener('click', (e) => e.stopPropagation());
    editPillEl.appendChild(dot);
    editPillEl.appendChild(lbl);
    editPillEl.appendChild(sep);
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

  function isTileIn2DBoxMode(tileEl) {
    if (!tileEl || !tileEl.querySelectorAll) return false;
    for (const sp of tileEl.querySelectorAll('span')) {
      if (sp.isConnected && D.normText(sp.textContent) === '2D BOX' && D.isVisible(sp)) {
        return true;
      }
    }
    return false;
  }

  function canBCreate2DBboxNow() {
    return Boolean(isIn2DBoxMode() && document.documentElement.dataset.cvcSelectedCount === '1');
  }

  function isBCreateActiveNow() {
    return Boolean(
      opts.bClickCreate &&
      (isKeyBDown || bArmed) &&
      (!isIn2DBoxMode() || Boolean(getArmedReviewDrawSpec()) || canBCreate2DBboxNow())
    );
  }

  function updateBPillText() {
    if (!bPillEl || !bPillEl.isConnected) return;
    const spec = getArmedReviewDrawSpec();
    if (spec && (hoveredSurface === 'camera' || isIn2DBoxMode())) {
      bPillEl.textContent = `B + Drag · Review: ${spec.errorType} (Esc)`;
      bPillEl.title = 'Drag on camera image to create review bbox — click here or press Esc to cancel';
    } else if (canBCreate2DBboxNow()) {
      bPillEl.textContent = 'B + Click / Drag · Create 2D BBox (Esc)';
      bPillEl.title = 'Click or drag on 2D BOX camera view to create a 2D bbox for the selected object';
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
    const active = Boolean(opts.bClickCreate && (isKeyBDown || bArmed));
    const canLidar = Boolean(active && !isIn2DBoxMode());
    const canReview = Boolean(active && Boolean(getArmedReviewDrawSpec()));
    const canCam2D = Boolean(active && canBCreate2DBboxNow());
    document.documentElement.dataset.cvcBActive = canLidar ? '1' : '0';
    document.documentElement.dataset.cvcRevBReady = canReview ? '1' : '0';
    document.documentElement.dataset.cvcCam2DBReady = canCam2D ? '1' : '0';
    repositionBottomLeftPills();
    updateBPillText();
  }

  function clampOneMouseStep(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0.05;
    return Math.round(Math.min(1, Math.max(0.001, n)) * 10000) / 10000;
  }

  function stopOneMouseRepeat() {
    if (oneMouseHoldTimer) {
      clearTimeout(oneMouseHoldTimer);
      oneMouseHoldTimer = 0;
    }
    if (oneMouseRepeatTimer) {
      clearInterval(oneMouseRepeatTimer);
      oneMouseRepeatTimer = 0;
    }
  }

  function dispatchOneMouseTransform(payload) {
    ensureMainHookLoaded();
    window.dispatchEvent(new CustomEvent('cvc-cuboid-transform', { detail: payload }));
  }

  function syncOneMouseStepUi() {
    if (!oneMousePadEl) return;
    const inp = oneMousePadEl.querySelector('.cvc-om-step-inp');
    if (inp && document.activeElement !== inp) inp.value = String(oneMouseStep);
    oneMousePadEl.querySelectorAll('.cvc-om-preset').forEach((b) => {
      const pv = clampOneMouseStep(b.dataset.stepVal);
      b.classList.toggle('is-active', Math.abs(pv - oneMouseStep) < 1e-6);
    });
  }

  function setOneMouseStep(nextVal) {
    oneMouseStep = clampOneMouseStep(nextVal);
    syncOneMouseStepUi();
    try {
      chrome.storage.local.set({ [ONE_MOUSE_STEP_KEY]: oneMouseStep }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // ignore storage error
    }
  }

  function makeOmSvg(kind) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '12');
    svg.setAttribute('height', '12');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.4');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    if (kind === 'arrow') {
      const l1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      l1.setAttribute('d', 'M5 12h14');
      const l2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      l2.setAttribute('d', 'm13 6 6 6-6 6');
      svg.appendChild(l1);
      svg.appendChild(l2);
    } else if (kind === 'ccw') {
      const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p1.setAttribute('d', 'M3 12a9 9 0 1 0 3-6.7L3 8');
      const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p2.setAttribute('d', 'M3 3v5h5');
      svg.appendChild(p1);
      svg.appendChild(p2);
    } else {
      const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p1.setAttribute('d', 'M21 12a9 9 0 1 1-3-6.7L21 8');
      const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p2.setAttribute('d', 'M21 3v5h-5');
      svg.appendChild(p1);
      svg.appendChild(p2);
    }
    return svg;
  }

  function bindHoldAndWheel(el, fireFn) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      stopOneMouseRepeat();
      fireFn(1);
      oneMouseHoldTimer = setTimeout(() => {
        oneMouseRepeatTimer = setInterval(() => fireFn(1), 75);
      }, 260);
    });
    el.addEventListener('pointerup', stopOneMouseRepeat);
    el.addEventListener('pointerleave', stopOneMouseRepeat);
    el.addEventListener('pointercancel', stopOneMouseRepeat);
    el.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    el.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.deltaY) return;
      fireFn(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });
  }

  function ensureOneMouseHandles() {
    ensureStyles();
    if (oneMouseHandlesEl && oneMouseHandlesEl.isConnected && oneMouseHandleBtns) return oneMouseHandlesEl;
    const old = document.getElementById('cvc-onemouse-handles');
    if (old) old.remove();

    const wrap = document.createElement('div');
    wrap.id = 'cvc-onemouse-handles';
    wrap.setAttribute('data-cvc-injected', '1');

    const makeHandle = (key, kind, isRot, titleText, payloadFn) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cvc-om-handle${isRot ? ' is-rot' : ' is-edge'}`;
      btn.dataset.cvcOmKey = key;
      btn.title = `${titleText} (click, hold, or scroll wheel)`;
      btn.appendChild(makeOmSvg(kind));
      bindHoldAndWheel(btn, (mult) => dispatchOneMouseTransform(payloadFn(mult)));
      wrap.appendChild(btn);
      return btn;
    };

    oneMouseHandleBtns = {
      front: makeHandle('front', 'arrow', false, 'Move Front (+X local)', (m) => ({
        kind: 'translate',
        axis: 'x',
        delta: m * clampOneMouseStep(oneMouseStep),
      })),
      rear: makeHandle('rear', 'arrow', false, 'Move Rear (-X local)', (m) => ({
        kind: 'translate',
        axis: 'x',
        delta: -m * clampOneMouseStep(oneMouseStep),
      })),
      left: makeHandle('left', 'arrow', false, 'Move Left (+Y local)', (m) => ({
        kind: 'translate',
        axis: 'y',
        delta: m * clampOneMouseStep(oneMouseStep),
      })),
      right: makeHandle('right', 'arrow', false, 'Move Right (-Y local)', (m) => ({
        kind: 'translate',
        axis: 'y',
        delta: -m * clampOneMouseStep(oneMouseStep),
      })),
      rotCCW: makeHandle('rotCCW', 'ccw', true, 'Fine Rotate CCW (+yaw)', (m) => ({
        kind: 'yaw',
        deltaRad: (m * oneMouseYawDeg * Math.PI) / 180,
      })),
      rotCW: makeHandle('rotCW', 'cw', true, 'Fine Rotate CW (-yaw)', (m) => ({
        kind: 'yaw',
        deltaRad: (-m * oneMouseYawDeg * Math.PI) / 180,
      })),
    };

    document.body.appendChild(wrap);
    oneMouseHandlesEl = wrap;
    return wrap;
  }

  function ensureOneMousePad() {
    ensureStyles();
    if (oneMousePadEl && oneMousePadEl.isConnected) return oneMousePadEl;
    oneMousePadEl = document.getElementById('cvc-onemouse-pad');
    if (oneMousePadEl) return oneMousePadEl;

    const pad = document.createElement('div');
    pad.id = 'cvc-onemouse-pad';
    pad.setAttribute('data-cvc-injected', '1');

    const head = document.createElement('div');
    head.className = 'cvc-om-head';
    const tidEl = document.createElement('span');
    tidEl.className = 'cvc-om-tid';
    tidEl.id = 'cvc-om-tid';
    tidEl.textContent = '1M';

    const degBtn = document.createElement('button');
    degBtn.type = 'button';
    degBtn.className = 'cvc-om-deg';
    degBtn.textContent = `${oneMouseYawDeg}\u00b0`;
    degBtn.title = 'Fine angle step for corner yaw & P/R tilt (click to cycle 0.5\u00b0 / 1\u00b0 / 5\u00b0)';
    degBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      oneMouseYawDeg = oneMouseYawDeg === 0.5 ? 1 : (oneMouseYawDeg === 1 ? 5 : 0.5);
      degBtn.textContent = `${oneMouseYawDeg}\u00b0`;
    });
    head.appendChild(tidEl);
    head.appendChild(degBtn);

    const zRow = document.createElement('div');
    zRow.className = 'cvc-om-zrow';
    const zUpBtn = document.createElement('button');
    zUpBtn.type = 'button';
    zUpBtn.className = 'cvc-om-btn is-z';
    zUpBtn.textContent = 'Z+';
    zUpBtn.title = 'Lift Up (+Z world) — click, hold, or scroll';
    bindHoldAndWheel(zUpBtn, (m) => dispatchOneMouseTransform({
      kind: 'translateWorld',
      deltaVec: [0, 0, m * clampOneMouseStep(oneMouseStep)],
    }));
    const zDnBtn = document.createElement('button');
    zDnBtn.type = 'button';
    zDnBtn.className = 'cvc-om-btn is-z';
    zDnBtn.textContent = 'Z\u2212';
    zDnBtn.title = 'Lower Down (-Z world) — click, hold, or scroll';
    bindHoldAndWheel(zDnBtn, (m) => dispatchOneMouseTransform({
      kind: 'translateWorld',
      deltaVec: [0, 0, -m * clampOneMouseStep(oneMouseStep)],
    }));
    zRow.appendChild(zUpBtn);
    zRow.appendChild(zDnBtn);

    // Quick 90° snap buttons matching Shift + Q / Shift + E
    const qRow = document.createElement('div');
    qRow.className = 'cvc-om-qrow';
    const q90L = document.createElement('button');
    q90L.type = 'button';
    q90L.className = 'cvc-om-btn is-q90';
    q90L.textContent = '\u21ba 90\u00b0';
    q90L.title = 'Rotate +90\u00b0 (same as Shift + Q)';
    q90L.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dispatchOneMouseTransform({ kind: 'yaw', deltaRad: Math.PI / 2 });
    });
    const q90R = document.createElement('button');
    q90R.type = 'button';
    q90R.className = 'cvc-om-btn is-q90';
    q90R.textContent = '\u21bb 90\u00b0';
    q90R.title = 'Rotate -90\u00b0 (same as Shift + E)';
    q90R.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dispatchOneMouseTransform({ kind: 'yaw', deltaRad: -Math.PI / 2 });
    });
    qRow.appendChild(q90L);
    qRow.appendChild(q90R);

    // Pitch / Roll tilt buttons matching ADO T / G / Y / H hotkeys
    const tRow = document.createElement('div');
    tRow.className = 'cvc-om-trow';
    const makeTiltBtn = (label, titleText, kind, sign) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cvc-om-btn is-tilt';
      btn.textContent = label;
      btn.title = `${titleText} — click, hold, or scroll`;
      bindHoldAndWheel(btn, (m) => dispatchOneMouseTransform({
        kind,
        deltaRad: (sign * m * oneMouseYawDeg * Math.PI) / 180,
      }));
      return btn;
    };
    tRow.appendChild(makeTiltBtn('P\u2212', 'Pitch \u2212 (T)', 'pitch', -1));
    tRow.appendChild(makeTiltBtn('P+', 'Pitch + (G)', 'pitch', 1));
    tRow.appendChild(makeTiltBtn('R\u2212', 'Roll \u2212 (Y)', 'roll', -1));
    tRow.appendChild(makeTiltBtn('R+', 'Roll + (H)', 'roll', 1));

    const stepsRow = document.createElement('div');
    stepsRow.className = 'cvc-om-steps';
    for (const [pVal, pLbl] of [[0.01, '.01'], [0.05, '.05'], [0.1, '.1']]) {
      const pb = document.createElement('button');
      pb.type = 'button';
      pb.className = 'cvc-om-preset';
      pb.dataset.stepVal = String(pVal);
      pb.textContent = pLbl;
      pb.title = `Step ${pVal}m`;
      pb.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setOneMouseStep(pVal);
      });
      stepsRow.appendChild(pb);
    }
    const stepInp = document.createElement('input');
    stepInp.type = 'number';
    stepInp.className = 'cvc-om-step-inp';
    stepInp.step = '0.01';
    stepInp.min = '0.001';
    stepInp.max = '1';
    stepInp.value = String(oneMouseStep);
    stepInp.title = 'Custom move step (meters)';
    stepInp.addEventListener('change', () => setOneMouseStep(stepInp.value));
    stepInp.addEventListener('blur', () => setOneMouseStep(stepInp.value));
    stepInp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        setOneMouseStep(stepInp.value);
        stepInp.blur();
      }
    });
    stepsRow.appendChild(stepInp);

    pad.addEventListener('pointerdown', (e) => e.stopPropagation());
    pad.addEventListener('click', (e) => e.stopPropagation());
    pad.addEventListener('dblclick', (e) => e.stopPropagation());
    pad.addEventListener('wheel', (e) => {
      e.preventDefault();
      e.stopPropagation();
    }, { passive: false });

    pad.appendChild(head);
    pad.appendChild(zRow);
    pad.appendChild(qRow);
    pad.appendChild(tRow);
    pad.appendChild(stepsRow);
    document.body.appendChild(pad);
    oneMousePadEl = pad;
    syncOneMouseStepUi();
    return pad;
  }

  function hideOneMouseAll() {
    stopOneMouseRepeat();
    if (oneMousePadEl && oneMousePadEl.isConnected) {
      oneMousePadEl.removeAttribute('data-visible');
    }
    if (oneMouseHandlesEl && oneMouseHandlesEl.isConnected) {
      oneMouseHandlesEl.removeAttribute('data-visible');
    }
  }

  function unitVec2(dx, dy, fx, fy) {
    const len = Math.hypot(dx, dy);
    if (len > 1e-4) return [dx / len, dy / len];
    return [fx, fy];
  }

  function requestOneMouseRect() {
    if (!opts.oneMouseMode || !editUnlocked || oneMouseQueryRaf) return;
    oneMouseQueryRaf = requestAnimationFrame(() => {
      oneMouseQueryRaf = 0;
      if (opts.oneMouseMode && editUnlocked && !isIn2DBoxMode()) {
        window.dispatchEvent(new CustomEvent('cvc-one-mouse-query-rect'));
      }
    });
  }

  function repositionOneMousePad() {
    if (!opts.oneMouseMode || !editUnlocked || oneMouseSelectedCount !== 1 || isIn2DBoxMode()) {
      hideOneMouseAll();
      return;
    }
    const canvas = findActiveLidarCanvas();
    if (!canvas) {
      hideOneMouseAll();
      return;
    }
    const pcdRect = canvas.getBoundingClientRect();
    if (pcdRect.width <= 180 || pcdRect.height <= 120) {
      hideOneMouseAll();
      return;
    }

    const opacityStr = String(clampOneMouseOpacity(opts.oneMouseOpacity));
    const pad = ensureOneMousePad();
    pad.setAttribute('data-visible', 'true');
    pad.style.opacity = opacityStr;
    const tidEl = pad.querySelector('#cvc-om-tid');
    if (tidEl) {
      tidEl.textContent = (oneMouseRect && oneMouseRect.trackingId != null)
        ? `#${oneMouseRect.trackingId}`
        : '1M';
    }

    const padW = pad.offsetWidth || 108;
    const padH = pad.offsetHeight || 88;
    let candX = pcdRect.right - padW - 12;
    let candY = pcdRect.bottom - padH - 44;

    if (oneMouseRect && Number.isFinite(oneMouseRect.minX) && Number.isFinite(oneMouseRect.maxX) && Number.isFinite(oneMouseRect.cy)) {
      const rightSide = oneMouseRect.maxX + 38;
      if (rightSide + padW <= pcdRect.right - 8) {
        candX = rightSide;
      } else {
        candX = oneMouseRect.minX - padW - 38;
      }
      candY = oneMouseRect.cy - padH / 2;
    }

    const left = Math.max(pcdRect.left + 8, Math.min(pcdRect.right - padW - 8, candX));
    const top = Math.max(pcdRect.top + 8, Math.min(pcdRect.bottom - padH - 8, candY));
    pad.style.left = `${Math.round(left)}px`;
    pad.style.top = `${Math.round(top)}px`;

    // Position 4 edge arrows + 2 front-corner fine-rotate handles around cuboid
    const anc = oneMouseRect && oneMouseRect.anchors;
    const intersectsPcd = oneMouseRect && !(
      oneMouseRect.maxX < pcdRect.left ||
      oneMouseRect.minX > pcdRect.right ||
      oneMouseRect.maxY < pcdRect.top ||
      oneMouseRect.minY > pcdRect.bottom
    );
    if (!anc || !intersectsPcd) {
      if (oneMouseHandlesEl && oneMouseHandlesEl.isConnected) {
        oneMouseHandlesEl.removeAttribute('data-visible');
      }
      return;
    }

    const handlesWrap = ensureOneMouseHandles();
    handlesWrap.style.opacity = opacityStr;
    handlesWrap.setAttribute('data-visible', 'true');

    const clampHandle = (x, y) => [
      Math.max(pcdRect.left + 12, Math.min(pcdRect.right - 12, Math.round(x))),
      Math.max(pcdRect.top + 12, Math.min(pcdRect.bottom - 12, Math.round(y))),
    ];

    const c = anc.center;
    const placeEdge = (btn, pt, fx, fy) => {
      if (!btn || !pt) return;
      const [ux, uy] = unitVec2(pt[0] - c[0], pt[1] - c[1], fx, fy);
      const [hx, hy] = clampHandle(pt[0] + ux * 18, pt[1] + uy * 18);
      btn.style.left = `${hx}px`;
      btn.style.top = `${hy}px`;
      const svg = btn.firstElementChild;
      if (svg) {
        const deg = (Math.atan2(uy, ux) * 180) / Math.PI;
        svg.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      }
    };

    placeEdge(oneMouseHandleBtns.front, anc.front, 0, -1);
    placeEdge(oneMouseHandleBtns.rear, anc.rear, 0, 1);
    placeEdge(oneMouseHandleBtns.left, anc.left, -1, 0);
    placeEdge(oneMouseHandleBtns.right, anc.right, 1, 0);

    const [uFx, uFy] = unitVec2(anc.front[0] - c[0], anc.front[1] - c[1], 0, -1);
    const [uLx, uLy] = unitVec2(anc.left[0] - c[0], anc.left[1] - c[1], -1, 0);
    const [uRx, uRy] = unitVec2(anc.right[0] - c[0], anc.right[1] - c[1], 1, 0);

    const baseFL = anc.frontLeft || [anc.front[0] + uLx * 14, anc.front[1] + uLy * 14];
    const baseFR = anc.frontRight || [anc.front[0] + uRx * 14, anc.front[1] + uRy * 14];
    const [rlx, rly] = clampHandle(baseFL[0] + uFx * 20 + uLx * 14, baseFL[1] + uFy * 20 + uLy * 14);
    const [rrx, rry] = clampHandle(baseFR[0] + uFx * 20 + uRx * 14, baseFR[1] + uFy * 20 + uRy * 14);
    oneMouseHandleBtns.rotCCW.style.left = `${rlx}px`;
    oneMouseHandleBtns.rotCCW.style.top = `${rly}px`;
    oneMouseHandleBtns.rotCW.style.left = `${rrx}px`;
    oneMouseHandleBtns.rotCW.style.top = `${rry}px`;
  }

  function getDefaultLoupeCenter() {
    try {
      const tiles = findLoadedCameraTiles();
      if (tiles && tiles.length > 0 && tiles[0].containerEl) {
        const r = tiles[0].containerEl.getBoundingClientRect();
        if (r.width > 40 && r.height > 40) {
          return { x: r.right - 28, y: r.bottom - 28 };
        }
      }
    } catch {}
    return {
      x: Math.min(Math.max(44, window.innerWidth - 44), 160),
      y: Math.max(96, window.innerHeight - 120),
    };
  }

  function clampLoupeCenter(x, y, pad = 20) {
    const maxX = Math.max(pad, window.innerWidth - pad);
    const maxY = Math.max(pad, window.innerHeight - pad);
    return {
      x: Math.max(pad, Math.min(maxX, x)),
      y: Math.max(pad, Math.min(maxY, y)),
    };
  }

  function ensureLoupeCenter() {
    if (!Number.isFinite(loupeCenter.x) || !Number.isFinite(loupeCenter.y)) {
      const def = getDefaultLoupeCenter();
      loupeCenter = clampLoupeCenter(def.x, def.y, 20);
    } else {
      loupeCenter = clampLoupeCenter(loupeCenter.x, loupeCenter.y, 20);
    }
    return loupeCenter;
  }

  function persistLoupeCenter() {
    try {
      chrome.storage.local.set({
        [LOUPE_POS_KEY]: { x: Math.round(loupeCenter.x), y: Math.round(loupeCenter.y) },
      }, () => {
        void chrome.runtime.lastError;
      });
    } catch {}
  }

  function persistLoupeOpts() {
    try {
      chrome.storage.local.set({ [STORAGE_KEY]: { ...opts } }, () => {
        void chrome.runtime.lastError;
      });
    } catch {}
  }

  function getRimResizeCursor(dx, dy) {
    const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 180;
    if (deg < 22.5 || deg >= 157.5) return 'ew-resize';
    if (deg < 67.5) return 'nwse-resize';
    if (deg < 112.5) return 'ns-resize';
    return 'nesw-resize';
  }

  function findCameraTileAtPoint(cx, cy) {
    const svgs = document.querySelectorAll('main svg[role="img"][aria-label]');
    for (const svg of svgs) {
      if (!svg.isConnected) continue;
      const tileEl = svg.closest('div.touch-none.overflow-hidden') || svg.parentElement;
      if (!tileEl) continue;
      const tr = tileEl.getBoundingClientRect();
      if (tr.width <= 0 || tr.height <= 0) continue;
      if (cx < tr.left || cx > tr.right || cy < tr.top || cy > tr.bottom) continue;
      const sr = svg.getBoundingClientRect();
      if (sr.width <= 0 || sr.height <= 0) continue;
      const sz = parseSvgImageSize(svg);
      if (!sz) continue;
      const lbl = readCameraTileLabel(tileEl);
      if (!lbl) continue;
      return { svg, cameraName: lbl.toLowerCase(), imgW: sz.imgW, imgH: sz.imgH };
    }
    return null;
  }

  function createSvgIcon(paths, size = 16, viewBox = '0 0 24 24', strokeWidth = 2) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', String(strokeWidth));
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.style.pointerEvents = 'none';
    for (const def of paths) {
      const el = document.createElementNS('http://www.w3.org/2000/svg', def.tag);
      for (const [k, v] of Object.entries(def.attrs)) {
        el.setAttribute(k, String(v));
      }
      svg.appendChild(el);
    }
    return svg;
  }

  function positionLoupeFab() {
    if (!loupeFabEl || !loupeFabEl.isConnected) return;
    const c = ensureLoupeCenter();
    loupeFabEl.style.left = `${Math.round(c.x - 18)}px`;
    loupeFabEl.style.top = `${Math.round(c.y - 18)}px`;
  }

  function ensureLoupeFabDom() {
    ensureStyles();
    if (loupeFabEl && loupeFabEl.isConnected) return loupeFabEl;
    loupeFabEl = document.getElementById('cvc-loupe-fab');
    if (loupeFabEl) return loupeFabEl;

    loupeFabEl = document.createElement('button');
    loupeFabEl.id = 'cvc-loupe-fab';
    loupeFabEl.type = 'button';
    loupeFabEl.setAttribute('data-cvc-injected', '1');
    loupeFabEl.title = 'Camera Magnifier — click to open, drag anywhere';
    loupeFabEl.appendChild(createSvgIcon([
      { tag: 'circle', attrs: { cx: 11, cy: 11, r: 7 } },
      { tag: 'line', attrs: { x1: 20, y1: 20, x2: 16.2, y2: 16.2 } },
    ], 17, '0 0 24 24', 2.2));

    loupeFabEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      const c = ensureLoupeCenter();
      loupeInteraction = {
        kind: 'fab-drag',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origX: c.x,
        origY: c.y,
        moved: false,
      };
      loupeFabEl.classList.add('is-dragging');
      try { loupeFabEl.setPointerCapture(e.pointerId); } catch {}
    });

    loupeFabEl.addEventListener('pointermove', (e) => {
      if (!loupeInteraction || loupeInteraction.kind !== 'fab-drag' || e.pointerId !== loupeInteraction.pointerId) return;
      e.stopPropagation();
      e.preventDefault();
      const dx = e.clientX - loupeInteraction.startX;
      const dy = e.clientY - loupeInteraction.startY;
      if (!loupeInteraction.moved && Math.hypot(dx, dy) >= 5) {
        loupeInteraction.moved = true;
      }
      loupeCenter = clampLoupeCenter(loupeInteraction.origX + dx, loupeInteraction.origY + dy, 20);
      positionLoupeFab();
    });

    const finishFab = (e) => {
      if (!loupeInteraction || loupeInteraction.kind !== 'fab-drag' || e.pointerId !== loupeInteraction.pointerId) return;
      e.stopPropagation();
      e.preventDefault();
      const wasMoved = loupeInteraction.moved;
      loupeInteraction = null;
      loupeFabEl.classList.remove('is-dragging');
      try { loupeFabEl.releasePointerCapture(e.pointerId); } catch {}
      if (e.type === 'pointerup' && !wasMoved) {
        loupeOpen = true;
        loupeCloneDirty = true;
        syncLoupeVisibility();
        updateCameraLoupe();
      } else if (wasMoved) {
        persistLoupeCenter();
      }
    };
    loupeFabEl.addEventListener('pointerup', finishFab);
    loupeFabEl.addEventListener('pointercancel', finishFab);

    document.body.appendChild(loupeFabEl);
    return loupeFabEl;
  }

  function ensureLoupeDom() {
    ensureStyles();
    if (loupeEl && loupeEl.isConnected) return loupeEl;
    loupeEl = document.getElementById('cvc-cam-loupe');
    if (loupeEl) {
      loupeLensEl = document.getElementById('cvc-cam-loupe-lens');
      loupeSvgHost = document.getElementById('cvc-cam-loupe-svg-host');
      loupeEmptyEl = document.getElementById('cvc-cam-loupe-empty');
      loupeBadgeEl = document.getElementById('cvc-cam-loupe-badge');
      loupeCloseBtn = document.getElementById('cvc-cam-loupe-close');
      return loupeEl;
    }

    loupeEl = document.createElement('div');
    loupeEl.id = 'cvc-cam-loupe';
    loupeEl.setAttribute('data-cvc-injected', '1');

    loupeLensEl = document.createElement('div');
    loupeLensEl.id = 'cvc-cam-loupe-lens';
    loupeLensEl.title = 'Drag to move · Scroll to zoom · Drag rim to resize';

    loupeSvgHost = document.createElement('div');
    loupeSvgHost.id = 'cvc-cam-loupe-svg-host';

    loupeEmptyEl = document.createElement('div');
    loupeEmptyEl.id = 'cvc-cam-loupe-empty';
    loupeEmptyEl.textContent = 'Drag onto Camera';

    const ch = document.createElement('div');
    ch.className = 'cvc-loupe-cross-h';
    const cv = document.createElement('div');
    cv.className = 'cvc-loupe-cross-v';

    loupeBadgeEl = document.createElement('span');
    loupeBadgeEl.id = 'cvc-cam-loupe-badge';
    loupeBadgeEl.textContent = `${clampLoupeZoom(opts.loupeZoom).toFixed(1)}\u00d7`;

    loupeLensEl.appendChild(loupeSvgHost);
    loupeLensEl.appendChild(loupeEmptyEl);
    loupeLensEl.appendChild(ch);
    loupeLensEl.appendChild(cv);
    loupeLensEl.appendChild(loupeBadgeEl);

    loupeCloseBtn = document.createElement('button');
    loupeCloseBtn.id = 'cvc-cam-loupe-close';
    loupeCloseBtn.type = 'button';
    loupeCloseBtn.title = 'Minimize magnifier';
    loupeCloseBtn.appendChild(createSvgIcon([
      { tag: 'line', attrs: { x1: 6, y1: 6, x2: 18, y2: 18 } },
      { tag: 'line', attrs: { x1: 18, y1: 6, x2: 6, y2: 18 } },
    ], 12, '0 0 24 24', 2.5));

    loupeCloseBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
    });
    loupeCloseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      loupeOpen = false;
      hideCameraLoupe();
      syncLoupeVisibility();
    });

    loupeLensEl.addEventListener('pointermove', (e) => {
      const c = ensureLoupeCenter();
      if (loupeInteraction && loupeInteraction.pointerId === e.pointerId) {
        e.stopPropagation();
        e.preventDefault();
        if (loupeInteraction.kind === 'rim-resize') {
          const dx = e.clientX - c.x;
          const dy = e.clientY - c.y;
          opts.loupeRadius = clampLoupeRadius(Math.hypot(dx, dy));
          loupeLensEl.setAttribute('data-rim-hover', '1');
          loupeLensEl.style.cursor = getRimResizeCursor(dx, dy);
          updateCameraLoupe();
        } else if (loupeInteraction.kind === 'lens-drag') {
          loupeCenter = clampLoupeCenter(
            loupeInteraction.origX + (e.clientX - loupeInteraction.startX),
            loupeInteraction.origY + (e.clientY - loupeInteraction.startY),
            20
          );
          updateCameraLoupe();
        }
        return;
      }
      const dx = e.clientX - c.x;
      const dy = e.clientY - c.y;
      const dist = Math.hypot(dx, dy);
      const R = clampLoupeRadius(opts.loupeRadius);
      if (Math.abs(dist - R) <= 11) {
        loupeLensEl.setAttribute('data-rim-hover', '1');
        loupeLensEl.style.cursor = getRimResizeCursor(dx, dy);
      } else {
        loupeLensEl.removeAttribute('data-rim-hover');
        loupeLensEl.style.cursor = 'grab';
      }
    });

    loupeLensEl.addEventListener('pointerleave', () => {
      if (!loupeInteraction) {
        loupeLensEl.removeAttribute('data-rim-hover');
        loupeLensEl.style.cursor = 'grab';
      }
    });

    loupeLensEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      const c = ensureLoupeCenter();
      const dx = e.clientX - c.x;
      const dy = e.clientY - c.y;
      const dist = Math.hypot(dx, dy);
      const R = clampLoupeRadius(opts.loupeRadius);
      if (Math.abs(dist - R) <= 11) {
        loupeInteraction = {
          kind: 'rim-resize',
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: c.x,
          origY: c.y,
          moved: false,
        };
        loupeLensEl.setAttribute('data-rim-hover', '1');
        loupeLensEl.style.cursor = getRimResizeCursor(dx, dy);
      } else {
        loupeInteraction = {
          kind: 'lens-drag',
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: c.x,
          origY: c.y,
          moved: false,
        };
        loupeLensEl.removeAttribute('data-rim-hover');
        loupeLensEl.style.cursor = 'grabbing';
      }
      try { loupeLensEl.setPointerCapture(e.pointerId); } catch {}
    });

    const finishLens = (e) => {
      if (!loupeInteraction || e.pointerId !== loupeInteraction.pointerId) return;
      if (loupeInteraction.kind !== 'rim-resize' && loupeInteraction.kind !== 'lens-drag') return;
      e.stopPropagation();
      e.preventDefault();
      const kind = loupeInteraction.kind;
      loupeInteraction = null;
      try { loupeLensEl.releasePointerCapture(e.pointerId); } catch {}
      loupeLensEl.removeAttribute('data-rim-hover');
      loupeLensEl.style.cursor = 'grab';
      if (kind === 'rim-resize') {
        persistLoupeOpts();
      } else if (kind === 'lens-drag') {
        persistLoupeCenter();
      }
      updateCameraLoupe();
    };
    loupeLensEl.addEventListener('pointerup', finishLens);
    loupeLensEl.addEventListener('pointercancel', finishLens);

    loupeLensEl.addEventListener('wheel', (e) => {
      if (!e.deltaY) return;
      e.preventDefault();
      e.stopPropagation();
      const step = opts.loupeZoom >= 6 ? 1.0 : 0.5;
      const nextZoom = clampLoupeZoom(opts.loupeZoom + (e.deltaY < 0 ? step : -step));
      if (nextZoom !== opts.loupeZoom) {
        opts.loupeZoom = nextZoom;
        persistLoupeOpts();
        scheduleLoupeUpdate();
      }
    }, { passive: false });

    loupeEl.appendChild(loupeLensEl);
    loupeEl.appendChild(loupeCloseBtn);
    document.body.appendChild(loupeEl);
    return loupeEl;
  }

  function hideCameraLoupe() {
    loupeVisible = false;
    loupeSrcSvg = null;
    if (loupeEl && loupeEl.isConnected) {
      loupeEl.removeAttribute('data-visible');
    }
  }

  function syncLoupeVisibility() {
    if (!opts.cameraLoupe || document.hidden) {
      if (!opts.cameraLoupe) loupeOpen = false;
      hideCameraLoupe();
      if (loupeFabEl && loupeFabEl.isConnected) {
        loupeFabEl.removeAttribute('data-visible');
      }
      return;
    }
    if (loupeOpen) {
      if (loupeFabEl && loupeFabEl.isConnected) {
        loupeFabEl.removeAttribute('data-visible');
      }
      scheduleLoupeUpdate();
    } else {
      hideCameraLoupe();
      const fab = ensureLoupeFabDom();
      positionLoupeFab();
      fab.setAttribute('data-visible', 'true');
    }
  }

  function scheduleLoupeUpdate() {
    if (loupeRaf) return;
    loupeRaf = requestAnimationFrame(() => {
      loupeRaf = 0;
      updateCameraLoupe();
    });
  }

  function updateCameraLoupe() {
    if (!opts.cameraLoupe || !loupeOpen || document.hidden) {
      hideCameraLoupe();
      if (!opts.cameraLoupe && loupeFabEl && loupeFabEl.isConnected) {
        loupeFabEl.removeAttribute('data-visible');
      }
      return;
    }

    ensureLoupeDom();
    const c = ensureLoupeCenter();
    const zoom = clampLoupeZoom(opts.loupeZoom);
    const radius = clampLoupeRadius(opts.loupeRadius);
    const dia = Math.round(radius * 2);

    loupeEl.style.width = `${dia}px`;
    loupeEl.style.height = `${dia}px`;
    loupeEl.style.left = `${Math.round(c.x - radius)}px`;
    loupeEl.style.top = `${Math.round(c.y - radius)}px`;

    const off = radius * Math.SQRT1_2;
    loupeCloseBtn.style.left = `${(radius + off).toFixed(1)}px`;
    loupeCloseBtn.style.top = `${(radius - off).toFixed(1)}px`;

    const camInfo = findCameraTileAtPoint(c.x, c.y);
    let rendered = false;
    if (camInfo && camInfo.svg) {
      const ctm = typeof camInfo.svg.getScreenCTM === 'function' ? camInfo.svg.getScreenCTM() : null;
      const pt = ctm ? clientToSvgImageCoords(camInfo.svg, c.x, c.y, camInfo.imgW, camInfo.imgH) : null;
      if (ctm && pt) {
        let clonedSvg = loupeSvgHost.firstElementChild;
        if (!clonedSvg || loupeSrcSvg !== camInfo.svg || loupeCloneDirty) {
          clonedSvg = camInfo.svg.cloneNode(true);
          clonedSvg.removeAttribute('id');
          clonedSvg.removeAttribute('role');
          clonedSvg.removeAttribute('aria-label');
          clonedSvg.querySelectorAll('[data-cvc-rev-editor="1"], .cvc-rev-draw-preview, .cvc-2dbox-draw-preview').forEach((n) => n.remove());
          clonedSvg.querySelectorAll('[style]').forEach((el) => {
            if (el.style && el.style.pointerEvents) el.style.pointerEvents = 'none';
          });
          clonedSvg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
          clonedSvg.style.width = '100%';
          clonedSvg.style.height = '100%';
          clonedSvg.style.display = 'block';
          clonedSvg.style.pointerEvents = 'none';
          loupeSvgHost.textContent = '';
          loupeSvgHost.appendChild(clonedSvg);
          loupeSrcSvg = camInfo.svg;
          loupeCloneDirty = false;
        }
        const scalePx = Math.hypot(ctm.a, ctm.b) || 1;
        const imgPerScreen = 1 / scalePx;
        const span = Math.max(8, (dia * imgPerScreen) / zoom);
        const vx = pt[0] - span / 2;
        const vy = pt[1] - span / 2;
        clonedSvg.setAttribute('viewBox', `${vx.toFixed(2)} ${vy.toFixed(2)} ${span.toFixed(2)} ${span.toFixed(2)}`);
        loupeEmptyEl.removeAttribute('data-visible');
        rendered = true;
      }
    }
    if (!rendered) {
      loupeSvgHost.textContent = '';
      loupeSrcSvg = null;
      loupeEmptyEl.setAttribute('data-visible', 'true');
    }

    const isResizing = Boolean(loupeInteraction && loupeInteraction.kind === 'rim-resize');
    loupeBadgeEl.textContent = isResizing
      ? `${zoom.toFixed(1)}\u00d7 \u00b7 ${radius}px`
      : `${zoom.toFixed(1)}\u00d7`;
    loupeEl.setAttribute('data-visible', 'true');
    loupeVisible = true;
  }

  function cancelBCreate() {
    isKeyBDown = false;
    bArmed = false;
    bUsedWhileHeld = false;
    bDownAt = 0;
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
    if (target.closest('#cvc-simplify-root, #cvc-onemouse-pad, #cvc-onemouse-handles, #cvc-edit-pill, #cvc-bcreate-pill, #cvc-sf-pill, #cvc-marquee-pill, #cvc-cam-loupe, #cvc-loupe-fab')) {
      return null;
    }
    let svg = target.closest('main svg[role="img"][aria-label]');
    if (!svg) {
      const tile = target.closest('main div.touch-none.overflow-hidden');
      svg = tile ? tile.querySelector('svg[role="img"][aria-label]') : null;
    }
    if (!svg) return null;
    const sz = parseSvgImageSize(svg);
    if (!sz) return null;
    const tileEl = svg.closest('div.touch-none.overflow-hidden') || svg.parentElement;
    const lbl = tileEl ? readCameraTileLabel(tileEl) : '';
    const cameraName = lbl ? lbl.toLowerCase() : '';
    if (!cameraName) return null;
    return { svg, tileEl, cameraName, imgW: sz.imgW, imgH: sz.imgH };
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
    requestOneMouseRect();
    repositionOneMousePad();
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
    activeCam2DLeftPress = null;
    if (activeReviewEdit) {
      if (activeReviewEdit.previewRect) activeReviewEdit.previewRect.remove();
      activeReviewEdit = null;
    }
    if (editWatchTimer) {
      clearInterval(editWatchTimer);
      editWatchTimer = null;
    }
    clearAllReviewEditOverlays();
    hideOneMouseAll();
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
    if (isDispatching2DBoxDelete) return;
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;

    const isShiftPress = e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.key === 'Shift';
    const isBKey = (e.code === 'KeyB' || e.key === 'b' || e.key === 'B') && !e.ctrlKey && !e.altKey && !e.metaKey;

    // Reverse Delete: Hold Left Click + Shift/B while Edit Unlocked -> Review BBox / 2D BBox / 3D Cuboid
    if (editUnlocked && !e.ctrlKey && !e.altKey && !e.metaKey && (isShiftPress || isBKey)) {
      if (activeReviewEdit) {
        if (!e.repeat) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (isBKey) {
            suppressNextBKeyUp = true;
          }
          const ed = activeReviewEdit;
          activeReviewEdit = null;
          if (ed.previewRect) ed.previewRect.remove();
          ensureMainHookLoaded();
          window.dispatchEvent(new CustomEvent('cvc-review-remove', {
            detail: { frameNo: ed.frameNo, id: ed.boxId },
          }));
          loupeCloneDirty = true;
          requestAnimationFrame(() => renderReviewEditOverlays());
        } else {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      if (activeCam2DLeftPress) {
        if (!e.repeat) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (isBKey) {
            suppressNextBKeyUp = true;
          }
          const { target: bboxEl, pointerId } = activeCam2DLeftPress;
          activeCam2DLeftPress = null;
          isDispatchingCancel = true;
          try {
            if (bboxEl && bboxEl.isConnected) {
              bboxEl.dispatchEvent(new PointerEvent('pointerup', {
                bubbles: true,
                cancelable: false,
                pointerId,
                pointerType: 'mouse',
                isPrimary: true,
              }));
            }
          } finally {
            isDispatchingCancel = false;
          }
          isDispatching2DBoxDelete = true;
          try {
            window.dispatchEvent(new KeyboardEvent('keydown', {
              key: 'b',
              code: 'KeyB',
              keyCode: 66,
              which: 66,
              bubbles: true,
              cancelable: true,
            }));
          } finally {
            isDispatching2DBoxDelete = false;
          }
          loupeCloneDirty = true;
          if (loupeOpen && opts.cameraLoupe) scheduleLoupeUpdate();
        } else {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      if (activeLidarLeftPress) {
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
    }

    if (isBKey) {
      if (opts.bClickCreate && (!isIn2DBoxMode() || Boolean(getArmedReviewDrawSpec()) || canBCreate2DBboxNow())) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          if (bArmed && !isKeyBDown) {
            bArmed = false;
            bUsedWhileHeld = false;
            bDownAt = 0;
          } else {
            bArmed = true;
            bUsedWhileHeld = false;
            bDownAt = Date.now();
            ensureMainHookLoaded();
          }
        } else {
          bArmed = true;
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

    if ((bArmed || isKeyBDown || activeReviewDraw || active2DBboxDraw) && e.code === 'Escape') {
      if (activeReviewDraw) {
        if (activeReviewDraw.previewRect) activeReviewDraw.previewRect.remove();
        activeReviewDraw = null;
      }
      if (active2DBboxDraw) {
        if (active2DBboxDraw.previewRect) active2DBboxDraw.previewRect.remove();
        active2DBboxDraw = null;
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
      const heldMs = bDownAt > 0 ? (Date.now() - bDownAt) : 0;
      isKeyBDown = false;
      if (bUsedWhileHeld || heldMs >= 450) {
        bArmed = false;
        bUsedWhileHeld = false;
        bDownAt = 0;
      }
      syncBCreateState();
    }
    if (e.target && e.target.closest && e.target.closest('aside [role="slider"]')) {
      setTimeout(captureZSliderFromSettings, 40);
    }
  }, true);

  window.addEventListener('blur', () => {
    isKeyBDown = false;
    suppressNextBKeyUp = false;
    activeLidarLeftPress = null;
    activeCam2DLeftPress = null;
    stopOneMouseRepeat();
    if (loupeInteraction) {
      loupeInteraction = null;
      if (loupeFabEl) loupeFabEl.classList.remove('is-dragging');
      if (loupeLensEl) {
        loupeLensEl.removeAttribute('data-rim-hover');
        loupeLensEl.style.cursor = 'grab';
      }
    }
    if (activeReviewDraw) {
      if (activeReviewDraw.previewRect) activeReviewDraw.previewRect.remove();
      activeReviewDraw = null;
    }
    if (active2DBboxDraw) {
      if (active2DBboxDraw.previewRect) active2DBboxDraw.previewRect.remove();
      active2DBboxDraw = null;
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
    if (target.closest && target.closest('#cvc-cam-loupe, #cvc-loupe-fab')) return;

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

    // B/b + Left Drag on Camera to create Review BBox (Hold or Tap B -> Drag)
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

    // B/b + Left Click / Drag on 2D BOX Camera view to create 2D BBox for selected object
    if (
      opts.bClickCreate &&
      (isKeyBDown || bArmed) &&
      !revSpec &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      document.documentElement.dataset.cvcSelectedCount === '1'
    ) {
      const camInfo = getCameraTileSvgInfo(target);
      if (camInfo && isTileIn2DBoxMode(camInfo.tileEl)) {
        const startPt = clientToSvgImageCoords(camInfo.svg, e.clientX, e.clientY, camInfo.imgW, camInfo.imgH);
        if (startPt) {
          e.stopImmediatePropagation();
          e.preventDefault();
          if (isKeyBDown) bUsedWhileHeld = true;
          const previewRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          previewRect.setAttribute('class', 'cvc-2dbox-draw-preview');
          previewRect.setAttribute('data-cvc-injected', '1');
          previewRect.setAttribute('x', String(startPt[0]));
          previewRect.setAttribute('y', String(startPt[1]));
          previewRect.setAttribute('width', '0');
          previewRect.setAttribute('height', '0');
          previewRect.setAttribute('fill', 'rgba(56, 189, 248, 0.16)');
          previewRect.setAttribute('stroke', '#38bdf8');
          previewRect.setAttribute('stroke-width', '2');
          previewRect.setAttribute('stroke-dasharray', '8 5');
          previewRect.setAttribute('vector-effect', 'non-scaling-stroke');
          previewRect.style.pointerEvents = 'none';
          camInfo.svg.appendChild(previewRect);
          active2DBboxDraw = {
            pointerId: e.pointerId,
            svg: camInfo.svg,
            cameraName: camInfo.cameraName,
            imgW: camInfo.imgW,
            imgH: camInfo.imgH,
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
      if (isCamera2DBboxRect(target)) {
        activeCam2DLeftPress = { pointerId: e.pointerId, target };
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
        activeCam2DLeftPress = { pointerId: e.pointerId, target };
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
    lastPointerClient = { x: e.clientX, y: e.clientY, target: e.target };
    if (activeLidarLeftPress || (e.buttons && isLidar3DCanvas(e.target))) {
      requestOneMouseRect();
    }
    // Track hovered surface for dynamic B-pill text
    const nextHover = getCameraTileSvgInfo(e.target)
      ? 'camera'
      : (isLidar3DCanvas(e.target) ? 'lidar' : '');
    if (nextHover !== hoveredSurface) {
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

    if (active2DBboxDraw && e.pointerId === active2DBboxDraw.pointerId) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const pt = clientToSvgImageCoords(active2DBboxDraw.svg, e.clientX, e.clientY, active2DBboxDraw.imgW, active2DBboxDraw.imgH);
      if (pt) {
        active2DBboxDraw.cur = pt;
        const x1 = Math.min(active2DBboxDraw.start[0], pt[0]);
        const y1 = Math.min(active2DBboxDraw.start[1], pt[1]);
        const x2 = Math.max(active2DBboxDraw.start[0], pt[0]);
        const y2 = Math.max(active2DBboxDraw.start[1], pt[1]);
        active2DBboxDraw.previewRect.setAttribute('x', String(x1));
        active2DBboxDraw.previewRect.setAttribute('y', String(y1));
        active2DBboxDraw.previewRect.setAttribute('width', String(Math.max(0, x2 - x1)));
        active2DBboxDraw.previewRect.setAttribute('height', String(Math.max(0, y2 - y1)));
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
        bUsedWhileHeld = false;
        bDownAt = 0;
        syncBCreateState();
      }
      loupeCloneDirty = true;
      if (loupeOpen && opts.cameraLoupe) {
        scheduleLoupeUpdate();
      }
      return;
    }

    if (active2DBboxDraw && e.pointerId === active2DBboxDraw.pointerId) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const draw = active2DBboxDraw;
      active2DBboxDraw = null;
      if (draw.previewRect) draw.previewRect.remove();
      if (e.type === 'pointerup') {
        let x1 = Math.min(draw.start[0], draw.cur[0]);
        let y1 = Math.min(draw.start[1], draw.cur[1]);
        let x2 = Math.max(draw.start[0], draw.cur[0]);
        let y2 = Math.max(draw.start[1], draw.cur[1]);
        if ((x2 - x1) < 4 || (y2 - y1) < 4) {
          const halfW = Math.min(70, draw.imgW * 0.06);
          const halfH = Math.min(50, draw.imgH * 0.06);
          x1 = Math.max(0, draw.start[0] - halfW);
          y1 = Math.max(0, draw.start[1] - halfH);
          x2 = Math.min(draw.imgW, draw.start[0] + halfW);
          y2 = Math.min(draw.imgH, draw.start[1] + halfH);
        }
        ensureMainHookLoaded();
        window.dispatchEvent(new CustomEvent('cvc-create-camera-2d-bbox', {
          detail: { cameraName: draw.cameraName, bbox: [x1, y1, x2, y2] },
        }));
        if (opts.doubleClickEdit) unlockEdit();
      }
      if (bArmed && !isKeyBDown) {
        bArmed = false;
        bUsedWhileHeld = false;
        bDownAt = 0;
        syncBCreateState();
      }
      loupeCloneDirty = true;
      if (loupeOpen && opts.cameraLoupe) {
        scheduleLoupeUpdate();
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
    if (activeCam2DLeftPress && e.pointerId === activeCam2DLeftPress.pointerId) {
      activeCam2DLeftPress = null;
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
          bUsedWhileHeld = false;
          bDownAt = 0;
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
    if (e.target && e.target.closest && e.target.closest('#cvc-cam-loupe, #cvc-loupe-fab')) {
      return;
    }
    if (e.isTrusted) {
      const strip = findCameraStrip();
      if (strip && e.target && strip.contains(e.target)) {
        lastUserCameraInteractAt = Date.now();
        if (loupeOpen && opts.cameraLoupe) {
          loupeCloneDirty = true;
          scheduleLoupeUpdate();
        }
      }
      if (isLidar3DCanvas(e.target)) {
        requestOneMouseRect();
      }
    }
  }, true);

  window.addEventListener('resize', () => {
    if (heldLabels) applyHiddenMask();
    repositionBottomLeftPills();
    repositionMarqueePill();
    requestOneMouseRect();
    repositionOneMousePad();
    ensureLoupeCenter();
    syncLoupeVisibility();
    if (loupeOpen && opts.cameraLoupe) scheduleLoupeUpdate();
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
      syncLoupeVisibility();
      if (loupeOpen && opts.cameraLoupe) {
        loupeCloneDirty = true;
        scheduleLoupeUpdate();
      }
      repositionOneMousePad();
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
      syncLoupeVisibility();
      if (loupeOpen && opts.cameraLoupe) {
        loupeCloneDirty = true;
        scheduleLoupeUpdate();
      }
      repositionOneMousePad();
      renderUnifyUndoUI();
    }
    if (changes[ZFILTER_STORAGE_KEY]) {
      savedZ = normalizeSavedZ(changes[ZFILTER_STORAGE_KEY].newValue);
      syncSavedZFilterToMain(true);
    }
    if (changes[ONE_MOUSE_STEP_KEY]) {
      oneMouseStep = clampOneMouseStep(changes[ONE_MOUSE_STEP_KEY].newValue);
      syncOneMouseStepUi();
    }
    if (changes[LOUPE_POS_KEY] && changes[LOUPE_POS_KEY].newValue) {
      const p = changes[LOUPE_POS_KEY].newValue;
      if (Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
        loupeCenter = clampLoupeCenter(Number(p.x), Number(p.y), 20);
        syncLoupeVisibility();
      }
    }
  });

  ensureMainHookLoaded();
  chrome.storage.local.get([STORAGE_KEY, ZFILTER_STORAGE_KEY, UNIFY_UNDO_MIGRATION_KEY, ONE_MOUSE_STEP_KEY, LOUPE_POS_KEY], (data) => {
    opts = normalizeOpts(data && data[STORAGE_KEY]);
    if (!data || !data[UNIFY_UNDO_MIGRATION_KEY]) {
      opts.sizeUnifyUndo = false;
      chrome.storage.local.set({
        [STORAGE_KEY]: { ...opts },
        [UNIFY_UNDO_MIGRATION_KEY]: true,
      });
    }
    savedZ = normalizeSavedZ(data && data[ZFILTER_STORAGE_KEY]);
    if (data && data[ONE_MOUSE_STEP_KEY] !== undefined) {
      oneMouseStep = clampOneMouseStep(data[ONE_MOUSE_STEP_KEY]);
    }
    if (data && data[LOUPE_POS_KEY] && Number.isFinite(Number(data[LOUPE_POS_KEY].x)) && Number.isFinite(Number(data[LOUPE_POS_KEY].y))) {
      loupeCenter = clampLoupeCenter(Number(data[LOUPE_POS_KEY].x), Number(data[LOUPE_POS_KEY].y), 20);
    }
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
    syncLoupeVisibility();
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

  window.addEventListener('cvc-one-mouse-rect', (ev) => {
    const d = (ev && ev.detail) || {};
    oneMouseSelectedCount = Number(d.selectedCount) || 0;
    oneMouseRect = d.rect || null;
    repositionOneMousePad();
  });

  window.addEventListener('cvc-simplify-state', (ev) => {
    const det = ev && ev.detail;
    if (det && typeof det === 'object') {
      loupeCloneDirty = true;
      if (det.review && typeof det.review === 'object') {
        latestReviewState = det.review;
        syncBCreateState();
        renderReviewEditOverlays();
      }
      if (typeof det.selectedCount === 'number') {
        oneMouseSelectedCount = det.selectedCount;
        oneMouseRect = det.selectedScreenRect || null;
        repositionOneMousePad();
      }
      if (loupeOpen && opts.cameraLoupe) {
        scheduleLoupeUpdate();
      }
    }
  });

  setInterval(() => {
    if (document.hidden) return;
    if (opts.sizeUnifyUndo && unifyUndoState && unifyUndoState.top) {
      renderUnifyUndoUI();
    }
    if (editUnlocked) renderReviewEditOverlays();
    if (opts.oneMouseMode && editUnlocked && oneMouseSelectedCount === 1) {
      requestOneMouseRect();
    }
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
