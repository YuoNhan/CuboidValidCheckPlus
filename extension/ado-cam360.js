(() => {
  'use strict';

  if (window.__CVC_ADO_CAM360__) return;
  window.__CVC_ADO_CAM360__ = true;

  const D = window.__CVC_ADO_DOM__;
  const STORAGE_KEY = 'cvc_cam360_opts';
  const RING_ORDER = ['LEFT', 'FRONT', 'RIGHT', 'REAR'];
  const RING_ANGLES = {
    LEFT: '270°',
    FRONT: '0°',
    RIGHT: '90°',
    REAR: '180°',
  };

  let opts = {
    enabled: false,
    mode: 'loop360',
    fillCover: true,
    autoVerticalOnFollow: true,
  };

  let ringOffset = 0;
  let activeViewLabel = 'FRONT';
  let hasInitializedPlacement = false;
  let isAdjustingScroll = false;
  let suppressNextClickUntil = 0;
  let hudEl = null;
  let styleEl = null;
  let stripEl = null;
  let cameraPaneEl = null;
  let layoutObserver = null;
  let observedPaneEl = null;
  let dragAc = null;
  let syncScheduled = false;
  let activeUpdateRaf = null;
  let hudRepositionRaf = null;
  let lastResizeMode = '';
  let trackedFollowKnown = null; // true / false / null
  let dragState = null;

  function normalizePrefs(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    return {
      mode: o.mode === 'strip' ? 'strip' : 'loop360',
      fillCover: o.fillCover !== false,
      autoVerticalOnFollow: o.autoVerticalOnFollow !== false,
    };
  }

  function normalizeOpts(raw, explicitEnabled) {
    const prefs = normalizePrefs(raw);
    const hasExplicit = typeof explicitEnabled === 'boolean';
    return {
      enabled: hasExplicit ? explicitEnabled : Boolean(opts.enabled),
      ...prefs,
    };
  }

  function savePrefsOnly() {
    chrome.storage.local.set({
      [STORAGE_KEY]: {
        mode: opts.mode,
        fillCover: opts.fillCover,
        autoVerticalOnFollow: opts.autoVerticalOnFollow,
      },
    });
  }

  function injectStyles() {
    if (styleEl && styleEl.isConnected) return;
    styleEl = document.getElementById('cvc-cam360-style');
    if (styleEl) return;
    styleEl = document.createElement('style');
    styleEl.id = 'cvc-cam360-style';
    styleEl.textContent = `
      html[data-cvc-cam360="active"] [data-cvc-cam-strip="1"] {
        display: flex !important;
        flex-direction: row !important;
        flex-wrap: nowrap !important;
        overflow-x: auto !important;
        overflow-y: hidden !important;
        gap: 0 !important;
        padding: 0 !important;
        align-items: stretch !important;
        scrollbar-width: none !important;
        scroll-behavior: auto !important;
        cursor: grab !important;
        user-select: none !important;
      }
      html[data-cvc-cam360="active"] [data-cvc-cam-strip="1"]::-webkit-scrollbar {
        display: none !important;
      }
      html[data-cvc-cam360="active"] [data-cvc-cam-strip="1"][data-cvc-dragging="1"] {
        cursor: grabbing !important;
      }
      html[data-cvc-cam360="active"] [data-cvc-cam-strip="1"] > * {
        flex: 0 0 100% !important;
        width: 100% !important;
        min-width: 100% !important;
        max-width: 100% !important;
        height: 100% !important;
        min-height: 100% !important;
        max-height: 100% !important;
        margin: 0 !important;
        border-radius: 0 !important;
      }
      html[data-cvc-cam360="active"][data-cvc-cam-fill="cover"] [data-cvc-cam-strip="1"] img {
        object-fit: cover !important;
        width: 100% !important;
        height: 100% !important;
      }
      html[data-cvc-cam360="active"] [data-cvc-cam-strip="1"] button.rounded-full.right-1\\.5.top-1\\.5 {
        top: 40px !important;
      }
      #cvc-cam360-hud {
        position: fixed;
        z-index: 45;
        display: none;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        height: 30px;
        padding: 0 7px;
        border-radius: 7px;
        background: rgba(15, 23, 42, 0.88);
        border: 1px solid rgba(56, 189, 248, 0.35);
        backdrop-filter: blur(8px);
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
        color: #e2e8f0;
        font-family: "Segoe UI", system-ui, sans-serif;
        font-size: 11px;
        user-select: none;
      }
      #cvc-cam360-hud[data-visible="true"] {
        display: flex;
      }
      #cvc-cam360-hud .hud-grp {
        display: flex;
        align-items: center;
        gap: 3px;
        min-width: 0;
      }
      #cvc-cam360-hud .hud-mode-badge {
        padding: 2px 6px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 700;
        background: rgba(56, 189, 248, 0.16);
        color: #7dd3fc;
        border: 1px solid rgba(56, 189, 248, 0.35);
        cursor: pointer;
        white-space: nowrap;
      }
      #cvc-cam360-hud .hud-mode-badge.is-follow-vert {
        background: rgba(245, 158, 11, 0.18);
        color: #fcd34d;
        border-color: rgba(251, 191, 36, 0.45);
      }
      #cvc-cam360-hud .hud-step-btn {
        width: 20px;
        height: 20px;
        border-radius: 4px;
        border: 1px solid #334155;
        background: #1e293b;
        color: #e2e8f0;
        font-size: 10px;
        font-weight: 700;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      #cvc-cam360-hud .hud-step-btn:hover {
        border-color: #38bdf8;
        color: #38bdf8;
      }
      #cvc-cam360-hud .hud-pill {
        padding: 2px 5px;
        border-radius: 4px;
        border: 1px solid #293852;
        background: #0f172a;
        color: #94a3b8;
        font-size: 10px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
        transition: all 0.12s ease;
      }
      #cvc-cam360-hud .hud-pill:hover {
        border-color: #60a5fa;
        color: #e2e8f0;
      }
      #cvc-cam360-hud .hud-pill.is-active {
        background: rgba(56, 189, 248, 0.24);
        border-color: #38bdf8;
        color: #f0f9ff;
        box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.28);
      }
      #cvc-cam360-hud .hud-pill.is-hidden-cam {
        opacity: 0.35;
      }
      #cvc-cam360-hud .hud-status-lbl {
        font-family: ui-monospace, Consolas, monospace;
        font-size: 10.5px;
        font-weight: 700;
        color: #38bdf8;
        white-space: nowrap;
      }
      #cvc-cam360-hud .hud-off-btn {
        padding: 2px 6px;
        border-radius: 4px;
        border: 1px solid rgba(248, 113, 113, 0.4);
        background: rgba(239, 68, 68, 0.14);
        color: #fca5a5;
        font-size: 10px;
        font-weight: 700;
        cursor: pointer;
        flex-shrink: 0;
      }
      #cvc-cam360-hud .hud-off-btn:hover {
        background: rgba(239, 68, 68, 0.28);
      }
    `;
    (document.head || document.documentElement).appendChild(styleEl);
  }

  function normalizeCamLabel(raw) {
    const u = String(raw || '').trim().toUpperCase();
    if (!u) return '';
    if (u.includes('LEFT') || u === 'CAMERA3' || u === 'CAM3') return 'LEFT';
    if (u.includes('FRONT') || u === 'CAMERA1' || u === 'CAM1') return 'FRONT';
    if (u.includes('RIGHT') || u === 'CAMERA4' || u === 'CAM4') return 'RIGHT';
    if (u.includes('REAR') || u === 'CAMERA2' || u === 'CAM2') return 'REAR';
    return '';
  }

  function readTileLabel(tile) {
    if (!tile) return '';
    const chip = tile.querySelector('button.rounded-full');
    if (chip && chip.textContent) {
      const lbl = normalizeCamLabel(chip.textContent);
      if (lbl) return lbl;
    }
    const img = tile.querySelector('img[alt], svg[aria-label]');
    if (img) {
      const lbl = normalizeCamLabel(img.getAttribute('alt') || img.getAttribute('aria-label'));
      if (lbl) return lbl;
    }
    const spans = tile.querySelectorAll('span, div');
    for (const sp of spans) {
      if (sp.children.length > 0) continue;
      const lbl = normalizeCamLabel(sp.textContent);
      if (lbl) return lbl;
    }
    return '';
  }

  function findSplitAndCameraNodes() {
    const main = document.querySelector('main');
    if (!main) return null;
    const sep = main.querySelector('[role="separator"][aria-orientation="vertical"]');
    if (!sep || !sep.parentElement) return null;

    const cameraPane = sep.nextElementSibling;
    if (!cameraPane) return null;

    const strip = (D && typeof D.findCameraStrip === 'function' ? D.findCameraStrip() : null)
      || Array.from(cameraPane.querySelectorAll('div')).find((d) => {
        const cls = String(d.className || '');
        return cls.includes('overflow-y-auto') && cls.includes('flex-col') && d.children.length > 0
          && Array.from(d.children).some((ch) => readTileLabel(ch) !== '');
      })
      || null;

    if (!strip) return null;
    return { main, cameraPane, strip };
  }

  function tileScaleOver(tile, threshold = 1.05) {
    const inner = tile.querySelector('div[style*="scale("]');
    if (!inner) return false;
    const m = /scale\(([0-9.]+)/.exec(inner.style.transform || '');
    return Boolean(m && parseFloat(m[1]) > threshold);
  }

  function detectFollowMultiView(strip) {
    if (!strip) return false;
    const tiles = Array.from(strip.children).filter(
      (el) => el.getAttribute('data-cvc-sf-hidden') !== '1' && readTileLabel(el) !== ''
    );
    if (tiles.length < 2) return false;

    const hasExpandedSingle = tiles.some((t) => {
      const chip = t.querySelector('button.rounded-full');
      return chip && String(chip.className || '').includes('amber-400');
    });
    if (hasExpandedSingle) return false;

    if (tiles.length < 4) {
      return true;
    }

    const actionsFollow = window.__CVC_ADO_ACTIONS__ && typeof window.__CVC_ADO_ACTIONS__.getFollowState === 'function'
      ? window.__CVC_ADO_ACTIONS__.getFollowState()
      : null;
    const effectiveFollow = actionsFollow !== null ? actionsFollow : trackedFollowKnown;
    if (effectiveFollow === true) {
      let zoomedCount = 0;
      for (const t of tiles) {
        if (tileScaleOver(t, 1.08)) zoomedCount++;
      }
      if (zoomedCount >= 2) return true;
    }

    return false;
  }

  function ensureHud() {
    if (hudEl && hudEl.isConnected) return hudEl;
    hudEl = document.createElement('div');
    hudEl.id = 'cvc-cam360-hud';
    hudEl.innerHTML =
      '<div class="hud-grp">' +
        '<button type="button" class="hud-mode-badge" data-role="mode-btn" title="Toggle L1 (Strip) / L2 (360° Loop)">L2 · 360°</button>' +
        '<button type="button" class="hud-step-btn" data-role="prev" title="Rotate Left (◀)">◀</button>' +
        RING_ORDER.map((lbl) =>
          `<button type="button" class="hud-pill" data-cam-pill="${lbl}" title="Jump to ${lbl} (${RING_ANGLES[lbl]})">${lbl[0]}·${RING_ANGLES[lbl]}</button>`
        ).join('') +
        '<button type="button" class="hud-step-btn" data-role="next" title="Rotate Right (▶)">▶</button>' +
      '</div>' +
      '<div class="hud-grp">' +
        '<span class="hud-status-lbl" data-role="status">FRONT 0°</span>' +
        '<button type="button" class="hud-off-btn" data-role="off" title="Disable 360° View">OFF</button>' +
      '</div>';

    document.body.appendChild(hudEl);

    hudEl.querySelector('[data-role="prev"]').addEventListener('click', () => stepRing(-1));
    hudEl.querySelector('[data-role="next"]').addEventListener('click', () => stepRing(1));
    hudEl.querySelector('[data-role="mode-btn"]').addEventListener('click', () => {
      opts.mode = opts.mode === 'loop360' ? 'strip' : 'loop360';
      if (opts.mode === 'strip') ringOffset = 0;
      savePrefsOnly();
      syncAll();
    });
    hudEl.querySelector('[data-role="off"]').addEventListener('click', () => {
      opts.enabled = false;
      chrome.runtime.sendMessage({ action: 'set_cam360_enabled', enabled: false }, () => {
        void chrome.runtime.lastError;
      });
      teardown();
    });
    hudEl.querySelectorAll('[data-cam-pill]').forEach((pill) => {
      pill.addEventListener('click', () => {
        focusCameraView(pill.getAttribute('data-cam-pill') || '');
      });
    });

    return hudEl;
  }

  function positionHud() {
    if (!hudEl || !opts.enabled || !cameraPaneEl || !cameraPaneEl.isConnected) return;
    const rect = cameraPaneEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      hudEl.removeAttribute('data-visible');
      return;
    }
    hudEl.setAttribute('data-visible', 'true');
    hudEl.style.left = `${Math.max(8, Math.round(rect.left + 6))}px`;
    hudEl.style.top = `${Math.max(8, Math.round(rect.top + 4))}px`;
    hudEl.style.width = `${Math.max(220, Math.round(rect.width - 12))}px`;
  }

  function scheduleHudPosition() {
    if (hudRepositionRaf) return;
    hudRepositionRaf = requestAnimationFrame(() => {
      hudRepositionRaf = null;
      positionHud();
    });
  }

  function getOrderedTiles() {
    if (!stripEl || !stripEl.isConnected) return [];
    const items = [];
    for (const el of stripEl.children) {
      if (el.getAttribute('data-cvc-sf-hidden') === '1') continue;
      const lbl = readTileLabel(el);
      if (!lbl) continue;
      const baseIdx = RING_ORDER.indexOf(lbl);
      const order = opts.mode === 'loop360'
        ? (baseIdx - ringOffset + 4) % 4
        : baseIdx;
      items.push({ el, lbl, baseIdx, order });
    }
    items.sort((a, b) => a.order - b.order);
    return items;
  }

  function applySvgCoverMode(useCover) {
    if (!stripEl || !stripEl.isConnected) return;
    const targetPar = useCover ? 'xMidYMid slice' : 'xMidYMid meet';
    const svgs = stripEl.querySelectorAll('svg');
    for (const svg of svgs) {
      const hasVb = svg.hasAttribute('viewBox') || (svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width > 0);
      if (!hasVb) continue;
      if (svg.getAttribute('preserveAspectRatio') !== targetPar) {
        svg.setAttribute('preserveAspectRatio', targetPar);
      }
    }
  }

  function applyTileOrders() {
    if (!stripEl || !stripEl.isConnected) return;
    const isHorizontal = document.documentElement.dataset.cvcCam360 === 'active';
    const items = getOrderedTiles();
    for (const item of items) {
      item.el.style.order = isHorizontal ? String(item.order) : '';
    }
  }

  function updateActiveViewIndicator() {
    if (!opts.enabled || !stripEl || !stripEl.isConnected) return;
    const items = getOrderedTiles();
    if (!items.length) return;

    const sRect = stripEl.getBoundingClientRect();
    const centerX = sRect.left + sRect.width / 2;
    let chosen = items[0];
    let bestDist = Infinity;
    for (const it of items) {
      const r = it.el.getBoundingClientRect();
      if (r.width <= 0) continue;
      const dist = Math.abs((r.left + r.width / 2) - centerX);
      if (dist < bestDist) {
        bestDist = dist;
        chosen = it;
      }
    }
    if (chosen) {
      activeViewLabel = chosen.lbl;
    }

    const presentLabels = new Set(items.map((it) => it.lbl));
    if (hudEl && hudEl.isConnected) {
      const isFollowVert = document.documentElement.dataset.cvcCam360 === 'follow-vertical';
      const badge = hudEl.querySelector('[data-role="mode-btn"]');
      if (badge) {
        if (isFollowVert) {
          badge.textContent = 'Follow → Vertical';
          badge.classList.add('is-follow-vert');
        } else {
          badge.textContent = opts.mode === 'loop360' ? 'L2 · 360°' : 'L1 · Strip';
          badge.classList.remove('is-follow-vert');
        }
      }

      hudEl.querySelectorAll('[data-cam-pill]').forEach((pill) => {
        const lbl = pill.getAttribute('data-cam-pill');
        pill.classList.toggle('is-active', lbl === activeViewLabel);
        pill.classList.toggle('is-hidden-cam', !presentLabels.has(lbl));
      });

      const statusLbl = hudEl.querySelector('[data-role="status"]');
      if (statusLbl) {
        statusLbl.textContent = `${activeViewLabel} ${RING_ANGLES[activeViewLabel] || ''}`;
      }
    }
  }

  function scheduleActiveUpdate() {
    if (activeUpdateRaf) return;
    activeUpdateRaf = requestAnimationFrame(() => {
      activeUpdateRaf = null;
      updateActiveViewIndicator();
    });
  }

  function focusCameraView(targetLbl, smooth = true) {
    if (!RING_ORDER.includes(targetLbl) || !stripEl || !stripEl.isConnected) return;
    const viewW = stripEl.clientWidth;
    if (viewW <= 0) return;

    if (opts.mode === 'loop360' && document.documentElement.dataset.cvcCam360 === 'active') {
      const items = getOrderedTiles();
      if (items.length >= 4) {
        // Put target view in slot 1 so neighbor left & neighbor right are always ready for 360° drag!
        const baseIdx = RING_ORDER.indexOf(targetLbl);
        ringOffset = (baseIdx - 1 + 4) % 4;
        applyTileOrders();
        isAdjustingScroll = true;
        stripEl.scrollLeft = viewW;
        activeViewLabel = targetLbl;
        requestAnimationFrame(() => {
          isAdjustingScroll = false;
          updateActiveViewIndicator();
        });
        return;
      }
    }

    const items = getOrderedTiles();
    const slotIdx = items.findIndex((it) => it.lbl === targetLbl);
    if (slotIdx >= 0) {
      isAdjustingScroll = true;
      stripEl.scrollTo({ left: slotIdx * viewW, behavior: smooth ? 'smooth' : 'auto' });
      activeViewLabel = targetLbl;
      setTimeout(() => {
        isAdjustingScroll = false;
        updateActiveViewIndicator();
      }, smooth ? 240 : 30);
    }
  }

  function stepRing(dir) {
    const curIdx = RING_ORDER.indexOf(activeViewLabel);
    const nextIdx = opts.mode === 'loop360'
      ? (curIdx + (dir > 0 ? 1 : 3)) % 4
      : Math.min(RING_ORDER.length - 1, Math.max(0, curIdx + dir));
    focusCameraView(RING_ORDER[nextIdx], true);
  }

  function wrapLoopAtCurrentScroll() {
    if (!stripEl || opts.mode !== 'loop360') return 0;
    if (document.documentElement.dataset.cvcCam360 !== 'active') return 0;
    const items = getOrderedTiles();
    if (items.length < 4) return 0;
    const viewW = stripEl.clientWidth;
    if (viewW < 60) return 0;

    let shift = 0;
    let guard = 0;
    while (stripEl.scrollLeft >= viewW * 2.5 && guard < 4) {
      isAdjustingScroll = true;
      ringOffset = (ringOffset + 1) % 4;
      applyTileOrders();
      stripEl.scrollLeft -= viewW;
      shift -= viewW;
      guard++;
    }
    while (stripEl.scrollLeft <= viewW * 0.5 && guard < 4) {
      isAdjustingScroll = true;
      ringOffset = (ringOffset + 3) % 4;
      applyTileOrders();
      stripEl.scrollLeft += viewW;
      shift += viewW;
      guard++;
    }
    if (guard > 0) {
      requestAnimationFrame(() => { isAdjustingScroll = false; });
    }
    return shift;
  }

  function handleStripScroll() {
    if (!opts.enabled || isAdjustingScroll || !stripEl) return;
    if (document.documentElement.dataset.cvcCam360 !== 'active') return;
    wrapLoopAtCurrentScroll();
    scheduleActiveUpdate();
  }

  function canStartDragOnEvent(e) {
    if (e.button !== 0 || !stripEl) return false;
    if (!opts.enabled || document.documentElement.dataset.cvcCam360 !== 'active') return false;
    const target = e.target;
    if (!target || !target.closest) return false;
    if (target.closest('button, input, select, textarea, a')) return false;

    if (D && typeof D.isIn2DBoxMode === 'function' && D.isIn2DBoxMode()) return false;
    const tile = Array.from(stripEl.children).find((ch) => ch.contains(target));
    if (tile && tileScaleOver(tile, 1.05)) return false;
    return true;
  }

  function handleGlobalPointerMove(e) {
    if (!dragState || e.pointerId !== dragState.pointerId || !stripEl || !stripEl.isConnected) return;
    const dx = e.clientX - dragState.startX;
    if (!dragState.active) {
      if (Math.abs(dx) < 5) return;
      dragState.active = true;
      stripEl.setAttribute('data-cvc-dragging', '1');
    }
    e.preventDefault();
    isAdjustingScroll = true;
    stripEl.scrollLeft = dragState.startScroll - dx;
    const shift = wrapLoopAtCurrentScroll();
    if (shift !== 0) {
      dragState.startScroll += shift;
    }
    isAdjustingScroll = false;
    updateActiveViewIndicator();
  }

  function finishDrag(e) {
    if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
    const wasActive = dragState.active;
    dragState = null;
    if (stripEl) stripEl.removeAttribute('data-cvc-dragging');
    if (wasActive) {
      suppressNextClickUntil = Date.now() + 180;
      if (stripEl && stripEl.clientWidth > 60) {
        const vw = stripEl.clientWidth;
        const frac = (stripEl.scrollLeft % vw) / vw;
        if (frac > 0 && (frac < 0.12 || frac > 0.88)) {
          const snapped = Math.round(stripEl.scrollLeft / vw) * vw;
          stripEl.scrollTo({ left: snapped, behavior: 'smooth' });
        }
      }
      updateActiveViewIndicator();
    }
  }

  function ensureGlobalDragListeners() {
    if (dragAc) return;
    dragAc = typeof AbortController === 'function' ? new AbortController() : null;
    const sigOpt = dragAc ? { signal: dragAc.signal } : {};
    window.addEventListener('pointermove', handleGlobalPointerMove, { passive: false, capture: true, ...sigOpt });
    window.addEventListener('pointerup', finishDrag, { capture: true, ...sigOpt });
    window.addEventListener('pointercancel', finishDrag, { capture: true, ...sigOpt });
  }

  function wireStripEvents(strip) {
    ensureGlobalDragListeners();
    if (strip.dataset.cvcStripWired === '1') return;
    strip.dataset.cvcStripWired = '1';

    strip.addEventListener('scroll', handleStripScroll, { passive: true });

    strip.addEventListener('pointerdown', (e) => {
      if (!canStartDragOnEvent(e)) return;
      dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startScroll: strip.scrollLeft,
        active: false,
      };
    }, true);

    strip.addEventListener('click', (e) => {
      if (Date.now() < suppressNextClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    strip.addEventListener('wheel', (e) => {
      if (!opts.enabled || document.documentElement.dataset.cvcCam360 !== 'active') return;
      if (e.ctrlKey || e.metaKey) return;
      if (e.shiftKey && Math.abs(e.deltaY) > 0) {
        strip.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });
  }

  function syncAll() {
    if (!opts.enabled) {
      teardown();
      return;
    }
    if (D && typeof D.isJumpLocked === 'function' && D.isJumpLocked()) return;

    injectStyles();
    const nodes = findSplitAndCameraNodes();
    if (!nodes) return;

    cameraPaneEl = nodes.cameraPane;
    stripEl = nodes.strip;

    nodes.cameraPane.setAttribute('data-cvc-pane', 'camera');
    nodes.strip.setAttribute('data-cvc-cam-strip', '1');

    const followMulti = opts.autoVerticalOnFollow && detectFollowMultiView(nodes.strip);
    const targetMode = followMulti ? 'follow-vertical' : 'active';
    document.documentElement.dataset.cvcCam360 = targetMode;
    document.documentElement.dataset.cvcCamFill = (targetMode === 'active' && opts.fillCover) ? 'cover' : 'meet';

    if (opts.mode === 'strip') {
      ringOffset = 0;
    }

    wireStripEvents(nodes.strip);
    applyTileOrders();
    applySvgCoverMode(targetMode === 'active' && opts.fillCover);
    ensureHud();
    positionHud();

    if (!hasInitializedPlacement && targetMode === 'active' && nodes.strip.clientWidth > 60) {
      hasInitializedPlacement = true;
      focusCameraView(activeViewLabel || 'FRONT', false);
    } else {
      updateActiveViewIndicator();
    }

    const modeKey = `${targetMode}:${opts.fillCover ? 1 : 0}`;
    if (modeKey !== lastResizeMode) {
      lastResizeMode = modeKey;
      window.dispatchEvent(new Event('resize'));
      requestAnimationFrame(positionHud);
      setTimeout(() => {
        positionHud();
        updateActiveViewIndicator();
      }, 100);
    }

    ensureObserverAttached(nodes.cameraPane);
  }

  function scheduleSync() {
    if (!opts.enabled || syncScheduled || (D && typeof D.isJumpLocked === 'function' && D.isJumpLocked())) return;
    syncScheduled = true;
    requestAnimationFrame(() => {
      syncScheduled = false;
      syncAll();
    });
  }

  function ensureObserverAttached(paneEl) {
    if (!paneEl) return;
    if (layoutObserver && observedPaneEl === paneEl && observedPaneEl.isConnected) return;
    if (layoutObserver) {
      layoutObserver.disconnect();
      layoutObserver = null;
    }
    observedPaneEl = paneEl;
    layoutObserver = new MutationObserver(() => {
      if (opts.enabled && !document.hidden) scheduleSync();
    });
    layoutObserver.observe(paneEl, { childList: true, subtree: true });
  }

  function teardown() {
    if (layoutObserver) {
      layoutObserver.disconnect();
      layoutObserver = null;
    }
    observedPaneEl = null;
    if (dragAc) {
      dragAc.abort();
      dragAc = null;
    }
    dragState = null;
    hasInitializedPlacement = false;
    if (document.documentElement.dataset.cvcCam360) {
      delete document.documentElement.dataset.cvcCam360;
      delete document.documentElement.dataset.cvcCamFill;
      window.dispatchEvent(new Event('resize'));
    }
    lastResizeMode = '';
    if (stripEl && stripEl.isConnected) {
      stripEl.removeAttribute('data-cvc-dragging');
      applySvgCoverMode(false);
      for (const ch of stripEl.children) {
        ch.style.order = '';
      }
    }
    if (hudEl && hudEl.parentNode) {
      hudEl.parentNode.removeChild(hudEl);
      hudEl = null;
    }
  }

  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest && e.target.closest('aside button');
    if (!btn) return;
    const lbl = String(btn.textContent || '').trim().toLowerCase();
    if (lbl === 'on' || lbl === 'off') {
      const rowTxt = String((btn.parentElement && btn.parentElement.parentElement && btn.parentElement.parentElement.textContent) || '').toLowerCase();
      if (rowTxt.includes('follow selected') || rowTxt.includes('선택 객체')) {
        trackedFollowKnown = lbl === 'on';
        if (opts.enabled) scheduleSync();
      }
    }
  }, true);

  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (e.code === 'KeyP' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (trackedFollowKnown !== null) trackedFollowKnown = !trackedFollowKnown;
      if (opts.enabled) setTimeout(syncAll, 80);
    }
  }, true);

  window.addEventListener('resize', scheduleHudPosition);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.action) return false;
    if (msg.action === 'cam360_update_options') {
      const nextEnabled = msg.options && typeof msg.options.enabled === 'boolean'
        ? msg.options.enabled
        : opts.enabled;
      opts = normalizeOpts(msg.options, nextEnabled);
      if (opts.enabled) syncAll();
      else teardown();
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
    opts = normalizeOpts(changes[STORAGE_KEY].newValue, opts.enabled);
    if (opts.enabled) syncAll();
  });

  chrome.storage.local.get(STORAGE_KEY, (data) => {
    opts = normalizeOpts(data && data[STORAGE_KEY], false);
    chrome.runtime.sendMessage({ action: 'get_cam360_enabled' }, (resp) => {
      if (chrome.runtime.lastError) return;
      if (resp && resp.ok && resp.enabled === true) {
        opts.enabled = true;
        syncAll();
        setTimeout(syncAll, 700);
      }
    });
  });
})();
