(() => {
  'use strict';

  if (window.__CVC_ADO_SIMPLIFY_LOADED__) return;
  window.__CVC_ADO_SIMPLIFY_LOADED__ = true;

  const D = window.__CVC_ADO_DOM__;
  if (!D) return;

  const {
    normalizeSavedZ,
    isVisible,
    setNativeSelectValue,
    isAsideCollapsed,
    isJumpLocked,
  } = D;

  const BETTER_STORAGE_KEY = 'cvc_better_opts';
  const ZFILTER_STORAGE_KEY = 'cvc_saved_zfilter';
  const OPACITY_STORAGE_KEY = 'cvc_simplify_opacity';
  const HUD_LAYOUT_STORAGE_KEY = 'cvc_simplify_hud_layout';
  const FRAME_FILTERS_STORAGE_KEY = 'cvc_applied_frame_filters';
  const SIZE_STEP_STORAGE_KEY = 'cvc_size_step';
  const STYLE_ID = 'cvc-simplify-style';
  const ROOT_ID = 'cvc-simplify-root';
  const CAM_ORDER = { FRONT: 0, REAR: 1, LEFT: 2, RIGHT: 3 };
  const ZFILTER_ROW_HINTS = ['height (z) filter', '높이(z) 필터'];
  const SETTINGS_TAB_HINTS = ['settings', '설정'];
  const OBJECTS_TAB_HINTS = ['objects', '객체'];

  let enabled = true;
  let savedZFilterOpt = true;
  let sizeWheelAdjustOpt = true;
  let sizeStep = 0.01;
  let isEnhancingAsideSize = false;
  let isInjectingNav = false;
  let savedZ = { enabled: false, minZ: null, maxZ: null };
  let hudOpacity = 0.94;
  let hudLayout = { useCustomPos: false, locked: false, x: null, y: null, updatedAt: 0 };
  let activeHudDrag = null;
  let appliedFiltersMap = {};
  let latestSnapshot = {
    sequenceName: '',
    pcdFileName: '',
    asideCollapsed: false,
    currentIndex: -1,
    total: 0,
    frames: [],
    objects: [],
    selectedTrackingIds: [],
    selectedCount: 0,
    selectedSize: null,
    pcdZBounds: null,
    nativeZFilterOn: false,
  };
  let searchDropdownOpen = false;
  let frameMenuOpen = false;
  let frameFilterQuery = '';
  let frameFilterChip = 'all'; // 'all' | 'rejected' | 'marked' | 'empty' | 'active'
  let reviewDrawerOpen = false;
  let editingReviewBoxId = null;
  let lastReviewSig = '';
  let lastCatOptsSig = '';
  let lastSubOptsSig = '';
  let lastCamStructSig = '';
  let lastSizeSig = '';
  let lastSelectedTidKey = '';
  let lastFrameMenuSig = '';
  let cachedPcdEl = null;
  let renderRafId = 0;
  let snapRafId = 0;
  let ensureTabCooldownAt = 0;
  let nativeZCooldownAt = 0;
  let persistZTimer = 0;
  let obsAsideEl = null;
  let obsAside = null;
  let obsMainEl = null;
  let obsMain = null;
  let obsResize = null;
  let obsTbEl = null;
  let obsTb = null;

  function clampOpacity(v) {
    const num = Number(v);
    if (!Number.isFinite(num)) return 0.94;
    return Math.min(1, Math.max(0.25, num));
  }

  function normalizeHudLayout(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    let useCustomPos = Boolean(o.useCustomPos);
    const locked = Boolean(o.locked);
    let x = null;
    let y = null;
    if (useCustomPos) {
      const rx = Number(o.x);
      const ry = Number(o.y);
      if (Number.isFinite(rx) && Number.isFinite(ry)) {
        x = Math.round(Math.max(0, Math.min(10000, rx)) * 10) / 10;
        y = Math.round(Math.max(0, Math.min(10000, ry)) * 10) / 10;
      } else {
        useCustomPos = false;
      }
    }
    const updatedAt = Number.isFinite(Number(o.updatedAt)) ? Math.max(0, Math.trunc(Number(o.updatedAt))) : 0;
    return { useCustomPos, locked, x, y, updatedAt };
  }

  function clampHudToViewport(hudEl, rawX, rawY) {
    const r = hudEl ? hudEl.getBoundingClientRect() : null;
    const hw = Math.max(180, Math.min(window.innerWidth - 12, (r && r.width) || 320));
    const hh = Math.max(36, Math.min(window.innerHeight - 12, (r && r.height) || 44));
    const maxX = Math.max(6, Math.round(window.innerWidth - hw - 6));
    const maxY = Math.max(6, Math.round(window.innerHeight - hh - 6));
    return {
      x: Math.max(6, Math.min(maxX, Math.round(rawX))),
      y: Math.max(6, Math.min(maxY, Math.round(rawY))),
    };
  }

  function persistHudLayout(next) {
    hudLayout = normalizeHudLayout(Object.assign({}, next, { updatedAt: Date.now() }));
    try {
      chrome.storage.local.set({ [HUD_LAYOUT_STORAGE_KEY]: hudLayout }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // ignore storage error
    }
    try {
      chrome.runtime.sendMessage({ action: 'save_hud_layout', layout: hudLayout }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // ignore runtime error
    }
  }

  function clampSizeStep(v) {
    const num = Number(v);
    if (!Number.isFinite(num) || num <= 0) return 0.01;
    const clamped = Math.min(2, Math.max(0.001, num));
    return Math.round(clamped * 10000) / 10000;
  }

  function formatSizeStep(v) {
    return String(clampSizeStep(v));
  }

  function axisLabelToKey(axisLbl) {
    const u = String(axisLbl || '').trim().toUpperCase();
    if (u === 'L') return 'length';
    if (u === 'W') return 'width';
    if (u === 'H') return 'height';
    return '';
  }

  function syncSizeStepUi() {
    const stepStr = formatSizeStep(sizeStep);
    const hudInp = document.getElementById('cvc-se-size-step');
    if (hudInp && document.activeElement !== hudInp) {
      hudInp.value = stepStr;
    }
    const aside = document.querySelector('aside');
    if (aside) {
      const asideInp = aside.querySelector('.cvc-ns-step-inp');
      if (asideInp && document.activeElement !== asideInp) {
        asideInp.value = stepStr;
      }
      aside.querySelectorAll('.cvc-ns-preset').forEach((btn) => {
        const pv = clampSizeStep(btn.dataset.stepVal);
        btn.classList.toggle('is-active', Math.abs(pv - sizeStep) < 1e-6);
      });
    }
  }

  function setSizeStep(nextVal, persist = true) {
    sizeStep = clampSizeStep(nextVal);
    syncSizeStepUi();
    if (persist) {
      try {
        chrome.storage.local.set({ [SIZE_STEP_STORAGE_KEY]: sizeStep }, () => {
          void chrome.runtime.lastError;
        });
      } catch {
        // ignore storage error
      }
    }
  }

  function triggerSizeAdjust(axisLbl, sign) {
    if (!sizeWheelAdjustOpt) return;
    const axis = axisLabelToKey(axisLbl);
    if (!axis) return;
    const step = clampSizeStep(sizeStep);
    const delta = (sign >= 0 ? 1 : -1) * step;
    window.dispatchEvent(new CustomEvent('cvc-adjust-cuboid-size', {
      detail: { axis, delta },
    }));
    scheduleSnapshotRequest();
    scheduleRender();
  }

  function setNativeInputValue(inpEl, val, triggerChange = true) {
    if (!inpEl) return;
    const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (desc && typeof desc.set === 'function') {
      desc.set.call(inpEl, String(val));
    } else {
      inpEl.value = String(val);
    }
    inpEl.dispatchEvent(new Event('input', { bubbles: true }));
    if (triggerChange) {
      inpEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
      #${ROOT_ID} {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 42;
        font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
        color: #e2e8f0;
      }
      #${ROOT_ID} *, #${ROOT_ID} *::before, #${ROOT_ID} *::after {
        box-sizing: border-box;
      }
      .cvc-se-hud {
        position: fixed;
        pointer-events: auto;
        display: none;
        flex-direction: column;
        gap: 5px;
        padding: 7px 9px;
        border-radius: 10px;
        border: 1px solid rgba(51, 65, 85, 0.92);
        background: rgba(2, 6, 23, 0.92);
        backdrop-filter: blur(8px);
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.55);
        max-width: min(760px, calc(100vw - 24px));
      }
      .cvc-se-hud.is-visible {
        display: flex;
      }
      .cvc-se-hud.is-dragging {
        user-select: none;
        border-color: rgba(56, 189, 248, 0.85);
        box-shadow: 0 18px 40px rgba(0, 0, 0, 0.72);
      }
      .cvc-se-pos-controls {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        margin-right: 1px;
        padding-right: 4px;
        border-right: 1px solid rgba(51, 65, 85, 0.75);
      }
      .cvc-se-drag-handle {
        width: 18px;
        height: 23px;
        padding: 0;
        border: 0;
        border-radius: 4px;
        background: transparent;
        color: #94a3b8;
        font-size: 12px;
        line-height: 1;
        letter-spacing: -1px;
        cursor: grab;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        touch-action: none;
      }
      .cvc-se-drag-handle:hover {
        background: rgba(30, 41, 59, 0.85);
        color: #f8fafc;
      }
      .cvc-se-drag-handle:active {
        cursor: grabbing;
      }
      .cvc-se-drag-handle.is-locked {
        opacity: 0.4;
        cursor: not-allowed;
      }
      .cvc-se-pos-btn {
        width: 21px;
        height: 22px;
        padding: 0;
        border: 1px solid transparent;
        border-radius: 4px;
        background: transparent;
        color: #94a3b8;
        font-size: 11px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .cvc-se-pos-btn:hover {
        background: rgba(30, 41, 59, 0.85);
        border-color: rgba(51, 65, 85, 0.85);
        color: #f8fafc;
      }
      .cvc-se-pos-btn.is-locked {
        border-color: rgba(251, 191, 36, 0.55);
        background: rgba(180, 83, 9, 0.25);
        color: #fde68a;
      }
      .cvc-se-row1, .cvc-se-row2 {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
      }
      .cvc-se-row2 {
        display: none;
        padding-top: 4px;
        border-top: 1px solid rgba(30, 41, 59, 0.85);
      }
      .cvc-se-row2.is-visible {
        display: flex;
      }
      .cvc-se-row2-left {
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .cvc-se-row2-right {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        margin-left: auto;
      }
      .cvc-se-search-wrap {
        position: relative;
        display: flex;
        align-items: center;
      }
      .cvc-se-input, .cvc-se-select {
        height: 25px;
        border-radius: 6px;
        border: 1px solid #334155;
        background: rgba(15, 23, 42, 0.95);
        color: #e2e8f0;
        font-size: 11px;
        padding: 0 7px;
        outline: none;
      }
      .cvc-se-input:focus, .cvc-se-select:focus {
        border-color: #38bdf8;
      }
      .cvc-se-input:disabled, .cvc-se-select:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .cvc-se-search {
        width: 116px;
        padding-right: 20px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .cvc-se-search-clear {
        position: absolute;
        right: 4px;
        top: 50%;
        transform: translateY(-50%);
        border: none;
        background: transparent;
        color: #94a3b8;
        font-size: 11px;
        line-height: 1;
        cursor: pointer;
        padding: 2px 3px;
        display: none;
      }
      .cvc-se-search-clear.is-show {
        display: inline-block;
      }
      .cvc-se-search-clear:hover {
        color: #f8fafc;
      }
      .cvc-se-dropdown {
        position: absolute;
        top: calc(100% + 4px);
        left: 0;
        width: 276px;
        max-height: 230px;
        overflow-y: auto;
        border-radius: 8px;
        border: 1px solid #334155;
        background: rgba(2, 6, 23, 0.98);
        box-shadow: 0 12px 24px rgba(0, 0, 0, 0.6);
        padding: 4px;
        z-index: 60;
        display: none;
      }
      .cvc-se-dropdown.is-open {
        display: block;
      }
      .cvc-se-dd-item {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 4px 7px;
        border-radius: 5px;
        border: none;
        background: transparent;
        color: #cbd5e1;
        font-size: 11px;
        text-align: left;
        cursor: pointer;
      }
      .cvc-se-dd-item:hover {
        background: rgba(30, 41, 59, 0.9);
        color: #f8fafc;
      }
      .cvc-se-dd-item.is-selected {
        background: rgba(245, 158, 11, 0.16);
        color: #fde68a;
      }
      .cvc-se-dd-left {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        overflow: hidden;
      }
      .cvc-se-dd-tid {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        color: #fde68a;
        font-weight: 700;
        flex-shrink: 0;
      }
      .cvc-se-dd-cat {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .cvc-se-dd-cat.is-unspec {
        color: rgba(253, 230, 138, 0.85);
      }
      .cvc-se-dd-to {
        border-radius: 4px;
        background: rgba(245, 158, 11, 0.22);
        color: #fde68a;
        border: 1px solid rgba(245, 158, 11, 0.38);
        padding: 0 4px;
        font-size: 9px;
        font-weight: 700;
        line-height: 1.45;
        flex-shrink: 0;
      }
      .cvc-se-dd-sub {
        color: #94a3b8;
        font-size: 10px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 105px;
        flex-shrink: 0;
      }
      .cvc-se-dd-empty {
        padding: 8px 6px;
        text-align: center;
        color: #64748b;
        font-size: 11px;
      }
      .cvc-se-class-group {
        display: none;
        align-items: center;
        gap: 5px;
      }
      .cvc-se-class-group.is-visible {
        display: flex;
      }
      .cvc-se-select.is-missing {
        border-color: rgba(245, 158, 11, 0.8);
      }
      .cvc-se-select-cat {
        min-width: 104px;
        max-width: 150px;
      }
      .cvc-se-select-sub {
        min-width: 114px;
        max-width: 175px;
      }
      .cvc-se-id-edit {
        width: 56px;
        text-align: center;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-weight: 600;
        color: #fde68a;
      }
      .cvc-se-btn {
        height: 25px;
        padding: 0 9px;
        border-radius: 6px;
        border: 1px solid rgba(56, 189, 248, 0.45);
        background: rgba(14, 116, 144, 0.35);
        color: #e0f2fe;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .cvc-se-btn:hover:not(:disabled) {
        border-color: #38bdf8;
        background: rgba(14, 116, 144, 0.6);
      }
      .cvc-se-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .cvc-se-opacity-slot-top {
        margin-left: auto;
        display: flex;
        align-items: center;
      }
      .cvc-se-opacity-slot-top:empty {
        display: none;
      }
      .cvc-se-opacity-slot-size {
        display: flex;
        align-items: center;
      }
      .cvc-se-opacity-wrap {
        display: flex;
        align-items: center;
        gap: 4px;
        color: #94a3b8;
        font-size: 10px;
      }
      .cvc-se-opacity-range {
        width: 48px;
        height: 14px;
        accent-color: #38bdf8;
        cursor: pointer;
      }
      .cvc-se-size-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
        font-size: 10.5px;
      }
      .cvc-se-sec-lbl {
        font-size: 9.5px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: #64748b;
        margin-right: 1px;
      }
      .cvc-se-size-chip {
        display: inline-flex;
        align-items: baseline;
        gap: 3px;
        padding: 2px 6px;
        border-radius: 5px;
        border: 1px solid #1e293b;
        background: rgba(15, 23, 42, 0.85);
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11px;
        color: #cbd5e1;
      }
      .cvc-se-size-chip b {
        font-size: 9.5px;
        font-weight: 600;
        color: #64748b;
      }
      .cvc-se-size-chip.is-violated {
        border-color: rgba(244, 63, 94, 0.6);
        background: rgba(244, 63, 94, 0.14);
        color: #fecdd3;
      }
      .cvc-se-size-chip.is-violated b {
        color: #fda4af;
      }
      .cvc-se-size-chip.is-exempt,
      .cvc-se-size-chip.is-linked {
        border-color: rgba(252, 211, 77, 0.45);
        background: rgba(252, 211, 77, 0.08);
        color: #fde68a;
      }
      .cvc-se-size-chip.is-exempt b,
      .cvc-se-size-chip.is-linked b {
        color: #fcd34d;
      }
      .cvc-se-exempt-lbl {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: 10px;
        color: #cbd5e1;
        cursor: pointer;
        margin-left: 2px;
      }
      .cvc-se-exempt-lbl input {
        width: 12px;
        height: 12px;
        accent-color: #f59e0b;
        cursor: pointer;
      }
      .cvc-se-details {
        display: none;
        flex-direction: column;
        gap: 4px;
        padding-top: 4px;
        border-top: 1px solid rgba(30, 41, 59, 0.85);
      }
      .cvc-se-details.is-visible {
        display: flex;
      }
      .cvc-se-cam-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(168px, 1fr));
        gap: 4px 6px;
      }
      .cvc-se-cam-row {
        display: flex;
        align-items: center;
        gap: 5px;
        padding: 3px 6px;
        border-radius: 5px;
        border: 1px solid rgba(30, 41, 59, 0.85);
        background: rgba(15, 23, 42, 0.65);
        font-size: 10px;
        transition: border-color 0.12s ease, background-color 0.12s ease, box-shadow 0.12s ease;
      }
      .cvc-se-cam-row.is-bbox-active {
        border-color: rgba(56, 189, 248, 0.9);
        background: rgba(14, 165, 233, 0.16);
        box-shadow: inset 3px 0 0 #38bdf8, 0 0 0 1px rgba(56, 189, 248, 0.25);
      }
      .cvc-se-cam-name {
        font-weight: 700;
        color: #cbd5e1;
        text-transform: uppercase;
        min-width: 40px;
        font-size: 10px;
        display: inline-flex;
        align-items: center;
      }
      .cvc-se-cam-row.is-bbox-active .cvc-se-cam-name {
        color: #38bdf8;
      }
      .cvc-se-cam-row.is-bbox-active .cvc-se-cam-name::after {
        content: "";
        display: inline-block;
        width: 5px;
        height: 5px;
        margin-left: 4px;
        border-radius: 999px;
        background: #38bdf8;
        box-shadow: 0 0 6px #38bdf8;
      }
      .cvc-se-cam-badge {
        border-radius: 3px;
        padding: 0 4px;
        font-size: 9px;
        font-weight: 600;
      }
      .cvc-se-cam-badge.is-hidden {
        background: rgba(244, 63, 94, 0.2);
        color: #fecdd3;
      }
      .cvc-se-cam-badge.is-adj {
        background: rgba(14, 165, 233, 0.2);
        color: #bae6fd;
      }
      .cvc-se-cam-inputs {
        display: flex;
        align-items: center;
        gap: 0;
        margin-left: auto;
      }
      .cvc-se-attr-lbl {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        color: #94a3b8;
        font-size: 10px;
      }
      .cvc-se-attr-lbl.is-t {
        margin-right: 7px;
      }
      .cvc-se-attr-lbl.is-o-btn {
        margin-right: 5px;
      }
      .cvc-se-attr-inp {
        width: 32px;
        height: 20px;
        border-radius: 4px;
        border: 1px solid #334155;
        background: rgba(2, 6, 23, 0.9);
        color: #f1f5f9;
        text-align: center;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10px;
        padding: 0 2px;
        outline: none;
      }
      .cvc-se-attr-inp:focus {
        border-color: #38bdf8;
      }
      .cvc-se-attr-inp.is-missing {
        border-color: rgba(245, 158, 11, 0.8);
      }
      .cvc-se-attr-inp:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .cvc-se-recouple {
        height: 20px;
        padding: 0 5px;
        border-radius: 4px;
        border: 1px solid #334155;
        background: rgba(30, 41, 59, 0.8);
        color: #cbd5e1;
        font-size: 10px;
        cursor: pointer;
      }
      .cvc-se-recouple:hover {
        border-color: #64748b;
        color: #fff;
      }

      /* Bottom-left PCD Stack: Compact Height Range Bar */
      .cvc-se-bottom-stack {
        position: fixed;
        pointer-events: none;
        display: none;
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
      }
      .cvc-se-bottom-stack.is-visible {
        display: flex;
      }
      .cvc-se-z-bar {
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 3px 7px;
        border-radius: 8px;
        border: 1px solid rgba(51, 65, 85, 0.92);
        background: rgba(2, 6, 23, 0.9);
        backdrop-filter: blur(8px);
        box-shadow: 0 10px 24px rgba(0, 0, 0, 0.55);
      }
      .cvc-se-z-bar.is-active {
        border-color: rgba(34, 211, 238, 0.5);
      }
      .cvc-se-z-lbl {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 10px;
        font-weight: 700;
        color: #94a3b8;
        user-select: none;
      }
      .cvc-se-z-bar.is-active .cvc-se-z-lbl {
        color: #22d3ee;
      }
      .cvc-se-z-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: #475569;
      }
      .cvc-se-z-bar.is-active .cvc-se-z-dot {
        background: #22d3ee;
        box-shadow: 0 0 6px rgba(34, 211, 238, 0.85);
      }
      .cvc-se-z-slider {
        position: relative;
        width: 126px;
        height: 16px;
        display: flex;
        align-items: center;
      }
      .cvc-se-z-track {
        position: absolute;
        left: 0;
        right: 0;
        height: 4px;
        border-radius: 999px;
        background: #1e293b;
        pointer-events: none;
      }
      .cvc-se-z-fill {
        position: absolute;
        height: 4px;
        border-radius: 999px;
        background: #475569;
        pointer-events: none;
      }
      .cvc-se-z-bar.is-active .cvc-se-z-fill {
        background: #22d3ee;
      }
      .cvc-se-z-range {
        position: absolute;
        left: 0;
        top: 0;
        width: 100%;
        height: 16px;
        margin: 0;
        background: transparent;
        appearance: none;
        -webkit-appearance: none;
        pointer-events: none;
      }
      .cvc-se-z-range::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 11px;
        height: 11px;
        border-radius: 999px;
        background: #f8fafc;
        border: 2px solid #22d3ee;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);
        cursor: ew-resize;
        pointer-events: auto;
      }
      .cvc-se-z-range:not(:disabled)::-webkit-slider-thumb:hover {
        transform: scale(1.12);
      }
      .cvc-se-z-val {
        min-width: 72px;
        text-align: center;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10px;
        color: #94a3b8;
        font-variant-numeric: tabular-nums;
      }
      .cvc-se-z-bar.is-active .cvc-se-z-val {
        color: #cffafe;
      }
      .cvc-se-z-btn {
        height: 20px;
        padding: 0 6px;
        border-radius: 5px;
        border: 1px solid #334155;
        background: rgba(15, 23, 42, 0.9);
        color: #cbd5e1;
        font-size: 10px;
        font-weight: 600;
        cursor: pointer;
      }
      .cvc-se-z-btn:hover {
        border-color: #22d3ee;
        color: #fff;
      }
      .cvc-se-z-bar.is-active .cvc-se-z-btn {
        border-color: rgba(34, 211, 238, 0.45);
        background: rgba(14, 116, 144, 0.3);
        color: #cffafe;
      }
      /* Top-Right Frame Switcher (Native Slate-950/70 Look, 26px Hairline-Segmented) */
      .cvc-fnav-native-hidden {
        display: none !important;
      }
      .cvc-se-nav-bar {
        display: inline-flex;
        align-items: center;
        height: 30px;
        padding: 0;
        border-radius: 7px;
        border: 1px solid #334155;
        background: rgba(2, 6, 23, 0.88);
        color: #e2e8f0;
        overflow: hidden;
        box-sizing: border-box;
        flex-shrink: 0;
        transition: border-color 0.14s ease, background-color 0.14s ease;
      }
      .cvc-se-nav-bar:hover {
        border-color: #475569;
      }
      .cvc-se-nav-bar.is-open {
        border-color: rgba(56, 189, 248, 0.65);
        background: rgba(2, 6, 23, 0.96);
      }
      .cvc-se-nav-bar.is-current-filtered {
        border-color: rgba(245, 158, 11, 0.65);
        background: rgba(69, 26, 3, 0.42);
      }
      .cvc-se-nav-bar.is-current-empty {
        border-color: rgba(244, 63, 94, 0.68);
        background: rgba(76, 5, 25, 0.42);
      }
      .cvc-se-fstep {
        width: 28px;
        height: 28px;
        padding: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        color: #94a3b8;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        transition: background-color 0.12s ease, color 0.12s ease;
      }
      .cvc-se-fstep.is-prev {
        border-right: 1px solid rgba(30, 41, 59, 0.85);
      }
      .cvc-se-fstep.is-next {
        border-left: 1px solid rgba(30, 41, 59, 0.85);
      }
      .cvc-se-fstep:hover:not(:disabled) {
        background: rgba(30, 41, 59, 0.72);
        color: #f8fafc;
      }
      .cvc-se-fstep:disabled {
        opacity: 0.3;
        cursor: not-allowed;
      }
      .cvc-se-ftrigger {
        height: 28px;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 0 10px;
        border: 0;
        border-radius: 0;
        background: transparent;
        color: #e2e8f0;
        font-size: 12px;
        line-height: 1;
        cursor: pointer;
        max-width: 390px;
        transition: background-color 0.12s ease, color 0.12s ease;
      }
      .cvc-se-ftrigger:hover {
        background: rgba(30, 41, 59, 0.45);
      }
      .cvc-se-oar-dots {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        flex-shrink: 0;
      }
      .cvc-se-oar-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: #334155;
        flex-shrink: 0;
      }
      .cvc-se-oar-dot.is-done {
        background: #34d399;
      }
      .cvc-se-oar-dot.is-rejected {
        background: #fb7185;
        box-shadow: 0 0 4px rgba(251, 113, 133, 0.55);
      }
      .cvc-se-oar-dot.is-todo {
        background: #94a3b8;
      }
      .cvc-se-oar-dot.is-none {
        background: #334155;
      }
      .cvc-se-fnum {
        display: inline-flex;
        align-items: baseline;
        gap: 2px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .cvc-se-fnum-cur {
        font-weight: 700;
        color: #f8fafc;
      }
      .cvc-se-ftrigger.is-current-filtered .cvc-se-fnum-cur {
        color: #fde68a;
      }
      .cvc-se-fnum-tot {
        font-weight: 500;
        color: #64748b;
      }
      .cvc-se-fname {
        color: #94a3b8;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-variant-numeric: tabular-nums;
        font-size: 11.5px;
        padding-left: 7px;
        border-left: 1px solid rgba(51, 65, 85, 0.65);
        max-width: 88px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .cvc-se-fname:empty {
        display: none;
      }
      .cvc-se-fbar-rev {
        display: inline-flex;
        align-items: center;
        border-radius: 999px;
        padding: 1px 6px;
        font-size: 10px;
        font-weight: 700;
        border: 1px solid rgba(251, 191, 36, 0.42);
        background: rgba(245, 158, 11, 0.18);
        color: #fcd34d;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .cvc-se-fbar-empty {
        border-radius: 999px;
        padding: 1px 6px;
        font-size: 10px;
        font-weight: 700;
        border: 1px solid rgba(244, 63, 94, 0.48);
        background: rgba(244, 63, 94, 0.2);
        color: #fda4af;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .cvc-se-fbadge {
        border-radius: 999px;
        padding: 1px 6px;
        font-size: 10px;
        font-weight: 600;
        border: 1px solid rgba(245, 158, 11, 0.35);
        background: rgba(245, 158, 11, 0.15);
        color: #fbbf24;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .cvc-se-fchev {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #64748b;
        flex-shrink: 0;
        transition: transform 0.16s ease, color 0.12s ease;
      }
      .cvc-se-nav-bar.is-open .cvc-se-fchev {
        transform: rotate(180deg);
        color: #38bdf8;
      }
      .cvc-se-filtered-banner {
        position: fixed;
        pointer-events: none;
        display: none;
        align-items: center;
        gap: 7px;
        z-index: 44;
        padding: 5px 12px;
        border-radius: 999px;
        border: 1px solid rgba(251, 191, 36, 0.95);
        background: rgba(180, 83, 9, 0.94);
        color: #fef3c7;
        font-size: 11.5px;
        font-weight: 700;
        letter-spacing: 0.01em;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(6px);
        white-space: nowrap;
      }
      .cvc-se-filtered-banner.is-visible {
        display: inline-flex;
      }
      .cvc-se-filtered-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #fbbf24;
        box-shadow: 0 0 8px rgba(251, 191, 36, 0.95);
        flex-shrink: 0;
      }
      .cvc-se-filtered-sub {
        font-weight: 500;
        color: #fde68a;
        font-size: 10.5px;
      }
      .cvc-se-fmenu {
        position: fixed;
        z-index: 60;
        width: 326px;
        max-height: 0;
        opacity: 0;
        visibility: hidden;
        overflow: hidden;
        pointer-events: none;
        border-radius: 8px;
        border: 1px solid #1e293b;
        background: rgba(2, 6, 23, 0.96);
        backdrop-filter: blur(12px);
        box-shadow: 0 14px 34px rgba(0, 0, 0, 0.72);
        transition: max-height 0.16s ease, opacity 0.13s ease, transform 0.14s ease, visibility 0.16s ease;
        transform: translateY(-6px);
        display: flex;
        flex-direction: column;
      }
      .cvc-se-fmenu.is-open {
        max-height: var(--cvc-fmenu-max-h, 360px);
        opacity: var(--cvc-fmenu-opacity, 0.97);
        visibility: visible;
        pointer-events: auto;
        transform: translateY(0);
      }
      .cvc-se-fmenu-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 9px 6px;
        border-bottom: 1px solid rgba(30, 41, 59, 0.85);
        font-size: 11px;
        font-weight: 600;
        color: #e2e8f0;
      }
      .cvc-se-fmenu-head-right {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 10px;
        color: #64748b;
        font-weight: 500;
      }
      .cvc-se-fmenu-close {
        width: 18px;
        height: 18px;
        padding: 0;
        border-radius: 4px;
        border: 0;
        background: transparent;
        color: #64748b;
        font-size: 13px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.12s ease, color 0.12s ease;
      }
      .cvc-se-fmenu-close:hover {
        background: rgba(30, 41, 59, 0.85);
        color: #f8fafc;
      }
      .cvc-se-fsearch-wrap {
        padding: 6px 6px 4px;
        border-bottom: 1px solid rgba(30, 41, 59, 0.6);
      }
      .cvc-se-fsearch {
        width: 100%;
        height: 24px;
        padding: 0 8px;
        border-radius: 5px;
        border: 1px solid rgba(30, 41, 59, 0.95);
        background: rgba(15, 23, 42, 0.85);
        color: #e2e8f0;
        font-size: 11px;
        outline: none;
        box-sizing: border-box;
        transition: border-color 0.12s ease;
      }
      .cvc-se-fsearch::placeholder {
        color: #475569;
      }
      .cvc-se-fsearch:focus {
        border-color: #38bdf8;
      }
      .cvc-se-fchips {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
        padding: 5px 6px 5px;
        border-bottom: 1px solid rgba(30, 41, 59, 0.6);
      }
      .cvc-se-fchip {
        height: 20px;
        padding: 0 7px;
        border-radius: 999px;
        border: 1px solid rgba(51, 65, 85, 0.85);
        background: rgba(15, 23, 42, 0.75);
        color: #94a3b8;
        font-size: 10px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
      }
      .cvc-se-fchip:hover {
        border-color: #475569;
        color: #e2e8f0;
      }
      .cvc-se-fchip.is-active {
        border-color: rgba(56, 189, 248, 0.75);
        background: rgba(14, 116, 144, 0.35);
        color: #e0f2fe;
      }
      .cvc-se-fchip-cnt {
        color: #64748b;
        font-variant-numeric: tabular-nums;
      }
      .cvc-se-fchip.is-active .cvc-se-fchip-cnt {
        color: #7dd3fc;
      }
      .cvc-se-fmenu-list {
        overflow-y: auto;
        max-height: calc(var(--cvc-fmenu-max-h, 360px) - 98px);
        padding: 4px;
        display: flex;
        flex-direction: column;
        gap: 1px;
        scrollbar-width: thin;
        scrollbar-color: rgba(100, 116, 139, 0.45) transparent;
      }
      .cvc-se-fmenu-list::-webkit-scrollbar {
        width: 5px;
      }
      .cvc-se-fmenu-list::-webkit-scrollbar-thumb {
        background: rgba(100, 116, 139, 0.45);
        border-radius: 999px;
      }
      .cvc-se-fitem {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 5px 8px;
        border-radius: 5px;
        border: 0;
        background: transparent;
        color: #cbd5e1;
        font-size: 11px;
        text-align: left;
        cursor: pointer;
        transition: background-color 0.1s ease, color 0.1s ease;
      }
      .cvc-se-fitem:hover {
        background: rgba(30, 41, 59, 0.72);
        color: #f8fafc;
      }
      .cvc-se-fitem.is-filtered {
        color: #64748b;
      }
      .cvc-se-fitem.is-filtered:hover {
        background: rgba(51, 65, 85, 0.32);
        color: #94a3b8;
      }
      .cvc-se-fitem.is-current {
        background: rgba(16, 185, 129, 0.14);
        color: #ecfdf5;
      }
      .cvc-se-fitem.is-current.is-filtered {
        background: rgba(245, 158, 11, 0.14);
        color: #fde68a;
      }
      .cvc-se-fitem-left {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .cvc-se-fitem-dot {
        width: 5px;
        height: 5px;
        border-radius: 999px;
        background: transparent;
        flex-shrink: 0;
      }
      .cvc-se-fitem.is-current .cvc-se-fitem-dot {
        background: #10b981;
      }
      .cvc-se-fitem.is-current.is-filtered .cvc-se-fitem-dot {
        background: #f59e0b;
      }
      .cvc-se-fitem-idx {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-variant-numeric: tabular-nums;
        font-weight: 600;
        font-size: 10.5px;
        color: #64748b;
        min-width: 28px;
        flex-shrink: 0;
      }
      .cvc-se-fitem.is-current .cvc-se-fitem-idx {
        color: #34d399;
        font-weight: 700;
      }
      .cvc-se-fitem.is-current.is-filtered .cvc-se-fitem-idx {
        color: #fbbf24;
      }
      .cvc-se-fitem-lbl {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-variant-numeric: tabular-nums;
        text-align: right;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
        color: #e2e8f0;
      }
      .cvc-se-fitem.is-current .cvc-se-fitem-lbl {
        color: #ecfdf5;
        font-weight: 600;
      }
      .cvc-se-fitem.is-filtered .cvc-se-fitem-lbl {
        color: #64748b;
      }
      .cvc-se-fitem-tag {
        flex-shrink: 0;
        border-radius: 4px;
        padding: 1px 5px;
        font-size: 9px;
        font-weight: 600;
        background: rgba(100, 116, 139, 0.22);
        color: #94a3b8;
      }
      .cvc-se-fitem-empty {
        flex-shrink: 0;
        border-radius: 4px;
        padding: 1px 5px;
        font-size: 9px;
        font-weight: 700;
        border: 1px solid rgba(244, 63, 94, 0.42);
        background: rgba(244, 63, 94, 0.16);
        color: #fda4af;
      }
      .cvc-se-fitem-right {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
        min-width: 0;
      }
      .cvc-se-fitem-rev {
        flex-shrink: 0;
        border-radius: 999px;
        padding: 0 5px;
        font-size: 9.5px;
        font-weight: 700;
        line-height: 1.5;
        border: 1px solid rgba(251, 191, 36, 0.4);
        background: rgba(245, 158, 11, 0.18);
        color: #fcd34d;
        font-variant-numeric: tabular-nums;
      }
      /* Compact Review Controls & Drawer inside Simplify Edit HUD */
      .cvc-se-rev-controls {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-left: 2px;
      }
      .cvc-se-rev-toggle {
        height: 25px;
        padding: 0 8px;
        border-radius: 6px;
        border: 1px solid rgba(51, 65, 85, 0.9);
        background: rgba(15, 23, 42, 0.9);
        color: #cbd5e1;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: border-color 0.12s ease, background-color 0.12s ease, color 0.12s ease;
      }
      .cvc-se-rev-toggle:hover {
        border-color: #475569;
        color: #f8fafc;
      }
      .cvc-se-rev-toggle.is-open {
        border-color: rgba(56, 189, 248, 0.65);
        background: rgba(14, 116, 144, 0.3);
        color: #e0f2fe;
      }
      .cvc-se-rev-toggle.is-armed {
        border-color: rgba(251, 191, 36, 0.8);
        background: rgba(180, 83, 9, 0.32);
        color: #fde68a;
      }
      .cvc-se-rev-badge {
        border-radius: 999px;
        padding: 0 5px;
        font-size: 9.5px;
        font-weight: 700;
        line-height: 1.45;
        background: rgba(245, 158, 11, 0.24);
        color: #fcd34d;
        font-variant-numeric: tabular-nums;
      }
      .cvc-se-rev-badge:empty {
        display: none;
      }
      .cvc-se-rev-vis {
        width: 25px;
        height: 25px;
        padding: 0;
        border-radius: 6px;
        border: 1px solid rgba(51, 65, 85, 0.9);
        background: rgba(15, 23, 42, 0.9);
        color: #94a3b8;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: border-color 0.12s ease, background-color 0.12s ease, color 0.12s ease;
      }
      .cvc-se-rev-vis:hover {
        border-color: #475569;
        color: #f8fafc;
      }
      .cvc-se-rev-vis.is-hidden {
        border-color: rgba(245, 158, 11, 0.65);
        background: rgba(120, 53, 15, 0.38);
        color: #fbbf24;
      }
      .cvc-se-review-drawer {
        display: none;
        flex-direction: column;
        gap: 6px;
        padding-top: 6px;
        border-top: 1px solid rgba(30, 41, 59, 0.85);
        min-width: 280px;
      }
      .cvc-se-review-drawer.is-open {
        display: flex;
      }
      .cvc-se-rev-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        font-size: 10.5px;
        color: #94a3b8;
      }
      .cvc-se-rev-head-left {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .cvc-se-rev-title {
        font-weight: 700;
        color: #e2e8f0;
      }
      .cvc-se-rev-role {
        border-radius: 999px;
        padding: 1px 6px;
        font-size: 9px;
        font-weight: 700;
        border: 1px solid rgba(51, 65, 85, 0.85);
        background: rgba(30, 41, 59, 0.7);
        color: #94a3b8;
      }
      .cvc-se-rev-role.is-reviewer {
        border-color: rgba(16, 185, 129, 0.42);
        background: rgba(16, 185, 129, 0.16);
        color: #6ee7b7;
      }
      .cvc-se-rev-hint {
        color: #fde68a;
        font-size: 10px;
        font-weight: 600;
      }
      .cvc-se-rev-disarm {
        height: 19px;
        padding: 0 6px;
        border-radius: 4px;
        border: 1px solid rgba(251, 191, 36, 0.45);
        background: rgba(180, 83, 9, 0.25);
        color: #fde68a;
        font-size: 9.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .cvc-se-rev-types {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
      }
      .cvc-se-rev-chip {
        height: 22px;
        padding: 0 7px;
        border-radius: 5px;
        border: 1px solid rgba(51, 65, 85, 0.9);
        background: rgba(15, 23, 42, 0.85);
        color: #cbd5e1;
        font-size: 10.5px;
        font-weight: 500;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: border-color 0.12s ease, background-color 0.12s ease, color 0.12s ease;
      }
      .cvc-se-rev-chip:hover {
        border-color: #64748b;
        color: #f8fafc;
      }
      .cvc-se-rev-chip.is-armed {
        border-color: rgba(251, 191, 36, 0.85);
        background: rgba(245, 158, 11, 0.18);
        color: #fef3c7;
        font-weight: 700;
      }
      .cvc-se-rev-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        flex-shrink: 0;
      }
      .cvc-se-rev-arm-detail {
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .cvc-se-rev-arm-detail input,
      .cvc-se-rev-arm-detail select {
        flex: 1;
        min-width: 140px;
        height: 24px;
        border-radius: 5px;
        border: 1px solid #334155;
        background: rgba(15, 23, 42, 0.95);
        color: #e2e8f0;
        font-size: 11px;
        padding: 0 7px;
        outline: none;
      }
      .cvc-se-rev-arm-detail input:focus,
      .cvc-se-rev-arm-detail select:focus {
        border-color: #38bdf8;
      }
      .cvc-se-rev-list {
        display: flex;
        flex-direction: column;
        gap: 3px;
        max-height: 170px;
        overflow-y: auto;
        scrollbar-width: thin;
        scrollbar-color: rgba(100, 116, 139, 0.45) transparent;
      }
      .cvc-se-rev-empty {
        padding: 7px 6px;
        text-align: center;
        color: #64748b;
        font-size: 10.5px;
        border-radius: 5px;
        border: 1px dashed rgba(51, 65, 85, 0.7);
      }
      .cvc-se-rev-row-wrap {
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      .cvc-se-rev-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 4px 6px;
        border-radius: 5px;
        border: 1px solid rgba(30, 41, 59, 0.85);
        background: rgba(15, 23, 42, 0.65);
        color: #cbd5e1;
        font-size: 11px;
        cursor: pointer;
        transition: border-color 0.1s ease, background-color 0.1s ease;
      }
      .cvc-se-rev-item:hover {
        border-color: #475569;
        background: rgba(30, 41, 59, 0.72);
      }
      .cvc-se-rev-item.is-selected {
        border-color: rgba(56, 189, 248, 0.8);
        background: rgba(14, 116, 144, 0.24);
        color: #f0f9ff;
      }
      .cvc-se-rev-item-main {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        flex: 1;
        overflow: hidden;
      }
      .cvc-se-rev-item-txt {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .cvc-se-rev-item-muted {
        color: #64748b;
        font-style: italic;
      }
      .cvc-se-rev-item-actions {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        flex-shrink: 0;
      }
      .cvc-se-rev-cam {
        border-radius: 4px;
        padding: 1px 4px;
        font-size: 9px;
        font-weight: 700;
        background: rgba(30, 41, 59, 0.9);
        color: #94a3b8;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .cvc-se-rev-act {
        width: 19px;
        height: 19px;
        padding: 0;
        border-radius: 4px;
        border: 1px solid rgba(51, 65, 85, 0.75);
        background: rgba(2, 6, 23, 0.7);
        color: #94a3b8;
        font-size: 11px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .cvc-se-rev-act:hover {
        border-color: #38bdf8;
        color: #f8fafc;
      }
      .cvc-se-rev-act.is-del:hover {
        border-color: #fb7185;
        color: #fda4af;
      }
      .cvc-se-rev-edit-row {
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 3px 6px 4px 18px;
      }
      .cvc-se-rev-edit-inp,
      .cvc-se-rev-edit-sel {
        flex: 1;
        min-width: 120px;
        height: 22px;
        border-radius: 4px;
        border: 1px solid #38bdf8;
        background: rgba(2, 6, 23, 0.95);
        color: #e2e8f0;
        font-size: 10.5px;
        padding: 0 6px;
        outline: none;
      }
      .cvc-se-rev-edit-btn {
        height: 22px;
        padding: 0 7px;
        border-radius: 4px;
        border: 1px solid rgba(56, 189, 248, 0.5);
        background: rgba(14, 116, 144, 0.35);
        color: #e0f2fe;
        font-size: 10px;
        font-weight: 600;
        cursor: pointer;
      }
      .cvc-se-rev-edit-btn.is-cancel {
        border-color: #334155;
        background: rgba(15, 23, 42, 0.8);
        color: #94a3b8;
      }
      .cvc-se-fmenu-empty {
        padding: 14px 8px;
        text-align: center;
        font-size: 11px;
        color: #64748b;
      }

      /* Interactive Size Chips (Simplify HUD + Native Sidebar) */
      .cvc-se-size-chip.is-interactive {
        padding: 1px 4px 1px 6px;
        align-items: center;
        cursor: ns-resize;
        transition: border-color 0.12s ease, background-color 0.12s ease;
      }
      .cvc-se-size-chip.is-interactive:hover {
        border-color: rgba(56, 189, 248, 0.72);
        background: rgba(14, 116, 144, 0.22);
      }
      .cvc-se-size-arrows {
        display: inline-flex;
        flex-direction: column;
        gap: 1px;
        margin-left: 2px;
      }
      .cvc-se-size-arrow-btn {
        width: 13px;
        height: 9px;
        padding: 0;
        border: 1px solid rgba(51, 65, 85, 0.9);
        border-radius: 2px;
        background: rgba(15, 23, 42, 0.92);
        color: #94a3b8;
        font-size: 7px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
      .cvc-se-size-arrow-btn:hover {
        border-color: #38bdf8;
        background: rgba(14, 116, 144, 0.55);
        color: #f8fafc;
      }
      .cvc-se-size-step-wrap {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 1px 5px;
        border-radius: 5px;
        border: 1px solid #1e293b;
        background: rgba(15, 23, 42, 0.85);
        color: #94a3b8;
        font-size: 10px;
      }
      .cvc-se-size-step-inp {
        width: 48px;
        height: 18px;
        border: none;
        background: transparent;
        color: #7dd3fc;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10.5px;
        font-weight: 600;
        text-align: center;
        outline: none;
        padding: 0;
      }
      .cvc-se-size-step-inp::-webkit-inner-spin-button,
      .cvc-se-size-step-inp::-webkit-outer-spin-button {
        -webkit-appearance: none;
        margin: 0;
      }

      /* Native aside Size enhancements */
      .cvc-ns-chip {
        align-items: center !important;
        cursor: ns-resize;
        transition: border-color 0.12s ease, background-color 0.12s ease;
      }
      .cvc-ns-chip:hover {
        border-color: rgba(56, 189, 248, 0.75) !important;
        background: rgba(14, 116, 144, 0.18) !important;
      }
      .cvc-ns-arrows {
        display: inline-flex;
        flex-direction: column;
        gap: 1px;
        margin-left: auto;
        flex-shrink: 0;
      }
      .cvc-ns-arrow-btn {
        width: 14px;
        height: 9px;
        padding: 0;
        border: 1px solid rgba(51, 65, 85, 0.9);
        border-radius: 2px;
        background: rgba(15, 23, 42, 0.92);
        color: #94a3b8;
        font-size: 7px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
      .cvc-ns-arrow-btn:hover {
        border-color: #38bdf8;
        background: rgba(14, 116, 144, 0.55);
        color: #f8fafc;
      }
      .cvc-ns-step-row {
        display: flex;
        align-items: center;
        gap: 5px;
        padding: 3px 4px 1px;
        font-size: 10.5px;
        color: #94a3b8;
        font-family: "Segoe UI", system-ui, sans-serif;
      }
      .cvc-ns-step-lbl {
        font-size: 10px;
        font-weight: 600;
        color: #64748b;
      }
      .cvc-ns-step-inp {
        width: 54px;
        height: 20px;
        border-radius: 4px;
        border: 1px solid #334155;
        background: rgba(2, 6, 23, 0.9);
        color: #7dd3fc;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10.5px;
        font-weight: 600;
        text-align: center;
        outline: none;
        padding: 0 3px;
      }
      .cvc-ns-step-inp:focus {
        border-color: #38bdf8;
      }
      .cvc-ns-preset {
        height: 18px;
        padding: 0 5px;
        border-radius: 4px;
        border: 1px solid #1e293b;
        background: rgba(15, 23, 42, 0.85);
        color: #94a3b8;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 9.5px;
        cursor: pointer;
      }
      .cvc-ns-preset:hover {
        border-color: #475569;
        color: #e2e8f0;
      }
      .cvc-ns-preset.is-active {
        border-color: rgba(56, 189, 248, 0.65);
        background: rgba(14, 116, 144, 0.35);
        color: #e0f2fe;
      }
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  function isolateEvents(el) {
    const stopBubble = (e) => {
      e.stopPropagation();
    };
    for (const evtName of ['keydown', 'keyup', 'keypress', 'pointerdown', 'mousedown', 'wheel']) {
      el.addEventListener(evtName, stopBubble, false);
    }
  }

  function ensureRootDom() {
    injectStyle();
    let root = document.getElementById(ROOT_ID);
    if (root && root.isConnected) return root;

    root = document.createElement('div');
    root.id = ROOT_ID;
    root.innerHTML = `
      <div class="cvc-se-hud" id="cvc-se-hud">
        <div class="cvc-se-row1">
          <div class="cvc-se-pos-controls" id="cvc-se-pos-controls">
            <button type="button" class="cvc-se-drag-handle" id="cvc-se-drag-handle" title="Drag Simplify Edit HUD anywhere inside page">&#8942;&#8942;</button>
            <button type="button" class="cvc-se-pos-btn" id="cvc-se-pos-lock" title="Lock / Unlock HUD position">&#128275;</button>
            <button type="button" class="cvc-se-pos-btn" id="cvc-se-pos-reset" title="Reset HUD to default position">&#8634;</button>
          </div>
          <div class="cvc-se-search-wrap" id="cvc-se-search-wrap">
            <input type="text" class="cvc-se-input cvc-se-search" id="cvc-se-search" placeholder="Search ID..." autocomplete="off" spellcheck="false" />
            <button type="button" class="cvc-se-search-clear" id="cvc-se-search-clear" title="Clear search">&times;</button>
            <div class="cvc-se-dropdown" id="cvc-se-dropdown"></div>
          </div>

          <div class="cvc-se-class-group" id="cvc-se-class-group">
            <select class="cvc-se-select cvc-se-select-cat" id="cvc-se-cat" title="Class"></select>
            <select class="cvc-se-select cvc-se-select-sub" id="cvc-se-sub" title="Subclass"></select>
          </div>

          <div class="cvc-se-rev-controls" id="cvc-se-rev-controls">
            <button type="button" class="cvc-se-rev-toggle" id="cvc-se-rev-toggle" title="Toggle compact Review marks drawer">
              <span>Review</span>
              <span class="cvc-se-rev-badge" id="cvc-se-rev-badge"></span>
            </button>
            <button type="button" class="cvc-se-rev-vis" id="cvc-se-rev-vis" title="Show/Hide review bboxes on camera"></button>
          </div>

          <div class="cvc-se-opacity-slot-top" id="cvc-se-opacity-slot-top">
            <div class="cvc-se-opacity-wrap" id="cvc-se-opacity-wrap" title="Adjust Simplify Edit HUD opacity">
              <span>Op</span>
              <input type="range" class="cvc-se-opacity-range" id="cvc-se-opacity" min="25" max="100" step="5" />
              <span id="cvc-se-opacity-val">94%</span>
            </div>
          </div>
        </div>

        <div class="cvc-se-row2" id="cvc-se-row2">
          <div class="cvc-se-row2-left">
            <input type="text" inputmode="numeric" class="cvc-se-input cvc-se-id-edit" id="cvc-se-id-input" placeholder="ID" title="New Tracking ID" autocomplete="off" />
            <button type="button" class="cvc-se-btn" id="cvc-se-id-apply">Apply</button>
          </div>
          <div class="cvc-se-row2-right">
            <div class="cvc-se-size-row" id="cvc-se-size-row"></div>
            <div class="cvc-se-opacity-slot-size" id="cvc-se-opacity-slot-size"></div>
          </div>
        </div>

        <div class="cvc-se-details" id="cvc-se-details">
          <div class="cvc-se-cam-grid" id="cvc-se-cam-grid"></div>
        </div>

        <div class="cvc-se-review-drawer" id="cvc-se-review-drawer"></div>
      </div>

      <div class="cvc-se-filtered-banner" id="cvc-se-filtered-banner" role="status" aria-live="polite"></div>

      <div class="cvc-se-fmenu" id="cvc-se-fmenu">
        <div class="cvc-se-fmenu-head" id="cvc-se-fmenu-head">
          <span>Frames</span>
          <span class="cvc-se-fmenu-head-right">
            <span id="cvc-se-fmenu-hint"></span>
            <button type="button" class="cvc-se-fmenu-close" id="cvc-se-fmenu-close" title="Close frame list">&times;</button>
          </span>
        </div>
        <div class="cvc-se-fsearch-wrap">
          <input type="text" class="cvc-se-fsearch" id="cvc-se-fsearch" placeholder="Filter # or code..." autocomplete="off" spellcheck="false" />
        </div>
        <div class="cvc-se-fchips" id="cvc-se-fchips"></div>
        <div class="cvc-se-fmenu-list" id="cvc-se-fmenu-list"></div>
      </div>

      <div class="cvc-se-bottom-stack" id="cvc-se-bottom-stack">
        <div class="cvc-se-z-bar" id="cvc-se-z-bar" title="Height (Z) Range Filter (Scroll left=Min, right=Max, Shift+Scroll=Move range)">
          <span class="cvc-se-z-lbl"><span class="cvc-se-z-dot"></span>H(Z)</span>
          <div class="cvc-se-z-slider" id="cvc-se-z-slider">
            <div class="cvc-se-z-track"></div>
            <div class="cvc-se-z-fill" id="cvc-se-z-fill"></div>
            <input type="range" step="0.1" class="cvc-se-z-range" id="cvc-se-z-min" title="Min Z (meters)" />
            <input type="range" step="0.1" class="cvc-se-z-range" id="cvc-se-z-max" title="Max Z (meters)" />
          </div>
          <span class="cvc-se-z-val" id="cvc-se-z-val">All</span>
          <button type="button" class="cvc-se-z-btn" id="cvc-se-z-btn" title="Enable / Disable Height (Z) Filter">On</button>
        </div>
      </div>
    `;

    document.body.appendChild(root);

    const hudEl = root.querySelector('#cvc-se-hud');
    const fmenuEl = root.querySelector('#cvc-se-fmenu');
    const zBarEl = root.querySelector('#cvc-se-z-bar');
    isolateEvents(hudEl);
    isolateEvents(fmenuEl);
    isolateEvents(zBarEl);

    wireHudEvents(root);
    return root;
  }

  function findPcdViewportEl() {
    if (cachedPcdEl && isVisible(cachedPcdEl)) {
      return cachedPcdEl;
    }
    const canvases = Array.from(document.querySelectorAll('main canvas'));
    let bestCanvas = null;
    let bestArea = 0;
    for (const c of canvases) {
      if (!isVisible(c)) continue;
      if (c.closest && c.closest('main .grid.grid-cols-6')) continue;
      const r = c.getBoundingClientRect();
      if (r.width < 200 || r.height < 160) continue;
      const area = r.width * r.height;
      if (area > bestArea) {
        bestArea = area;
        bestCanvas = c;
      }
    }
    if (!bestCanvas) {
      cachedPcdEl = null;
      return null;
    }
    cachedPcdEl = bestCanvas.closest('div.relative') || bestCanvas.parentElement || bestCanvas;
    return cachedPcdEl;
  }

  let mainObsDebounceTimer = 0;

  function ensureAsideObjectsTabActive() {
    if (isJumpLocked()) return;
    const now = Date.now();
    if (now - ensureTabCooldownAt < 400) return;
    const aside = document.querySelector('aside');
    if (!aside) return;
    const tabBtns = Array.from(aside.querySelectorAll('button[aria-label]'));
    const objBtn = tabBtns.find((btn) => {
      const lbl = String(btn.getAttribute('aria-label') || '').trim().toLowerCase();
      return lbl === 'objects' || lbl.includes('objects') || lbl === '객체' || lbl.includes('객체');
    });
    if (objBtn && objBtn.getAttribute('aria-pressed') !== 'true') {
      ensureTabCooldownAt = now;
      objBtn.click();
    }
  }

  function readActive2DBoxCameraName() {
    const main = document.querySelector('main');
    if (!main) return '';

    const extractTileCamName = (tile) => {
      if (!tile) return '';
      const svgLbl = tile.querySelector('svg[aria-label]');
      if (svgLbl) {
        const lbl = String(svgLbl.getAttribute('aria-label') || '').trim();
        if (lbl) return lbl.toUpperCase();
      }
      const imgAlt = tile.querySelector('img[alt]');
      if (imgAlt) {
        const alt = String(imgAlt.getAttribute('alt') || '').trim();
        if (alt) return alt.toUpperCase();
      }
      for (const el of tile.querySelectorAll('div, span, button')) {
        const txt = String(el.textContent || '').trim().toUpperCase();
        if (/^(FRONT|REAR|LEFT|RIGHT|CAMERA\d+)$/.test(txt)) {
          return txt;
        }
      }
      return '';
    };

    for (const sp of main.querySelectorAll('span')) {
      if (sp.textContent && sp.textContent.trim() === '2D BOX') {
        const name = extractTileCamName(sp.parentElement);
        if (name) return name;
      }
    }

    const skyBox = main.querySelector('div.border-sky-400');
    if (skyBox) {
      return extractTileCamName(skyBox.parentElement || skyBox);
    }

    return '';
  }

  function sortCamerasCanonical(cameras) {
    return cameras
      .map((cam, idx) => ({
        cam,
        idx,
        rank: Object.prototype.hasOwnProperty.call(CAM_ORDER, cam.name.toUpperCase())
          ? CAM_ORDER[cam.name.toUpperCase()]
          : 100 + idx,
      }))
      .sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx))
      .map((x) => x.cam);
  }

  function readAsideObjectDom() {
    const aside = document.querySelector('aside');
    const empty = {
      hasSingleSelection: false,
      idInputEl: null,
      idValue: '',
      idDisabled: false,
      catSelectEl: null,
      subSelectEl: null,
      catValue: '',
      subValue: '',
      catDisabled: true,
      subDisabled: true,
      catOptions: [],
      subOptions: [],
      sizeDims: [],
      sizeTitle: '',
      exemptCheckboxEl: null,
      exemptChecked: false,
      exemptDisabled: true,
      exemptTitle: '',
      cameras: [],
    };
    if (!aside) return empty;

    const idInputEl = aside.querySelector('input[inputmode="numeric"]');
    if (!idInputEl) return empty;

    const allSelects = Array.from(aside.querySelectorAll('select'));
    const pairSelects = allSelects.filter((sel) =>
      !Array.from(sel.options || []).some((opt) => opt.value === '__ALL__')
    );
    const catSelectEl = pairSelects[0] || null;
    const subSelectEl = pairSelects[1] || null;

    const mapOpts = (sel) =>
      sel
        ? Array.from(sel.options || []).map((o) => ({ value: o.value, text: o.textContent || '' }))
        : [];

    const sizeDims = [];
    let sizeTitle = '';
    let exemptCheckboxEl = null;
    let exemptChecked = false;
    let exemptDisabled = true;
    let exemptTitle = '';

    const spans = Array.from(aside.querySelectorAll('span'));
    const lAnchor = spans.find((sp) => {
      if (sp.closest('#cvc-simplify-root')) return false;
      const ch = sp.children;
      return ch && ch.length >= 2 && ch[0].textContent.trim() === 'L';
    });
    if (lAnchor && lAnchor.parentElement) {
      const dimRow = lAnchor.parentElement;
      const chipEls = Array.from(dimRow.children);
      for (const chip of chipEls) {
        if (!chip.children || chip.children.length < 2) continue;
        const axisLbl = chip.children[0].textContent.trim();
        const valText = chip.children[1].textContent.trim();
        const cls = String(chip.className || '');
        sizeDims.push({
          axis: axisLbl,
          value: valText,
          violated: cls.includes('rose'),
          exempt: cls.includes('amber') && valText.length > 0 && cls.includes('/40'),
          linked: cls.includes('amber') && !cls.includes('/40'),
          title: chip.getAttribute('title') || '',
        });
      }
      const sizeBox = dimRow.parentElement;
      if (sizeBox) {
        const cb = sizeBox.querySelector('input[type="checkbox"]');
        if (cb) {
          exemptCheckboxEl = cb;
          exemptChecked = Boolean(cb.checked);
          exemptDisabled = Boolean(cb.disabled);
          const lbl = cb.closest('label');
          exemptTitle = (lbl && lbl.getAttribute('title')) || '';
        }
        const pWarn = sizeBox.querySelector('p');
        if (pWarn) sizeTitle = (pWarn.textContent || '').trim();
      }
    }

    const rawCameras = [];
    const liNodes = Array.from(aside.querySelectorAll('li'));
    for (const li of liNodes) {
      const numInputs = Array.from(li.querySelectorAll('input[type="number"]'));
      if (numInputs.length < 2) continue;
      const leftSpan = li.firstElementChild;
      const nameSpan = leftSpan ? leftSpan.querySelector('span') : null;
      const camName = (nameSpan ? nameSpan.textContent : '').trim();
      if (!camName) continue;

      const badges = leftSpan ? Array.from(leftSpan.querySelectorAll('span')).slice(1) : [];
      let statusKind = '';
      let statusText = '';
      for (const b of badges) {
        const cls = String(b.className || '');
        if (cls.includes('rose')) {
          statusKind = 'hidden';
          statusText = (b.textContent || '').trim();
        } else if (cls.includes('sky')) {
          statusKind = 'adj';
          statusText = (b.textContent || '').trim();
        }
      }

      const recoupleBtn = li.querySelector('button');
      const wrapInput = (inp) => ({
        el: inp,
        value: inp.value,
        min: inp.min || '0',
        max: inp.max || '3',
        disabled: Boolean(inp.disabled),
        missing: String(inp.className || '').includes('amber'),
        title: inp.getAttribute('title') || '',
      });

      rawCameras.push({
        name: camName,
        statusKind,
        statusText,
        t: wrapInput(numInputs[0]),
        o: wrapInput(numInputs[1]),
        recoupleEl: recoupleBtn || null,
        recoupleTitle: recoupleBtn ? (recoupleBtn.getAttribute('title') || 'Recouple') : '',
      });
    }

    return {
      hasSingleSelection: true,
      idInputEl,
      idValue: idInputEl.value,
      idDisabled: Boolean(idInputEl.disabled),
      catSelectEl,
      subSelectEl,
      catValue: catSelectEl ? catSelectEl.value : '',
      subValue: subSelectEl ? subSelectEl.value : '',
      catDisabled: catSelectEl ? Boolean(catSelectEl.disabled) : true,
      subDisabled: subSelectEl ? Boolean(subSelectEl.disabled) : true,
      catOptions: mapOpts(catSelectEl),
      subOptions: mapOpts(subSelectEl),
      sizeDims,
      sizeTitle,
      exemptCheckboxEl,
      exemptChecked,
      exemptDisabled,
      exemptTitle,
      cameras: sortCamerasCanonical(rawCameras),
    };
  }

  function readAsideObjectTOBadges() {
    const map = new Map();
    const aside = document.querySelector('aside');
    if (!aside) return map;
    for (const btn of aside.querySelectorAll('ul li > button')) {
      const leftSpan = btn.firstElementChild;
      const tidSpan = leftSpan ? leftSpan.querySelector('span') : null;
      const tidRaw = tidSpan ? String(tidSpan.textContent || '').trim() : '';
      if (!/^\d+$/.test(tidRaw)) continue;
      const tid = Number(tidRaw);
      let hasTO = false;
      let toTitle = '';
      for (const sp of leftSpan.querySelectorAll('span')) {
        if (String(sp.textContent || '').trim() === 'T/O') {
          hasTO = true;
          toTitle = sp.getAttribute('title') || '';
          break;
        }
      }
      map.set(tid, { hasTO, toTitle });
    }
    return map;
  }

  function renderSearchDropdown(root) {
    const ddEl = root.querySelector('#cvc-se-dropdown');
    const searchEl = root.querySelector('#cvc-se-search');
    const clearEl = root.querySelector('#cvc-se-search-clear');
    const q = String(searchEl.value || '').trim().toLowerCase();
    clearEl.classList.toggle('is-show', q.length > 0);
    ddEl.classList.toggle('is-open', searchDropdownOpen);
    if (!searchDropdownOpen) return;

    const selSet = new Set(latestSnapshot.selectedTrackingIds || []);
    const asideTO = readAsideObjectTOBadges();
    const objs = Array.isArray(latestSnapshot.objects) ? latestSnapshot.objects : [];
    const filtered = q
      ? objs.filter((o) => {
          const tidStr = String(o.trackingId);
          const catStr = String(o.category || '').toLowerCase();
          const subStr = String(o.subClass || '').toLowerCase();
          const hasTO = asideTO.has(o.trackingId) ? asideTO.get(o.trackingId).hasTO : Boolean(o.missingTO);
          return tidStr.includes(q) || catStr.includes(q) || subStr.includes(q) || (hasTO && (q === 't/o' || q === 'to'));
        })
      : objs;

    if (filtered.length === 0) {
      ddEl.innerHTML = `<div class="cvc-se-dd-empty">${objs.length === 0 ? 'No objects in frame' : 'No matching ID'}</div>`;
      return;
    }

    ddEl.innerHTML = '';
    for (const o of filtered) {
      const asideInfo = asideTO.get(o.trackingId);
      const isMissingTO = asideInfo ? asideInfo.hasTO : Boolean(o.missingTO);
      const toViews = Array.isArray(o.missingTOViews) && o.missingTOViews.length > 0
        ? ` (${o.missingTOViews.join(', ')})`
        : '';
      const toTitle = (asideInfo && asideInfo.toTitle) || `Missing T/O${toViews}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cvc-se-dd-item' + (selSet.has(o.trackingId) ? ' is-selected' : '');

      const left = document.createElement('span');
      left.className = 'cvc-se-dd-left';

      const tidSp = document.createElement('span');
      tidSp.className = 'cvc-se-dd-tid';
      tidSp.textContent = `#${o.trackingId}`;
      left.appendChild(tidSp);

      const catSp = document.createElement('span');
      catSp.className = 'cvc-se-dd-cat' + (!o.category ? ' is-unspec' : '');
      catSp.textContent = o.category || 'Unspecified';
      left.appendChild(catSp);

      if (isMissingTO) {
        const toSp = document.createElement('span');
        toSp.className = 'cvc-se-dd-to';
        toSp.textContent = 'T/O';
        toSp.title = toTitle;
        left.appendChild(toSp);
      }

      const right = document.createElement('span');
      right.className = 'cvc-se-dd-sub';
      right.textContent = o.subClass || '';

      btn.appendChild(left);
      btn.appendChild(right);
      btn.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('cvc-simplify-select-id', { detail: { trackingId: o.trackingId } }));
        searchDropdownOpen = false;
        ddEl.classList.remove('is-open');
        searchEl.blur();
        scheduleSnapshotRequest();
        scheduleRender();
      });
      ddEl.appendChild(btn);
    }
  }

  function getActiveSeqFilterEntry() {
    let seq = String(latestSnapshot.sequenceName || '').trim().toLowerCase();
    if (!seq && D && typeof D.readAdoState === 'function') {
      seq = String((D.readAdoState() && D.readAdoState().sequenceName) || '').trim().toLowerCase();
    }
    if (!seq || !appliedFiltersMap || typeof appliedFiltersMap !== 'object') return null;
    return appliedFiltersMap[seq] || null;
  }

  function buildExcludedFrameSet(filterEntry, totalFrames) {
    const excluded = new Set();
    if (!filterEntry) return excluded;
    if (Array.isArray(filterEntry.excludedNums) && filterEntry.excludedNums.length > 0) {
      for (const n of filterEntry.excludedNums) excluded.add(Number(n));
      return excluded;
    }
    if (filterEntry.appliedText && Array.isArray(filterEntry.checkNums) && filterEntry.checkNums.length > 0 && totalFrames > 0) {
      const checkSet = new Set(filterEntry.checkNums.map(Number));
      for (let f = 1; f <= totalFrames; f++) {
        if (!checkSet.has(f)) excluded.add(f);
      }
    }
    return excluded;
  }

  function buildEmptyFrameSet(filterEntry) {
    const emptySet = new Set();
    if (!filterEntry || !Array.isArray(filterEntry.emptyFrames)) return emptySet;
    for (const n of filterEntry.emptyFrames) {
      const num = Number(n);
      if (Number.isInteger(num) && num > 0) emptySet.add(num);
    }
    return emptySet;
  }

  function getWorkStatusDotMeta(works) {
    const defs = [
      { role: 'OBJECT', short: 'O' },
      { role: 'ATTRIBUTE', short: 'A' },
      { role: 'REVIEW', short: 'R' },
    ];
    let hasRejected = false;
    let allDone = true;
    const tipParts = [];
    const dots = defs.map(({ role, short }) => {
      const info = works && works[role] ? works[role] : null;
      const status = info && info.status ? String(info.status).toUpperCase() : 'NONE';
      const worker = info && info.worker ? String(info.worker) : '';
      let colorClass = 'is-none';
      if (status === 'DONE') colorClass = 'is-done';
      else if (status === 'REJECTED') {
        colorClass = 'is-rejected';
        hasRejected = true;
      } else if (status === 'TODO') {
        colorClass = 'is-todo';
      }
      if (status !== 'DONE') allDone = false;
      const title = `${short}: ${status}${worker ? ` (${worker})` : ''}`;
      tipParts.push(title);
      return { role, short, status, colorClass, title };
    });
    return { dots, hasRejected, allDone, tooltip: tipParts.join(' · ') };
  }

  function fillOarDotsEl(container, works) {
    if (!container) return { hasRejected: false, allDone: false, tooltip: '' };
    const meta = getWorkStatusDotMeta(works);
    container.title = meta.tooltip;
    const existing = container.children;
    if (existing.length !== 3) {
      container.textContent = '';
      for (const d of meta.dots) {
        const sp = document.createElement('span');
        sp.className = `cvc-se-oar-dot ${d.colorClass}`;
        sp.title = d.title;
        container.appendChild(sp);
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const d = meta.dots[i];
        const sp = existing[i];
        sp.className = `cvc-se-oar-dot ${d.colorClass}`;
        sp.title = d.title;
      }
    }
    return meta;
  }

  function makeEyeSvg(visible, sizePx) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(sizePx));
    svg.setAttribute('height', String(sizePx));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    if (visible) {
      const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p1.setAttribute('d', 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0');
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', '12');
      c.setAttribute('cy', '12');
      c.setAttribute('r', '3');
      svg.appendChild(p1);
      svg.appendChild(c);
    } else {
      const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p1.setAttribute('d', 'M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49');
      const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p2.setAttribute('d', 'M14.084 14.158a3 3 0 0 1-4.242-4.242');
      const p3 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p3.setAttribute('d', 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143');
      const ln = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      ln.setAttribute('d', 'm2 2 20 20');
      svg.appendChild(p1);
      svg.appendChild(p2);
      svg.appendChild(p3);
      svg.appendChild(ln);
    }
    return svg;
  }

  function findAsideTabBtnByHints(aside, hints) {
    if (!aside) return null;
    for (const btn of aside.querySelectorAll('button')) {
      if (!btn.isConnected) continue;
      const lbl = String(btn.getAttribute('aria-label') || btn.getAttribute('title') || btn.textContent || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      if (hints.includes(lbl)) return btn;
    }
    return null;
  }

  function ensureNativeZFilterState(wantOn) {
    const now = Date.now();
    if (now - nativeZCooldownAt < 350) return;
    if (Boolean(latestSnapshot.nativeZFilterOn) === Boolean(wantOn)) return;
    const aside = document.querySelector('aside');
    if (!aside) return;

    nativeZCooldownAt = now;
    const collapsedNow = isAsideCollapsed();
    const prevActiveBtn = Array.from(aside.querySelectorAll('button[aria-pressed="true"]')).find((b) =>
      b.getAttribute('aria-label')
    );

    const clickTargetBtn = (rootAside) => {
      const wantLabel = wantOn ? 'on' : 'off';
      for (const sp of rootAside.querySelectorAll('span')) {
        if (!sp.isConnected) continue;
        const txt = String(sp.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (!ZFILTER_ROW_HINTS.some((h) => txt.includes(h))) continue;
        let cur = sp.parentElement;
        for (let d = 0; cur && d < 4; d++) {
          if (cur.tagName === 'ASIDE') break;
          const btn = Array.from(cur.querySelectorAll('button')).find(
            (b) => b.isConnected && String(b.textContent || '').trim().toLowerCase() === wantLabel
          );
          if (btn) {
            btn.click();
            return true;
          }
          cur = cur.parentElement;
        }
      }
      return false;
    };

    if (clickTargetBtn(aside)) {
      scheduleSnapshotRequest();
      return;
    }

    const settingsBtn = findAsideTabBtnByHints(aside, SETTINGS_TAB_HINTS);
    if (!settingsBtn) return;
    settingsBtn.click();
    window.setTimeout(() => {
      if (isJumpLocked()) return;
      const liveAside = document.querySelector('aside');
      if (liveAside) clickTargetBtn(liveAside);
      window.setTimeout(() => {
        if (isJumpLocked()) return;
        const a2 = document.querySelector('aside');
        if (!a2) return;
        if (collapsedNow) {
          const objBtn = findAsideTabBtnByHints(a2, OBJECTS_TAB_HINTS);
          if (objBtn && objBtn.getAttribute('aria-pressed') !== 'true') objBtn.click();
        } else if (prevActiveBtn && prevActiveBtn.isConnected && prevActiveBtn.getAttribute('aria-pressed') !== 'true') {
          prevActiveBtn.click();
        }
        scheduleSnapshotRequest();
        scheduleRender();
      }, 60);
    }, 60);
  }

  function getZBoundsPair() {
    const raw = Array.isArray(latestSnapshot.pcdZBounds) && latestSnapshot.pcdZBounds.length === 2
      ? latestSnapshot.pcdZBounds
      : [-5, 10];
    let bMin = Math.floor(raw[0] * 10) / 10;
    let bMax = Math.ceil(raw[1] * 10) / 10;
    if (!Number.isFinite(bMin) || !Number.isFinite(bMax) || bMin >= bMax) {
      bMin = -5;
      bMax = 10;
    }
    if (savedZ.minZ !== null && savedZ.maxZ !== null) {
      bMin = Math.min(bMin, Math.floor(savedZ.minZ * 10) / 10);
      bMax = Math.max(bMax, Math.ceil(savedZ.maxZ * 10) / 10);
    }
    return [bMin, bMax];
  }

  function applyMiniZRange(minVal, maxVal, enableFlag, immediatePersist = false) {
    const cleanMin = Number(Number(minVal).toFixed(1));
    const cleanMax = Number(Number(maxVal).toFixed(1));
    savedZ = {
      enabled: Boolean(enableFlag && cleanMin < cleanMax),
      minZ: cleanMin,
      maxZ: cleanMax,
    };

    if (savedZ.enabled && !savedZFilterOpt) {
      savedZFilterOpt = true;
      try {
        chrome.storage.local.get(BETTER_STORAGE_KEY, (data) => {
          const next = Object.assign({}, (data && data[BETTER_STORAGE_KEY]) || {}, { savedZFilter: true });
          chrome.storage.local.set({ [BETTER_STORAGE_KEY]: next }, () => {
            void chrome.runtime.lastError;
          });
        });
      } catch {}
    }

    document.documentElement.dataset.cvcSavedZFilter = JSON.stringify(
      savedZ.enabled ? { active: true, minZ: savedZ.minZ, maxZ: savedZ.maxZ } : { active: false }
    );
    window.dispatchEvent(new CustomEvent('cvc-apply-zfilter'));
    ensureNativeZFilterState(savedZ.enabled);

    if (persistZTimer) {
      clearTimeout(persistZTimer);
      persistZTimer = 0;
    }
    const doSave = () => {
      try {
        chrome.storage.local.set({ [ZFILTER_STORAGE_KEY]: savedZ }, () => {
          void chrome.runtime.lastError;
        });
      } catch {}
    };
    if (immediatePersist) {
      doSave();
    } else {
      persistZTimer = window.setTimeout(() => {
        persistZTimer = 0;
        doSave();
      }, 120);
    }
    scheduleRender();
  }

  function renderMiniZBar(root) {
    const zBar = root.querySelector('#cvc-se-z-bar');
    const minEl = root.querySelector('#cvc-se-z-min');
    const maxEl = root.querySelector('#cvc-se-z-max');
    const fillEl = root.querySelector('#cvc-se-z-fill');
    const valEl = root.querySelector('#cvc-se-z-val');
    const btnEl = root.querySelector('#cvc-se-z-btn');
    if (!zBar || !minEl || !maxEl) return;

    const [bMin, bMax] = getZBoundsPair();
    const isActive = Boolean(savedZFilterOpt && savedZ.enabled && savedZ.minZ !== null && savedZ.maxZ !== null);
    const curMin = isActive ? savedZ.minZ : (savedZ.minZ !== null ? savedZ.minZ : bMin);
    const curMax = isActive ? savedZ.maxZ : (savedZ.maxZ !== null ? savedZ.maxZ : bMax);

    zBar.classList.toggle('is-active', isActive);
    minEl.min = String(bMin);
    minEl.max = String(bMax);
    maxEl.min = String(bMin);
    maxEl.max = String(bMax);
    if (document.activeElement !== minEl) minEl.value = String(curMin);
    if (document.activeElement !== maxEl) maxEl.value = String(curMax);

    const span = Math.max(0.1, bMax - bMin);
    const leftPct = Math.max(0, Math.min(100, ((curMin - bMin) / span) * 100));
    const rightPct = Math.max(0, Math.min(100, ((curMax - bMin) / span) * 100));
    fillEl.style.left = `${leftPct.toFixed(1)}%`;
    fillEl.style.width = `${Math.max(0, rightPct - leftPct).toFixed(1)}%`;

    valEl.textContent = isActive ? `${curMin.toFixed(1)}~${curMax.toFixed(1)}m` : 'All Z';
    btnEl.textContent = isActive ? 'Off' : 'On';
  }

  function renderFilteredBanner(root, pcdRect, isFiltered, isEmpty, frameNum, total) {
    const bannerEl = root.querySelector('#cvc-se-filtered-banner');
    if (!bannerEl) return;
    const show = Boolean((isFiltered || isEmpty) && pcdRect);
    bannerEl.classList.toggle('is-visible', show);
    if (!show) return;

    const mainMsg = isFiltered && isEmpty
      ? `\u26a0 FILTERED \u00b7 EMPTY JSON \u00b7 Fr ${frameNum}/${total}`
      : isEmpty
        ? `\u26a0 EMPTY JSON FRAME \u00b7 Fr ${frameNum}/${total}`
        : `\u26a0 FILTERED FRAME \u00b7 Fr ${frameNum}/${total}`;
    const subMsg = isFiltered && isEmpty
      ? '(excluded by Filter & empty_json)'
      : isEmpty
        ? '(marked empty_json by check+)'
        : '(excluded by Filter Frame Process)';
    if (bannerEl.dataset.cvcMain !== mainMsg) {
      bannerEl.dataset.cvcMain = mainMsg;
      bannerEl.textContent = '';
      const dot = document.createElement('span');
      dot.className = 'cvc-se-filtered-dot';
      const txt = document.createElement('span');
      txt.textContent = mainMsg;
      const sub = document.createElement('span');
      sub.className = 'cvc-se-filtered-sub';
      sub.textContent = subMsg;
      bannerEl.appendChild(dot);
      bannerEl.appendChild(txt);
      bannerEl.appendChild(sub);
    }

    const hudEl = root.querySelector('#cvc-se-hud');
    const hudVisible = Boolean(hudEl && hudEl.classList.contains('is-visible'));
    if (hudVisible) {
      bannerEl.style.left = `${Math.round(pcdRect.right - 10)}px`;
      bannerEl.style.transform = 'translateX(-100%)';
    } else {
      bannerEl.style.left = `${Math.round(pcdRect.left + pcdRect.width / 2)}px`;
      bannerEl.style.transform = 'translateX(-50%)';
    }
    bannerEl.style.top = `${Math.round(pcdRect.top + 10)}px`;
    bannerEl.style.opacity = String(Math.max(0.85, hudOpacity));
  }

  function makeNavChevronSvg(dir, sizePx) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(sizePx));
    svg.setAttribute('height', String(sizePx));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    if (dir === 'left') path.setAttribute('d', 'm15 18-6-6 6-6');
    else if (dir === 'right') path.setAttribute('d', 'm9 18 6-6-6-6');
    else path.setAttribute('d', 'm6 9 6 6 6-6');
    svg.appendChild(path);
    return svg;
  }

  function closeFrameMenu(root) {
    frameMenuOpen = false;
    frameFilterQuery = '';
    lastFrameMenuSig = '';
    const r = root || document.getElementById(ROOT_ID);
    const fmenuEl = r ? r.querySelector('#cvc-se-fmenu') : document.getElementById('cvc-se-fmenu');
    if (fmenuEl) {
      fmenuEl.classList.remove('is-open');
      fmenuEl.style.maxHeight = '';
      fmenuEl.style.opacity = '';
      const fsearch = fmenuEl.querySelector('#cvc-se-fsearch');
      if (fsearch && fsearch.value) fsearch.value = '';
    }
    const navBar = document.getElementById('cvc-se-nav-bar');
    if (navBar) navBar.classList.remove('is-open');
  }

  function findNativeFrameNavGroup() {
    const bars = document.querySelectorAll('div.border-b');
    for (const barEl of bars) {
      if (!isVisible(barEl)) continue;
      const inputs = barEl.querySelectorAll('input');
      for (const inp of inputs) {
        if (inp.closest('#cvc-simplify-root')) continue;
        const grp = inp.parentElement;
        if (!grp) continue;
        const sp = Array.from(grp.children).find(
          (ch) => ch.tagName === 'SPAN' && !ch.dataset.cvcInjected && /^\s*\/\s*\d+\s*$/.test(ch.textContent || '')
        );
        if (sp) {
          const prevEl = grp.previousElementSibling;
          const nextEl = grp.nextElementSibling;
          const prevBtn = prevEl && prevEl.tagName === 'BUTTON' ? prevEl : null;
          const nextBtn = nextEl && nextEl.tagName === 'BUTTON' ? nextEl : null;
          return { barEl, groupEl: grp, inputEl: inp, totalSpan: sp, prevBtn, nextBtn };
        }
      }
    }
    return null;
  }

  function cleanupNativeFrameNav() {
    isInjectingNav = true;
    try {
      document.querySelectorAll('.cvc-se-nav-bar[data-cvc-injected="1"]').forEach((el) => el.remove());
      document.querySelectorAll('.cvc-fnav-native-hidden').forEach((el) => {
        el.classList.remove('cvc-fnav-native-hidden');
      });
    } finally {
      isInjectingNav = false;
    }
  }

  function toggleFrameMenuFromNav(root) {
    if (frameMenuOpen) {
      closeFrameMenu(root);
      return;
    }
    frameMenuOpen = true;
    scheduleSnapshotRequest();
    renderFrameSelector(root, findPcdViewportEl()?.getBoundingClientRect() || null);
  }

  function ensureTopFrameNavBar(nav, root) {
    if (!nav || !nav.groupEl || !nav.groupEl.parentElement) return null;
    const parentRow = nav.groupEl.parentElement;
    isInjectingNav = true;
    try {
      if (nav.prevBtn) nav.prevBtn.classList.add('cvc-fnav-native-hidden');
      nav.groupEl.classList.add('cvc-fnav-native-hidden');
      if (nav.nextBtn) nav.nextBtn.classList.add('cvc-fnav-native-hidden');

      let bar = parentRow.querySelector('#cvc-se-nav-bar[data-cvc-injected="1"]');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'cvc-se-nav-bar';
        bar.className = 'cvc-se-nav-bar';
        bar.dataset.cvcInjected = '1';

        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.id = 'cvc-se-fprev';
        prevBtn.className = 'cvc-se-fstep is-prev';
        prevBtn.title = 'Previous frame';
        prevBtn.appendChild(makeNavChevronSvg('left', 14));

        const trigBtn = document.createElement('button');
        trigBtn.type = 'button';
        trigBtn.id = 'cvc-se-ftrigger';
        trigBtn.className = 'cvc-se-ftrigger';
        trigBtn.title = 'Select frame';

        const fbarDotsEl = document.createElement('span');
        fbarDotsEl.id = 'cvc-se-fbar-dots';
        fbarDotsEl.className = 'cvc-se-oar-dots';

        const fnumEl = document.createElement('span');
        fnumEl.id = 'cvc-se-fnum';
        fnumEl.className = 'cvc-se-fnum';
        const fnumCurEl = document.createElement('span');
        fnumCurEl.id = 'cvc-se-fnum-cur';
        fnumCurEl.className = 'cvc-se-fnum-cur';
        fnumCurEl.textContent = '-';
        const fnumTotEl = document.createElement('span');
        fnumTotEl.id = 'cvc-se-fnum-tot';
        fnumTotEl.className = 'cvc-se-fnum-tot';
        fnumTotEl.textContent = '/ -';
        fnumEl.appendChild(fnumCurEl);
        fnumEl.appendChild(fnumTotEl);

        const fnameEl = document.createElement('span');
        fnameEl.id = 'cvc-se-fname';
        fnameEl.className = 'cvc-se-fname';

        const fbarRevEl = document.createElement('span');
        fbarRevEl.id = 'cvc-se-fbar-rev';
        fbarRevEl.className = 'cvc-se-fbar-rev';
        fbarRevEl.style.display = 'none';

        const fbarEmptyEl = document.createElement('span');
        fbarEmptyEl.id = 'cvc-se-fbar-empty';
        fbarEmptyEl.className = 'cvc-se-fbar-empty';
        fbarEmptyEl.textContent = 'Empty';
        fbarEmptyEl.style.display = 'none';

        const fbadgeEl = document.createElement('span');
        fbadgeEl.id = 'cvc-se-fbadge';
        fbadgeEl.className = 'cvc-se-fbadge';
        fbadgeEl.style.display = 'none';

        const fchevEl = document.createElement('span');
        fchevEl.className = 'cvc-se-fchev';
        fchevEl.appendChild(makeNavChevronSvg('down', 13));

        trigBtn.appendChild(fbarDotsEl);
        trigBtn.appendChild(fnumEl);
        trigBtn.appendChild(fnameEl);
        trigBtn.appendChild(fbarRevEl);
        trigBtn.appendChild(fbarEmptyEl);
        trigBtn.appendChild(fbadgeEl);
        trigBtn.appendChild(fchevEl);

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.id = 'cvc-se-fnext';
        nextBtn.className = 'cvc-se-fstep is-next';
        nextBtn.title = 'Next frame';
        nextBtn.appendChild(makeNavChevronSvg('right', 14));

        bar.appendChild(prevBtn);
        bar.appendChild(trigBtn);
        bar.appendChild(nextBtn);
        isolateEvents(bar);

        prevBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const idx = Number(latestSnapshot.currentIndex);
          if (idx > 0) {
            closeFrameMenu(root);
            window.dispatchEvent(new CustomEvent('cvc-simplify-go-frame', { detail: { index: idx - 1 } }));
            window.setTimeout(() => {
              scheduleSnapshotRequest();
              scheduleRender();
            }, 120);
          }
        });

        nextBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const idx = Number(latestSnapshot.currentIndex);
          const tot = Math.max(Number(latestSnapshot.total) || 0, (latestSnapshot.frames || []).length);
          if (idx >= 0 && idx < tot - 1) {
            closeFrameMenu(root);
            window.dispatchEvent(new CustomEvent('cvc-simplify-go-frame', { detail: { index: idx + 1 } }));
            window.setTimeout(() => {
              scheduleSnapshotRequest();
              scheduleRender();
            }, 120);
          }
        });

        trigBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleFrameMenuFromNav(root);
        });

        const anchor = nav.nextBtn || nav.groupEl;
        parentRow.insertBefore(bar, anchor.nextSibling);
      }

      return {
        barEl: bar,
        prevBtn: bar.querySelector('#cvc-se-fprev'),
        nextBtn: bar.querySelector('#cvc-se-fnext'),
        trigBtn: bar.querySelector('#cvc-se-ftrigger'),
        fbarDotsEl: bar.querySelector('#cvc-se-fbar-dots'),
        fnumCurEl: bar.querySelector('#cvc-se-fnum-cur'),
        fnumTotEl: bar.querySelector('#cvc-se-fnum-tot'),
        fnameEl: bar.querySelector('#cvc-se-fname'),
        fbarRevEl: bar.querySelector('#cvc-se-fbar-rev'),
        fbarEmptyEl: bar.querySelector('#cvc-se-fbar-empty'),
        fbadgeEl: bar.querySelector('#cvc-se-fbadge'),
      };
    } finally {
      isInjectingNav = false;
    }
  }

  function renderFrameSelector(root, pcdRect) {
    const stackEl = root.querySelector('#cvc-se-bottom-stack');
    const fmenuEl = root.querySelector('#cvc-se-fmenu');
    const frames = Array.isArray(latestSnapshot.frames) ? latestSnapshot.frames : [];
    const total = Math.max(Number(latestSnapshot.total) || 0, frames.length);
    const curIdx = Number(latestSnapshot.currentIndex);

    const canShowPcdStack = enabled && total > 0 && pcdRect && pcdRect.width > 120;
    stackEl.classList.toggle('is-visible', Boolean(canShowPcdStack));
    if (canShowPcdStack) {
      stackEl.style.left = `${Math.round(pcdRect.left + 8)}px`;
      stackEl.style.bottom = `${Math.round(Math.max(8, window.innerHeight - pcdRect.bottom + 8))}px`;
      stackEl.style.opacity = String(hudOpacity);
      renderMiniZBar(root);
    }

    if (!enabled || total <= 0) {
      closeFrameMenu(root);
      renderFilteredBanner(root, null, false, false, 0, 0);
      cleanupNativeFrameNav();
      return;
    }

    const safeIdx = curIdx >= 0 && curIdx < total ? curIdx : 0;
    const curFrame = frames[safeIdx] || { index: safeIdx, frameNo: safeIdx + 1, label: '' };
    const filterEntry = getActiveSeqFilterEntry();
    const excludedSet = buildExcludedFrameSet(filterEntry, total);
    const emptySet = buildEmptyFrameSet(filterEntry);
    const curIsFiltered = excludedSet.has(safeIdx + 1);
    const curIsEmpty = emptySet.has(safeIdx + 1);
    renderFilteredBanner(root, canShowPcdStack ? pcdRect : null, curIsFiltered, curIsEmpty, safeIdx + 1, total);

    const nav = findNativeFrameNavGroup();
    const ui = ensureTopFrameNavBar(nav, root);
    if (ui) {
      ui.prevBtn.disabled = safeIdx <= 0;
      ui.nextBtn.disabled = safeIdx >= total - 1;
      ui.barEl.classList.toggle('is-open', frameMenuOpen);
      ui.barEl.classList.toggle('is-current-filtered', curIsFiltered && !curIsEmpty);
      ui.barEl.classList.toggle('is-current-empty', curIsEmpty);
      ui.trigBtn.classList.toggle('is-current-filtered', curIsFiltered);
      const curOarMeta = fillOarDotsEl(ui.fbarDotsEl, curFrame.works);
      ui.fnumCurEl.textContent = String(safeIdx + 1);
      ui.fnumTotEl.textContent = `/ ${total}`;
      const lbl = curFrame.label ? String(curFrame.label) : '';
      ui.fnameEl.textContent = lbl && lbl !== String(safeIdx + 1) ? lbl : '';
      const tipLines = [];
      if (curFrame.fileName) tipLines.push(curFrame.fileName);
      if (curOarMeta.tooltip) tipLines.push(curOarMeta.tooltip);
      tipLines.push('Click for frame list');
      ui.trigBtn.title = tipLines.join('\n');

      const curRevCount = Number(curFrame.reviewCount) || 0;
      if (ui.fbarRevEl) {
        if (curRevCount > 0) {
          ui.fbarRevEl.textContent = `${curRevCount}`;
          ui.fbarRevEl.title = `${curRevCount} review bbox${curRevCount > 1 ? 'es' : ''} in this frame`;
          ui.fbarRevEl.style.display = 'inline-flex';
        } else {
          ui.fbarRevEl.style.display = 'none';
        }
      }
      if (ui.fbarEmptyEl) {
        ui.fbarEmptyEl.style.display = curIsEmpty ? 'inline-block' : 'none';
      }

      if (excludedSet.size > 0) {
        ui.fbadgeEl.textContent = `${excludedSet.size} filtered`;
        ui.fbadgeEl.style.display = 'inline-block';
      } else {
        ui.fbadgeEl.style.display = 'none';
      }
    }

    if (!fmenuEl) return;
    if (!frameMenuOpen || !ui || !ui.barEl) {
      closeFrameMenu(root);
      return;
    }

    const anchorRect = ui.barEl.getBoundingClientRect();
    const topPx = Math.round(anchorRect.bottom + 6);
    const rightPx = Math.round(Math.max(8, window.innerWidth - anchorRect.right));
    fmenuEl.style.top = `${topPx}px`;
    fmenuEl.style.right = `${rightPx}px`;
    fmenuEl.style.left = 'auto';
    fmenuEl.style.maxHeight = '';
    fmenuEl.style.opacity = '';
    fmenuEl.style.setProperty('--cvc-fmenu-max-h', `${Math.max(180, Math.min(390, window.innerHeight - topPx - 12))}px`);
    fmenuEl.style.setProperty('--cvc-fmenu-opacity', String(Math.max(0.95, hudOpacity)));
    fmenuEl.classList.add('is-open');

    const itemCount = frames.length > 0 ? frames.length : total;
    let rejectedCount = 0;
    let markedCount = 0;
    let emptyCount = 0;
    let activeCount = 0;
    const statusParts = [];
    for (let i = 0; i < itemCount; i++) {
      const f = frames[i] || {};
      const fn = i + 1;
      const meta = getWorkStatusDotMeta(f.works);
      const rc = Number(f.reviewCount) || 0;
      const isEm = emptySet.has(fn);
      const isFl = excludedSet.has(fn);
      if (meta.hasRejected) rejectedCount++;
      if (rc > 0) markedCount++;
      if (isEm) emptyCount++;
      if (!isFl) activeCount++;
      statusParts.push(`${meta.dots.map((d) => d.status[0]).join('')}:${rc}`);
    }

    const normFilter = String(frameFilterQuery || '').trim().toLowerCase();
    const exclSig = Array.from(excludedSet).sort((a, b) => a - b).join(',');
    const emptySig = Array.from(emptySet).sort((a, b) => a - b).join(',');
    const menuSig = `${latestSnapshot.sequenceName || ''}|${safeIdx}|${total}|${frames.length}|${exclSig}|${emptySig}|${statusParts.join(',')}|${frameFilterChip}|${normFilter}`;
    if (menuSig === lastFrameMenuSig) return;
    lastFrameMenuSig = menuSig;

    const hintParts = [];
    if (excludedSet.size > 0) hintParts.push(`${activeCount} active`);
    if (excludedSet.size > 0) hintParts.push(`${excludedSet.size} filt`);
    if (emptyCount > 0) hintParts.push(`${emptyCount} empty`);
    const hintEl = root.querySelector('#cvc-se-fmenu-hint');
    hintEl.textContent = hintParts.length > 0 ? hintParts.join(' · ') : `${total} total`;

    const chipsEl = root.querySelector('#cvc-se-fchips');
    if (chipsEl) {
      chipsEl.textContent = '';
      const chipDefs = [
        { key: 'all', label: 'All', count: itemCount },
        { key: 'rejected', label: 'Rejected', count: rejectedCount },
        { key: 'marked', label: 'Marked', count: markedCount },
        { key: 'empty', label: 'Empty', count: emptyCount },
        { key: 'active', label: 'Active', count: activeCount },
      ];
      for (const cd of chipDefs) {
        const cb = document.createElement('button');
        cb.type = 'button';
        cb.className = 'cvc-se-fchip' + (frameFilterChip === cd.key ? ' is-active' : '');
        const lbSp = document.createElement('span');
        lbSp.textContent = cd.label;
        cb.appendChild(lbSp);
        if (cd.key !== 'all' || cd.count > 0) {
          const cntSp = document.createElement('span');
          cntSp.className = 'cvc-se-fchip-cnt';
          cntSp.textContent = String(cd.count);
          cb.appendChild(cntSp);
        }
        cb.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          frameFilterChip = cd.key;
          lastFrameMenuSig = '';
          renderFrameSelector(root, findPcdViewportEl()?.getBoundingClientRect() || null);
        });
        chipsEl.appendChild(cb);
      }
    }

    const listEl = root.querySelector('#cvc-se-fmenu-list');
    listEl.textContent = '';
    let activeRowEl = null;
    let renderedCount = 0;

    for (let i = 0; i < itemCount; i++) {
      const f = frames[i] || { index: i, frameNo: i + 1, label: String(i + 1), fileName: '', works: null, reviewCount: 0 };
      const frameNum = i + 1;
      const lblText = f.label || String(f.frameNo ?? frameNum);
      const isCurrent = i === safeIdx;
      const isFiltered = excludedSet.has(frameNum);
      const isEmpty = emptySet.has(frameNum);
      const revCount = Number(f.reviewCount) || 0;
      const oarMeta = getWorkStatusDotMeta(f.works);

      if (frameFilterChip === 'rejected' && !oarMeta.hasRejected) continue;
      if (frameFilterChip === 'marked' && revCount <= 0) continue;
      if (frameFilterChip === 'empty' && !isEmpty) continue;
      if (frameFilterChip === 'active' && isFiltered) continue;

      if (normFilter) {
        const idxStr = `#${frameNum}`;
        if (
          !String(frameNum).includes(normFilter) &&
          !idxStr.includes(normFilter) &&
          !String(lblText).toLowerCase().includes(normFilter) &&
          !String(f.fileName || '').toLowerCase().includes(normFilter)
        ) {
          continue;
        }
      }

      renderedCount++;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cvc-se-fitem' + (isCurrent ? ' is-current' : '') + (isFiltered ? ' is-filtered' : '');
      const rowTips = [];
      if (f.fileName) rowTips.push(f.fileName);
      if (oarMeta.tooltip) rowTips.push(oarMeta.tooltip);
      if (isEmpty) rowTips.push('Marked empty_json');
      if (revCount > 0) rowTips.push(`${revCount} review bbox${revCount > 1 ? 'es' : ''}`);
      if (rowTips.length > 0) btn.title = rowTips.join('\n');

      const left = document.createElement('span');
      left.className = 'cvc-se-fitem-left';
      const dotSp = document.createElement('span');
      dotSp.className = 'cvc-se-fitem-dot';
      const oarEl = document.createElement('span');
      oarEl.className = 'cvc-se-oar-dots';
      fillOarDotsEl(oarEl, f.works);
      const idxSp = document.createElement('span');
      idxSp.className = 'cvc-se-fitem-idx';
      idxSp.textContent = `#${frameNum}`;
      left.appendChild(dotSp);
      left.appendChild(oarEl);
      left.appendChild(idxSp);

      if (isEmpty) {
        const empTag = document.createElement('span');
        empTag.className = 'cvc-se-fitem-empty';
        empTag.textContent = 'Empty';
        left.appendChild(empTag);
      }

      if (isFiltered) {
        const tag = document.createElement('span');
        tag.className = 'cvc-se-fitem-tag';
        tag.textContent = 'Filtered';
        left.appendChild(tag);
      }

      const right = document.createElement('span');
      right.className = 'cvc-se-fitem-right';

      if (revCount > 0) {
        const revBadge = document.createElement('span');
        revBadge.className = 'cvc-se-fitem-rev';
        revBadge.textContent = `${revCount}`;
        revBadge.title = `${revCount} review bbox${revCount > 1 ? 'es' : ''}`;
        right.appendChild(revBadge);
      }

      const lblSp = document.createElement('span');
      lblSp.className = 'cvc-se-fitem-lbl';
      lblSp.textContent = lblText;
      right.appendChild(lblSp);

      btn.appendChild(left);
      btn.appendChild(right);

      btn.addEventListener('click', () => {
        closeFrameMenu(root);
        window.dispatchEvent(new CustomEvent('cvc-simplify-go-frame', { detail: { index: i } }));
        window.setTimeout(() => {
          scheduleSnapshotRequest();
          scheduleRender();
        }, 120);
      });

      listEl.appendChild(btn);
      if (isCurrent) activeRowEl = btn;
    }

    if (renderedCount === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'cvc-se-fmenu-empty';
      emptyEl.textContent = 'No matching frame';
      listEl.appendChild(emptyEl);
    } else if (activeRowEl && !normFilter && frameFilterChip === 'all') {
      requestAnimationFrame(() => {
        activeRowEl.scrollIntoView({ block: 'nearest' });
      });
    }
  }

  function placeOpacityControl(root, selected) {
    const opWrap = root.querySelector('#cvc-se-opacity-wrap');
    const slotTop = root.querySelector('#cvc-se-opacity-slot-top');
    const slotSize = root.querySelector('#cvc-se-opacity-slot-size');
    if (!opWrap || !slotTop || !slotSize) return;
    const targetSlot = selected ? slotSize : slotTop;
    if (opWrap.parentElement !== targetSlot) {
      targetSlot.appendChild(opWrap);
    }
  }

  function applyGridSlot(row, camName) {
    const u = String(camName || '').toUpperCase();
    if (u === 'FRONT') {
      row.style.gridColumn = '1';
      row.style.gridRow = '1';
    } else if (u === 'REAR') {
      row.style.gridColumn = '2';
      row.style.gridRow = '1';
    } else if (u === 'LEFT') {
      row.style.gridColumn = '1';
      row.style.gridRow = '2';
    } else if (u === 'RIGHT') {
      row.style.gridColumn = '2';
      row.style.gridRow = '2';
    } else {
      row.style.gridColumn = '';
      row.style.gridRow = '';
    }
  }

  function renderHud(root, pcdRect) {
    const hudEl = root.querySelector('#cvc-se-hud');
    const collapsed = isAsideCollapsed();
    const canShow = enabled && collapsed && pcdRect && pcdRect.width > 120;
    hudEl.classList.toggle('is-visible', Boolean(canShow));
    if (!canShow) {
      searchDropdownOpen = false;
      return;
    }

    const dragHandleEl = root.querySelector('#cvc-se-drag-handle');
    const posLockEl = root.querySelector('#cvc-se-pos-lock');
    if (dragHandleEl) {
      dragHandleEl.classList.toggle('is-locked', hudLayout.locked);
      dragHandleEl.title = hudLayout.locked
        ? 'HUD position locked — click lock icon to drag'
        : 'Drag Simplify Edit HUD anywhere inside page';
    }
    if (posLockEl) {
      posLockEl.classList.toggle('is-locked', hudLayout.locked);
      posLockEl.textContent = hudLayout.locked ? '\uD83D\uDD12' : '\uD83D\uDD13';
      posLockEl.title = hudLayout.locked
        ? 'HUD position locked (click to unlock)'
        : 'Lock HUD position';
    }

    if (!activeHudDrag) {
      if (hudLayout.useCustomPos && hudLayout.x != null && hudLayout.y != null) {
        hudEl.style.maxWidth = `${Math.round(Math.min(760, Math.max(240, window.innerWidth - 16)))}px`;
        const clamped = clampHudToViewport(hudEl, hudLayout.x, hudLayout.y);
        hudEl.style.left = `${clamped.x}px`;
        hudEl.style.top = `${clamped.y}px`;
      } else {
        hudEl.style.left = `${Math.round(pcdRect.left + 8)}px`;
        hudEl.style.top = `${Math.round(pcdRect.top + 8)}px`;
        hudEl.style.maxWidth = `${Math.round(Math.min(760, Math.max(240, pcdRect.width - 16)))}px`;
      }
    }
    hudEl.style.opacity = String(hudOpacity);

    ensureAsideObjectsTabActive();
    const dom = readAsideObjectDom();

    const opRange = root.querySelector('#cvc-se-opacity');
    const opValEl = root.querySelector('#cvc-se-opacity-val');
    const opPct = String(Math.round(hudOpacity * 100));
    if (document.activeElement !== opRange) opRange.value = opPct;
    opValEl.textContent = `${opPct}%`;

    renderSearchDropdown(root);
    renderReviewDrawer(root);
    placeOpacityControl(root, dom.hasSingleSelection);

    const classGroupEl = root.querySelector('#cvc-se-class-group');
    const row2El = root.querySelector('#cvc-se-row2');
    const detailsEl = root.querySelector('#cvc-se-details');
    classGroupEl.classList.toggle('is-visible', dom.hasSingleSelection);
    row2El.classList.toggle('is-visible', dom.hasSingleSelection);
    detailsEl.classList.toggle('is-visible', dom.hasSingleSelection && dom.cameras.length > 0);

    if (!dom.hasSingleSelection) {
      lastSelectedTidKey = '';
      return;
    }

    // Class & Subclass selects on Row 1
    const catSel = root.querySelector('#cvc-se-cat');
    const subSel = root.querySelector('#cvc-se-sub');
    const catSig = JSON.stringify(dom.catOptions);
    if (catSig !== lastCatOptsSig) {
      lastCatOptsSig = catSig;
      catSel.innerHTML = '';
      for (const opt of dom.catOptions) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.text;
        catSel.appendChild(o);
      }
    }
    if (document.activeElement !== catSel) catSel.value = dom.catValue;
    catSel.disabled = dom.catDisabled;
    catSel.classList.toggle('is-missing', dom.catValue === '__UNSPECIFIED__');

    const subSig = JSON.stringify(dom.subOptions);
    if (subSig !== lastSubOptsSig) {
      lastSubOptsSig = subSig;
      subSel.innerHTML = '';
      for (const opt of dom.subOptions) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.text;
        subSel.appendChild(o);
      }
    }
    if (document.activeElement !== subSel) subSel.value = dom.subValue;
    subSel.disabled = dom.subDisabled;
    subSel.classList.toggle('is-missing', dom.subValue === '__UNSPECIFIED__' && !dom.subDisabled);

    // ID edit + Apply at left of Row 2
    const idEditEl = root.querySelector('#cvc-se-id-input');
    const idApplyEl = root.querySelector('#cvc-se-id-apply');
    if (document.activeElement !== idEditEl || lastSelectedTidKey !== dom.idValue) {
      idEditEl.value = dom.idValue;
    }
    lastSelectedTidKey = dom.idValue;
    idEditEl.disabled = dom.idDisabled;
    idApplyEl.disabled = dom.idDisabled;

    // SIZE at right of Row 2 (next to Opacity)
    const snapSize = latestSnapshot && latestSnapshot.selectedSize;
    const resolveDimDisplay = (d) => {
      if (snapSize) {
        const key = axisLabelToKey(d.axis);
        if (key && typeof snapSize[key] === 'number' && Number.isFinite(snapSize[key])) {
          return snapSize[key].toFixed(2);
        }
      }
      return String(d.value ?? '');
    };
    const sizeRowEl = root.querySelector('#cvc-se-size-row');
    const sizeStructSig = JSON.stringify({
      dims: dom.sizeDims.map((d) => ({
        axis: d.axis,
        violated: d.violated,
        exempt: d.exempt,
        linked: d.linked,
      })),
      ex: Boolean(dom.exemptCheckboxEl),
      ec: dom.exemptChecked,
      ed: dom.exemptDisabled,
      wheel: sizeWheelAdjustOpt,
    });
    if (sizeStructSig !== lastSizeSig) {
      lastSizeSig = sizeStructSig;
      sizeRowEl.innerHTML = '';
      const lbl = document.createElement('span');
      lbl.className = 'cvc-se-sec-lbl';
      lbl.textContent = 'Size';
      sizeRowEl.appendChild(lbl);

      for (const d of dom.sizeDims) {
        const chip = document.createElement('span');
        chip.className =
          'cvc-se-size-chip' +
          (sizeWheelAdjustOpt ? ' is-interactive' : '') +
          (d.violated ? ' is-violated' : d.exempt ? ' is-exempt' : d.linked ? ' is-linked' : '');
        chip.dataset.cvcAxis = String(d.axis ?? '');
        const baseTitle = d.title || '';
        chip.title = sizeWheelAdjustOpt
          ? `${baseTitle ? baseTitle + ' · ' : ''}Scroll wheel or ▲/▼ (±${formatSizeStep(sizeStep)} m)`
          : baseTitle;

        const axisEl = document.createElement('b');
        axisEl.textContent = String(d.axis ?? '');
        const valSpan = document.createElement('span');
        valSpan.dataset.cvcDimVal = String(d.axis ?? '');
        valSpan.textContent = resolveDimDisplay(d);
        chip.appendChild(axisEl);
        chip.appendChild(valSpan);

        if (sizeWheelAdjustOpt) {
          chip.addEventListener('wheel', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!e.deltaY) return;
            triggerSizeAdjust(d.axis, e.deltaY < 0 ? 1 : -1);
          }, { passive: false });

          const arrows = document.createElement('span');
          arrows.className = 'cvc-se-size-arrows';
          const upBtn = document.createElement('button');
          upBtn.type = 'button';
          upBtn.className = 'cvc-se-size-arrow-btn';
          upBtn.textContent = '▲';
          upBtn.title = `Increase ${d.axis} (+step)`;
          upBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            triggerSizeAdjust(d.axis, 1);
          });
          const dnBtn = document.createElement('button');
          dnBtn.type = 'button';
          dnBtn.className = 'cvc-se-size-arrow-btn';
          dnBtn.textContent = '▼';
          dnBtn.title = `Decrease ${d.axis} (-step)`;
          dnBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            triggerSizeAdjust(d.axis, -1);
          });
          arrows.appendChild(upBtn);
          arrows.appendChild(dnBtn);
          chip.appendChild(arrows);
        }

        sizeRowEl.appendChild(chip);
      }

      if (sizeWheelAdjustOpt && dom.sizeDims.length > 0) {
        const stepWrap = document.createElement('label');
        stepWrap.className = 'cvc-se-size-step-wrap';
        stepWrap.title = 'Size adjustment step (m) for wheel scroll & ▲/▼ arrows';
        const pm = document.createElement('span');
        pm.textContent = '±';
        const stepInp = document.createElement('input');
        stepInp.type = 'number';
        stepInp.id = 'cvc-se-size-step';
        stepInp.className = 'cvc-se-size-step-inp';
        stepInp.step = '0.01';
        stepInp.min = '0.001';
        stepInp.max = '2';
        stepInp.value = formatSizeStep(sizeStep);
        stepInp.addEventListener('change', () => {
          setSizeStep(stepInp.value, true);
        });
        stepInp.addEventListener('blur', () => {
          setSizeStep(stepInp.value, true);
        });
        stepInp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            setSizeStep(stepInp.value, true);
            stepInp.blur();
          }
        });
        stepWrap.appendChild(pm);
        stepWrap.appendChild(stepInp);
        sizeRowEl.appendChild(stepWrap);
      }

      if (dom.exemptCheckboxEl) {
        const exLbl = document.createElement('label');
        exLbl.className = 'cvc-se-exempt-lbl';
        if (dom.exemptTitle) exLbl.title = dom.exemptTitle;
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = dom.exemptChecked;
        cb.disabled = dom.exemptDisabled;
        cb.addEventListener('change', () => {
          const cur = readAsideObjectDom();
          if (cur.exemptCheckboxEl && cur.exemptCheckboxEl.checked !== cb.checked) {
            cur.exemptCheckboxEl.click();
            scheduleRender();
          }
        });
        const sp = document.createElement('span');
        sp.textContent = 'Exempt';
        exLbl.appendChild(cb);
        exLbl.appendChild(sp);
        sizeRowEl.appendChild(exLbl);
      }
    } else {
      for (const d of dom.sizeDims) {
        const valEl = sizeRowEl.querySelector(`[data-cvc-dim-val="${String(d.axis ?? '')}"]`);
        if (valEl) valEl.textContent = resolveDimDisplay(d);
      }
      syncSizeStepUi();
    }

    // Camera Attributes 2x2 grid (FRONT | REAR on row 1, LEFT | RIGHT on row 2)
    const camGridEl = root.querySelector('#cvc-se-cam-grid');
    if (dom.cameras.length === 0) {
      lastCamStructSig = '';
      return;
    }

    const active2DCam = readActive2DBoxCameraName();
    const structSig = dom.cameras
      .map((c) => `${c.name}:${c.statusKind}:${c.recoupleEl ? 1 : 0}`)
      .join('|');

    if (structSig !== lastCamStructSig) {
      lastCamStructSig = structSig;
      camGridEl.innerHTML = '';
      for (const cam of dom.cameras) {
        const row = document.createElement('div');
        row.className = 'cvc-se-cam-row';
        row.dataset.camName = cam.name;
        applyGridSlot(row, cam.name);
        if (active2DCam && cam.name.toUpperCase() === active2DCam) {
          row.classList.add('is-bbox-active');
        }

        const nameEl = document.createElement('span');
        nameEl.className = 'cvc-se-cam-name';
        nameEl.textContent = cam.name;
        row.appendChild(nameEl);

        if (cam.statusKind) {
          const b = document.createElement('span');
          b.className = `cvc-se-cam-badge ${cam.statusKind === 'hidden' ? 'is-hidden' : 'is-adj'}`;
          b.textContent = cam.statusKind === 'hidden' ? 'Hide' : 'Adj';
          if (cam.statusText) b.title = cam.statusText;
          row.appendChild(b);
        }

        const inpWrap = document.createElement('span');
        inpWrap.className = 'cvc-se-cam-inputs';

        const makeAttrInput = (kind, info, hasRecouple) => {
          const l = document.createElement('label');
          l.className = 'cvc-se-attr-lbl' + (kind === 'T' ? ' is-t' : hasRecouple ? ' is-o-btn' : '');
          l.textContent = `${kind}:`;
          const inp = document.createElement('input');
          inp.type = 'number';
          inp.step = '1';
          inp.dataset.camKind = kind;
          inp.className = 'cvc-se-attr-inp' + (info.missing ? ' is-missing' : '');
          inp.min = info.min;
          inp.max = info.max;
          inp.value = info.value;
          inp.placeholder = '-';
          inp.disabled = info.disabled;
          if (info.title) inp.title = info.title;

          const writeBack = (rawVal) => {
            const cur = readAsideObjectDom();
            const targetCam = cur.cameras.find((c) => c.name === cam.name);
            if (!targetCam) return;
            const targetEl = kind === 'T' ? targetCam.t.el : targetCam.o.el;
            if (!targetEl) return;
            setNativeInputValue(targetEl, rawVal, true);
            scheduleSnapshotRequest();
            scheduleRender();
          };

          inp.addEventListener('keydown', (e) => {
            if (inp.value === '' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              e.preventDefault();
              inp.value = inp.min || '0';
              writeBack(inp.value);
            }
          });
          inp.addEventListener('input', () => writeBack(inp.value));
          l.appendChild(inp);
          return l;
        };

        const hasRec = Boolean(cam.recoupleEl);
        inpWrap.appendChild(makeAttrInput('T', cam.t, hasRec));
        inpWrap.appendChild(makeAttrInput('O', cam.o, hasRec));

        if (hasRec) {
          const rBtn = document.createElement('button');
          rBtn.type = 'button';
          rBtn.className = 'cvc-se-recouple';
          rBtn.textContent = '↻';
          rBtn.title = cam.recoupleTitle || 'Recouple';
          rBtn.addEventListener('click', () => {
            const cur = readAsideObjectDom();
            const targetCam = cur.cameras.find((c) => c.name === cam.name);
            if (targetCam && targetCam.recoupleEl) {
              targetCam.recoupleEl.click();
              scheduleRender();
            }
          });
          inpWrap.appendChild(rBtn);
        }

        row.appendChild(inpWrap);
        camGridEl.appendChild(row);
      }
    } else {
      for (const cam of dom.cameras) {
        const row = Array.from(camGridEl.children).find((el) => el.dataset.camName === cam.name);
        if (!row) continue;
        row.classList.toggle('is-bbox-active', Boolean(active2DCam && cam.name.toUpperCase() === active2DCam));
        for (const [kind, info] of [['T', cam.t], ['O', cam.o]]) {
          const inp = row.querySelector(`input[data-cam-kind="${kind}"]`);
          if (!inp) continue;
          if (document.activeElement !== inp) inp.value = info.value;
          inp.disabled = info.disabled;
          inp.min = info.min;
          inp.max = info.max;
          inp.classList.toggle('is-missing', info.missing);
        }
      }
    }
  }

  function populateSubclassSelect(selEl, categories, selectedVal, placeholderText) {
    selEl.textContent = '';
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = placeholderText || '— Select subclass —';
    selEl.appendChild(emptyOpt);
    for (const cat of categories || []) {
      const og = document.createElement('optgroup');
      og.label = cat.label;
      for (const sc of cat.subclasses || []) {
        const opt = document.createElement('option');
        opt.value = sc;
        opt.textContent = sc;
        if (sc === selectedVal) opt.selected = true;
        og.appendChild(opt);
      }
      selEl.appendChild(og);
    }
    if (selectedVal) selEl.value = selectedVal;
  }

  function renderReviewDrawer(root) {
    const toggleBtn = root.querySelector('#cvc-se-rev-toggle');
    const badgeEl = root.querySelector('#cvc-se-rev-badge');
    const visBtn = root.querySelector('#cvc-se-rev-vis');
    const drawer = root.querySelector('#cvc-se-review-drawer');
    if (!toggleBtn || !visBtn || !drawer) return;

    const rev = (latestSnapshot && latestSnapshot.review) || {
      available: false,
      isReviewer: false,
      frameNo: null,
      visible: true,
      armedType: null,
      armedSubclass: null,
      armedText: '',
      selectedId: null,
      errorTypes: [],
      categories: [],
      boxes: [],
    };
    const boxes = Array.isArray(rev.boxes) ? rev.boxes : [];
    const errorTypes = Array.isArray(rev.errorTypes) ? rev.errorTypes : [];
    const categories = Array.isArray(rev.categories) ? rev.categories : [];
    const colorByName = new Map();
    const detailByName = new Map();
    for (const et of errorTypes) {
      colorByName.set(et.name, et.color || '#38bdf8');
      detailByName.set(et.name, et.detail || null);
    }

    if (badgeEl) {
      badgeEl.textContent = boxes.length > 0 ? String(boxes.length) : '';
    }
    toggleBtn.classList.toggle('is-open', reviewDrawerOpen);
    toggleBtn.classList.toggle('is-armed', Boolean(rev.armedType));
    toggleBtn.title = rev.armedType
      ? `Armed: ${rev.armedType} (B + Drag on camera to draw)`
      : 'Toggle compact Review marks drawer';

    const visStr = rev.visible ? '1' : '0';
    if (visBtn.dataset.cvcVis !== visStr) {
      visBtn.dataset.cvcVis = visStr;
      visBtn.textContent = '';
      visBtn.appendChild(makeEyeSvg(Boolean(rev.visible), 13));
    }
    visBtn.classList.toggle('is-hidden', !rev.visible);
    visBtn.title = rev.visible ? 'Hide review bboxes on camera' : 'Show review bboxes on camera';

    drawer.classList.toggle('is-open', reviewDrawerOpen);
    if (!reviewDrawerOpen) return;

    // Avoid wiping active typing/selection inside drawer
    const active = document.activeElement;
    if (active && drawer.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'SELECT')) {
      return;
    }

    if (editingReviewBoxId !== null && !boxes.some((b) => String(b.id) === String(editingReviewBoxId))) {
      editingReviewBoxId = null;
    }

    const sig = JSON.stringify({
      f: rev.frameNo,
      av: rev.available,
      ir: rev.isReviewer,
      v: rev.visible,
      at: rev.armedType,
      as: rev.armedSubclass,
      ax: rev.armedText,
      sel: rev.selectedId,
      ed: editingReviewBoxId,
      et: errorTypes,
      bx: boxes,
    });
    if (sig === lastReviewSig) return;
    lastReviewSig = sig;

    drawer.textContent = '';

    // Header strip
    const head = document.createElement('div');
    head.className = 'cvc-se-rev-head';
    const headLeft = document.createElement('span');
    headLeft.className = 'cvc-se-rev-head-left';
    const title = document.createElement('span');
    title.className = 'cvc-se-rev-title';
    title.textContent = `Review (${boxes.length})`;
    const rolePill = document.createElement('span');
    rolePill.className = 'cvc-se-rev-role' + (rev.isReviewer ? ' is-reviewer' : '');
    rolePill.textContent = rev.isReviewer ? 'Reviewer' : 'Worker (Read-only)';
    headLeft.appendChild(title);
    headLeft.appendChild(rolePill);
    head.appendChild(headLeft);

    if (rev.isReviewer && rev.armedType) {
      const armedKind = detailByName.get(rev.armedType) || null;
      const headRight = document.createElement('span');
      headRight.className = 'cvc-se-rev-head-left';
      const hint = document.createElement('span');
      hint.className = 'cvc-se-rev-hint';
      hint.textContent = (armedKind === 'subclass' && !rev.armedSubclass)
        ? 'Select subclass first'
        : 'B + Drag on camera';
      headRight.appendChild(hint);
      head.appendChild(headRight);
    }
    drawer.appendChild(head);

    // Reviewer error-type chips + pre-draw detail input
    if (rev.isReviewer && errorTypes.length > 0) {
      const typesRow = document.createElement('div');
      typesRow.className = 'cvc-se-rev-types';
      for (const et of errorTypes) {
        const chip = document.createElement('button');
        chip.type = 'button';
        const isArmedChip = rev.armedType === et.name;
        chip.className = 'cvc-se-rev-chip' + (isArmedChip ? ' is-armed' : '');
        chip.title = isArmedChip
          ? 'Active — click again to unselect'
          : 'Select, then B + Drag on camera';
        const dot = document.createElement('span');
        dot.className = 'cvc-se-rev-dot';
        dot.style.background = et.color || '#38bdf8';
        const lb = document.createElement('span');
        lb.textContent = et.name;
        chip.appendChild(dot);
        chip.appendChild(lb);
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          window.dispatchEvent(new CustomEvent('cvc-review-arm-type', { detail: { errorType: et.name } }));
          scheduleSnapshotRequest();
        });
        typesRow.appendChild(chip);
      }
      drawer.appendChild(typesRow);

      const armedDetailKind = rev.armedType ? (detailByName.get(rev.armedType) || null) : null;
      if (armedDetailKind === 'subclass') {
        const detRow = document.createElement('div');
        detRow.className = 'cvc-se-rev-arm-detail';
        const subSel = document.createElement('select');
        subSel.id = 'cvc-se-rev-sub';
        populateSubclassSelect(subSel, categories, rev.armedSubclass || '', 'Select subclass before drawing...');
        subSel.addEventListener('change', () => {
          window.dispatchEvent(new CustomEvent('cvc-review-set-subclass', { detail: { subclass: subSel.value || null } }));
          scheduleSnapshotRequest();
        });
        subSel.addEventListener('keydown', (e) => e.stopPropagation());
        detRow.appendChild(subSel);
        drawer.appendChild(detRow);
      } else if (armedDetailKind === 'text') {
        const detRow = document.createElement('div');
        detRow.className = 'cvc-se-rev-arm-detail';
        const txtInp = document.createElement('input');
        txtInp.type = 'text';
        txtInp.id = 'cvc-se-rev-text';
        txtInp.maxLength = 100;
        txtInp.placeholder = 'Optional note (or edit after drawing)...';
        txtInp.value = rev.armedText || '';
        txtInp.addEventListener('input', () => {
          window.dispatchEvent(new CustomEvent('cvc-review-set-text', { detail: { text: txtInp.value } }));
        });
        txtInp.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Escape') txtInp.blur();
        });
        detRow.appendChild(txtInp);
        drawer.appendChild(detRow);
      }
    }

    // Boxes list
    const listEl = document.createElement('div');
    listEl.className = 'cvc-se-rev-list';
    if (boxes.length === 0) {
      const emp = document.createElement('div');
      emp.className = 'cvc-se-rev-empty';
      emp.textContent = rev.available ? 'No review bboxes in this frame' : 'Open a frame with cameras to load review marks';
      listEl.appendChild(emp);
    } else {
      for (const box of boxes) {
        const rowWrap = document.createElement('div');
        rowWrap.className = 'cvc-se-rev-row-wrap';
        const isSel = String(rev.selectedId) === String(box.id);
        const detKind = detailByName.get(box.errorType) || (box.errorType === 'other' ? 'text' : box.errorType === 'subclass error' ? 'subclass' : null);

        const row = document.createElement('div');
        row.className = 'cvc-se-rev-item' + (isSel ? ' is-selected' : '');

        const main = document.createElement('span');
        main.className = 'cvc-se-rev-item-main';
        const dot = document.createElement('span');
        dot.className = 'cvc-se-rev-dot';
        dot.style.background = colorByName.get(box.errorType) || '#38bdf8';
        main.appendChild(dot);

        const txt = document.createElement('span');
        txt.className = 'cvc-se-rev-item-txt';
        if (box.detail) {
          txt.textContent = `${box.errorType} \u2192 ${box.detail}`;
          txt.title = `${box.errorType} \u2192 ${box.detail}`;
        } else if (detKind === 'text') {
          const base = document.createElement('span');
          base.textContent = box.errorType;
          const muted = document.createElement('span');
          muted.className = 'cvc-se-rev-item-muted';
          muted.textContent = ' (no note)';
          txt.appendChild(base);
          txt.appendChild(muted);
        } else {
          txt.textContent = box.errorType;
        }
        main.appendChild(txt);

        const acts = document.createElement('span');
        acts.className = 'cvc-se-rev-item-actions';

        const camChip = document.createElement('span');
        camChip.className = 'cvc-se-rev-cam';
        camChip.textContent = String(box.cameraName || '').toUpperCase() || '?';
        acts.appendChild(camChip);

        const focusBox = () => {
          window.dispatchEvent(new CustomEvent('cvc-review-select', { detail: { id: box.id } }));
          if (box.cameraName && Array.isArray(box.bbox) && box.bbox.length >= 4) {
            window.dispatchEvent(new CustomEvent('cvc-focus-review-bbox', {
              detail: { cameraName: box.cameraName, bbox: box.bbox, force: true },
            }));
          }
          scheduleSnapshotRequest();
        };

        const focusBtn = document.createElement('button');
        focusBtn.type = 'button';
        focusBtn.className = 'cvc-se-rev-act';
        focusBtn.textContent = '\u2316';
        focusBtn.title = 'Focus camera view & zoom onto this error bbox';
        focusBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          focusBox();
        });
        acts.appendChild(focusBtn);

        if (rev.isReviewer && (detKind === 'text' || detKind === 'subclass')) {
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'cvc-se-rev-act';
          editBtn.textContent = '\u270e';
          editBtn.title = detKind === 'text' ? 'Edit note' : 'Edit subclass';
          editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            editingReviewBoxId = String(editingReviewBoxId) === String(box.id) ? null : box.id;
            lastReviewSig = '';
            renderReviewDrawer(root);
          });
          acts.appendChild(editBtn);
        }

        if (rev.isReviewer) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'cvc-se-rev-act is-del';
          delBtn.textContent = '\u00d7';
          delBtn.title = 'Delete review bbox';
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (String(editingReviewBoxId) === String(box.id)) editingReviewBoxId = null;
            window.dispatchEvent(new CustomEvent('cvc-review-remove', { detail: { frameNo: rev.frameNo, id: box.id } }));
            scheduleSnapshotRequest();
          });
          acts.appendChild(delBtn);
        }

        row.appendChild(main);
        row.appendChild(acts);
        row.addEventListener('click', focusBox);
        rowWrap.appendChild(row);

        // Inline post-draw editor
        if (rev.isReviewer && String(editingReviewBoxId) === String(box.id) && (detKind === 'text' || detKind === 'subclass')) {
          const edRow = document.createElement('div');
          edRow.className = 'cvc-se-rev-edit-row';
          let valGetter = () => '';
          let inputEl = null;

          if (detKind === 'text') {
            const inp = document.createElement('input');
            inp.type = 'text';
            inp.className = 'cvc-se-rev-edit-inp';
            inp.maxLength = 100;
            inp.placeholder = 'Enter note...';
            inp.value = box.detail || '';
            valGetter = () => inp.value;
            inputEl = inp;
            edRow.appendChild(inp);
          } else {
            const sel = document.createElement('select');
            sel.className = 'cvc-se-rev-edit-sel';
            populateSubclassSelect(sel, categories, box.detail || '', 'Select subclass...');
            valGetter = () => sel.value;
            inputEl = sel;
            edRow.appendChild(sel);
          }

          const saveEdit = () => {
            const nextVal = String(valGetter() || '').trim().slice(0, 100);
            window.dispatchEvent(new CustomEvent('cvc-review-update-box', {
              detail: { frameNo: rev.frameNo, id: box.id, detail: nextVal || null },
            }));
            editingReviewBoxId = null;
            lastReviewSig = '';
            scheduleSnapshotRequest();
            requestAnimationFrame(() => renderReviewDrawer(root));
          };

          const cancelEdit = () => {
            editingReviewBoxId = null;
            lastReviewSig = '';
            renderReviewDrawer(root);
          };

          if (inputEl) {
            inputEl.addEventListener('keydown', (e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                saveEdit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelEdit();
              }
            });
          }

          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'cvc-se-rev-edit-btn';
          saveBtn.textContent = 'Save';
          saveBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            saveEdit();
          });

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'cvc-se-rev-edit-btn is-cancel';
          cancelBtn.textContent = 'Cancel';
          cancelBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            cancelEdit();
          });

          edRow.appendChild(saveBtn);
          edRow.appendChild(cancelBtn);
          rowWrap.appendChild(edRow);
          if (inputEl && detKind === 'text') {
            requestAnimationFrame(() => {
              try {
                rowWrap.scrollIntoView({ block: 'nearest' });
                inputEl.focus();
              } catch {}
            });
          }
        }

        listEl.appendChild(rowWrap);
      }
    }
    drawer.appendChild(listEl);
  }

  window.addEventListener('cvc-review-box-created', (ev) => {
    const d = (ev && ev.detail) || {};
    if (!d.autoEditNote || d.id == null) return;
    reviewDrawerOpen = true;
    editingReviewBoxId = String(d.id);
    lastReviewSig = '';
    scheduleSnapshotRequest();
    scheduleRender();
    window.setTimeout(() => {
      if (editingReviewBoxId === String(d.id)) {
        lastReviewSig = '';
        scheduleSnapshotRequest();
        scheduleRender();
      }
    }, 80);
  });

  function wireHudEvents(root) {
    const hudEl = root.querySelector('#cvc-se-hud');
    const dragHandleEl = root.querySelector('#cvc-se-drag-handle');
    const posLockEl = root.querySelector('#cvc-se-pos-lock');
    const posResetEl = root.querySelector('#cvc-se-pos-reset');

    if (dragHandleEl && hudEl) {
      dragHandleEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || hudLayout.locked) return;
        e.preventDefault();
        e.stopPropagation();
        const r = hudEl.getBoundingClientRect();
        activeHudDrag = {
          pointerId: e.pointerId,
          offsetX: e.clientX - r.left,
          offsetY: e.clientY - r.top,
          lastX: r.left,
          lastY: r.top,
        };
        hudEl.classList.add('is-dragging');
        if (typeof dragHandleEl.setPointerCapture === 'function') {
          try { dragHandleEl.setPointerCapture(e.pointerId); } catch {}
        }
      });

      const onDragMove = (e) => {
        if (!activeHudDrag || e.pointerId !== activeHudDrag.pointerId) return;
        e.preventDefault();
        e.stopPropagation();
        const clamped = clampHudToViewport(
          hudEl,
          e.clientX - activeHudDrag.offsetX,
          e.clientY - activeHudDrag.offsetY
        );
        activeHudDrag.lastX = clamped.x;
        activeHudDrag.lastY = clamped.y;
        hudEl.style.left = `${clamped.x}px`;
        hudEl.style.top = `${clamped.y}px`;
      };

      const onDragEnd = (e) => {
        if (!activeHudDrag || e.pointerId !== activeHudDrag.pointerId) return;
        const done = activeHudDrag;
        activeHudDrag = null;
        hudEl.classList.remove('is-dragging');
        const clamped = clampHudToViewport(hudEl, done.lastX, done.lastY);
        hudEl.style.left = `${clamped.x}px`;
        hudEl.style.top = `${clamped.y}px`;
        persistHudLayout({
          useCustomPos: true,
          locked: hudLayout.locked,
          x: clamped.x,
          y: clamped.y,
        });
      };

      window.addEventListener('pointermove', onDragMove, true);
      window.addEventListener('pointerup', onDragEnd, true);
      window.addEventListener('pointercancel', onDragEnd, true);
    }

    if (posLockEl) {
      posLockEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!hudLayout.locked && !hudLayout.useCustomPos && hudEl) {
          const r = hudEl.getBoundingClientRect();
          persistHudLayout({ useCustomPos: true, locked: true, x: r.left, y: r.top });
        } else {
          persistHudLayout({ ...hudLayout, locked: !hudLayout.locked });
        }
        scheduleRender();
      });
    }

    if (posResetEl) {
      posResetEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        persistHudLayout({ useCustomPos: false, locked: false, x: null, y: null });
        scheduleRender();
      });
    }

    const revToggleBtn = root.querySelector('#cvc-se-rev-toggle');
    const revVisBtn = root.querySelector('#cvc-se-rev-vis');
    if (revToggleBtn) {
      revToggleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        reviewDrawerOpen = !reviewDrawerOpen;
        lastReviewSig = '';
        scheduleSnapshotRequest();
        renderReviewDrawer(root);
      });
    }
    if (revVisBtn) {
      revVisBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const curVis = latestSnapshot && latestSnapshot.review ? Boolean(latestSnapshot.review.visible) : true;
        window.dispatchEvent(new CustomEvent('cvc-review-set-visible', { detail: { visible: !curVis } }));
        scheduleSnapshotRequest();
      });
    }
    const searchEl = root.querySelector('#cvc-se-search');
    const clearEl = root.querySelector('#cvc-se-search-clear');
    const catSel = root.querySelector('#cvc-se-cat');
    const subSel = root.querySelector('#cvc-se-sub');
    const idEditEl = root.querySelector('#cvc-se-id-input');
    const idApplyEl = root.querySelector('#cvc-se-id-apply');
    const opRange = root.querySelector('#cvc-se-opacity');

    searchEl.addEventListener('focus', () => {
      searchDropdownOpen = true;
      scheduleSnapshotRequest();
      renderSearchDropdown(root);
    });
    searchEl.addEventListener('input', () => {
      searchDropdownOpen = true;
      renderSearchDropdown(root);
    });
    searchEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const q = String(searchEl.value || '').trim().toLowerCase();
        const objs = latestSnapshot.objects || [];
        const exact = objs.find((o) => String(o.trackingId) === q);
        const hit =
          exact ||
          objs.find((o) =>
            String(o.trackingId).includes(q) ||
            String(o.category || '').toLowerCase().includes(q) ||
            String(o.subClass || '').toLowerCase().includes(q)
          );
        if (hit) {
          window.dispatchEvent(new CustomEvent('cvc-simplify-select-id', { detail: { trackingId: hit.trackingId } }));
          searchDropdownOpen = false;
          renderSearchDropdown(root);
          searchEl.blur();
          scheduleSnapshotRequest();
          scheduleRender();
        }
      } else if (e.key === 'Escape') {
        searchDropdownOpen = false;
        renderSearchDropdown(root);
        searchEl.blur();
      }
    });

    clearEl.addEventListener('click', () => {
      searchEl.value = '';
      searchDropdownOpen = true;
      renderSearchDropdown(root);
      searchEl.focus();
    });

    catSel.addEventListener('change', () => {
      const cur = readAsideObjectDom();
      if (cur.catSelectEl) {
        setNativeSelectValue(cur.catSelectEl, catSel.value);
        scheduleRender();
      }
    });

    subSel.addEventListener('change', () => {
      const cur = readAsideObjectDom();
      if (cur.subSelectEl) {
        setNativeSelectValue(cur.subSelectEl, subSel.value);
        scheduleRender();
      }
    });

    const commitIdChange = () => {
      const cur = readAsideObjectDom();
      if (!cur.idInputEl || cur.idDisabled) return;
      const val = String(idEditEl.value || '').trim();
      setNativeInputValue(cur.idInputEl, val, false);
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent('cvc-simplify-commit-aside-id'));
        scheduleSnapshotRequest();
        scheduleRender();
      });
    };

    idApplyEl.addEventListener('click', commitIdChange);
    idEditEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitIdChange();
        idEditEl.blur();
      } else if (e.key === 'Escape') {
        const cur = readAsideObjectDom();
        idEditEl.value = cur.idValue;
        idEditEl.blur();
      }
    });

    opRange.addEventListener('input', () => {
      hudOpacity = clampOpacity(Number(opRange.value) / 100);
      const hudEl = root.querySelector('#cvc-se-hud');
      const stackEl = root.querySelector('#cvc-se-bottom-stack');
      hudEl.style.opacity = String(hudOpacity);
      if (stackEl) stackEl.style.opacity = String(hudOpacity);
      root.querySelector('#cvc-se-opacity-val').textContent = `${Math.round(hudOpacity * 100)}%`;
      try {
        chrome.storage.local.set({ [OPACITY_STORAGE_KEY]: hudOpacity }, () => {
          void chrome.runtime.lastError;
        });
      } catch {
        // ignore storage error
      }
    });

    const zMinEl = root.querySelector('#cvc-se-z-min');
    const zMaxEl = root.querySelector('#cvc-se-z-max');
    const zBtnEl = root.querySelector('#cvc-se-z-btn');

    const handleZInput = (isMin, isFinal) => {
      const [bMin, bMax] = getZBoundsPair();
      let vMin = parseFloat(zMinEl.value);
      let vMax = parseFloat(zMaxEl.value);
      if (!Number.isFinite(vMin)) vMin = bMin;
      if (!Number.isFinite(vMax)) vMax = bMax;
      if (isMin && vMin >= vMax - 0.1) {
        vMin = Math.max(bMin, Number((vMax - 0.1).toFixed(1)));
        zMinEl.value = String(vMin);
      } else if (!isMin && vMax <= vMin + 0.1) {
        vMax = Math.min(bMax, Number((vMin + 0.1).toFixed(1)));
        zMaxEl.value = String(vMax);
      }
      applyMiniZRange(vMin, vMax, true, isFinal);
    };

    zMinEl.addEventListener('input', () => handleZInput(true, false));
    zMinEl.addEventListener('change', () => handleZInput(true, true));
    zMaxEl.addEventListener('input', () => handleZInput(false, false));
    zMaxEl.addEventListener('change', () => handleZInput(false, true));

    zBtnEl.addEventListener('click', () => {
      const isActive = Boolean(savedZFilterOpt && savedZ.enabled && savedZ.minZ !== null && savedZ.maxZ !== null);
      const [bMin, bMax] = getZBoundsPair();
      if (isActive) {
        const curMin = savedZ.minZ !== null ? savedZ.minZ : bMin;
        const curMax = savedZ.maxZ !== null ? savedZ.maxZ : bMax;
        applyMiniZRange(curMin, curMax, false, true);
      } else {
        const curMin = savedZ.minZ !== null ? savedZ.minZ : bMin;
        const curMax = savedZ.maxZ !== null ? savedZ.maxZ : bMax;
        applyMiniZRange(curMin, curMax, true, true);
      }
    });

    const zBarEl = root.querySelector('#cvc-se-z-bar');
    const zSliderEl = root.querySelector('#cvc-se-z-slider');
    if (zBarEl) {
      zBarEl.addEventListener('wheel', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!e.deltaY) return;
        const step = e.deltaY < 0 ? 0.1 : -0.1;
        const [bMin, bMax] = getZBoundsPair();
        const isActive = Boolean(savedZFilterOpt && savedZ.enabled && savedZ.minZ !== null && savedZ.maxZ !== null);
        let curMin = isActive ? savedZ.minZ : (savedZ.minZ !== null ? savedZ.minZ : bMin);
        let curMax = isActive ? savedZ.maxZ : (savedZ.maxZ !== null ? savedZ.maxZ : bMax);

        if (e.shiftKey) {
          const width = Math.max(0.1, curMax - curMin);
          let nextMin = Number((curMin + step).toFixed(1));
          let nextMax = Number((nextMin + width).toFixed(1));
          if (nextMin < bMin) {
            nextMin = bMin;
            nextMax = Math.min(bMax, Number((nextMin + width).toFixed(1)));
          } else if (nextMax > bMax) {
            nextMax = bMax;
            nextMin = Math.max(bMin, Number((nextMax - width).toFixed(1)));
          }
          curMin = nextMin;
          curMax = nextMax;
        } else {
          let adjustMin = false;
          if (zSliderEl) {
            const sr = zSliderEl.getBoundingClientRect();
            if (sr.width > 0) {
              const frac = (e.clientX - sr.left) / sr.width;
              const span = Math.max(0.1, bMax - bMin);
              const leftFrac = (curMin - bMin) / span;
              const rightFrac = (curMax - bMin) / span;
              adjustMin = Math.abs(frac - leftFrac) < Math.abs(frac - rightFrac);
            }
          }
          if (adjustMin) {
            curMin = Math.max(bMin, Math.min(Number((curMax - 0.1).toFixed(1)), Number((curMin + step).toFixed(1))));
          } else {
            curMax = Math.min(bMax, Math.max(Number((curMin + 0.1).toFixed(1)), Number((curMax + step).toFixed(1))));
          }
        }

        zMinEl.value = String(curMin);
        zMaxEl.value = String(curMax);
        applyMiniZRange(curMin, curMax, true, false);
      }, { passive: false });
    }

    const fmenuCloseBtn = root.querySelector('#cvc-se-fmenu-close');
    if (fmenuCloseBtn) {
      fmenuCloseBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeFrameMenu(root);
      });
    }

    const fsearchEl = root.querySelector('#cvc-se-fsearch');
    if (fsearchEl) {
      fsearchEl.addEventListener('input', () => {
        frameFilterQuery = fsearchEl.value || '';
        renderFrameSelector(root, findPcdViewportEl()?.getBoundingClientRect() || null);
      });
      fsearchEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeFrameMenu(root);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const firstItem = root.querySelector('#cvc-se-fmenu-list .cvc-se-fitem');
          if (firstItem) firstItem.click();
        }
      });
    }
  }

  document.addEventListener('pointerdown', (e) => {
    const root = document.getElementById(ROOT_ID);
    if (!root) return;
    const searchWrap = root.querySelector('#cvc-se-search-wrap');
    const fmenuEl = root.querySelector('#cvc-se-fmenu');
    if (searchDropdownOpen && searchWrap && !searchWrap.contains(e.target)) {
      searchDropdownOpen = false;
      renderSearchDropdown(root);
    }
    const clickedNavControl = e.target && e.target.closest && e.target.closest('#cvc-se-nav-bar');
    if (frameMenuOpen && fmenuEl && !fmenuEl.contains(e.target) && !clickedNavControl) {
      closeFrameMenu(root);
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && frameMenuOpen) {
      closeFrameMenu();
    }
  }, true);

  function hideSimplifyUi() {
    searchDropdownOpen = false;
    editingReviewBoxId = null;
    lastReviewSig = '';
    closeFrameMenu();
    cleanupNativeFrameNav();
    const root = document.getElementById(ROOT_ID);
    if (!root) return;
    const hudEl = root.querySelector('#cvc-se-hud');
    const bannerEl = root.querySelector('#cvc-se-filtered-banner');
    const stackEl = root.querySelector('#cvc-se-bottom-stack');
    if (hudEl) hudEl.classList.remove('is-visible');
    if (bannerEl) bannerEl.classList.remove('is-visible');
    if (stackEl) stackEl.classList.remove('is-visible');
  }

  function isSelfInjectedMutation(mutations, guardActive) {
    if (guardActive) return true;
    if (!Array.isArray(mutations) || mutations.length === 0) return false;
    for (const m of mutations) {
      const tgt = m && m.target;
      const tgtEl = tgt && tgt.nodeType === 1 ? tgt : (tgt && tgt.parentElement);
      if (tgtEl && tgtEl.closest && tgtEl.closest('[data-cvc-injected="1"]')) continue;
      const changed = [
        ...(m.addedNodes ? Array.from(m.addedNodes) : []),
        ...(m.removedNodes ? Array.from(m.removedNodes) : []),
      ];
      if (
        changed.length > 0 &&
        changed.every((n) => n && n.dataset && n.dataset.cvcInjected === '1')
      ) {
        continue;
      }
      return false;
    }
    return true;
  }

  function enhanceNativeAsideSize() {
    const aside = document.querySelector('aside');
    if (!aside) return;

    if (!sizeWheelAdjustOpt) {
      isEnhancingAsideSize = true;
      try {
        aside.querySelectorAll('[data-cvc-injected="1"]').forEach((el) => el.remove());
        aside.querySelectorAll('.cvc-ns-chip').forEach((el) => el.classList.remove('cvc-ns-chip'));
      } finally {
        isEnhancingAsideSize = false;
      }
      return;
    }

    injectStyle();
    const spans = Array.from(aside.querySelectorAll('span'));
    const lAnchor = spans.find((sp) => {
      if (sp.closest('#cvc-simplify-root') || sp.closest('[data-cvc-injected="1"]')) return false;
      const ch = sp.children;
      return ch && ch.length >= 2 && ch[0].textContent.trim() === 'L';
    });
    if (!lAnchor || !lAnchor.parentElement) return;

    const dimRow = lAnchor.parentElement;
    const sizeBox = dimRow.parentElement;
    if (!sizeBox) return;

    isEnhancingAsideSize = true;
    try {
      for (const chip of Array.from(dimRow.children)) {
        if (!chip.children || chip.children.length < 2) continue;
        const axis = chip.children[0].textContent.trim().toUpperCase();
        if (axis !== 'L' && axis !== 'W' && axis !== 'H') continue;

        if (!chip.classList.contains('cvc-ns-chip')) chip.classList.add('cvc-ns-chip');
        chip.dataset.cvcSizeAxis = axis;
        if (chip.dataset.cvcSizeBound !== '1') {
          chip.dataset.cvcSizeBound = '1';
          chip.addEventListener('wheel', (e) => {
            if (!sizeWheelAdjustOpt) return;
            e.preventDefault();
            e.stopPropagation();
            if (!e.deltaY) return;
            triggerSizeAdjust(chip.dataset.cvcSizeAxis, e.deltaY < 0 ? 1 : -1);
          }, { passive: false });
        }

        if (!chip.querySelector('.cvc-ns-arrows')) {
          const arrows = document.createElement('span');
          arrows.className = 'cvc-ns-arrows';
          arrows.dataset.cvcInjected = '1';

          const upBtn = document.createElement('button');
          upBtn.type = 'button';
          upBtn.className = 'cvc-ns-arrow-btn';
          upBtn.textContent = '▲';
          upBtn.title = `Increase ${axis} (+step)`;
          upBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            triggerSizeAdjust(chip.dataset.cvcSizeAxis, 1);
          });

          const dnBtn = document.createElement('button');
          dnBtn.type = 'button';
          dnBtn.className = 'cvc-ns-arrow-btn';
          dnBtn.textContent = '▼';
          dnBtn.title = `Decrease ${axis} (-step)`;
          dnBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            triggerSizeAdjust(chip.dataset.cvcSizeAxis, -1);
          });

          arrows.appendChild(upBtn);
          arrows.appendChild(dnBtn);
          chip.appendChild(arrows);
        }
      }

      if (!sizeBox.querySelector('.cvc-ns-step-row')) {
        const stepRow = document.createElement('div');
        stepRow.className = 'cvc-ns-step-row';
        stepRow.dataset.cvcInjected = '1';

        const lbl = document.createElement('span');
        lbl.className = 'cvc-ns-step-lbl';
        lbl.textContent = 'Step';

        const inp = document.createElement('input');
        inp.type = 'number';
        inp.className = 'cvc-ns-step-inp';
        inp.step = '0.01';
        inp.min = '0.001';
        inp.max = '2';
        inp.value = formatSizeStep(sizeStep);
        inp.title = 'Adjustment step in meters (hover L/W/H & scroll, or click ▲/▼)';
        inp.addEventListener('change', () => setSizeStep(inp.value, true));
        inp.addEventListener('blur', () => setSizeStep(inp.value, true));
        inp.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            setSizeStep(inp.value, true);
            inp.blur();
          }
        });

        stepRow.appendChild(lbl);
        stepRow.appendChild(inp);

        for (const pVal of [0.01, 0.05, 0.1]) {
          const pBtn = document.createElement('button');
          pBtn.type = 'button';
          pBtn.className = 'cvc-ns-preset';
          pBtn.dataset.stepVal = String(pVal);
          pBtn.textContent = String(pVal);
          pBtn.title = `Set step = ${pVal}m`;
          pBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            setSizeStep(pVal, true);
          });
          stepRow.appendChild(pBtn);
        }

        const unit = document.createElement('span');
        unit.className = 'cvc-ns-step-lbl';
        unit.textContent = 'm';
        stepRow.appendChild(unit);

        sizeBox.appendChild(stepRow);
      }

      syncSizeStepUi();
    } finally {
      isEnhancingAsideSize = false;
    }
  }

  function renderAll() {
    if (isJumpLocked()) return;
    enhanceNativeAsideSize();
    if (!enabled) {
      hideSimplifyUi();
      return;
    }
    const root = ensureRootDom();
    const pcdEl = findPcdViewportEl();
    const pcdRect = pcdEl ? pcdEl.getBoundingClientRect() : null;
    renderHud(root, pcdRect);
    renderFrameSelector(root, pcdRect);
  }

  function scheduleRender() {
    if ((!enabled && !sizeWheelAdjustOpt) || isJumpLocked() || renderRafId) return;
    renderRafId = window.requestAnimationFrame(() => {
      renderRafId = 0;
      renderAll();
    });
  }

  function scheduleSnapshotRequest() {
    if (!enabled || isJumpLocked() || snapRafId) return;
    snapRafId = window.requestAnimationFrame(() => {
      snapRafId = 0;
      if (enabled && !isJumpLocked()) {
        window.dispatchEvent(new CustomEvent('cvc-simplify-request-state'));
      }
    });
  }

  window.addEventListener('cvc-simplify-state', (ev) => {
    if (ev && ev.detail && typeof ev.detail === 'object') {
      latestSnapshot = ev.detail;
      if (enabled && !isJumpLocked()) scheduleRender();
    }
  });

  window.addEventListener('cvc-simplify-force-sync', () => {
    if (!enabled || isJumpLocked()) return;
    scheduleSnapshotRequest();
    scheduleRender();
  });

  function setupObservers() {
    const aside = document.querySelector('aside');
    const main = document.querySelector('main');

    if (aside !== obsAsideEl) {
      if (obsAside) {
        obsAside.disconnect();
        obsAside = null;
      }
      obsAsideEl = aside || null;
      if (aside) {
        obsAside = new MutationObserver((mutations) => {
          if (isSelfInjectedMutation(mutations, isEnhancingAsideSize)) return;
          if ((enabled || sizeWheelAdjustOpt) && !isJumpLocked()) scheduleRender();
        });
        obsAside.observe(aside, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['aria-hidden', 'style', 'class', 'disabled', 'aria-pressed'],
        });
        aside.addEventListener('transitionend', () => {
          if ((enabled || sizeWheelAdjustOpt) && !isJumpLocked()) scheduleRender();
        });
      }
    }

    if (main !== obsMainEl) {
      if (obsMain) {
        obsMain.disconnect();
        obsMain = null;
      }
      if (obsResize) {
        obsResize.disconnect();
        obsResize = null;
      }
      obsMainEl = main || null;
      if (main) {
        obsMain = new MutationObserver(() => {
          if (!enabled || isJumpLocked() || mainObsDebounceTimer) return;
          mainObsDebounceTimer = window.setTimeout(() => {
            mainObsDebounceTimer = 0;
            if (enabled && !isJumpLocked()) scheduleRender();
          }, 120);
        });
        obsMain.observe(main, { childList: true, subtree: true });

        if (typeof ResizeObserver === 'function') {
          obsResize = new ResizeObserver(() => {
            if (enabled && !isJumpLocked()) scheduleRender();
          });
          obsResize.observe(main);
          if (aside) obsResize.observe(aside);
        }
      }
    }

    const tbBar = Array.from(document.querySelectorAll('div.border-b')).find(
      (b) => b.querySelector('span.truncate') || b.querySelector('input')
    ) || null;
    if (tbBar !== obsTbEl) {
      if (obsTb) {
        obsTb.disconnect();
        obsTb = null;
      }
      obsTbEl = tbBar;
      if (tbBar) {
        obsTb = new MutationObserver((mutations) => {
          if (isSelfInjectedMutation(mutations, isInjectingNav)) return;
          if (!enabled || isJumpLocked()) return;
          scheduleSnapshotRequest();
          scheduleRender();
        });
        obsTb.observe(tbBar, { childList: true, subtree: true, characterData: true });
      }
    }
  }

  window.addEventListener('resize', () => scheduleRender());
  document.addEventListener('pointerup', () => scheduleRender(), true);
  window.addEventListener('contextmenu', () => scheduleRender(), true);
  window.addEventListener('keyup', (e) => {
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    scheduleRender();
  }, true);

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.action === 'better_update_options' && msg.options) {
      enabled = msg.options.simplifyEdit !== false;
      savedZFilterOpt = msg.options.savedZFilter !== false;
      sizeWheelAdjustOpt = msg.options.sizeWheelAdjust !== false;
      enhanceNativeAsideSize();
      if (!enabled) {
        hideSimplifyUi();
      } else {
        scheduleSnapshotRequest();
        scheduleRender();
      }
    } else if (msg.action === 'zfilter_update' && msg.savedZ) {
      savedZ = normalizeSavedZ(msg.savedZ);
      scheduleRender();
    } else if (msg.action === 'frame_filters_updated') {
      appliedFiltersMap = msg.filters && typeof msg.filters === 'object' ? msg.filters : {};
      scheduleRender();
    } else if (msg.action === 'hud_layout_updated' && msg.layout && typeof msg.layout === 'object') {
      hudLayout = normalizeHudLayout(msg.layout);
      scheduleRender();
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[BETTER_STORAGE_KEY]) {
      const next = changes[BETTER_STORAGE_KEY].newValue || {};
      enabled = next.simplifyEdit !== false;
      savedZFilterOpt = next.savedZFilter !== false;
      sizeWheelAdjustOpt = next.sizeWheelAdjust !== false;
      enhanceNativeAsideSize();
      if (!enabled) {
        hideSimplifyUi();
      } else {
        scheduleSnapshotRequest();
        scheduleRender();
      }
    }
    if (changes[ZFILTER_STORAGE_KEY]) {
      savedZ = normalizeSavedZ(changes[ZFILTER_STORAGE_KEY].newValue);
      scheduleRender();
    }
    if (changes[OPACITY_STORAGE_KEY]) {
      hudOpacity = clampOpacity(changes[OPACITY_STORAGE_KEY].newValue);
      scheduleRender();
    }
    if (changes[HUD_LAYOUT_STORAGE_KEY]) {
      hudLayout = normalizeHudLayout(changes[HUD_LAYOUT_STORAGE_KEY].newValue);
      scheduleRender();
    }
    if (changes[SIZE_STEP_STORAGE_KEY]) {
      sizeStep = clampSizeStep(changes[SIZE_STEP_STORAGE_KEY].newValue);
      lastSizeSig = '';
      syncSizeStepUi();
      scheduleRender();
    }
    if (changes[FRAME_FILTERS_STORAGE_KEY]) {
      appliedFiltersMap = changes[FRAME_FILTERS_STORAGE_KEY].newValue || {};
      scheduleRender();
    }
  });

  chrome.storage.local.get(
    [BETTER_STORAGE_KEY, ZFILTER_STORAGE_KEY, OPACITY_STORAGE_KEY, HUD_LAYOUT_STORAGE_KEY, SIZE_STEP_STORAGE_KEY, FRAME_FILTERS_STORAGE_KEY],
    (data) => {
      const o = data && data[BETTER_STORAGE_KEY];
      enabled = !o || o.simplifyEdit !== false;
      savedZFilterOpt = !o || o.savedZFilter !== false;
      sizeWheelAdjustOpt = !o || o.sizeWheelAdjust !== false;
      if (data && data[ZFILTER_STORAGE_KEY]) {
        savedZ = normalizeSavedZ(data[ZFILTER_STORAGE_KEY]);
      }
      if (data && data[OPACITY_STORAGE_KEY] !== undefined) {
        hudOpacity = clampOpacity(data[OPACITY_STORAGE_KEY]);
      }
      if (data && data[HUD_LAYOUT_STORAGE_KEY] && typeof data[HUD_LAYOUT_STORAGE_KEY] === 'object') {
        hudLayout = normalizeHudLayout(data[HUD_LAYOUT_STORAGE_KEY]);
      }
      if (data && data[SIZE_STEP_STORAGE_KEY] !== undefined) {
        sizeStep = clampSizeStep(data[SIZE_STEP_STORAGE_KEY]);
      }
      if (data && data[FRAME_FILTERS_STORAGE_KEY] && typeof data[FRAME_FILTERS_STORAGE_KEY] === 'object') {
        appliedFiltersMap = data[FRAME_FILTERS_STORAGE_KEY];
      }
      ensureRootDom();
      setupObservers();
      enhanceNativeAsideSize();
      if (!enabled) {
        hideSimplifyUi();
      } else {
        scheduleSnapshotRequest();
        scheduleRender();
      }
    }
  );

  setInterval(() => {
    if (document.hidden) return;
    if (!obsAsideEl || !obsAsideEl.isConnected || !obsMainEl || !obsMainEl.isConnected || !obsTbEl || !obsTbEl.isConnected) {
      setupObservers();
    }
    if ((enabled || sizeWheelAdjustOpt) && !isJumpLocked()) {
      if (enabled) scheduleSnapshotRequest();
      scheduleRender();
    }
  }, 1500);
})();
