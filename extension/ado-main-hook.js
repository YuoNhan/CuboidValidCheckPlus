(() => {
  'use strict';

  const HOOK_VER = '1.0.43';
  if (window.__CVC_ADO_MAIN_HOOK_VER__ === HOOK_VER) return;
  if (typeof window.__CVC_ADO_MAIN_HOOK_CLEANUP__ === 'function') {
    try { window.__CVC_ADO_MAIN_HOOK_CLEANUP__(); } catch {}
  }
  window.__CVC_ADO_MAIN_HOOK_VER__ = HOOK_VER;
  document.documentElement.dataset.cvcMainHookReady = HOOK_VER;
  const hookAc = typeof AbortController === 'function' ? new AbortController() : null;
  const listenOpts = (capture) => (hookAc ? { capture: Boolean(capture), signal: hookAc.signal } : Boolean(capture));

  const HEADER_IGNORE = new Set([
    'load a dataset directory.',
    '데이터셋 디렉토리를 불러오세요.',
    'alchera ado',
    '3d cuboid annotation tool',
  ]);

  window.__CVC_SHIFT_OVERRIDE_REF__ = null;
  let hookedEngine = null;
  let lastSeenSeqName = '';
  let simplifyEmitRaf = 0;
  let simplifyThrottleTimer = 0;
  let lastSimplifyEmitAt = 0;
  let cachedDsFiber = null; // { fiber, hookIndex }
  let cachedZBounds = { val: null, seqKey: '', frameIdx: -1, ts: 0 };
  const cachedStores = { va: null, tn: null, mi: null, zw: null, viewerStore: null, adoSettings: null };
  let lastFocusedObjKey = '';
  let pcdIdStyleEl = null;
  let pcdIdLayerEl = null;
  let pcdIdPool = [];
  let pcdIdAfterRenderUnsub = null;
  let pcdIdHookedEngine = null;
  const DEFAULT_REVIEW_ERROR_TYPES = [
    { name: 'missing', color: '#ef4444', detail: null },
    { name: 'subclass error', color: '#f97316', detail: 'subclass' },
    { name: 'fitting', color: '#eab308', detail: null },
    { name: 'delete', color: '#ec4899', detail: null },
    { name: 'sync', color: '#a855f7', detail: null },
    { name: 'other', color: '#38bdf8', detail: 'text' },
  ];

  const RAW_TEXT_CACHE_LIMIT = 400;
  const UNIFY_UNDO_STACK_LIMIT = 10;
  const ID_TRACKING_LIMIT = 2000;

  const idCache = window.__CVC_SEQ_ID_CACHE__ || (window.__CVC_SEQ_ID_CACHE__ = {
    knownAnnotationFileIds: new Set(),
    presignedUrlToMeta: new Map(),
    frameIdsByFileId: new Map(),
    rawTextByFileId: new Map(),
    unifyUndoStack: [],
    unifySeqMeta: { id: '', name: '' },
    undoRestoring: false,
  });
  if (!idCache.rawTextByFileId) idCache.rawTextByFileId = new Map();
  if (!Array.isArray(idCache.unifyUndoStack)) idCache.unifyUndoStack = [];
  if (!idCache.unifySeqMeta || typeof idCache.unifySeqMeta !== 'object') {
    idCache.unifySeqMeta = { id: '', name: typeof idCache.unifySequenceKey === 'string' ? idCache.unifySequenceKey : '' };
  }
  const bridgeAuth = { baseUrl: '', authHeader: '' };

  let activeUnifyBatch = null;
  let unifyFinalizeTimer = 0;
  let unifyClickArmed = null;
  let undoProgress = null;
  let cachedPanelMeta = { ts: 0, meta: null };

  function extractTrackingIdsFromJson(obj) {
    if (!obj || !Array.isArray(obj.object_list)) return null;
    const ids = new Set();
    for (const item of obj.object_list) {
      const tid = item && item.tracking_id;
      if (typeof tid === 'number' && Number.isInteger(tid) && tid >= 0) {
        ids.add(tid);
      }
    }
    return ids;
  }

  function extractHeader(headers, name) {
    if (!headers || !name) return '';
    const target = String(name).toLowerCase();
    try {
      if (typeof headers.get === 'function') {
        return String(headers.get(name) || headers.get(target) || '');
      }
      if (Array.isArray(headers)) {
        for (const pair of headers) {
          if (Array.isArray(pair) && String(pair[0] || '').toLowerCase() === target) {
            return String(pair[1] || '');
          }
        }
      } else if (typeof headers === 'object') {
        for (const [k, v] of Object.entries(headers)) {
          if (String(k).toLowerCase() === target) return String(v || '');
        }
      }
    } catch {
      // ignore malformed headers
    }
    return '';
  }

  function bodyToTextSync(body) {
    if (!body) return '';
    try {
      if (typeof body === 'string') return body;
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
        return new TextDecoder().decode(body);
      }
    } catch {
      return '';
    }
    return '';
  }

  async function bodyToText(body) {
    const syncText = bodyToTextSync(body);
    if (syncText) return syncText;
    try {
      if (typeof Blob !== 'undefined' && body instanceof Blob) {
        return await body.text();
      }
    } catch {
      return '';
    }
    return '';
  }

  function storeRawText(fileId, text) {
    if (!fileId || typeof text !== 'string' || text.charCodeAt(0) !== 123) return;
    if (idCache.rawTextByFileId.has(fileId)) {
      idCache.rawTextByFileId.delete(fileId);
    } else if (idCache.rawTextByFileId.size >= RAW_TEXT_CACHE_LIMIT) {
      const oldestKey = idCache.rawTextByFileId.keys().next().value;
      if (oldestKey !== undefined) idCache.rawTextByFileId.delete(oldestKey);
    }
    idCache.rawTextByFileId.set(fileId, text);
  }

  function rememberAnnotationIds(fileId, idSet) {
    if (!fileId) return;
    idCache.knownAnnotationFileIds.add(fileId);
    if (idCache.knownAnnotationFileIds.size > ID_TRACKING_LIMIT) {
      const oldestAnn = idCache.knownAnnotationFileIds.values().next().value;
      if (oldestAnn !== undefined) idCache.knownAnnotationFileIds.delete(oldestAnn);
    }
    if (!idSet) return;
    if (idCache.frameIdsByFileId.has(fileId)) {
      idCache.frameIdsByFileId.delete(fileId);
    } else if (idCache.frameIdsByFileId.size >= ID_TRACKING_LIMIT) {
      const oldestMap = idCache.frameIdsByFileId.keys().next().value;
      if (oldestMap !== undefined) idCache.frameIdsByFileId.delete(oldestMap);
    }
    idCache.frameIdsByFileId.set(fileId, idSet);
  }

  function rememberPresignedUrl(presignedUrl, meta) {
    if (!presignedUrl || !meta || !meta.fileId) return;
    if (idCache.presignedUrlToMeta.size >= 4000) {
      const firstKey = idCache.presignedUrlToMeta.keys().next().value;
      if (firstKey !== undefined) idCache.presignedUrlToMeta.delete(firstKey);
    }
    idCache.presignedUrlToMeta.set(presignedUrl, meta);
  }

  function findSizeUnifyAside() {
    for (const as of document.querySelectorAll('aside')) {
      const cls = String(as.className || '');
      if (cls.includes('w-[520px]') && cls.includes('border-l')) {
        return as;
      }
    }
    return null;
  }

  function isScanningInAside(aside) {
    if (!aside) return false;
    for (const p of aside.querySelectorAll('p')) {
      const txt = String(p.textContent || '').trim();
      if (/\d+\s*\/\s*\d+/.test(txt) && !p.closest('header') && !p.closest('footer')) {
        return true;
      }
    }
    return false;
  }

  function readSizeUnifyPanelMeta(forceFresh = false) {
    const now = Date.now();
    if (!forceFresh && cachedPanelMeta.meta && (now - cachedPanelMeta.ts) < 80) {
      return cachedPanelMeta.meta;
    }
    const aside = findSizeUnifyAside();
    if (!aside) {
      const collapsedTab = document.querySelector('button.w-9.border-l');
      const res = !collapsedTab
        ? { isOpen: false, applying: false, footerApplyBtn: null, trackingId: null, goldFrameIndex: -1, mode: '' }
        : { isOpen: true, collapsed: true, applying: false, footerApplyBtn: null, trackingId: null, goldFrameIndex: -1, mode: '' };
      cachedPanelMeta = { ts: now, meta: res };
      return res;
    }

    const headerH2 = aside.querySelector('header h2');
    const h2Text = headerH2 ? String(headerH2.textContent || '') : '';
    const tidMatch = h2Text.match(/(?:ID\s*|#)(\d+)/i);
    const trackingId = tidMatch ? Number(tidMatch[1]) : null;

    let goldFrameIndex = -1;
    for (const sp of aside.querySelectorAll('section span')) {
      const m = String(sp.textContent || '').match(/#(\d+)/);
      if (m) {
        goldFrameIndex = Number(m[1]) - 1;
        break;
      }
    }

    const footerBtn = aside.querySelector('footer button');
    const scanningNow = isScanningInAside(aside);
    const mode = footerBtn ? 'select' : 'review';
    const applying = Boolean(footerBtn && footerBtn.disabled && !scanningNow);

    const res = {
      isOpen: true,
      collapsed: false,
      aside,
      mode,
      trackingId,
      goldFrameIndex,
      footerApplyBtn: footerBtn || null,
      scanningNow,
      applying,
    };
    cachedPanelMeta = { ts: now, meta: res };
    return res;
  }

  function getCurrentFrameAnnotationFileId() {
    const ds = findDatasetStoreState();
    if (!ds || !Array.isArray(ds.frames)) return '';
    const idx = typeof ds.currentIndex === 'number' ? ds.currentIndex : -1;
    const fr = idx >= 0 ? ds.frames[idx] : null;
    return String((fr && fr.annotation && fr.annotation.fileId) || '');
  }

  function isSizeUnifyUndoEnabled() {
    return document.documentElement.dataset.cvcSizeUnifyUndo === '1';
  }

  function isSizeUnifyPutNow(fileId = '', panelMeta = null) {
    if (!isSizeUnifyUndoEnabled()) return false;
    if (idCache.undoRestoring) return false;
    const ds = findDatasetStoreState();
    if (ds && ds.saving) return false;
    const meta = panelMeta || readSizeUnifyPanelMeta();
    if (!meta.isOpen) return false;
    const armed = Boolean(unifyClickArmed && Date.now() - unifyClickArmed.ts < 300000);
    if (!meta.applying && !armed) return false;
    if (fileId) {
      const curFid = getCurrentFrameAnnotationFileId();
      if (curFid && fileId === curFid) return false;
      if (ds && Array.isArray(ds.frames) && meta.goldFrameIndex >= 0) {
        const gf = ds.frames[meta.goldFrameIndex];
        if (gf && gf.annotation && gf.annotation.fileId === fileId) return false;
      }
    }
    return true;
  }

  function getUnifyUndoSummary() {
    const top = idCache.unifyUndoStack.length > 0
      ? idCache.unifyUndoStack[idCache.unifyUndoStack.length - 1]
      : null;
    let topSummary = null;
    if (top) {
      const unifyFrames = [];
      const retagFrames = [];
      let missingBeforeCount = 0;
      for (const f of top.files.values()) {
        const fNum = f.frameNo != null ? f.frameNo : (f.frameIndex >= 0 ? f.frameIndex + 1 : 0);
        if (!f.beforeText) missingBeforeCount += 1;
        if (f.kind === 'retag') {
          if (fNum) retagFrames.push(fNum);
        } else {
          if (fNum) unifyFrames.push(fNum);
        }
      }
      unifyFrames.sort((a, b) => a - b);
      retagFrames.sort((a, b) => a - b);
      topSummary = {
        id: top.id,
        sequenceName: top.sequenceName,
        trackingId: top.trackingId,
        goldFrameIndex: top.goldFrameIndex,
        newTrackingId: top.newTrackingId,
        timestamp: top.timestamp,
        totalFrames: top.files.size,
        unifyFrames,
        retagFrames,
        missingBeforeCount,
      };
    }
    return {
      count: idCache.unifyUndoStack.length,
      restoring: idCache.undoRestoring,
      progress: undoProgress ? [undoProgress[0], undoProgress[1]] : null,
      top: topSummary,
    };
  }

  function emitUnifyUndoState() {
    window.dispatchEvent(new CustomEvent('cvc-unify-undo-state', { detail: getUnifyUndoSummary() }));
  }

  function syncSequenceMeta(nextId, nextName) {
    const nid = String(nextId || '').trim();
    const nname = String(nextName || '').trim();
    if (!nid && !nname) return;

    const prev = idCache.unifySeqMeta;
    const idChanged = Boolean(prev.id && nid && prev.id !== nid);
    const nameChanged = Boolean(prev.name && nname && prev.name !== nname);

    if (idChanged || nameChanged) {
      idCache.unifySeqMeta = { id: nid, name: nname };
      if (unifyFinalizeTimer) {
        clearTimeout(unifyFinalizeTimer);
        unifyFinalizeTimer = 0;
      }
      activeUnifyBatch = null;
      unifyClickArmed = null;
      if (idCache.unifyUndoStack.length > 0 || idCache.rawTextByFileId.size > 0) {
        idCache.unifyUndoStack.length = 0;
        idCache.rawTextByFileId.clear();
        emitUnifyUndoState();
      }
      return;
    }

    if (nid && !prev.id) prev.id = nid;
    if (nname && !prev.name) prev.name = nname;
  }

  function findDiffNewTrackingId(prevText, nextText, oldTid) {
    if (!prevText || !nextText || oldTid == null) return null;
    try {
      const pObj = JSON.parse(prevText);
      const nObj = JSON.parse(nextText);
      const pList = Array.isArray(pObj && pObj.object_list) ? pObj.object_list : [];
      const nList = Array.isArray(nObj && nObj.object_list) ? nObj.object_list : [];
      const hadOld = pList.some((x) => x && x.tracking_id === oldTid);
      const stillHasOld = nList.some((x) => x && x.tracking_id === oldTid);
      if (hadOld && !stillHasOld) {
        const oldSet = new Set(pList.map((x) => x && x.tracking_id));
        for (const item of nList) {
          if (item && typeof item.tracking_id === 'number' && !oldSet.has(item.tracking_id)) {
            return item.tracking_id;
          }
        }
      }
    } catch {
      // ignore json diff failure
    }
    return null;
  }

  function finalizeActiveUnifyBatch() {
    if (unifyFinalizeTimer) {
      clearTimeout(unifyFinalizeTimer);
      unifyFinalizeTimer = 0;
    }
    if (!activeUnifyBatch) return;
    const meta = readSizeUnifyPanelMeta();
    if (meta.isOpen && meta.applying) {
      unifyFinalizeTimer = window.setTimeout(finalizeActiveUnifyBatch, 400);
      return;
    }
    const batch = activeUnifyBatch;
    activeUnifyBatch = null;
    unifyClickArmed = null;
    if (!batch.files || batch.files.size === 0) return;
    idCache.unifyUndoStack.push(batch);
    if (idCache.unifyUndoStack.length > UNIFY_UNDO_STACK_LIMIT) {
      idCache.unifyUndoStack.shift();
    }
    emitUnifyUndoState();
  }

  function recordUnifyPut(fileId, prevText, nextText, armMeta) {
    const dsState = findDatasetStoreState();
    const seqId = String((dsState && dsState.sequenceId) || idCache.unifySeqMeta.id || '');
    const seqName = String((dsState && dsState.sequenceName) || readHeaderSequenceName() || idCache.unifySeqMeta.name || '');
    syncSequenceMeta(seqId, seqName);

    if (!activeUnifyBatch) {
      const liveMeta = readSizeUnifyPanelMeta();
      const tid =
        armMeta && armMeta.trackingId != null
          ? armMeta.trackingId
          : liveMeta.trackingId != null
          ? liveMeta.trackingId
          : null;
      const gIdx =
        armMeta && typeof armMeta.goldFrameIndex === 'number' && armMeta.goldFrameIndex >= 0
          ? armMeta.goldFrameIndex
          : liveMeta.goldFrameIndex;
      activeUnifyBatch = {
        id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        sequenceId: seqId,
        sequenceName: seqName || seqId,
        sequenceKey: seqId || seqName,
        trackingId: tid,
        goldFrameIndex: gIdx,
        newTrackingId: null,
        timestamp: Date.now(),
        files: new Map(),
      };
    }

    const tid = activeUnifyBatch.trackingId;
    let frameIndex = -1;
    let frameNo = null;
    let fileName = '';
    if (dsState && Array.isArray(dsState.frames)) {
      for (let i = 0; i < dsState.frames.length; i++) {
        const fr = dsState.frames[i];
        if (fr && fr.annotation && fr.annotation.fileId === fileId) {
          frameIndex = i;
          frameNo = typeof fr.frameNo === 'number' ? fr.frameNo : i + 1;
          fileName = fr.annotation.fileName || '';
          break;
        }
      }
    }

    const detectedNewTid = findDiffNewTrackingId(prevText, nextText, tid);
    const kind = detectedNewTid !== null ? 'retag' : 'unify';
    if (detectedNewTid !== null && activeUnifyBatch.newTrackingId === null) {
      activeUnifyBatch.newTrackingId = detectedNewTid;
    }

    if (!activeUnifyBatch.files.has(fileId)) {
      activeUnifyBatch.files.set(fileId, {
        fileId,
        frameIndex,
        frameNo,
        fileName,
        beforeText: prevText || null,
        kind,
      });
    } else {
      const existing = activeUnifyBatch.files.get(fileId);
      if (existing && kind === 'retag') {
        existing.kind = 'retag';
      }
    }

    if (unifyFinalizeTimer) clearTimeout(unifyFinalizeTimer);
    unifyFinalizeTimer = window.setTimeout(finalizeActiveUnifyBatch, 1100);
  }

  let rawOrigFetch = null;
  if (typeof window.fetch === 'function') {
    const origFetch = window.__CVC_ORIG_FETCH__ || (window.__CVC_ORIG_FETCH__ = window.fetch);
    rawOrigFetch = origFetch;

    async function ensurePrePutSnapshot(fileId) {
      if (!fileId || idCache.rawTextByFileId.has(fileId)) return;
      const { baseUrl, authHeader } = bridgeAuth;
      if (!baseUrl || !authHeader) return;
      try {
        const preRes = await origFetch(`${baseUrl}/files/${encodeURIComponent(fileId)}/url`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: authHeader },
          body: JSON.stringify({ urlType: 'GET' }),
        });
        if (!preRes || !preRes.ok) return;
        const preData = await preRes.json();
        const getUrl = preData && preData.payload && preData.payload.url;
        if (typeof getUrl !== 'string' || !getUrl) return;
        const fileRes = await origFetch(getUrl);
        if (!fileRes || !fileRes.ok) return;
        const rawText = await fileRes.text();
        if (rawText && rawText.charCodeAt(0) === 123) {
          storeRawText(fileId, rawText);
          try {
            const idSet = extractTrackingIdsFromJson(JSON.parse(rawText));
            rememberAnnotationIds(fileId, idSet);
          } catch {}
        }
      } catch {
        // Never interfere with primary PUT flow.
      }
    }

    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      const reqBody = init && init.body;
      const undoEnabled = isSizeUnifyUndoEnabled();

      let presignMeta = null;
      if (method === 'POST' && url) {
        const m = url.match(/^(.*)\/files\/([^/?]+)\/url(?:\?|$)/i);
        if (m && m[2]) {
          const base = m[1];
          const fId = decodeURIComponent(m[2]);
          const authHdr = undoEnabled ? extractHeader(init && init.headers, 'authorization') : '';
          if (base && authHdr) {
            bridgeAuth.baseUrl = base;
            bridgeAuth.authHeader = authHdr;
          }
          let urlType = '';
          if (typeof reqBody === 'string') {
            try {
              urlType = String(JSON.parse(reqBody).urlType || '');
            } catch {}
          }
          presignMeta = { fileId: fId, urlType };
        }
      }

      const panelMeta = undoEnabled ? readSizeUnifyPanelMeta() : null;
      const putMeta = method === 'PUT' && url ? idCache.presignedUrlToMeta.get(url) : null;
      const putBeforeText = undoEnabled && putMeta && !idCache.undoRestoring ? (idCache.rawTextByFileId.get(putMeta.fileId) || null) : null;
      const putSyncBodyText = putMeta ? bodyToTextSync(reqBody) : '';
      const putFromUnify = Boolean(undoEnabled && putMeta && isSizeUnifyPutNow(putMeta.fileId, panelMeta));
      const putUnifyMeta = putFromUnify
        ? (panelMeta && panelMeta.trackingId != null ? panelMeta : (unifyClickArmed && unifyClickArmed.meta))
        : null;

      let promise = origFetch.apply(this, arguments);

      // Register presigned URL + pre-PUT snapshot BEFORE ado.treed.ai sees the POST response
      if (method === 'POST' && presignMeta) {
        promise = promise.then(async (res) => {
          try {
            if (res && res.ok) {
              const data = await res.clone().json().catch(() => null);
              const pUrl = data && data.payload && data.payload.url;
              if (typeof pUrl === 'string' && pUrl) {
                rememberPresignedUrl(pUrl, presignMeta);
              }
            }
            if (
              undoEnabled &&
              presignMeta.urlType === 'PUT' &&
              !idCache.undoRestoring &&
              isSizeUnifyPutNow(presignMeta.fileId, panelMeta) &&
              !idCache.rawTextByFileId.has(presignMeta.fileId)
            ) {
              await ensurePrePutSnapshot(presignMeta.fileId);
            }
          } catch {
            // Never interfere with primary fetch response.
          }
          return res;
        });
      }

      try {
        promise.then((res) => {
          if (!res || !res.ok || !url) return;

          if (method === 'PUT') {
            if (putMeta && reqBody) {
              const handlePutText = (rawText) => {
                if (!rawText || rawText.charCodeAt(0) !== 123) return;
                if (isSizeUnifyUndoEnabled()) {
                  storeRawText(putMeta.fileId, rawText);
                }
                try {
                  const idSet = extractTrackingIdsFromJson(JSON.parse(rawText));
                  rememberAnnotationIds(putMeta.fileId, idSet);
                } catch {}
                if (putFromUnify && isSizeUnifyUndoEnabled()) {
                  recordUnifyPut(putMeta.fileId, putBeforeText, rawText, putUnifyMeta);
                }
              };
              if (putSyncBodyText) {
                handlePutText(putSyncBodyText);
              } else {
                bodyToText(reqBody).then(handlePutText).catch(() => {});
              }
            }
            return;
          }

          if (method === 'GET' && (/\/sequences\/[^/]+\/files(?:\?|$)/i.test(url) || /\/files\/all(?:\?|$)/i.test(url))) {
            let querySeqId = '';
            try {
              querySeqId = String(new URL(url, window.location.origin).searchParams.get('sequenceId') || '');
            } catch {}
            res.clone().json().then((data) => {
              const payload = data && data.payload;
              const ann = payload && payload.files && payload.files.ANNOTATION;
              const seqId = String((payload && payload.sequenceId) || querySeqId || '');
              const seqName = String((payload && payload.sequenceName) || '');
              if (seqId || seqName) syncSequenceMeta(seqId, seqName);
              if (Array.isArray(ann)) {
                for (const f of ann) {
                  if (f && f.fileId) {
                    idCache.knownAnnotationFileIds.add(f.fileId);
                    if (idCache.knownAnnotationFileIds.size > ID_TRACKING_LIMIT) {
                      const oldest = idCache.knownAnnotationFileIds.values().next().value;
                      if (oldest !== undefined) idCache.knownAnnotationFileIds.delete(oldest);
                    }
                  }
                }
              }
            }).catch(() => {});
            return;
          }

          if (method === 'GET') {
            const meta = idCache.presignedUrlToMeta.get(url);
            if (!meta) return;
            const cLen = Number((res.headers && res.headers.get && res.headers.get('content-length')) || 0);
            const cType = String((res.headers && res.headers.get && res.headers.get('content-type')) || '').toLowerCase();
            const isSmallJsonFallback =
              !/\.(pcd|png|jpe?g|webp|bin)(?:\?|$)/i.test(url) &&
              (/\.json(?:\?|$)/i.test(url) || cType.includes('json')) &&
              cLen < 3000000;
            if (idCache.knownAnnotationFileIds.has(meta.fileId) || isSmallJsonFallback) {
              res.clone().text().then((rawText) => {
                if (!rawText || rawText.charCodeAt(0) !== 123) return;
                const data = JSON.parse(rawText);
                const idSet = extractTrackingIdsFromJson(data);
                if (idSet) {
                  rememberAnnotationIds(meta.fileId, idSet);
                  if (isSizeUnifyUndoEnabled()) {
                    storeRawText(meta.fileId, rawText);
                  }
                }
              }).catch(() => {});
            }
          }
        }).catch(() => {});
      } catch {
        // Passive observer must never interfere with fetch.
      }
      return promise;
    };
  }

  const origShiftDesc = window.__CVC_ORIG_SHIFT_DESC__
    || Object.getOwnPropertyDescriptor(MouseEvent.prototype, 'shiftKey');
  if (origShiftDesc && typeof origShiftDesc.get === 'function' && origShiftDesc.configurable !== false) {
    if (!window.__CVC_ORIG_SHIFT_DESC__) {
      window.__CVC_ORIG_SHIFT_DESC__ = origShiftDesc;
    }
    try {
      Object.defineProperty(MouseEvent.prototype, 'shiftKey', {
        configurable: true,
        enumerable: origShiftDesc.enumerable !== false,
        get() {
          if (this === window.__CVC_SHIFT_OVERRIDE_REF__) return true;
          return window.__CVC_ORIG_SHIFT_DESC__.get.call(this);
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

  function findLidarCanvas() {
    const canvases = document.querySelectorAll('main canvas');
    for (const c of canvases) {
      if (isLidar3DCanvas(c)) return c;
    }
    return null;
  }

  function findLidarEngine() {
    const lidarCanvas = findLidarCanvas();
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

          if (tick.sawHistoryClear) {
            lastFocusedObjKey = '';
            if (document.documentElement.dataset.cvcSmartFocus !== '0') {
              for (const tile of document.querySelectorAll('main div.touch-none.overflow-hidden')) {
                const hooks = findCameraTileZoomHooks(tile);
                if (hooks && hooks.refW) {
                  hooks.refW.current = null;
                }
              }
            }
            window.dispatchEvent(new CustomEvent('cvc-frame-switched', {
              detail: { seqName: updatedSeq },
            }));
          }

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

    selStore.select = function (id, pointIndices) {
      const smartSelect = document.documentElement.dataset.cvcSmartFrameSelect !== '0';
      const jumpingNow = document.documentElement.dataset.cvcJumpInProgress === '1';
      if (smartSelect && !jumpingNow && clearTick && clearTick.sawHistoryClear) {
        const allowSameId =
          clearTick.prevSelectedIds.length > 0 &&
          clearTick.isSameSeq &&
          clearTick.prevSelectedSet.has(id);
        if (!allowSameId) {
          return undefined;
        }
      }
      if (
        document.documentElement.dataset.cvcSmartFocus !== '0' &&
        !clearTick &&
        !jumpingNow &&
        pointIndices === undefined
      ) {
        const curSel = readSelectedIds(selStore);
        const hasSubSel = Boolean(
          (selStore._selectedPointIndices && selStore._selectedPointIndices.size > 0) ||
          (selStore._selectedSideIndices && selStore._selectedSideIndices.size > 0) ||
          (selStore._selectedEdgeIndices && selStore._selectedEdgeIndices.size > 0)
        );
        if (curSel.length === 1 && curSel[0] === id && !hasSubSel) {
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

    for (const mName of ['addToSelection', 'removeFromSelection', 'toggleSelection', 'deselect']) {
      if (typeof selStore[mName] === 'function' && !selStore[`__cvcHook_${mName}`]) {
        selStore[`__cvcHook_${mName}`] = true;
        const origMethod = selStore[mName];
        selStore[mName] = function () {
          const res = origMethod.apply(this, arguments);
          queueMicrotask(scheduleEmitSimplifyState);
          return res;
        };
      }
    }

    if (!eng.__cvcMinIdHooked && typeof eng.generateAnnotationIdHook === 'function') {
      eng.__cvcMinIdHooked = true;
      const origGenId = eng.generateAnnotationIdHook;
      eng.generateAnnotationIdHook = function () {
        const smartMinOn = document.documentElement.dataset.cvcSmartMinId !== '0';
        if (smartMinOn) {
          const minId = computeMinAvailableTrackingId(eng);
          if (minId !== null) {
            return `ado-${minId}`;
          }
        }
        return origGenId.apply(this, arguments);
      };
    }

    if (!eng.__cvcSimplifyStoreSub) {
      eng.__cvcSimplifyStoreSub = true;
      if (typeof annStore.subscribe === 'function') {
        annStore.subscribe(() => scheduleEmitSimplifyState());
      }
      if (typeof annStore.subscribeChanges === 'function') {
        annStore.subscribeChanges((events) => {
          scheduleEmitSimplifyState();
          if (document.documentElement.dataset.cvcSmartFocus === '0' || !isAdoFollowSelectionOn()) return;
          if (!Array.isArray(events) || events.length === 0) return;
          const selIds = readSelectedIds(selStore);
          if (selIds.length !== 1) return;
          const selId = selIds[0];
          const movedSel = events.some((ev) => (
            ev &&
            ev.type === 'updated' &&
            !ev.transient &&
            ev.id === selId &&
            Array.isArray(ev.changedFields) &&
            ev.changedFields.includes('points')
          ));
          if (!movedSel) return;
          queueMicrotask(() => {
            if (document.documentElement.dataset.cvcSmartFocus === '0' || !isAdoFollowSelectionOn()) return;
            const liveSel = readSelectedIds(selStore);
            if (liveSel.length !== 1 || liveSel[0] !== selId) return;
            const item = hasAnnotation(annStore, selId) ? annStore.getById(selId) : null;
            const livePos = item ? computeCuboidPositionFromPoints(item.points) : null;
            if (!livePos) return;
            const fitFn = eng.__cvcOrigFitToBounds || eng.fitToBounds;
            if (typeof fitFn !== 'function') return;
            const pose = typeof eng.getViewPose === 'function' ? eng.getViewPose() : null;
            const curTarget = pose && Array.isArray(pose.target) ? pose.target : null;
            const dist = curTarget && curTarget.length >= 3
              ? Math.hypot(livePos[0] - curTarget[0], livePos[1] - curTarget[1], livePos[2] - curTarget[2])
              : Infinity;
            if (dist > 0.05) {
              fitFn.call(eng, { min: livePos, max: livePos });
            }
          });
        });
      }
    }

    document.documentElement.dataset.cvcHasSelection = readSelectedIds(selStore).length > 0 ? '1' : '0';
    const initialSeq = readHeaderSequenceName();
    if (initialSeq) lastSeenSeqName = initialSeq;
  }

  function computeMinAvailableTrackingId(eng) {
    if (!eng || !eng.annotationStore) return null;
    try {
      const used = new Set();
      const liveAll = typeof eng.annotationStore.getAll === 'function' ? eng.annotationStore.getAll() : [];
      if (Array.isArray(liveAll)) {
        for (const item of liveAll) {
          if (!item) continue;
          let tid = item.meta && item.meta.tracking_id;
          if (tid == null && typeof item.id === 'string') {
            const m = /^ado-(\d+)$/.exec(item.id);
            if (m) tid = Number(m[1]);
          }
          if (typeof tid === 'number' && Number.isInteger(tid) && tid >= 0) {
            used.add(tid);
          }
        }
      }

      const tb = findSubToolbarFiber();
      const rawFrames = tb ? findFramesArrayFromSubToolbar(tb.fiber) : null;
      if (!Array.isArray(rawFrames) || rawFrames.length === 0) return null;
      const curIdx = tb && tb.props && typeof tb.props.currentIndex === 'number' ? tb.props.currentIndex : -1;

      for (let i = 0; i < rawFrames.length; i++) {
        if (i === curIdx) continue;
        const fr = rawFrames[i];
        const fid = fr && fr.annotation && fr.annotation.fileId;
        if (!fid) continue;
        idCache.knownAnnotationFileIds.add(fid);
        const cachedIds = idCache.frameIdsByFileId.get(fid);
        if (!cachedIds) {
          return null;
        }
        for (const tid of cachedIds) {
          used.add(tid);
        }
      }

      let candidate = 1;
      while (used.has(candidate)) {
        candidate += 1;
      }
      return candidate;
    } catch {
      return null;
    }
  }

  function computeCuboidPositionFromPoints(pts) {
    if (!Array.isArray(pts) || pts.length !== 8) return null;
    for (let i = 0; i < 8; i++) {
      const p = pts[i];
      if (!Array.isArray(p) || p.length < 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) {
        return null;
      }
    }
    const avg2 = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
    const backMid = avg2(pts[0], pts[2]);
    const frontMid = avg2(pts[4], pts[6]);
    return avg2(backMid, frontMid);
  }

  function isAdoFollowSelectionOn() {
    try {
      const raw = window.localStorage && window.localStorage.getItem('ado-settings');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed && parsed.state && parsed.state.followSelection === true);
    } catch {
      return false;
    }
  }

  function resolveLiveBoundsForFitToBounds(eng, bounds) {
    if (document.documentElement.dataset.cvcSmartFocus === '0') return bounds;
    if (!bounds || typeof bounds !== 'object') return bounds;
    const bMin = bounds.min;
    const bMax = bounds.max;
    if (!Array.isArray(bMin) || !Array.isArray(bMax) || bMin.length < 3 || bMax.length < 3) return bounds;
    if (![bMin[0], bMin[1], bMin[2], bMax[0], bMax[1], bMax[2]].every(Number.isFinite)) return bounds;

    const spanX = Math.abs(bMax[0] - bMin[0]);
    const spanY = Math.abs(bMax[1] - bMin[1]);
    const spanZ = Math.abs(bMax[2] - bMin[2]);
    const isPointBound = spanX < 1e-6 && spanY < 1e-6 && spanZ < 1e-6;
    const isBoxBound = !isPointBound && spanZ < 1e-4 && Math.abs(spanX - spanY) < 1e-4 && spanX > 0;
    if (!isPointBound && !isBoxBound) return bounds;

    if (!eng || !eng.annotationStore) return bounds;
    const cx = (bMin[0] + bMax[0]) * 0.5;
    const cy = (bMin[1] + bMax[1]) * 0.5;
    const cz = (bMin[2] + bMax[2]) * 0.5;

    const candidates = [];
    const selIds = eng.selectionStore ? readSelectedIds(eng.selectionStore) : [];
    if (selIds.length === 1 && typeof eng.annotationStore.getById === 'function') {
      const selItem = eng.annotationStore.getById(selIds[0]);
      if (selItem) candidates.push(selItem);
    }
    if (typeof eng.annotationStore.getAll === 'function') {
      const all = eng.annotationStore.getAll();
      if (Array.isArray(all)) {
        for (const item of all) {
          if (item && (!candidates[0] || item.id !== candidates[0].id)) candidates.push(item);
        }
      }
    }

    for (const item of candidates) {
      const loc = item && item.meta && item.meta.pose_in_lidar && item.meta.pose_in_lidar.location;
      if (!Array.isArray(loc) || loc.length < 3) continue;
      if (!Number.isFinite(loc[0]) || !Number.isFinite(loc[1]) || !Number.isFinite(loc[2])) continue;

      let matched = false;
      if (isPointBound) {
        matched = Math.hypot(cx - loc[0], cy - loc[1], cz - loc[2]) < 1e-4;
      } else {
        const h = Number(item.meta && item.meta.height);
        const halfH = Number.isFinite(h) ? h * 0.5 : 0;
        matched = Math.hypot(cx - loc[0], cy - loc[1]) < 1e-4 && Math.abs(cz - (loc[2] + halfH)) < 0.05;
      }
      if (!matched) continue;

      const live = computeCuboidPositionFromPoints(item.points);
      if (!live) continue;
      const dx = live[0] - loc[0];
      const dy = live[1] - loc[1];
      const dz = live[2] - loc[2];
      if (Math.hypot(dx, dy, dz) <= 1e-4) return bounds;

      if (isPointBound) {
        return { min: [live[0], live[1], live[2]], max: [live[0], live[1], live[2]] };
      }
      return {
        min: [bMin[0] + dx, bMin[1] + dy, bMin[2] + dz],
        max: [bMax[0] + dx, bMax[1] + dy, bMax[2] + dz],
      };
    }

    return bounds;
  }

  function computeCuboidSizeFromPoints(pts) {
    if (!Array.isArray(pts) || pts.length !== 8) return null;
    for (let i = 0; i < 8; i++) {
      const p = pts[i];
      if (!Array.isArray(p) || p.length < 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) {
        return null;
      }
    }
    const avg2 = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
    const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const backMid = avg2(pts[0], pts[2]);
    const frontMid = avg2(pts[4], pts[6]);
    const leftMid = avg2(pts[0], pts[4]);
    const rightMid = avg2(pts[2], pts[6]);
    const botMid = avg2(backMid, frontMid);
    const topMid = avg2(avg2(pts[1], pts[3]), avg2(pts[5], pts[7]));
    const length = dist3(frontMid, backMid);
    const width = dist3(leftMid, rightMid);
    const height = dist3(topMid, botMid);
    if (!(length > 0 && width > 0 && height > 0)) return null;
    return { length, width, height };
  }

  function flushSimplifyEmit() {
    if (document.documentElement.dataset.cvcJumpInProgress === '1') return;
    lastSimplifyEmitAt = Date.now();
    window.dispatchEvent(new CustomEvent('cvc-simplify-state', { detail: buildSimplifySnapshot() }));
  }

  function scheduleEmitSimplifyState() {
    if (hookedEngine && hookedEngine.selectionStore) {
      const selCount = readSelectedIds(hookedEngine.selectionStore).length;
      document.documentElement.dataset.cvcHasSelection = selCount > 0 ? '1' : '0';
      document.documentElement.dataset.cvcSelectedCount = String(selCount);
    }
    if (document.documentElement.dataset.cvcJumpInProgress === '1') return;
    const elapsed = Date.now() - lastSimplifyEmitAt;
    if (elapsed < 80) {
      if (!simplifyThrottleTimer) {
        simplifyThrottleTimer = window.setTimeout(() => {
          simplifyThrottleTimer = 0;
          scheduleEmitSimplifyState();
        }, 80 - elapsed);
      }
      return;
    }
    if (simplifyEmitRaf) return;
    simplifyEmitRaf = window.requestAnimationFrame(() => {
      simplifyEmitRaf = 0;
      flushSimplifyEmit();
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
    ensureViewerFocusHooks();
    ensurePcdIdHooks(eng);

    if (!eng.__cvcFitHooked && typeof eng.fitToBounds === 'function') {
      eng.__cvcFitHooked = true;
      const origFitToBounds = eng.fitToBounds.bind(eng);
      eng.__cvcOrigFitToBounds = origFitToBounds;
      eng.fitToBounds = function (bounds) {
        if (isRedundantSameObjectPointFit(eng, bounds)) {
          return undefined;
        }
        const fixed = resolveLiveBoundsForFitToBounds(eng, bounds);
        return origFitToBounds(fixed);
      };
    }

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
  }, listenOpts(false));

  function isValidDatasetStore(c) {
    return Boolean(
      c &&
      typeof c === 'object' &&
      Array.isArray(c.frames) &&
      typeof c.readFrameAnnotation === 'function' &&
      typeof c.goToIndex === 'function'
    );
  }

  function extractDatasetStoreAtHook(fib, hookIndex) {
    if (!fib) return null;
    let h = fib.memoizedState;
    for (let i = 0; h && i < hookIndex; i++) h = h.next;
    if (!h) return null;
    const ms = h.memoizedState;
    const cands = [ms];
    if (ms && typeof ms === 'object' && 'value' in ms) cands.push(ms.value);
    if (ms && typeof ms === 'object' && 'baseState' in ms) cands.push(ms.baseState);
    if (Array.isArray(ms) && ms.length > 0) cands.push(ms[0]);
    for (const c of cands) {
      if (isValidDatasetStore(c)) return c;
    }
    return null;
  }

  function findDatasetStoreState() {
    if (cachedDsFiber) {
      const hit =
        extractDatasetStoreAtHook(cachedDsFiber.fiber, cachedDsFiber.hookIndex) ||
        (cachedDsFiber.fiber.alternate
          ? extractDatasetStoreAtHook(cachedDsFiber.fiber.alternate, cachedDsFiber.hookIndex)
          : null);
      if (hit) return hit;
      cachedDsFiber = null;
    }

    const tb = findSubToolbarFiber();
    let fib = tb ? tb.fiber : null;
    if (!fib) {
      const unifyAside = findSizeUnifyAside();
      if (unifyAside) fib = getReactFiber(unifyAside);
    }
    for (let up = 0; fib && up < 16; up++) {
      let h = fib.memoizedState;
      for (let i = 0; h && i < 250; i++, h = h.next) {
        const ms = h.memoizedState;
        const cands = [ms];
        if (ms && typeof ms === 'object' && 'value' in ms) cands.push(ms.value);
        if (ms && typeof ms === 'object' && 'baseState' in ms) cands.push(ms.baseState);
        if (Array.isArray(ms) && ms.length > 0) cands.push(ms[0]);
        for (const c of cands) {
          if (isValidDatasetStore(c)) {
            cachedDsFiber = { fiber: fib, hookIndex: i };
            return c;
          }
        }
      }
      fib = fib.return;
    }
    return null;
  }

  function camNeedsTO(cam) {
    if (!cam || cam.is_hidden_forcibly) return false;
    if (cam.is_decoupled_bounding_box) return true;
    return cam.bbox !== null && cam.bbox !== undefined;
  }

  function computeMissingTO(metaObj) {
    const cams = metaObj && Array.isArray(metaObj.cameras) ? metaObj.cameras : [];
    if (cams.length === 0) return { missingTO: true, missingTOViews: [] };
    const missingViews = [];
    for (const c of cams) {
      if (camNeedsTO(c) && (c.truncation == null || c.occlusion == null)) {
        const cname = String(c.name || '').trim().toUpperCase();
        if (cname) missingViews.push(cname);
      }
    }
    return {
      missingTO: missingViews.length > 0,
      missingTOViews: missingViews,
    };
  }

  function isZustandStoreApi(obj) {
    return Boolean(
      obj &&
      (typeof obj === 'object' || typeof obj === 'function') &&
      typeof obj.getState === 'function' &&
      typeof obj.setState === 'function' &&
      typeof obj.subscribe === 'function'
    );
  }

  function extractZustandStoreFromFiber(fib, predicate) {
    if (!fib) return null;
    let h = fib.memoizedState;
    for (let i = 0; h && i < 250; i++, h = h.next) {
      const ms = h.memoizedState;
      const cands = [ms];
      if (Array.isArray(ms) && ms.length > 1 && Array.isArray(ms[1])) cands.push(ms[1][0]);
      if (ms && typeof ms === 'object' && Array.isArray(ms.deps)) cands.push(ms.deps[0]);
      if (h.queue && typeof h.queue === 'object' && h.queue.store) cands.push(h.queue.store);
      for (const c of cands) {
        if (!isZustandStoreApi(c)) continue;
        try {
          if (predicate(c.getState())) return c;
        } catch {
          // ignore transient state predicate errors
        }
      }
    }
    return null;
  }

  function subscribeStoreForSimplify(storeApi) {
    if (!storeApi || storeApi.__cvcSimplifySub) return;
    storeApi.__cvcSimplifySub = true;
    try {
      storeApi.subscribe(() => scheduleEmitSimplifyState());
    } catch {
      // ignore subscription failures
    }
  }

  function findZustandStoreApi(cacheKey, startFibers, predicate, skipSimplifySub = false) {
    const cached = cachedStores[cacheKey];
    if (cached) {
      try {
        if (predicate(cached.getState())) return cached;
      } catch {
        // stale cache
      }
      cachedStores[cacheKey] = null;
    }

    const roots = [];
    for (const f of startFibers || []) {
      if (f) roots.push(f);
    }

    // 1. Walk ancestors from each starting fiber
    const seen = new Set();
    for (const start of roots) {
      let fib = start;
      for (let up = 0; fib && up < 16; up++, fib = fib.return) {
        if (seen.has(fib)) continue;
        seen.add(fib);
        const hit =
          extractZustandStoreFromFiber(fib, predicate) ||
          (fib.alternate ? extractZustandStoreFromFiber(fib.alternate, predicate) : null);
        if (hit) {
          cachedStores[cacheKey] = hit;
          if (!skipSimplifySub) subscribeStoreForSimplify(hit);
          return hit;
        }
      }
    }

    // 2. Bounded BFS downward from starting fibers
    const queue = roots.slice();
    let visited = 0;
    while (queue.length > 0 && visited < 80) {
      const node = queue.shift();
      if (!node || seen.has(node)) continue;
      seen.add(node);
      visited += 1;
      const hit =
        extractZustandStoreFromFiber(node, predicate) ||
        (node.alternate ? extractZustandStoreFromFiber(node.alternate, predicate) : null);
      if (hit) {
        cachedStores[cacheKey] = hit;
        if (!skipSimplifySub) subscribeStoreForSimplify(hit);
        return hit;
      }
      if (node.child) queue.push(node.child);
      if (node.sibling) queue.push(node.sibling);
    }

    return null;
  }

  function collectViewerStartFibers() {
    const fibers = [];
    const canvas = findLidarCanvas();
    if (canvas) {
      const cf = getReactFiber(canvas);
      if (cf) fibers.push(cf);
      if (canvas.parentElement) {
        const pf = getReactFiber(canvas.parentElement);
        if (pf) fibers.push(pf);
      }
    }
    const tb = findSubToolbarFiber();
    if (tb && tb.fiber) fibers.push(tb.fiber);
    const aside = document.querySelector('aside');
    if (aside) {
      const af = getReactFiber(aside);
      if (af) fibers.push(af);
    }
    return fibers;
  }

  function findAdoViewerStore() {
    return findZustandStoreApi(
      'viewerStore',
      collectViewerStartFibers(),
      (st) => Boolean(
        st &&
        typeof st === 'object' &&
        typeof st.focusObject === 'function' &&
        typeof st.clearFocusTarget === 'function' &&
        Object.prototype.hasOwnProperty.call(st, 'focusTarget')
      ),
      true
    );
  }

  function findAdoSettingsStore() {
    const store = findZustandStoreApi(
      'adoSettings',
      collectViewerStartFibers(),
      (st) => Boolean(
        st &&
        typeof st === 'object' &&
        typeof st.showObjectId === 'boolean' &&
        typeof st.setSetting === 'function'
      ),
      true
    );
    if (store && !store.__cvcPcdIdSettingsSub) {
      store.__cvcPcdIdSettingsSub = true;
      try {
        store.subscribe(() => renderPcdObjectIds());
      } catch {
        // ignore subscription failures
      }
    }
    return store;
  }

  function getCurrentFrameFocusKey() {
    const ds = findDatasetStoreState();
    if (ds) {
      const seqId = String(ds.sequenceId || ds.sequenceName || readHeaderSequenceName() || '');
      const curIdx = typeof ds.currentIndex === 'number' ? ds.currentIndex : -1;
      return `${seqId}:${curIdx}`;
    }
    return `${readHeaderSequenceName()}:-1`;
  }

  function ensureViewerFocusHooks() {
    const viewerStore = findAdoViewerStore();
    if (!viewerStore || viewerStore.__cvcFocusGuardHooked) return;
    const st = viewerStore.getState();
    if (!st || typeof st.focusObject !== 'function' || typeof st.clearFocusTarget !== 'function') return;
    viewerStore.__cvcFocusGuardHooked = true;
    const origFocusObject = st.focusObject;
    const origClearFocusTarget = st.clearFocusTarget;
    viewerStore.setState({
      clearFocusTarget: function () {
        lastFocusedObjKey = '';
        return origClearFocusTarget.apply(this, arguments);
      },
      focusObject: function (tid) {
        const fKey = `${getCurrentFrameFocusKey()}|${tid}`;
        const guarded = (
          document.documentElement.dataset.cvcSmartFocus !== '0' &&
          document.documentElement.dataset.cvcJumpInProgress !== '1' &&
          isAdoFollowSelectionOn()
        );
        const curTarget = viewerStore.getState().focusTarget;
        if (guarded && curTarget && curTarget.trackingId === tid && lastFocusedObjKey === fKey) {
          return undefined;
        }
        lastFocusedObjKey = fKey;
        return origFocusObject.apply(this, arguments);
      },
    });
  }

  function isRedundantSameObjectPointFit(eng, bounds) {
    if (
      document.documentElement.dataset.cvcSmartFocus === '0' ||
      document.documentElement.dataset.cvcJumpInProgress === '1' ||
      !isAdoFollowSelectionOn()
    ) {
      return false;
    }
    if (!bounds || typeof bounds !== 'object') return false;
    const bMin = bounds.min;
    const bMax = bounds.max;
    if (!Array.isArray(bMin) || !Array.isArray(bMax) || bMin.length < 3 || bMax.length < 3) return false;
    if (![bMin[0], bMin[1], bMin[2], bMax[0], bMax[1], bMax[2]].every(Number.isFinite)) return false;

    const spanX = Math.abs(bMax[0] - bMin[0]);
    const spanY = Math.abs(bMax[1] - bMin[1]);
    const spanZ = Math.abs(bMax[2] - bMin[2]);
    if (!(spanX < 1e-6 && spanY < 1e-6 && spanZ < 1e-6)) return false;

    const cx = (bMin[0] + bMax[0]) * 0.5;
    const cy = (bMin[1] + bMax[1]) * 0.5;
    const cz = (bMin[2] + bMax[2]) * 0.5;
    if (Math.hypot(cx, cy, cz) < 1e-6) return false;

    if (!eng || !eng.annotationStore || !eng.selectionStore) return false;
    const selIds = readSelectedIds(eng.selectionStore);
    if (selIds.length !== 1 || typeof eng.annotationStore.getById !== 'function') return false;
    const item = eng.annotationStore.getById(selIds[0]);
    if (!item || !item.meta) return false;
    const tid = item.meta.tracking_id;
    const loc = item.meta.pose_in_lidar && item.meta.pose_in_lidar.location;
    if (tid == null || !Array.isArray(loc) || loc.length < 3) return false;
    if (Math.hypot(cx - loc[0], cy - loc[1], cz - loc[2]) >= 1e-3) return false;

    const viewerStore = findAdoViewerStore();
    const curTarget = viewerStore ? viewerStore.getState().focusTarget : null;
    if (!curTarget || curTarget.trackingId !== tid) return false;
    return lastFocusedObjKey === `${getCurrentFrameFocusKey()}|${tid}`;
  }

  function readAdoDisplayFlags() {
    const store = findAdoSettingsStore();
    if (store) {
      const st = store.getState();
      return {
        showObjectId: st.showObjectId !== false,
        showSelectedOnly: st.showSelectedOnly === true,
      };
    }
    try {
      const raw = window.localStorage && window.localStorage.getItem('ado-settings');
      if (raw) {
        const parsed = JSON.parse(raw);
        const st = parsed && parsed.state;
        if (st && typeof st === 'object') {
          return {
            showObjectId: st.showObjectId !== false,
            showSelectedOnly: st.showSelectedOnly === true,
          };
        }
      }
    } catch {
      // ignore storage errors
    }
    return { showObjectId: true, showSelectedOnly: false };
  }

  function ensurePcdIdLayer() {
    if (!pcdIdStyleEl || !pcdIdStyleEl.isConnected) {
      pcdIdStyleEl = document.getElementById('cvc-pcd-id-style');
      if (!pcdIdStyleEl) {
        pcdIdStyleEl = document.createElement('style');
        pcdIdStyleEl.id = 'cvc-pcd-id-style';
        pcdIdStyleEl.textContent = `
          #cvc-pcd-id-layer {
            position: fixed;
            pointer-events: none;
            z-index: 38;
            overflow: hidden;
            display: none;
          }
          .cvc-pcd-id-badge {
            position: absolute;
            left: 0;
            top: 0;
            transform: translate(-50%, -100%);
            padding: 1px 5px;
            border-radius: 999px;
            background: rgba(2, 6, 23, 0.80);
            border: 1px solid rgba(148, 163, 184, 0.50);
            color: #f1f5f9;
            font: 700 10.5px/1.25 ui-monospace, SFMono-Regular, Menlo, monospace;
            letter-spacing: 0.01em;
            white-space: nowrap;
            pointer-events: none;
            text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
            box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
            will-change: left, top;
          }
          .cvc-pcd-id-badge.is-selected {
            background: rgba(120, 53, 15, 0.92);
            border-color: #fbbf24;
            color: #fef08a;
            z-index: 2;
            font-size: 11px;
          }
        `;
        (document.head || document.documentElement).appendChild(pcdIdStyleEl);
      }
    }
    if (!pcdIdLayerEl || !pcdIdLayerEl.isConnected) {
      pcdIdLayerEl = document.getElementById('cvc-pcd-id-layer');
      if (!pcdIdLayerEl) {
        pcdIdLayerEl = document.createElement('div');
        pcdIdLayerEl.id = 'cvc-pcd-id-layer';
        pcdIdLayerEl.setAttribute('data-cvc-injected', '1');
        document.body.appendChild(pcdIdLayerEl);
        pcdIdPool = [];
      } else {
        pcdIdPool = Array.from(pcdIdLayerEl.querySelectorAll('.cvc-pcd-id-badge'));
      }
    }
    return pcdIdLayerEl;
  }

  function computeCuboidTopAnchor(points) {
    if (!Array.isArray(points) || points.length === 0) return null;
    if (points.length === 8) {
      const topIdx = [1, 3, 5, 7];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let i = 0; i < 4; i++) {
        const p = points[topIdx[i]];
        if (!Array.isArray(p) || p.length < 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) {
          return null;
        }
        sx += p[0];
        sy += p[1];
        sz += p[2];
      }
      return [sx * 0.25, sy * 0.25, sz * 0.25];
    }
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let n = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!Array.isArray(p) || p.length < 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) continue;
      sx += p[0];
      sy += p[1];
      sz += p[2];
      n += 1;
    }
    return n > 0 ? [sx / n, sy / n, sz / n] : null;
  }

  function renderPcdObjectIds() {
    if (document.hidden || document.documentElement.dataset.cvcPcdObjectIds === '0') {
      if (pcdIdLayerEl) pcdIdLayerEl.style.display = 'none';
      return;
    }
    const flags = readAdoDisplayFlags();
    if (!flags.showObjectId) {
      if (pcdIdLayerEl) pcdIdLayerEl.style.display = 'none';
      return;
    }
    const eng = hookedEngine;
    if (!eng || eng.state === 'disposed' || !eng.annotationStore || typeof eng.worldToScreen !== 'function') {
      if (pcdIdLayerEl) pcdIdLayerEl.style.display = 'none';
      return;
    }
    const canvas = findLidarCanvas();
    if (!canvas) {
      if (pcdIdLayerEl) pcdIdLayerEl.style.display = 'none';
      return;
    }
    const cr = canvas.getBoundingClientRect();
    if (cr.width <= 0 || cr.height <= 0) {
      if (pcdIdLayerEl) pcdIdLayerEl.style.display = 'none';
      return;
    }

    const layer = ensurePcdIdLayer();
    const all = typeof eng.annotationStore.getAll === 'function' ? eng.annotationStore.getAll() : [];
    const selSet = new Set(eng.selectionStore ? readSelectedIds(eng.selectionStore) : []);
    let used = 0;

    if (Array.isArray(all) && all.length > 0) {
      for (let i = 0; i < all.length; i++) {
        const item = all[i];
        if (!item || item.hidden === true) continue;
        if (typeof eng.isAnnotationVisible === 'function' && !eng.isAnnotationVisible(item)) continue;
        const isSel = selSet.has(item.id);
        if (flags.showSelectedOnly && selSet.size > 0 && !isSel) continue;

        let tid = item.meta && item.meta.tracking_id;
        if (tid == null && typeof item.id === 'string') {
          const m = /^ado-(\d+)$/.exec(item.id);
          if (m) tid = Number(m[1]);
        }
        if (tid == null) continue;

        const anchor = computeCuboidTopAnchor(item.points);
        if (!anchor) continue;
        const sc = eng.worldToScreen(anchor);
        if (!Array.isArray(sc) || sc.length < 2) continue;
        const sx = Number(sc[0]);
        const sy = Number(sc[1]);
        if (!Number.isFinite(sx) || !Number.isFinite(sy)) continue;

        const lx = sx - cr.left;
        const ly = sy - cr.top - 4;
        if (lx < 6 || lx > cr.width - 6 || ly < 14 || ly > cr.height - 4) continue;

        let badge = pcdIdPool[used];
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'cvc-pcd-id-badge';
          layer.appendChild(badge);
          pcdIdPool.push(badge);
        }
        const txt = String(tid);
        if (badge.textContent !== txt) badge.textContent = txt;
        const cls = isSel ? 'cvc-pcd-id-badge is-selected' : 'cvc-pcd-id-badge';
        if (badge.className !== cls) badge.className = cls;
        badge.style.left = `${lx.toFixed(1)}px`;
        badge.style.top = `${ly.toFixed(1)}px`;
        badge.style.display = '';
        used += 1;
      }
    }

    for (let i = used; i < pcdIdPool.length; i++) {
      if (pcdIdPool[i].style.display !== 'none') {
        pcdIdPool[i].style.display = 'none';
      }
    }
    if (used === 0) {
      layer.style.display = 'none';
      return;
    }
    layer.style.left = `${cr.left.toFixed(1)}px`;
    layer.style.top = `${cr.top.toFixed(1)}px`;
    layer.style.width = `${cr.width.toFixed(1)}px`;
    layer.style.height = `${cr.height.toFixed(1)}px`;
    layer.style.display = 'block';
  }

  function ensurePcdIdHooks(eng) {
    if (!eng || eng.state === 'disposed') return;
    if (pcdIdHookedEngine !== eng) {
      if (typeof pcdIdAfterRenderUnsub === 'function') {
        try { pcdIdAfterRenderUnsub(); } catch {}
        pcdIdAfterRenderUnsub = null;
      }
      pcdIdHookedEngine = eng;
      if (typeof eng.subscribeAfterRender === 'function') {
        pcdIdAfterRenderUnsub = eng.subscribeAfterRender(() => renderPcdObjectIds());
      }
    }
    findAdoSettingsStore();
    renderPcdObjectIds();
  }

  function collectReviewStartFibers() {
    const fibers = [];
    try {
      const svgs = document.querySelectorAll('main div.touch-none.overflow-hidden svg');
      for (const svg of svgs) {
        const fib = getReactFiber(svg);
        if (fib) fibers.push(fib);
        const gEl = svg.querySelector('g');
        if (gEl) {
          const gf = getReactFiber(gEl);
          if (gf) fibers.push(gf);
        }
      }
    } catch {
      // ignore selector errors
    }
    const tb = findSubToolbarFiber();
    if (tb && tb.fiber) fibers.push(tb.fiber);
    const aside = document.querySelector('aside');
    if (aside) {
      const af = getReactFiber(aside);
      if (af) fibers.push(af);
    }
    return fibers;
  }

  function findWorkStatusStoreApi() {
    const starts = [];
    const tb = findSubToolbarFiber();
    if (tb && tb.fiber) starts.push(tb.fiber);
    const aside = document.querySelector('aside');
    if (aside) {
      const af = getReactFiber(aside);
      if (af) starts.push(af);
    }
    return findZustandStoreApi(
      'va',
      starts,
      (st) => Boolean(
        st &&
        typeof st === 'object' &&
        st.worksByFile &&
        typeof st.worksByFile === 'object' &&
        typeof st.worksOf === 'function' &&
        typeof st.applySaved === 'function'
      )
    );
  }

  function findReviewBboxStoreApi() {
    return findZustandStoreApi(
      'tn',
      collectReviewStartFibers(),
      (st) => Boolean(
        st &&
        typeof st === 'object' &&
        st.byFrame &&
        typeof st.byFrame === 'object' &&
        typeof st.armType === 'function' &&
        typeof st.setVisible === 'function' &&
        typeof st.add === 'function' &&
        typeof st.remove === 'function' &&
        typeof st.select === 'function'
      )
    );
  }

  function findConfigStoreApi() {
    return findZustandStoreApi(
      'mi',
      collectReviewStartFibers(),
      (st) => Boolean(
        st &&
        typeof st === 'object' &&
        Array.isArray(st.reviewErrorTypes) &&
        Array.isArray(st.definitions)
      )
    );
  }

  function readWorkerRole() {
    try {
      const readRoleParam = (qs) => {
        const clean = String(qs || '').startsWith('?') ? String(qs).slice(1) : String(qs || '');
        const r = new URLSearchParams(clean).get('role');
        return (r === 'object' || r === 'attribute' || r === 'reviewer') ? r : null;
      };
      const hash = window.location.hash || '';
      const qIdx = hash.indexOf('?');
      const fromHash = qIdx >= 0 ? readRoleParam(hash.slice(qIdx + 1)) : null;
      const fromSearch = readRoleParam(window.location.search || '');
      if (fromHash) return fromHash;
      if (fromSearch) return fromSearch;
    } catch {
      // ignore URL parse error
    }
    const tb = findSubToolbarFiber();
    const starts = tb && tb.fiber ? [tb.fiber] : [];
    const aside = document.querySelector('aside');
    if (aside) {
      const af = getReactFiber(aside);
      if (af) starts.push(af);
    }
    const zwApi = findZustandStoreApi(
      'zw',
      starts,
      (st) => Boolean(st && typeof st === 'object' && 'role' in st && typeof st.setRole === 'function')
    );
    if (zwApi) {
      try {
        return zwApi.getState().role || null;
      } catch {
        return null;
      }
    }
    return null;
  }

  function buildSimplifySnapshot() {
    if (!hookedEngine || hookedEngine.state === 'disposed') {
      const eng = findLidarEngine();
      if (eng && eng.state !== 'disposed') hookedEngine = eng;
    }

    const dsState = findDatasetStoreState();
    const annByTid = new Map();
    if (dsState && dsState.annotation && Array.isArray(dsState.annotation.object_list)) {
      for (const o of dsState.annotation.object_list) {
        if (o && o.tracking_id != null) annByTid.set(o.tracking_id, o);
      }
    }

    const objects = [];
    const selectedTrackingIds = [];
    let selectedCount = 0;
    let selectedSize = null;
    const eng = hookedEngine;
    if (eng && eng.state !== 'disposed' && eng.annotationStore && eng.selectionStore) {
      try {
        const all = typeof eng.annotationStore.getAll === 'function' ? eng.annotationStore.getAll() : [];
        if (Array.isArray(all)) {
          for (const item of all) {
            const meta = item && item.meta;
            if (!item || !meta || meta.tracking_id == null) continue;
            const rawMeta = annByTid.get(meta.tracking_id) || meta;
            const toInfo = computeMissingTO(rawMeta);
            objects.push({
              id: item.id,
              trackingId: meta.tracking_id,
              category: meta.category ?? null,
              subClass: meta.sub_class ?? null,
              missingTO: toInfo.missingTO,
              missingTOViews: toInfo.missingTOViews,
            });
          }
          objects.sort((a, b) => Number(a.trackingId) - Number(b.trackingId));
        }
        const selIds = readSelectedIds(eng.selectionStore);
        selectedCount = selIds.length;
        document.documentElement.dataset.cvcHasSelection = selectedCount > 0 ? '1' : '0';
        document.documentElement.dataset.cvcSelectedCount = String(selectedCount);
        for (const sid of selIds) {
          const item = typeof eng.annotationStore.getById === 'function' ? eng.annotationStore.getById(sid) : null;
          if (item && item.meta && item.meta.tracking_id != null) {
            selectedTrackingIds.push(item.meta.tracking_id);
          }
        }
        if (selIds.length === 1) {
          const selItem = typeof eng.annotationStore.getById === 'function' ? eng.annotationStore.getById(selIds[0]) : null;
          if (selItem) {
            selectedSize = computeCuboidSizeFromPoints(selItem.points);
            if (!selectedSize && selItem.meta) {
              const ml = Number(selItem.meta.length);
              const mw = Number(selItem.meta.width);
              const mh = Number(selItem.meta.height);
              if (Number.isFinite(ml) && Number.isFinite(mw) && Number.isFinite(mh) && ml > 0 && mw > 0 && mh > 0) {
                selectedSize = { length: ml, width: mw, height: mh };
              }
            }
          }
        }
      } catch {
        // ignore transient engine reads
      }
    }

    const dsFrames = dsState && Array.isArray(dsState.frames) && dsState.frames.length > 0 ? dsState.frames : null;
    const tb = dsFrames ? null : findSubToolbarFiber();
    const p = tb ? tb.props : null;
    const rawFrames = dsFrames || (tb ? findFramesArrayFromSubToolbar(tb.fiber) : null);

    const vaApi = findWorkStatusStoreApi();
    const tnApi = findReviewBboxStoreApi();
    const miApi = findConfigStoreApi();
    const vaState = vaApi ? vaApi.getState() : null;
    const tnState = tnApi ? tnApi.getState() : null;
    const miState = miApi ? miApi.getState() : null;
    const worksByFile = vaState && vaState.worksByFile && typeof vaState.worksByFile === 'object' ? vaState.worksByFile : null;
    const reviewByFrame = tnState && tnState.byFrame && typeof tnState.byFrame === 'object' ? tnState.byFrame : null;

    const frames = Array.isArray(rawFrames)
      ? rawFrames.map((f, idx) => {
          const fileId = (f.annotation && f.annotation.fileId) || '';
          const worksList = fileId && worksByFile && Array.isArray(worksByFile[fileId]) ? worksByFile[fileId] : [];
          const works = { OBJECT: null, ATTRIBUTE: null, REVIEW: null };
          for (const w of worksList) {
            if (!w || !w.role) continue;
            const roleKey = String(w.role).toUpperCase();
            if (roleKey === 'OBJECT' || roleKey === 'ATTRIBUTE' || roleKey === 'REVIEW') {
              works[roleKey] = {
                status: String(w.status || 'NONE'),
                worker: String(w.name || w.email || ''),
              };
            }
          }
          const revArr = reviewByFrame && Array.isArray(reviewByFrame[f.frameNo]) ? reviewByFrame[f.frameNo] : [];
          return {
            index: idx,
            frameNo: f.frameNo,
            label: shortFrameLabel(f.pcd && f.pcd.fileName, f.frameNo),
            fileName: (f.pcd && f.pcd.fileName) || '',
            fileId,
            works,
            reviewCount: revArr.length,
          };
        })
      : [];

    const seqName = (dsState && dsState.sequenceName) || (p && p.sequenceName) || readHeaderSequenceName() || '';
    const currentIndex =
      dsState && typeof dsState.currentIndex === 'number'
        ? dsState.currentIndex
        : (p && typeof p.currentIndex === 'number' ? p.currentIndex : -1);
    const total =
      dsState && typeof dsState.total === 'number'
        ? dsState.total
        : (p && typeof p.total === 'number' ? p.total : frames.length);
    const currentFrameNo =
      Array.isArray(rawFrames) && currentIndex >= 0 && rawFrames[currentIndex]
        ? rawFrames[currentIndex].frameNo
        : null;

    const rawErrorTypes = miState && Array.isArray(miState.reviewErrorTypes) && miState.reviewErrorTypes.length > 0
      ? miState.reviewErrorTypes
      : DEFAULT_REVIEW_ERROR_TYPES;
    const errorTypes = rawErrorTypes.map((et) => ({
      name: String((et && et.name) || ''),
      color: String((et && et.color) || '#38bdf8'),
      detail: (et && (et.detail === 'subclass' || et.detail === 'text')) ? et.detail : null,
    })).filter((et) => et.name);

    const categories = miState && Array.isArray(miState.definitions)
      ? miState.definitions
          .filter((d) => d && Array.isArray(d.subclasses) && d.subclasses.length > 0)
          .map((d) => ({
            label: String(d.label || d.category || ''),
            subclasses: d.subclasses.map((sc) => String(sc || '')).filter(Boolean),
          }))
          .filter((c) => c.label && c.subclasses.length > 0)
      : [];

    const curBoxes = currentFrameNo !== null && reviewByFrame && Array.isArray(reviewByFrame[currentFrameNo])
      ? reviewByFrame[currentFrameNo].map((b) => ({
          id: b.id,
          cameraName: String(b.cameraName || '').toLowerCase(),
          errorType: String(b.errorType || ''),
          detail: b.detail != null ? String(b.detail) : null,
          bbox: Array.isArray(b.bbox) ? b.bbox.slice(0, 4).map(Number) : null,
        }))
      : [];

    const review = {
      available: Boolean(tnApi),
      isReviewer: readWorkerRole() === 'reviewer',
      frameNo: currentFrameNo,
      visible: tnState ? Boolean(tnState.visible) : true,
      armedType: tnState ? (tnState.armedType ?? null) : null,
      armedSubclass: tnState ? (tnState.armedSubclass ?? null) : null,
      armedText: tnState ? String(tnState.armedText || '') : '',
      selectedId: tnState ? (tnState.selectedId ?? null) : null,
      errorTypes,
      categories,
      boxes: curBoxes,
    };

    const nowMs = Date.now();
    const pcdFileName = (dsState && dsState.pcdFileName) || (p && p.pcdFileName) || '';
    const zCacheKey = `${seqName}::${pcdFileName}`;
    let pcdZBounds = cachedZBounds.val;
    const zTtlMs = pcdZBounds ? 15000 : 1200;
    if (
      cachedZBounds.seqKey !== zCacheKey ||
      cachedZBounds.frameIdx !== currentIndex ||
      nowMs - cachedZBounds.ts > zTtlMs
    ) {
      pcdZBounds = findPcdZBoundsFromFiber();
      cachedZBounds = { val: pcdZBounds, seqKey: zCacheKey, frameIdx: currentIndex, ts: nowMs };
    }

    const nativeZFilterOn = Boolean(
      eng &&
      Array.isArray(eng.__cvcLastNativeZ) &&
      Number.isFinite(eng.__cvcLastNativeZ[0]) &&
      Number.isFinite(eng.__cvcLastNativeZ[1])
    );

    const asideCollapsed = (() => {
      if (p && typeof p.asideCollapsed === 'boolean') return p.asideCollapsed;
      const as = document.querySelector('aside');
      return Boolean(as && (as.getAttribute('aria-hidden') === 'true' || as.getBoundingClientRect().width <= 2));
    })();

    return {
      sequenceName: seqName,
      pcdFileName: (dsState && dsState.pcdFileName) || (p && p.pcdFileName) || '',
      asideCollapsed,
      currentIndex,
      total,
      frames,
      objects,
      selectedTrackingIds,
      selectedCount,
      selectedSize,
      selectedScreenRect: computeSelectedCuboidScreenRect(eng),
      pcdZBounds,
      nativeZFilterOn,
      review,
    };
  }

  function computeSelectedCuboidScreenRect(eng) {
    if (!eng || eng.state === 'disposed' || !eng.annotationStore || !eng.selectionStore) return null;
    if (typeof eng.worldToScreen !== 'function') return null;
    try {
      const selIds = readSelectedIds(eng.selectionStore);
      if (selIds.length !== 1) return null;
      const item = typeof eng.annotationStore.getById === 'function' ? eng.annotationStore.getById(selIds[0]) : null;
      if (!item || !Array.isArray(item.points) || item.points.length === 0) return null;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let validPts = 0;
      for (const pt of item.points) {
        const sc = eng.worldToScreen(pt);
        if (!Array.isArray(sc) || sc.length < 2) continue;
        const sx = Number(sc[0]);
        const sy = Number(sc[1]);
        if (!Number.isFinite(sx) || !Number.isFinite(sy)) continue;
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
        validPts += 1;
      }
      if (validPts === 0) return null;

      let anchors = null;
      if (item.points.length === 8) {
        const pts = item.points;
        const avgPts = (indices) => {
          let sx = 0;
          let sy = 0;
          let sz = 0;
          for (const idx of indices) {
            const p = pts[idx];
            if (!Array.isArray(p) || p.length < 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) {
              return null;
            }
            sx += p[0];
            sy += p[1];
            sz += p[2];
          }
          const inv = 1 / indices.length;
          return [sx * inv, sy * inv, sz * inv];
        };
        const proj2 = (p3) => {
          if (!p3) return null;
          const sc = eng.worldToScreen(p3);
          if (!Array.isArray(sc) || sc.length < 2) return null;
          const px = Number(sc[0]);
          const py = Number(sc[1]);
          if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
          return [px, py];
        };
        const center = proj2(avgPts([0, 1, 2, 3, 4, 5, 6, 7]));
        const front = proj2(avgPts([4, 5, 6, 7]));
        const rear = proj2(avgPts([0, 1, 2, 3]));
        const left = proj2(avgPts([0, 1, 4, 5]));
        const right = proj2(avgPts([2, 3, 6, 7]));
        const frontLeft = proj2(avgPts([4, 5]));
        const frontRight = proj2(avgPts([6, 7]));
        if (center && front && rear && left && right) {
          anchors = { center, front, rear, left, right, frontLeft, frontRight };
        }
      }

      return {
        minX,
        minY,
        maxX,
        maxY,
        cx: (minX + maxX) / 2,
        cy: (minY + maxY) / 2,
        trackingId: (item.meta && item.meta.tracking_id != null) ? item.meta.tracking_id : null,
        anchors,
      };
    } catch {
      return null;
    }
  }

  function findPcdZBoundsFromFiber() {
    try {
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
      let providerFib = null;
      for (let d = 0; el && d < 5 && !providerFib; d++) {
        let fib = getReactFiber(el);
        for (let up = 0; fib && up < 12; up++) {
          const val = fib.memoizedProps && fib.memoizedProps.value;
          if (val && typeof val === 'object' && typeof val.setPointCloudZFilter === 'function') {
            providerFib = fib;
            break;
          }
          fib = fib.return;
        }
        el = el.parentElement;
      }
      if (!providerFib) return null;

      const queue = [];
      if (providerFib.child) queue.push(providerFib.child);
      let cur = providerFib.return;
      for (let u = 0; cur && u < 6; u++) {
        queue.push(cur);
        cur = cur.return;
      }

      let visited = 0;
      while (queue.length > 0 && visited < 60) {
        const node = queue.shift();
        visited += 1;
        let h = node && node.memoizedState;
        for (let i = 0; h && i < 20; i++, h = h.next) {
          const ms = h.memoizedState;
          const candidates = [ms];
          if (Array.isArray(ms) && ms.length > 0 && Array.isArray(ms[0])) candidates.push(ms[0]);
          if (ms && typeof ms === 'object' && Array.isArray(ms.value)) candidates.push(ms.value);
          for (const c of candidates) {
            if (
              Array.isArray(c) &&
              c.length === 2 &&
              typeof c[0] === 'number' &&
              typeof c[1] === 'number' &&
              Number.isFinite(c[0]) &&
              Number.isFinite(c[1]) &&
              c[0] < c[1] &&
              c[0] >= -200 &&
              c[1] <= 300
            ) {
              return [c[0], c[1]];
            }
          }
        }
        if (visited <= 30) {
          if (node.child) queue.push(node.child);
          if (node.sibling) queue.push(node.sibling);
        }
      }
    } catch {
      // ignore fiber traversal error
    }
    return null;
  }

  window.addEventListener('cvc-simplify-request-state', () => {
    window.dispatchEvent(new CustomEvent('cvc-simplify-state', { detail: buildSimplifySnapshot() }));
  }, listenOpts(false));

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
  }, listenOpts(false));

  window.addEventListener('cvc-simplify-go-frame', (ev) => {
    const idx = Number(ev && ev.detail ? ev.detail.index : NaN);
    if (!Number.isInteger(idx) || idx < 0) return;
    const ds = findDatasetStoreState();
    if (ds && typeof ds.goToIndex === 'function') {
      void ds.goToIndex(idx);
      return;
    }
    const tb = findSubToolbarFiber();
    if (tb && tb.props && typeof tb.props.onGoToIndex === 'function') {
      try {
        tb.props.onGoToIndex(idx);
      } catch {
        // ignore navigation error
      }
    }
  }, listenOpts(false));

  function clearCuboidSelectionSafely() {
    const eng = hookedEngine || findLidarEngine();
    if (eng && eng.selectionStore && typeof eng.selectionStore.clearSelection === 'function') {
      try { eng.selectionStore.clearSelection(); } catch {}
    }
  }

  window.addEventListener('cvc-review-set-visible', (ev) => {
    const d = (ev && ev.detail) || {};
    const tnApi = findReviewBboxStoreApi();
    if (!tnApi) return;
    try {
      tnApi.getState().setVisible(Boolean(d.visible));
      scheduleEmitSimplifyState();
    } catch {
      // ignore review error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-review-arm-type', (ev) => {
    const d = (ev && ev.detail) || {};
    const tnApi = findReviewBboxStoreApi();
    if (!tnApi || !d.errorType) return;
    try {
      const cur = tnApi.getState();
      if (cur.armedType !== d.errorType) {
        clearCuboidSelectionSafely();
      }
      cur.armType(String(d.errorType));
      scheduleEmitSimplifyState();
    } catch {
      // ignore review error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-review-set-subclass', (ev) => {
    const d = (ev && ev.detail) || {};
    const tnApi = findReviewBboxStoreApi();
    if (!tnApi) return;
    try {
      tnApi.getState().setArmedSubclass(d.subclass ? String(d.subclass) : null);
      scheduleEmitSimplifyState();
    } catch {
      // ignore review error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-review-set-text', (ev) => {
    const d = (ev && ev.detail) || {};
    const tnApi = findReviewBboxStoreApi();
    if (!tnApi) return;
    try {
      tnApi.getState().setArmedText(String(d.text || '').slice(0, 100));
      scheduleEmitSimplifyState();
    } catch {
      // ignore review error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-review-disarm', () => {
    const tnApi = findReviewBboxStoreApi();
    if (!tnApi) return;
    try {
      tnApi.getState().disarm();
      scheduleEmitSimplifyState();
    } catch {
      // ignore review error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-review-select', (ev) => {
    const d = (ev && ev.detail) || {};
    const tnApi = findReviewBboxStoreApi();
    if (!tnApi) return;
    try {
      const nextId = d.id != null ? String(d.id) : null;
      const st = tnApi.getState();
      if (nextId !== null) clearCuboidSelectionSafely();
      st.select(nextId);
      if (nextId !== null && typeof st.claimDeleteKey === 'function') {
        st.claimDeleteKey();
      }
      scheduleEmitSimplifyState();
    } catch {
      // ignore review error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-review-add-box', (ev) => {
    const d = (ev && ev.detail) || {};
    const tnApi = findReviewBboxStoreApi();
    if (!tnApi || d.frameNo == null || !d.cameraName || !d.errorType) return;
    const rawBbox = d.bbox;
    if (!Array.isArray(rawBbox) || rawBbox.length < 4) return;
    const bbox = rawBbox.slice(0, 4).map(Number);
    if (!bbox.every(Number.isFinite)) return;
    if ((bbox[2] - bbox[0]) < 4 || (bbox[3] - bbox[1]) < 4) return;
    const camName = String(d.cameraName).toLowerCase();
    const errType = String(d.errorType);
    const rawDetail = d.detail != null ? String(d.detail).trim().slice(0, 100) : '';
    const detail = rawDetail === '' ? null : rawDetail;
    try {
      clearCuboidSelectionSafely();
      const st = tnApi.getState();
      const newId = st.add(d.frameNo, {
        cameraName: camName,
        errorType: errType,
        detail,
        bbox,
      });
      if (newId != null) st.select(newId);
      if (typeof st.claimDeleteKey === 'function') st.claimDeleteKey();
      window.dispatchEvent(new CustomEvent('cvc-review-box-created', {
        detail: {
          id: newId,
          frameNo: d.frameNo,
          cameraName: camName,
          errorType: errType,
          autoEditNote: Boolean(d.autoEditNote),
        },
      }));
      scheduleEmitSimplifyState();
    } catch {
      // ignore review add error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-review-remove', (ev) => {
    const d = (ev && ev.detail) || {};
    const tnApi = findReviewBboxStoreApi();
    if (!tnApi || d.frameNo == null || d.id == null) return;
    try {
      tnApi.getState().remove(d.frameNo, String(d.id));
      scheduleEmitSimplifyState();
    } catch {
      // ignore review error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-review-update-box', (ev) => {
    const d = (ev && ev.detail) || {};
    const tnApi = findReviewBboxStoreApi();
    if (!tnApi || d.frameNo == null || d.id == null) return;
    const targetId = String(d.id);
    const frameNo = d.frameNo;
    const hasDetail = Object.prototype.hasOwnProperty.call(d, 'detail');
    const rawDetail = hasDetail && d.detail != null ? String(d.detail).trim().slice(0, 100) : '';
    const nextDetail = rawDetail === '' ? null : rawDetail;
    const nextType = d.errorType ? String(d.errorType) : null;
    const hasBbox = Array.isArray(d.bbox) && d.bbox.length >= 4 && d.bbox.slice(0, 4).every((n) => Number.isFinite(Number(n)));
    const nextBbox = hasBbox ? d.bbox.slice(0, 4).map(Number) : null;
    if (!hasDetail && !nextType && !hasBbox) return;
    try {
      tnApi.setState((prev) => {
        const list = prev && prev.byFrame && prev.byFrame[frameNo];
        if (!Array.isArray(list)) return prev;
        const nextList = list.map((b) => {
          if (!b || String(b.id) !== targetId) return b;
          const patch = {};
          if (nextType) patch.errorType = nextType;
          if (hasDetail) patch.detail = nextDetail;
          if (hasBbox) patch.bbox = nextBbox;
          return { ...b, ...patch };
        });
        return { byFrame: { ...prev.byFrame, [frameNo]: nextList } };
      });
      scheduleEmitSimplifyState();
    } catch {
      try {
        const st = tnApi.getState();
        const list = st && st.byFrame && st.byFrame[frameNo];
        const orig = Array.isArray(list) ? list.find((b) => b && String(b.id) === targetId) : null;
        if (orig) {
          st.remove(frameNo, orig.id);
          const newId = st.add(frameNo, {
            cameraName: orig.cameraName,
            errorType: nextType || orig.errorType,
            detail: hasDetail ? nextDetail : (orig.detail ?? null),
            bbox: hasBbox ? nextBbox : orig.bbox,
          });
          if (newId != null) st.select(newId);
          if (typeof st.claimDeleteKey === 'function') st.claimDeleteKey();
          scheduleEmitSimplifyState();
        }
      } catch {
        // ignore fallback update error
      }
    }
  }, listenOpts(false));

  window.addEventListener('cvc-create-camera-2d-bbox', (ev) => {
    const d = (ev && ev.detail) || {};
    const requestedCam = String(d.cameraName || '').trim().toLowerCase();
    const rawBox = d.bbox;
    if (!requestedCam || !Array.isArray(rawBox) || rawBox.length < 4) return;
    const x1 = Number(rawBox[0]);
    const y1 = Number(rawBox[1]);
    const x2 = Number(rawBox[2]);
    const y2 = Number(rawBox[3]);
    if (![x1, y1, x2, y2].every(Number.isFinite) || !(x2 > x1 && y2 > y1)) return;

    const eng = hookedEngine || findLidarEngine();
    const ds = findDatasetStoreState();
    if (!eng || eng.state === 'disposed' || !eng.annotationStore || !eng.selectionStore) return;
    if (!ds || typeof ds.patchObjectCamera !== 'function') return;

    try {
      const selIds = readSelectedIds(eng.selectionStore);
      if (selIds.length !== 1) return;
      const item = typeof eng.annotationStore.getById === 'function' ? eng.annotationStore.getById(selIds[0]) : null;
      if (!item) return;

      let tid = item.meta && item.meta.tracking_id;
      const objList = ds.annotation && Array.isArray(ds.annotation.object_list) ? ds.annotation.object_list : [];
      if (tid == null && typeof item.id === 'string') {
        const m = /^ado-(\d+)$/.exec(item.id);
        if (m) tid = Number(m[1]);
      }
      if (tid == null) return;

      const dsObj = objList.find((o) => o && o.tracking_id === tid) || null;
      const cams = (dsObj && Array.isArray(dsObj.cameras))
        ? dsObj.cameras
        : (item.meta && Array.isArray(item.meta.cameras) ? item.meta.cameras : []);
      const camEntry = cams.find((c) => c && String(c.name || '').toLowerCase() === requestedCam);
      if (!camEntry || !camEntry.name) return;

      const camName = camEntry.name;
      const nextPatch = {
        bbox: [x1, y1, x2, y2],
        is_decoupled_bounding_box: true,
        is_hidden_forcibly: false,
      };
      const prevPatch = {
        bbox: Array.isArray(camEntry.bbox) ? camEntry.bbox.slice(0, 4) : null,
        is_decoupled_bounding_box: Boolean(camEntry.is_decoupled_bounding_box),
        is_hidden_forcibly: Boolean(camEntry.is_hidden_forcibly),
      };

      const applyCameraPatch = (patch) => {
        const liveDs = findDatasetStoreState() || ds;
        if (liveDs && typeof liveDs.patchObjectCamera === 'function') {
          liveDs.patchObjectCamera(tid, camName, patch);
        }
        if (typeof eng.annotationStore.getById === 'function' && typeof eng.annotationStore.update === 'function') {
          const liveItem = eng.annotationStore.getById(item.id);
          const curMeta = liveItem && liveItem.meta;
          if (liveItem && curMeta && Array.isArray(curMeta.cameras)) {
            const nextCams = curMeta.cameras.map((c) => (c && c.name === camName ? { ...c, ...patch } : c));
            eng.annotationStore.update(liveItem.id, { meta: { ...curMeta, cameras: nextCams } });
          }
        }
        scheduleEmitSimplifyState();
      };

      if (eng.history && typeof eng.history.push === 'function') {
        eng.history.push({
          do: () => applyCameraPatch(nextPatch),
          undo: () => applyCameraPatch(prevPatch),
        });
      } else {
        applyCameraPatch(nextPatch);
      }
    } catch {
      // ignore 2D bbox create error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-select-camera-2d-bbox', (ev) => {
    const d = (ev && ev.detail) || {};
    const cx = Number(d.clientX);
    const cy = Number(d.clientY);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const eng = hookedEngine || findLidarEngine();
    if (!eng || !eng.annotationStore || !eng.selectionStore) return;
    try {
      const el = document.elementFromPoint(cx, cy);
      if (!el) return;
      let fib = getReactFiber(el);
      let tid = null;
      for (let hop = 0; fib && hop < 6; hop++, fib = fib.return) {
        if (fib.key != null && /^\d+$/.test(String(fib.key))) {
          tid = Number(fib.key);
          break;
        }
      }
      if (!Number.isInteger(tid)) return;
      const all = typeof eng.annotationStore.getAll === 'function' ? eng.annotationStore.getAll() : [];
      const hit = Array.isArray(all) ? all.find((item) => item && item.meta && item.meta.tracking_id === tid) : null;
      if (hit && hit.id != null) {
        eng.selectionStore.select(hit.id);
        scheduleEmitSimplifyState();
      }
    } catch {
      // ignore 2D bbox select error
    }
  }, listenOpts(false));

  window.addEventListener('cvc-ado-jump-frame', async (ev) => {
    const detail = (ev && ev.detail) || {};
    const reqId = detail.reqId || '';
    const frame = Number(detail.frame);
    const reply = (payload) => {
      window.dispatchEvent(new CustomEvent('cvc-ado-jump-frame-done', { detail: { reqId, ...payload } }));
    };

    try {
      let ds = findDatasetStoreState();
      if (!ds || !Array.isArray(ds.frames) || ds.frames.length === 0) {
        reply({ ok: false, fallback: true });
        return;
      }

      const deadline = Date.now() + 4000;
      while ((ds.loading || ds.saving) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 60));
        ds = findDatasetStoreState() || ds;
      }

      const total = ds.frames.length;
      const desiredFrame = Math.max(1, Math.min(total, Math.round(frame || 1)));
      const targetIdx = desiredFrame - 1;

      if (ds.currentIndex === targetIdx) {
        reply({ ok: true, frame: desiredFrame, totalFrames: total, changed: false });
        return;
      }

      await ds.goToIndex(targetIdx, { inspect: true });
      const liveDs = findDatasetStoreState() || ds;
      const settledFrame = (typeof liveDs.currentIndex === 'number' && liveDs.currentIndex >= 0)
        ? liveDs.currentIndex + 1
        : desiredFrame;
      reply({
        ok: liveDs.currentIndex === targetIdx,
        frame: settledFrame,
        totalFrames: total,
        changed: true,
      });
    } catch (err) {
      reply({
        ok: false,
        fallback: true,
        error: (err && err.message) || 'Failed to jump frame via store.',
      });
    }
  }, listenOpts(false));

  window.addEventListener('cvc-ado-select-tracking-id', (ev) => {
    const detail = (ev && ev.detail) || {};
    const reqId = detail.reqId || '';
    const tid = Number(detail.trackingId);
    const reply = (payload) => {
      window.dispatchEvent(new CustomEvent('cvc-ado-select-tracking-id-done', { detail: { reqId, ...payload } }));
    };

    if (!Number.isInteger(tid)) {
      reply({ ok: true, found: false });
      return;
    }

    let eng = hookedEngine;
    if (!eng || eng.state === 'disposed') {
      eng = findLidarEngine();
      if (eng && eng.state !== 'disposed') hookedEngine = eng;
    }
    if (!eng || eng.state === 'disposed' || !eng.annotationStore || !eng.selectionStore) {
      reply({ ok: false, fallback: true });
      return;
    }

    try {
      const all = typeof eng.annotationStore.getAll === 'function' ? eng.annotationStore.getAll() : [];
      const hit = Array.isArray(all) ? all.find((item) => item && item.meta && item.meta.tracking_id === tid) : null;
      if (hit && hit.id != null) {
        eng.selectionStore.select(hit.id);
        reply({ ok: true, found: true });
        return;
      }

      const ds = findDatasetStoreState();
      if (ds && ds.annotation && Array.isArray(ds.annotation.object_list)) {
        const existsInDs = ds.annotation.object_list.some((o) => o && o.tracking_id === tid);
        if (!existsInDs) {
          reply({ ok: true, found: false });
          return;
        }
      } else if (Array.isArray(all) && all.length > 0) {
        reply({ ok: true, found: false });
        return;
      }
      reply({ ok: false, fallback: true });
    } catch {
      reply({ ok: false, fallback: true });
    }
  }, listenOpts(false));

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
  }, listenOpts(false));

  document.addEventListener('click', (e) => {
    if (!isSizeUnifyUndoEnabled()) return;
    const tgt = e.target;
    if (!tgt || !tgt.closest) return;
    const aside = tgt.closest('aside');
    if (!aside) return;
    const cls = String(aside.className || '');
    if (!cls.includes('w-[520px]') || !cls.includes('border-l')) return;
    cachedPanelMeta.ts = 0;
    const footerBtn = tgt.closest('footer button');
    if (footerBtn) {
      unifyClickArmed = {
        ts: Date.now(),
        meta: readSizeUnifyPanelMeta(true),
      };
    }
  }, listenOpts(true));

  window.addEventListener('cvc-unify-undo-request-state', () => {
    emitUnifyUndoState();
  }, listenOpts(false));

  async function requestPutPresignUrl(fileId, dsState, fallbackFrameIndex) {
    const fetchFn = rawOrigFetch || window.__CVC_ORIG_FETCH__ || window.fetch;
    const ensureAuth = async () => {
      if (bridgeAuth.baseUrl && bridgeAuth.authHeader) return;
      if (dsState && typeof dsState.readFrameAnnotation === 'function') {
        const idx = fallbackFrameIndex >= 0 ? fallbackFrameIndex : 0;
        await dsState.readFrameAnnotation(idx, { fresh: true }).catch(() => null);
      }
    };
    const reqOnce = async () => {
      await ensureAuth();
      const { baseUrl, authHeader } = bridgeAuth;
      if (!baseUrl || !authHeader) {
        throw new Error('Bridge auth unavailable — save or open any frame once first.');
      }
      return fetchFn(`${baseUrl}/files/${encodeURIComponent(fileId)}/url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify({ urlType: 'PUT' }),
      });
    };

    let res = await reqOnce();
    if (res.status === 401 && dsState && typeof dsState.readFrameAnnotation === 'function') {
      const idx = fallbackFrameIndex >= 0 ? fallbackFrameIndex : 0;
      await dsState.readFrameAnnotation(idx, { fresh: true }).catch(() => null);
      res = await reqOnce();
    }
    if (!res.ok) {
      throw new Error(`Presign PUT failed (${res.status})`);
    }
    const json = await res.json();
    const putUrl = json && json.payload && json.payload.url;
    if (typeof putUrl !== 'string' || !putUrl) {
      throw new Error('Presign PUT URL missing');
    }
    return putUrl;
  }

  async function executeUnifyUndo() {
    if (!isSizeUnifyUndoEnabled()) return;
    if (idCache.undoRestoring) return;
    const top = idCache.unifyUndoStack.length > 0
      ? idCache.unifyUndoStack[idCache.unifyUndoStack.length - 1]
      : null;
    if (!top) {
      window.dispatchEvent(new CustomEvent('cvc-unify-undo-result', {
        detail: { ok: false, error: 'No Size Unify (M) change to undo.' },
      }));
      return;
    }

    const dsState = findDatasetStoreState();
    if (!dsState) {
      window.dispatchEvent(new CustomEvent('cvc-unify-undo-result', {
        detail: { ok: false, error: 'Dataset store is unavailable; wait for frame load.' },
      }));
      return;
    }
    if (dsState.loading || dsState.saving) {
      window.dispatchEvent(new CustomEvent('cvc-unify-undo-result', {
        detail: { ok: false, error: 'Wait for current loading/saving operation to finish.' },
      }));
      return;
    }

    const curSeqId = String(dsState.sequenceId || '').trim();
    const curSeqName = String(dsState.sequenceName || readHeaderSequenceName() || '').trim();
    if ((top.sequenceId && curSeqId && top.sequenceId !== curSeqId)
      || (top.sequenceName && curSeqName && top.sequenceName.toLowerCase() !== curSeqName.toLowerCase())) {
      window.dispatchEvent(new CustomEvent('cvc-unify-undo-result', {
        detail: { ok: false, error: 'Undo entry belongs to a different sequence.' },
      }));
      return;
    }
    const validFileIds = new Set(
      Array.isArray(dsState.frames)
        ? dsState.frames.map((fr) => String((fr && fr.annotation && fr.annotation.fileId) || '')).filter(Boolean)
        : []
    );

    const allFiles = Array.from(top.files.values());
    const restorable = allFiles.filter(
      (f) => typeof f.beforeText === 'string' && f.beforeText.charCodeAt(0) === 123 && (validFileIds.size === 0 || validFileIds.has(f.fileId))
    );
    const skippedNoSnapshot = allFiles.length - restorable.length;
    if (restorable.length === 0) {
      idCache.unifyUndoStack.pop();
      emitUnifyUndoState();
      window.dispatchEvent(new CustomEvent('cvc-unify-undo-result', {
        detail: { ok: false, error: 'Pre-apply frame snapshots were unavailable.' },
      }));
      return;
    }

    const fetchFn = rawOrigFetch || window.fetch;
    idCache.undoRestoring = true;
    undoProgress = [0, restorable.length];
    emitUnifyUndoState();

    const failed = [];
    const restored = [];
    try {
      for (let i = 0; i < restorable.length; i++) {
        const f = restorable[i];
        try {
          const putUrl = await requestPutPresignUrl(f.fileId, dsState, f.frameIndex);
          const putRes = await fetchFn(putUrl, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: f.beforeText,
          });
          if (!putRes || !putRes.ok) {
            throw new Error(`Upload failed (${putRes ? putRes.status : 'err'})`);
          }
          storeRawText(f.fileId, f.beforeText);
          try {
            const idSet = extractTrackingIdsFromJson(JSON.parse(f.beforeText));
            rememberAnnotationIds(f.fileId, idSet);
          } catch {}
          restored.push(f);
        } catch {
          failed.push(f);
        }
        undoProgress = [i + 1, restorable.length];
        emitUnifyUndoState();
      }

      // Refresh ado.treed.ai's internal `fr` cache for every restored frame
      const liveDs = findDatasetStoreState() || dsState;
      const withIdx = restored.filter((f) => typeof f.frameIndex === 'number' && f.frameIndex >= 0);
      for (let i = 0; i < withIdx.length; i += 4) {
        const chunk = withIdx.slice(i, i + 4);
        await Promise.all(
          chunk.map((f) => liveDs.readFrameAnnotation(f.frameIndex, { fresh: true }).catch(() => null))
        );
      }

      const restoredIdxSet = new Set(withIdx.map((f) => f.frameIndex));
      if (typeof liveDs.currentIndex === 'number' && restoredIdxSet.has(liveDs.currentIndex)) {
        await liveDs.goToIndex(liveDs.currentIndex, {
          reload: true,
          freshAnnotation: true,
          inspect: true,
          discardEdits: true,
        }).catch(() => {});
      }

      // Refresh Bhe (M) panel cards if open
      const unifyAside = findSizeUnifyAside();
      if (unifyAside) {
        const backBtn = Array.from(unifyAside.querySelectorAll('button')).find((b) => {
          const txt = String(b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
          return txt.includes('back to selection') || txt.includes('선택으로 돌아가기');
        });
        const rereadBtn = !backBtn
          ? Array.from(unifyAside.querySelectorAll('button')).find((b) => {
              const txt = String(b.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
              return txt === 're-read' || txt === '다시 읽기';
            })
          : null;
        if (backBtn) {
          backBtn.click();
        } else if (rereadBtn) {
          rereadBtn.click();
        }
      }

      scheduleEmitSimplifyState();
    } finally {
      if (failed.length === 0) {
        if (idCache.unifyUndoStack[idCache.unifyUndoStack.length - 1] === top) {
          idCache.unifyUndoStack.pop();
        }
      } else {
        const nextFiles = new Map();
        for (const f of failed) nextFiles.set(f.fileId, f);
        top.files = nextFiles;
      }
      idCache.undoRestoring = false;
      undoProgress = null;
      emitUnifyUndoState();
    }

    const failedLabels = failed.map((f) => f.fileName || (f.frameNo ? `Fr ${f.frameNo}` : f.fileId));
    window.dispatchEvent(new CustomEvent('cvc-unify-undo-result', {
      detail: {
        ok: failed.length === 0,
        restoredCount: restored.length,
        failedFrames: failedLabels,
        skippedNoSnapshot,
        trackingId: top.trackingId,
        newTrackingId: top.newTrackingId,
      },
    }));
  }

  window.addEventListener('cvc-unify-undo-run', () => {
    void executeUnifyUndo();
  }, listenOpts(false));

  const mainInterval = setInterval(() => {
    if (document.hidden) return;
    if (!hookedEngine || hookedEngine.state === 'disposed') {
      ensureEngineHooks(false);
    } else {
      if (!hookedEngine.__cvcSelectionHooked) {
        ensureSelectionHooks(hookedEngine);
      }
      ensureViewerFocusHooks();
      ensurePcdIdHooks(hookedEngine);
    }
    const ds = findDatasetStoreState();
    const curId = String((ds && ds.sequenceId) || '');
    const curName = String((ds && ds.sequenceName) || readHeaderSequenceName() || '');
    if (curId || curName) {
      syncSequenceMeta(curId, curName);
    }
  }, 1200);

  window.addEventListener('cvc-pcd-ids-refresh', () => {
    ensureEngineHooks(false);
    renderPcdObjectIds();
  }, listenOpts(false));

  window.addEventListener('resize', () => {
    renderPcdObjectIds();
  }, listenOpts(false));

  window.addEventListener('keydown', (e) => {
    if (!e || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (e.code === 'KeyI' || e.code === 'KeyO') {
      requestAnimationFrame(() => renderPcdObjectIds());
    }
  }, listenOpts(false));

  window.addEventListener('pointerdown', (e) => {
    if (document.documentElement.dataset.cvcBActive !== '1') return;
    if (e.button !== 0 || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!isLidar3DCanvas(e.target)) return;

    window.__CVC_SHIFT_OVERRIDE_REF__ = e;
    try {
      Object.defineProperty(e, 'shiftKey', { value: true, configurable: true });
    } catch {
      // Prototype getter override above already covers native MouseEvent/PointerEvent instances.
    }
    document.documentElement.dataset.cvcBCreating = String(e.pointerId);
    queueMicrotask(() => {
      if (window.__CVC_SHIFT_OVERRIDE_REF__ === e) window.__CVC_SHIFT_OVERRIDE_REF__ = null;
    });
  }, listenOpts(true));

  window.addEventListener('pointerdown', (e) => {
    if (window.__CVC_SHIFT_OVERRIDE_REF__ === e) {
      window.__CVC_SHIFT_OVERRIDE_REF__ = null;
    }
  }, listenOpts(false));

  function clearCreatingFlag(e) {
    if (document.documentElement.dataset.cvcBCreating === String(e.pointerId)) {
      delete document.documentElement.dataset.cvcBCreating;
    }
  }

  window.addEventListener('pointerup', clearCreatingFlag, listenOpts(true));
  window.addEventListener('pointercancel', clearCreatingFlag, listenOpts(true));

  // Feature 1: Adjust selected cuboid L/W/H via native engine transformCuboid (undoable, syncs 2D & constraints)
  window.addEventListener('cvc-adjust-cuboid-size', (ev) => {
    const detail = (ev && ev.detail) || {};
    const axis = detail.axis;
    const delta = Number(detail.delta);
    if (axis !== 'length' && axis !== 'width' && axis !== 'height') return;
    if (!Number.isFinite(delta) || delta === 0) return;

    let eng = hookedEngine;
    if (!eng || eng.state === 'disposed') {
      eng = findLidarEngine();
      if (eng && eng.state !== 'disposed') hookedEngine = eng;
    }
    if (!eng || eng.state === 'disposed' || !eng.annotationStore || !eng.selectionStore) return;
    if (typeof eng.transformCuboid !== 'function') return;

    try {
      const selIds = readSelectedIds(eng.selectionStore);
      if (selIds.length !== 1) return;
      const item = typeof eng.annotationStore.getById === 'function' ? eng.annotationStore.getById(selIds[0]) : null;
      if (!item) return;

      let cur = computeCuboidSizeFromPoints(item.points);
      if (!cur && item.meta) {
        const ml = Number(item.meta.length);
        const mw = Number(item.meta.width);
        const mh = Number(item.meta.height);
        if (Number.isFinite(ml) && Number.isFinite(mw) && Number.isFinite(mh) && ml > 0 && mw > 0 && mh > 0) {
          cur = { length: ml, width: mw, height: mh };
        }
      }
      if (!cur) return;

      const nextVal = Math.max(0.1, Math.round((cur[axis] + delta) * 10000) / 10000);
      const nextSize = {
        length: cur.length,
        width: cur.width,
        height: cur.height,
        [axis]: nextVal,
      };
      const ok = eng.transformCuboid(item.id, { kind: 'setSize', size: nextSize });
      if (ok) {
        flushSimplifyEmit();
      }
    } catch {
      // ignore transient edit errors
    }
  }, listenOpts(false));

  // Feature 1b: One-Mouse precision cuboid nudge / lift Z / yaw rotate (undoable via eng.transformCuboid)
  window.addEventListener('cvc-one-mouse-query-rect', () => {
    let eng = hookedEngine;
    if (!eng || eng.state === 'disposed') {
      eng = findLidarEngine();
      if (eng && eng.state !== 'disposed') hookedEngine = eng;
    }
    const selCount = eng && eng.state !== 'disposed' && eng.selectionStore
      ? readSelectedIds(eng.selectionStore).length
      : 0;
    const rect = selCount === 1 ? computeSelectedCuboidScreenRect(eng) : null;
    window.dispatchEvent(new CustomEvent('cvc-one-mouse-rect', {
      detail: { rect, selectedCount: selCount },
    }));
  }, listenOpts(false));

  window.addEventListener('cvc-cuboid-transform', (ev) => {
    const d = (ev && ev.detail) || {};
    let eng = hookedEngine;
    if (!eng || eng.state === 'disposed') {
      eng = findLidarEngine();
      if (eng && eng.state !== 'disposed') hookedEngine = eng;
    }
    if (!eng || eng.state === 'disposed' || !eng.annotationStore || !eng.selectionStore) return;
    if (typeof eng.transformCuboid !== 'function') return;

    let op = null;
    if (d.kind === 'translate') {
      const axis = d.axis;
      const delta = Number(d.delta);
      if ((axis === 'x' || axis === 'y' || axis === 'z') && Number.isFinite(delta) && delta !== 0) {
        op = { kind: 'translate', axis, delta };
      }
    } else if (d.kind === 'translateWorld') {
      const v = d.deltaVec;
      if (Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(Number(n)))) {
        const vec = [Number(v[0]), Number(v[1]), Number(v[2])];
        if (vec[0] !== 0 || vec[1] !== 0 || vec[2] !== 0) {
          op = { kind: 'translateWorld', delta: vec };
        }
      }
    } else if (d.kind === 'yaw' || d.kind === 'pitch' || d.kind === 'roll') {
      const rad = Number(d.deltaRad);
      if (Number.isFinite(rad) && rad !== 0) {
        op = { kind: d.kind, deltaRad: rad };
      }
    }
    if (!op) return;

    try {
      const selIds = readSelectedIds(eng.selectionStore);
      if (selIds.length !== 1) return;
      const ok = eng.transformCuboid(selIds[0], op);
      if (ok) {
        const rect = computeSelectedCuboidScreenRect(eng);
        window.dispatchEvent(new CustomEvent('cvc-one-mouse-rect', {
          detail: { rect, selectedCount: 1 },
        }));
        flushSimplifyEmit();
      }
    } catch {
      // ignore transient transform errors
    }
  }, listenOpts(false));

  // Feature 2: 3D LiDAR Marquee / Box Selection
  window.addEventListener('cvc-lidar-marquee-select', (ev) => {
    const d = (ev && ev.detail) || {};
    const left = Number(d.left);
    const top = Number(d.top);
    const right = Number(d.right);
    const bottom = Number(d.bottom);
    const additive = Boolean(d.additive);
    const reply = (count, matchedCount) => {
      window.dispatchEvent(new CustomEvent('cvc-lidar-marquee-result', {
        detail: { count, matchedCount },
      }));
    };
    if (![left, top, right, bottom].every(Number.isFinite)) {
      reply(0, 0);
      return;
    }

    let eng = hookedEngine;
    if (!eng || eng.state === 'disposed') {
      eng = findLidarEngine();
      if (eng && eng.state !== 'disposed') hookedEngine = eng;
    }
    if (!eng || eng.state === 'disposed' || !eng.annotationStore || !eng.selectionStore || typeof eng.worldToScreen !== 'function') {
      reply(0, 0);
      return;
    }

    try {
      const all = typeof eng.annotationStore.getAll === 'function' ? eng.annotationStore.getAll() : [];
      const matchedIds = [];
      for (const item of all) {
        if (!item || item.id == null || item.hidden === true) continue;
        if (typeof eng.isAnnotationVisible === 'function' && !eng.isAnnotationVisible(item)) continue;
        if (!Array.isArray(item.points) || item.points.length === 0) continue;

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let validPts = 0;
        for (const pt of item.points) {
          const sc = eng.worldToScreen(pt);
          if (!Array.isArray(sc) || sc.length < 2) continue;
          const sx = Number(sc[0]);
          const sy = Number(sc[1]);
          if (!Number.isFinite(sx) || !Number.isFinite(sy)) continue;
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (sy < minY) minY = sy;
          if (sy > maxY) maxY = sy;
          validPts += 1;
        }
        if (validPts === 0) continue;
        if (!(maxX < left || minX > right || maxY < top || minY > bottom)) {
          matchedIds.push(item.id);
        }
      }

      const selStore = eng.selectionStore;
      if (additive) {
        if (matchedIds.length > 0) {
          if (typeof selStore.addToSelection === 'function') {
            selStore.addToSelection(matchedIds);
          } else if (typeof selStore.replaceWith === 'function') {
            const merged = Array.from(new Set([...readSelectedIds(selStore), ...matchedIds]));
            selStore.replaceWith(merged);
          } else {
            for (const mid of matchedIds) selStore.select(mid, true);
          }
        }
      } else if (matchedIds.length > 0) {
        if (typeof selStore.replaceWith === 'function') {
          selStore.replaceWith(matchedIds);
        } else {
          if (typeof selStore.clearSelection === 'function') selStore.clearSelection();
          if (typeof selStore.addToSelection === 'function') {
            selStore.addToSelection(matchedIds);
          } else {
            selStore.select(matchedIds[0]);
          }
        }
      } else if (typeof selStore.clearSelection === 'function') {
        selStore.clearSelection();
      }

      const finalSel = readSelectedIds(selStore);
      document.documentElement.dataset.cvcHasSelection = finalSel.length > 0 ? '1' : '0';
      document.documentElement.dataset.cvcSelectedCount = String(finalSel.length);
      scheduleEmitSimplifyState();
      reply(finalSel.length, matchedIds.length);
    } catch {
      reply(0, 0);
    }
  }, listenOpts(false));

  window.addEventListener('cvc-lidar-clear-selection', () => {
    let eng = hookedEngine;
    if (!eng || eng.state === 'disposed') {
      eng = findLidarEngine();
      if (eng && eng.state !== 'disposed') hookedEngine = eng;
    }
    if (!eng || eng.state === 'disposed' || !eng.selectionStore) return;
    try {
      if (typeof eng.selectionStore.clearSelection === 'function') {
        eng.selectionStore.clearSelection();
      }
      document.documentElement.dataset.cvcHasSelection = '0';
      document.documentElement.dataset.cvcSelectedCount = '0';
      scheduleEmitSimplifyState();
    } catch {
      // ignore clear selection errors
    }
  }, listenOpts(false));

  // Feature 3: Native YF camera zoom drift guard & Smart Focus exact React state restore
  function isZoomStateObj(v) {
    return Boolean(
      v &&
      typeof v === 'object' &&
      typeof v.scale === 'number' &&
      Number.isFinite(v.scale) &&
      v.pan &&
      typeof v.pan.x === 'number' &&
      Number.isFinite(v.pan.x) &&
      typeof v.pan.y === 'number' &&
      Number.isFinite(v.pan.y)
    );
  }

  function isRefCarrier(v) {
    return Boolean(v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'current'));
  }

  function measureCameraTileInnerBox(el) {
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    const cl = el.clientLeft || 0;
    const ct = el.clientTop || 0;
    const width = Math.max(0, r.width - 2 * cl);
    const height = Math.max(0, r.height - 2 * ct);
    if (width <= 0 || height <= 0) return null;
    return { width, height, left: r.left + cl, top: r.top + ct };
  }

  function findCameraTileContainerFromTarget(target) {
    if (!target || typeof target.closest !== 'function') return null;
    const tile = target.closest('div.touch-none.overflow-hidden');
    if (!tile || !tile.closest('main')) return null;
    if (!tile.querySelector('svg[role="img"][aria-label]') && !tile.querySelector('img[alt]')) return null;
    return tile;
  }

  function findCameraTileZoomHooks(containerEl) {
    if (!containerEl) return null;
    let fib = getReactFiber(containerEl);
    for (let up = 0; fib && up < 8; up++) {
      const hooks = [];
      let h = fib.memoizedState;
      for (let i = 0; h && i < 42; i++, h = h.next) {
        hooks.push(h);
      }
      for (let idx = 0; idx + 14 < hooks.length; idx++) {
        const hState = hooks[idx];
        if (!hState || !hState.queue || typeof hState.queue.dispatch !== 'function') continue;
        if (!isZoomStateObj(hState.memoizedState)) continue;

        const refL = hooks[idx + 1] && hooks[idx + 1].memoizedState;
        const refU = hooks[idx + 3] && hooks[idx + 3].memoizedState;
        const refW = hooks[idx + 9] && hooks[idx + 9].memoizedState;
        const refT = hooks[idx + 13] && hooks[idx + 13].memoizedState;
        const hDim = hooks[idx + 14];
        if (!isRefCarrier(refL) || !isZoomStateObj(refL.current)) continue;
        if (!isRefCarrier(refU) || !isZoomStateObj(refU.current)) continue;
        if (!isRefCarrier(refW)) continue;
        if (refW.current !== null && (typeof refW.current !== 'object' || !Array.isArray(refW.current.rect) || typeof refW.current.imageWidth !== 'number')) {
          continue;
        }
        if (!isRefCarrier(refT)) continue;
        if (refT.current !== null && (typeof refT.current !== 'object' || typeof refT.current.width !== 'number' || typeof refT.current.height !== 'number')) {
          continue;
        }
        if (!hDim || !hDim.queue || typeof hDim.queue.dispatch !== 'function') continue;

        return {
          dispatch: hState.queue.dispatch,
          refL,
          refU,
          refW,
          refT,
        };
      }
      fib = fib.return;
    }
    return null;
  }

  function syncCameraZoomHooksBeforeInteract(target) {
    if (document.documentElement.dataset.cvcSmartFocus === '0') return;
    const tile = findCameraTileContainerFromTarget(target);
    if (!tile) return;
    const hooks = findCameraTileZoomHooks(tile);
    if (!hooks) return;

    if (isZoomStateObj(hooks.refU.current)) {
      hooks.refL.current = hooks.refU.current;
    }
    hooks.refW.current = null;
    const box = measureCameraTileInnerBox(tile);
    if (box && (!hooks.refT.current || (hooks.refU.current.scale <= 1.001 && (
      Math.abs(hooks.refT.current.width - box.width) > 1 || Math.abs(hooks.refT.current.height - box.height) > 1
    )))) {
      hooks.refT.current = { width: box.width, height: box.height };
    }
  }

  window.addEventListener('wheel', (e) => {
    syncCameraZoomHooksBeforeInteract(e.target);
  }, listenOpts(true));

  window.addEventListener('pointerdown', (e) => {
    if (e.button === 0) {
      syncCameraZoomHooksBeforeInteract(e.target);
    }
  }, listenOpts(true));

  function readTileNaturalImageSize(tile) {
    const svg = tile.querySelector('svg[role="img"][aria-label]');
    if (svg) {
      try {
        const bv = svg.viewBox && svg.viewBox.baseVal;
        if (bv && Number.isFinite(bv.width) && Number.isFinite(bv.height) && bv.width > 0 && bv.height > 0) {
          return { width: bv.width, height: bv.height };
        }
      } catch {}
      const rawVb = svg.getAttribute('viewBox') || svg.getAttribute('viewbox') || '';
      const parts = String(rawVb).trim().split(/\s+/);
      if (parts.length >= 4) {
        const w = parseFloat(parts[2]);
        const h = parseFloat(parts[3]);
        if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
          return { width: w, height: h };
        }
      }
    }
    const img = tile.querySelector('img[alt]');
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      return { width: img.naturalWidth, height: img.naturalHeight };
    }
    return null;
  }

  window.addEventListener('cvc-sf-restore-camera-zoom', (ev) => {
    const detail = (ev && ev.detail) || {};
    const reqId = detail.reqId || '';
    const entries = Array.isArray(detail.entries) ? detail.entries : [];
    const fallbackLabels = [];
    let appliedCount = 0;

    const tileByLabel = new Map();
    for (const tile of document.querySelectorAll('main div.touch-none.overflow-hidden')) {
      const svg = tile.querySelector('svg[role="img"][aria-label]');
      const img = !svg ? tile.querySelector('img[alt]') : null;
      const rawLbl = svg ? svg.getAttribute('aria-label') : (img ? img.getAttribute('alt') : '');
      const lbl = String(rawLbl || '').trim().toUpperCase();
      if (lbl && !tileByLabel.has(lbl)) {
        tileByLabel.set(lbl, tile);
      }
    }

    for (const entry of entries) {
      const lbl = String((entry && entry.label) || '').trim().toUpperCase();
      if (!lbl) continue;
      const tile = tileByLabel.get(lbl);
      if (!tile) {
        fallbackLabels.push(lbl);
        continue;
      }
      const box2 = measureCameraTileInnerBox(tile);
      const hooks = findCameraTileZoomHooks(tile);
      if (!box2 || !hooks) {
        fallbackLabels.push(lbl);
        continue;
      }

      const scale2 = Math.min(8, Math.max(1, Number(entry.scale) || 1));
      const imgDims = readTileNaturalImageSize(tile) || (entry.imgW > 0 && entry.imgH > 0 ? { width: entry.imgW, height: entry.imgH } : null);
      let px2 = 0;
      let py2 = 0;
      if (imgDims && entry.width > 0 && entry.height > 0 && Number.isFinite(entry.panX) && Number.isFinite(entry.panY)) {
        const fit1 = Math.min(entry.width / imgDims.width, entry.height / imgDims.height);
        const fit2 = Math.min(box2.width / imgDims.width, box2.height / imgDims.height);
        if (fit1 > 0 && fit2 > 0) {
          const offX1 = (entry.width - imgDims.width * fit1) * 0.5;
          const offY1 = (entry.height - imgDims.height * fit1) * 0.5;
          const offX2 = (box2.width - imgDims.width * fit2) * 0.5;
          const offY2 = (box2.height - imgDims.height * fit2) * 0.5;
          const cx = ((entry.width * 0.5 - entry.panX) / scale2 - offX1) / fit1;
          const cy = ((entry.height * 0.5 - entry.panY) / scale2 - offY1) / fit1;
          px2 = box2.width * 0.5 - scale2 * (offX2 + cx * fit2);
          py2 = box2.height * 0.5 - scale2 * (offY2 + cy * fit2);
        } else {
          px2 = Number(entry.panX) || 0;
          py2 = Number(entry.panY) || 0;
        }
      } else if (Number.isFinite(entry.cx) && Number.isFinite(entry.cy) && imgDims) {
        const fit2 = Math.min(box2.width / imgDims.width, box2.height / imgDims.height);
        const offX2 = (box2.width - imgDims.width * fit2) * 0.5;
        const offY2 = (box2.height - imgDims.height * fit2) * 0.5;
        px2 = box2.width * 0.5 - scale2 * (offX2 + entry.cx * fit2);
        py2 = box2.height * 0.5 - scale2 * (offY2 + entry.cy * fit2);
      }

      px2 = Math.min(0, Math.max(box2.width * (1 - scale2), px2));
      py2 = Math.min(0, Math.max(box2.height * (1 - scale2), py2));

      const nextState = { scale: scale2, pan: { x: px2, y: py2 } };
      hooks.refW.current = null;
      hooks.refT.current = { width: box2.width, height: box2.height };
      hooks.refU.current = nextState;
      hooks.refL.current = nextState;
      hooks.dispatch(nextState);
      appliedCount += 1;
    }

    window.dispatchEvent(new CustomEvent('cvc-sf-restore-camera-zoom-done', {
      detail: { reqId, appliedCount, fallbackLabels },
    }));
  }, listenOpts(false));

  function resetAllCameraTilesZoom() {
    const resetState = { scale: 1, pan: { x: 0, y: 0 } };
    for (const tile of document.querySelectorAll('main div.touch-none.overflow-hidden')) {
      const hooks = findCameraTileZoomHooks(tile);
      if (!hooks) continue;
      const box = measureCameraTileInnerBox(tile);
      hooks.refW.current = null;
      if (box) hooks.refT.current = { width: box.width, height: box.height };
      hooks.refU.current = resetState;
      hooks.refL.current = resetState;
      hooks.dispatch(resetState);
    }
  }

  window.addEventListener('cvc-sf-reset-camera-zoom', () => {
    resetAllCameraTilesZoom();
  }, listenOpts(false));

  window.__CVC_ADO_MAIN_HOOK_CLEANUP__ = () => {
    clearInterval(mainInterval);
    if (typeof pcdIdAfterRenderUnsub === 'function') {
      try { pcdIdAfterRenderUnsub(); } catch {}
      pcdIdAfterRenderUnsub = null;
    }
    pcdIdHookedEngine = null;
    if (pcdIdLayerEl && pcdIdLayerEl.isConnected) pcdIdLayerEl.remove();
    if (pcdIdStyleEl && pcdIdStyleEl.isConnected) pcdIdStyleEl.remove();
    pcdIdLayerEl = null;
    pcdIdStyleEl = null;
    pcdIdPool = [];
    if (unifyFinalizeTimer) {
      clearTimeout(unifyFinalizeTimer);
      unifyFinalizeTimer = 0;
    }
    if (simplifyThrottleTimer) {
      clearTimeout(simplifyThrottleTimer);
      simplifyThrottleTimer = 0;
    }
    if (simplifyEmitRaf) {
      cancelAnimationFrame(simplifyEmitRaf);
      simplifyEmitRaf = 0;
    }
    if (hookAc) hookAc.abort();
  };
})();
