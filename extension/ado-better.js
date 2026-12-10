(() => {
  'use strict';

  if (window.__CVC_ADO_BETTER__) return;

  const D = window.__CVC_ADO_DOM__;
  if (!D) return;

  const STORAGE_KEY = 'cvc_better_opts';
  const DEFAULT_OPTS = {
    smartFocus: true,
  };
  const WHEEL_ZOOM_SENSITIVITY = 0.0015;
  const MIN_SCALE = 1.05;
  const MAX_SCALE = 8;

  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

  let opts = { ...DEFAULT_OPTS };
  let heldLabels = null;
  let heldSeqName = '';
  let holdToken = 0;
  let stripObserver = null;
  let seqCheckTimer = null;
  let styleEl = null;
  let pillEl = null;

  function normalizeOpts(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    return {
      smartFocus: o.smartFocus !== false,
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

    if (hadHidden) {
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
    if (!heldLabels) return;
    const target = e.target;
    const strip = findCameraStrip();
    if (strip && target && strip.contains(target)) {
      releaseHold();
    }
  }, true);

  window.addEventListener('resize', () => {
    if (heldLabels) applyHiddenMask();
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.action) return false;
    if (msg.action === 'better_update_options') {
      opts = normalizeOpts(msg.options);
      if (!opts.smartFocus) {
        releaseHold();
      }
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
    opts = normalizeOpts(changes[STORAGE_KEY].newValue);
    if (!opts.smartFocus) {
      releaseHold();
    }
  });

  chrome.storage.local.get(STORAGE_KEY, (data) => {
    opts = normalizeOpts(data && data[STORAGE_KEY]);
    if (!opts.smartFocus) {
      releaseHold();
    }
  });

  window.__CVC_ADO_BETTER__ = {
    isSmartFocusEnabled: () => Boolean(opts.smartFocus),
    releaseHold,
    getOptions: () => ({ ...opts }),
    debugSnapshot: () => ({
      opts: { ...opts },
      follow: D.readAdoFollowSetting(),
      heldLabels: heldLabels ? Array.from(heldLabels) : null,
      tiles: findLoadedCameraTiles().map((t) => ({ label: t.label, transform: t.transform })),
    }),
  };
})();
