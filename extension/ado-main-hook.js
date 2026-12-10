(() => {
  'use strict';

  const HOOK_VER = '1.0.19';
  if (window.__CVC_ADO_MAIN_HOOK_VER__ === HOOK_VER) return;
  window.__CVC_ADO_MAIN_HOOK_VER__ = HOOK_VER;
  document.documentElement.dataset.cvcMainHookReady = HOOK_VER;

  const HEADER_IGNORE = new Set([
    'load a dataset directory.',
    '데이터셋 디렉토리를 불러오세요.',
    'alchera ado',
    '3d cuboid annotation tool',
  ]);

  let overrideEventRef = null;
  let hookedEngine = null;
  let lastSeenSeqName = '';
  let simplifyEmitRaf = 0;

  const origShiftDesc = Object.getOwnPropertyDescriptor(MouseEvent.prototype, 'shiftKey');
  if (origShiftDesc && typeof origShiftDesc.get === 'function' && origShiftDesc.configurable !== false) {
    try {
      Object.defineProperty(MouseEvent.prototype, 'shiftKey', {
        configurable: true,
        enumerable: origShiftDesc.enumerable !== false,
        get() {
          if (this === overrideEventRef) return true;
          return origShiftDesc.get.call(this);
        },
      });
    } catch {
      // Fallback handled below per event instance.
    }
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

  function readSavedZDataset() {
    try {
      const raw = document.documentElement.dataset.cvcSavedZFilter;
      if (!raw) return null;
      const p = JSON.parse(raw);
      if (!p || !p.active) return null;
      const minZ = Number(p.minZ);
      const maxZ = Number(p.maxZ);
      if (!Number.isFinite(minZ) || !Number.isFinite(maxZ) || minZ >= maxZ) return null;
      return { minZ, maxZ };
    } catch {
      return null;
    }
  }

  function getReactFiber(el) {
    if (!el) return null;
    const keys = Object.keys(el);
    const fKey = keys.find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
    return fKey ? el[fKey] : null;
  }

  function findLidarEngine() {
    const canvases = document.querySelectorAll('main canvas');
    let lidarCanvas = null;
    for (const c of canvases) {
      if (isLidar3DCanvas(c)) {
        lidarCanvas = c;
        break;
      }
    }
    if (!lidarCanvas) return null;

    let el = lidarCanvas;
    for (let depth = 0; el && depth < 5; depth++) {
      let fib = getReactFiber(el);
      if (fib) {
        for (let up = 0; fib && up < 14; up++) {
          const val = fib.memoizedProps && fib.memoizedProps.value;
          if (val && typeof val === 'object' && typeof val.setPointCloudZFilter === 'function') {
            return val;
          }
          fib = fib.return;
        }
      }
      el = el.parentElement;
    }
    return null;
  }

  function findSubToolbarNode() {
    const bars = document.querySelectorAll('div.border-b');
    for (const bar of bars) {
      if (bar.querySelector('span.truncate') || bar.querySelector('input')) {
        return bar;
      }
    }
    return null;
  }

  function findSubToolbarFiber() {
    const bar = findSubToolbarNode();
    if (!bar) return null;
    let fib = getReactFiber(bar);
    for (let up = 0; fib && up < 20; up++) {
      const p = fib.memoizedProps;
      if (p && typeof p.onGoToIndex === 'function' && typeof p.total === 'number') {
        return { fiber: fib, props: p };
      }
      fib = fib.return;
    }
    return null;
  }

  function extractFramesFromFiberNode(fib) {
    let h = fib && fib.memoizedState;
    for (let i = 0; h && i < 16; i++, h = h.next) {
      const cand = [h.memoizedState];
      if (Array.isArray(h.memoizedState) && h.memoizedState.length > 0 && Array.isArray(h.memoizedState[0])) {
        cand.push(h.memoizedState[0]);
      }
      if (h.memoizedState && typeof h.memoizedState === 'object' && Array.isArray(h.memoizedState.value)) {
        cand.push(h.memoizedState.value);
      }
      for (const c of cand) {
        if (Array.isArray(c) && c.length > 0 && c[0] && typeof c[0].frameNo === 'number') {
          return c;
        }
      }
    }
    return null;
  }

  function findFramesArrayFromSubToolbar(rootFiber) {
    if (!rootFiber) return null;
    const queue = [];
    if (rootFiber.child) queue.push(rootFiber.child);
    let visited = 0;
    while (queue.length > 0 && visited < 220) {
      const node = queue.shift();
      visited += 1;
      const frames = extractFramesFromFiberNode(node);
      if (frames) return frames;
      if (node.child) queue.push(node.child);
      if (node.sibling) queue.push(node.sibling);
    }
    return null;
  }

  function shortFrameLabel(fileName, frameNo) {
    const base = typeof fileName === 'string' ? fileName.replace(/\.[^/.]+$/, '') : '';
    const m = base.match(/(\d+)$/);
    return m ? m[1] : String(frameNo ?? '');
  }

  function readHeaderSequenceName() {
    const barSpans = document.querySelectorAll('div.border-b span.truncate');
    for (const sp of barSpans) {
      const raw = (sp.textContent || '').trim();
      if (!raw) continue;
      const lower = raw.toLowerCase();
      if (HEADER_IGNORE.has(lower)) continue;
      if (/^\d+\s*\/\s*\d+$/.test(raw)) continue;
      const gtIdx = raw.indexOf('>');
      return gtIdx > 0 ? raw.slice(0, gtIdx).trim() : raw;
    }

    const spans = document.querySelectorAll('header span');
    for (const sp of spans) {
      const raw = (sp.textContent || '').trim();
      if (!raw) continue;
      const lower = raw.toLowerCase();
      if (HEADER_IGNORE.has(lower)) continue;
      if (/^\d+\s*\/\s*\d+$/.test(raw)) continue;
      const gtIdx = raw.indexOf('>');
      if (gtIdx > 0) return raw.slice(0, gtIdx).trim();
      if (raw.length >= 4 && /[a-zA-Z0-9_-]/.test(raw) && !/^\d+$/.test(raw)) {
        return raw;
      }
    }
    return '';
  }

  function readSelectedIds(selStore) {
    if (!selStore) return [];
    try {
      const cand =
        selStore.selectedIds ??
        selStore.selectedAnnotationIds ??
        selStore.selected ??
        (typeof selStore.getSelectedIds === 'function' ? selStore.getSelectedIds() : null);
      if (cand && typeof cand[Symbol.iterator] === 'function') {
        return Array.from(cand).filter((id) => id != null);
      }
    } catch {
      // ignore read errors on MobX / custom getter stores
    }
    return [];
  }

  function hasAnnotation(annStore, id) {
    if (!annStore || id == null) return false;
    try {
      if (typeof annStore.getById === 'function') return Boolean(annStore.getById(id));
      if (typeof annStore.has === 'function') return Boolean(annStore.has(id));
    } catch {
      return false;
    }
    return false;
  }

  function ensureSelectionHooks(eng) {
    if (!eng || eng.__cvcSelectionHooked) return;
    const annStore = eng.annotationStore;
    const selStore = eng.selectionStore;
    const hist = eng.history;
    if (!annStore || !selStore || !hist) return;
    if (
      typeof annStore.clear !== 'function' ||
      typeof selStore.select !== 'function' ||
      typeof selStore.clearSelection !== 'function' ||
      typeof hist.clear !== 'function'
    ) {
      return;
    }

    eng.__cvcSelectionHooked = true;
    const origAnnClear = annStore.clear;
    const origHistClear = hist.clear;
    const origClearSel = selStore.clearSelection;
    const origSelect = selStore.select;
    const origReplaceSel = typeof selStore.replaceSelection === 'function' ? selStore.replaceSelection : null;

    let clearTick = null;

    annStore.clear = function () {
      const prevSelectedIds = readSelectedIds(selStore);
      const prevSeqName = lastSeenSeqName;
      const curSeqName = readHeaderSequenceName();
      const isSameSeq = Boolean(prevSeqName && curSeqName && curSeqName === prevSeqName);
      const tick = {
        prevSelectedIds,
        prevSelectedSet: new Set(prevSelectedIds),
        isSameSeq,
        sawHistoryClear: false,
        sawExplicitClearSelection: false,
      };
      clearTick = tick;

      try {
        return origAnnClear.apply(this, arguments);
      } finally {
        queueMicrotask(() => {
          if (clearTick === tick) clearTick = null;
          const updatedSeq = curSeqName || readHeaderSequenceName();
          if (updatedSeq) lastSeenSeqName = updatedSeq;

          const keepFocus = document.documentElement.dataset.cvcKeepFocusOnSave !== '0';
          if (
            keepFocus &&
            !tick.sawHistoryClear &&
            !tick.sawExplicitClearSelection &&
            tick.prevSelectedIds.length > 0
          ) {
            const surviving = tick.prevSelectedIds.filter((id) => hasAnnotation(annStore, id));
            if (surviving.length === 1) {
              origSelect.call(selStore, surviving[0]);
            } else if (surviving.length > 1) {
              if (origReplaceSel) {
                origReplaceSel.call(selStore, surviving);
              } else {
                origSelect.call(selStore, surviving[0]);
                for (let i = 1; i < surviving.length; i++) {
                  origSelect.call(selStore, surviving[i], true);
                }
              }
            }
          }
        });
      }
    };

    hist.clear = function () {
      if (clearTick) clearTick.sawHistoryClear = true;
      return origHistClear.apply(this, arguments);
    };

    selStore.clearSelection = function () {
      if (clearTick) clearTick.sawExplicitClearSelection = true;
      const res = origClearSel.apply(this, arguments);
      queueMicrotask(scheduleEmitSimplifyState);
      return res;
    };

    selStore.select = function (id) {
      const smartSelect = document.documentElement.dataset.cvcSmartFrameSelect !== '0';
      if (smartSelect && clearTick && clearTick.sawHistoryClear) {
        const allowSameId =
          clearTick.prevSelectedIds.length > 0 &&
          clearTick.isSameSeq &&
          clearTick.prevSelectedSet.has(id);
        if (!allowSameId) {
          return undefined;
        }
      }
      const res = origSelect.apply(this, arguments);
      queueMicrotask(scheduleEmitSimplifyState);
      return res;
    };

    if (typeof selStore.replaceWith === 'function' && !selStore.__cvcReplaceHooked) {
      selStore.__cvcReplaceHooked = true;
      const origReplaceWith = selStore.replaceWith;
      selStore.replaceWith = function () {
        const res = origReplaceWith.apply(this, arguments);
        queueMicrotask(scheduleEmitSimplifyState);
        return res;
      };
    }

    if (!eng.__cvcSimplifyStoreSub) {
      eng.__cvcSimplifyStoreSub = true;
      if (typeof annStore.subscribe === 'function') {
        annStore.subscribe(() => scheduleEmitSimplifyState());
      }
      if (typeof annStore.subscribeChanges === 'function') {
        annStore.subscribeChanges(() => scheduleEmitSimplifyState());
      }
    }

    const initialSeq = readHeaderSequenceName();
    if (initialSeq) lastSeenSeqName = initialSeq;
  }

  function scheduleEmitSimplifyState() {
    if (simplifyEmitRaf) return;
    simplifyEmitRaf = window.requestAnimationFrame(() => {
      simplifyEmitRaf = 0;
      window.dispatchEvent(new CustomEvent('cvc-simplify-state', { detail: buildSimplifySnapshot() }));
    });
  }

  function ensureEngineHooks(applyNow = false) {
    let eng = hookedEngine;
    if (!eng || eng.state === 'disposed') {
      eng = findLidarEngine();
      if (!eng || eng.state === 'disposed') return;
      hookedEngine = eng;
    }

    ensureSelectionHooks(eng);

    if (!eng.__cvcZHooked) {
      eng.__cvcZHooked = true;
      const origSetZ = eng.setPointCloudZFilter.bind(eng);
      eng.__cvcOrigSetZ = origSetZ;
      eng.__cvcLastNativeZ = [-Infinity, Infinity];
      eng.setPointCloudZFilter = function (minZ, maxZ) {
        eng.__cvcLastNativeZ = [minZ, maxZ];
        const saved = readSavedZDataset();
        if (saved) {
          return origSetZ(saved.minZ, saved.maxZ);
        }
        return origSetZ(minZ, maxZ);
      };
      applyNow = true;
    }

    if (applyNow && typeof eng.__cvcOrigSetZ === 'function') {
      const saved = readSavedZDataset();
      if (saved) {
        eng.__cvcOrigSetZ(saved.minZ, saved.maxZ);
      } else {
        const [nMin, nMax] = eng.__cvcLastNativeZ || [-Infinity, Infinity];
        eng.__cvcOrigSetZ(nMin, nMax);
      }
      if (typeof eng.scheduleRender === 'function') {
        eng.scheduleRender({ reason: 'camera' });
      }
    }
  }

  window.addEventListener('cvc-apply-zfilter', () => {
    ensureEngineHooks(true);
  });

  function buildSimplifySnapshot() {
    if (!hookedEngine || hookedEngine.state === 'disposed') {
      const eng = findLidarEngine();
      if (eng && eng.state !== 'disposed') hookedEngine = eng;
    }

    const objects = [];
    const selectedTrackingIds = [];
    const eng = hookedEngine;
    if (eng && eng.state !== 'disposed' && eng.annotationStore && eng.selectionStore) {
      try {
        const all = typeof eng.annotationStore.getAll === 'function' ? eng.annotationStore.getAll() : [];
        if (Array.isArray(all)) {
          for (const item of all) {
            const meta = item && item.meta;
            if (!item || !meta || meta.tracking_id == null) continue;
            objects.push({
              id: item.id,
              trackingId: meta.tracking_id,
              category: meta.category ?? null,
              subClass: meta.sub_class ?? null,
            });
          }
          objects.sort((a, b) => Number(a.trackingId) - Number(b.trackingId));
        }
        const selIds = readSelectedIds(eng.selectionStore);
        for (const sid of selIds) {
          const item = typeof eng.annotationStore.getById === 'function' ? eng.annotationStore.getById(sid) : null;
          if (item && item.meta && item.meta.tracking_id != null) {
            selectedTrackingIds.push(item.meta.tracking_id);
          }
        }
      } catch {
        // ignore transient engine reads
      }
    }

    const tb = findSubToolbarFiber();
    const p = tb ? tb.props : null;
    const rawFrames = tb ? findFramesArrayFromSubToolbar(tb.fiber) : null;
    const frames = Array.isArray(rawFrames)
      ? rawFrames.map((f, idx) => ({
          index: idx,
          frameNo: f.frameNo,
          label: shortFrameLabel(f.pcd && f.pcd.fileName, f.frameNo),
          fileName: (f.pcd && f.pcd.fileName) || '',
        }))
      : [];

    const seqName = (p && p.sequenceName) || readHeaderSequenceName() || '';
    const currentIndex = p && typeof p.currentIndex === 'number' ? p.currentIndex : -1;
    const total = p && typeof p.total === 'number' ? p.total : frames.length;

    return {
      sequenceName: seqName,
      pcdFileName: (p && p.pcdFileName) || '',
      asideCollapsed: Boolean(p && p.asideCollapsed),
      currentIndex,
      total,
      frames,
      objects,
      selectedTrackingIds,
    };
  }

  window.addEventListener('cvc-simplify-request-state', () => {
    window.dispatchEvent(new CustomEvent('cvc-simplify-state', { detail: buildSimplifySnapshot() }));
  });

  window.addEventListener('cvc-simplify-select-id', (ev) => {
    const tidRaw = ev && ev.detail ? ev.detail.trackingId : null;
    const tid = Number(tidRaw);
    if (!Number.isInteger(tid)) return;
    const eng = hookedEngine || findLidarEngine();
    if (!eng || !eng.annotationStore || !eng.selectionStore) return;
    try {
      const all = typeof eng.annotationStore.getAll === 'function' ? eng.annotationStore.getAll() : [];
      const hit = Array.isArray(all) ? all.find((item) => item && item.meta && item.meta.tracking_id === tid) : null;
      if (hit && hit.id != null) {
        eng.selectionStore.select(hit.id);
      }
    } catch {
      // ignore select error
    }
  });

  window.addEventListener('cvc-simplify-go-frame', (ev) => {
    const idx = Number(ev && ev.detail ? ev.detail.index : NaN);
    if (!Number.isInteger(idx) || idx < 0) return;
    const tb = findSubToolbarFiber();
    if (tb && tb.props && typeof tb.props.onGoToIndex === 'function') {
      try {
        tb.props.onGoToIndex(idx);
      } catch {
        // ignore navigation error
      }
    }
  });

  window.addEventListener('cvc-simplify-commit-aside-id', () => {
    const inp = document.querySelector('aside input[inputmode="numeric"]');
    if (!inp) return;
    const pKey = Object.keys(inp).find((k) => k.startsWith('__reactProps$'));
    const props = pKey ? inp[pKey] : null;
    if (props && typeof props.onBlur === 'function') {
      try {
        props.onBlur({ target: inp, currentTarget: inp });
      } catch {
        // ignore blur error
      }
    }
  });

  setInterval(() => {
    if (!hookedEngine || hookedEngine.state === 'disposed') {
      ensureEngineHooks(false);
    } else if (!hookedEngine.__cvcSelectionHooked) {
      ensureSelectionHooks(hookedEngine);
    }
  }, 1200);

  window.addEventListener('pointerdown', (e) => {
    if (document.documentElement.dataset.cvcBActive !== '1') return;
    if (e.button !== 0 || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!isLidar3DCanvas(e.target)) return;

    overrideEventRef = e;
    try {
      Object.defineProperty(e, 'shiftKey', { value: true, configurable: true });
    } catch {
      // Prototype getter override above already covers native MouseEvent/PointerEvent instances.
    }
    document.documentElement.dataset.cvcBCreating = String(e.pointerId);
    queueMicrotask(() => {
      if (overrideEventRef === e) overrideEventRef = null;
    });
  }, true);

  window.addEventListener('pointerdown', (e) => {
    if (overrideEventRef === e) {
      overrideEventRef = null;
    }
  }, false);

  function clearCreatingFlag(e) {
    if (document.documentElement.dataset.cvcBCreating === String(e.pointerId)) {
      delete document.documentElement.dataset.cvcBCreating;
    }
  }

  window.addEventListener('pointerup', clearCreatingFlag, true);
  window.addEventListener('pointercancel', clearCreatingFlag, true);
})();
