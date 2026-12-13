(() => {
  'use strict';

  if (window.__CVC_ADO_ACTIONS__) return;

  const D = window.__CVC_ADO_DOM__;
  if (!D) return;

  // Cache last known Follow Selected Object state to avoid redundant Settings->Objects tab hops
  // during consecutive ID jumps; reset whenever user presses P or changes Settings manually.
  let knownFollowState = null;
  let knownFollowSeq = '';
  let activeJumpSeq = 0;

  function requestMainWorldCall(reqEvent, resEvent, detailPayload, timeoutMs = 15000) {
    return new Promise((resolve) => {
      const reqId = `cvc_act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      let settled = false;
      const onDone = (ev) => {
        const d = ev && ev.detail;
        if (!d || d.reqId !== reqId || settled) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener(resEvent, onDone);
        resolve(d);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener(resEvent, onDone);
        resolve({ reqId, ok: false, fallback: true, timedOut: true });
      }, timeoutMs);
      window.addEventListener(resEvent, onDone);
      window.dispatchEvent(new CustomEvent(reqEvent, { detail: { reqId, ...detailPayload } }));
    });
  }

  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (e.code === 'KeyP' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      knownFollowState = null;
    }
  }, true);

  function notifyState(reported) {
    if (typeof window.__CVC_ADO_PUSH_STATE__ === 'function') {
      window.__CVC_ADO_PUSH_STATE__(reported, true);
    }
  }

  async function setFollowSelectedObject(aside, enable) {
    if (!aside) return false;
    const targetLabel = enable ? 'on' : 'off';
    const spans = aside.querySelectorAll('span');
    for (const sp of spans) {
      if (!sp.isConnected) continue;
      const txt = D.normLow(sp.textContent);
      if (!D.FOLLOW_SELECTION_HINTS.some((h) => txt.includes(h))) continue;
      const row = sp.parentElement && sp.parentElement.parentElement;
      if (!row) continue;
      const toggleBtn = Array.from(row.querySelectorAll('button')).find(
        (b) => b.isConnected && D.normLow(b.textContent) === targetLabel
      );
      if (toggleBtn) {
        toggleBtn.click();
        await D.sleep(D.PACING.afterFollowOffMs);
        knownFollowState = Boolean(enable);
        knownFollowSeq = D.readAdoState().sequenceName || knownFollowSeq;
        return true;
      }
    }
    return false;
  }

  async function ensureFollowSelectedObject(desiredOn, opts = {}) {
    const preserveCollapsed = Boolean(opts && opts.preserveCollapsed);
    const seqNow = D.readAdoState().sequenceName || '';
    if (seqNow !== knownFollowSeq) {
      knownFollowState = null;
      knownFollowSeq = seqNow;
    }
    const liveFollow = D.readAdoFollowSetting();
    if (liveFollow === Boolean(desiredOn)) {
      knownFollowState = liveFollow;
      return true;
    }
    if (liveFollow === null && knownFollowState === Boolean(desiredOn)) {
      return true;
    }
    try {
      const aside = (preserveCollapsed && document.querySelector('aside'))
        ? document.querySelector('aside')
        : await D.ensureAsideExpanded();
      const settingsBtn = D.findAsideTabButton(aside, D.SETTINGS_TAB_LABELS);
      if (settingsBtn && settingsBtn.getAttribute('aria-pressed') !== 'true') {
        settingsBtn.click();
        await D.sleep(160);
      }
      return await setFollowSelectedObject(document.querySelector('aside') || aside, Boolean(desiredOn));
    } catch {
      return false;
    }
  }

  async function ensureReviewerWorkerRole() {
    const workerBtns = Array.from(document.querySelectorAll('button[aria-label]')).filter(D.isVisible);
    const infoBtn = workerBtns.find((b) =>
      D.WORKER_INFO_LABELS.includes(D.normLow(b.getAttribute('aria-label')))
    );
    if (!infoBtn) return false;

    const alreadyReviewer = Array.from(infoBtn.querySelectorAll('span')).some((sp) =>
      D.REVIEWER_ROLE_LABELS.includes(D.normLow(sp.textContent))
    );
    if (alreadyReviewer) return true;

    infoBtn.click();
    const modal = await D.waitUntil(() => D.findModalByHeading(D.WORKER_INFO_LABELS), 4000, 100);
    if (!modal) return false;
    await D.sleep(D.PACING.afterWorkerModalMs);

    const liveModal = D.findModalByHeading(D.WORKER_INFO_LABELS) || modal;
    const roleBtns = Array.from(liveModal.querySelectorAll('button'));
    const reviewerBtn = roleBtns.find((b) => {
      if (!b.isConnected) return false;
      const firstSpan = b.querySelector('span');
      return D.REVIEWER_ROLE_LABELS.includes(D.normLow(firstSpan ? firstSpan.textContent : b.textContent));
    });

    if (reviewerBtn && reviewerBtn.getAttribute('aria-pressed') !== 'true') {
      reviewerBtn.click();
      await D.sleep(D.PACING.afterRoleClickMs);
    }

    const modalNow = D.findModalByHeading(D.WORKER_INFO_LABELS) || liveModal;
    const saveBtn = D.findButtonByText(modalNow, D.WORKER_SAVE_LABELS);
    if (saveBtn && !saveBtn.disabled) {
      saveBtn.click();
      await D.waitUntil(() => !D.findModalByHeading(D.WORKER_INFO_LABELS), 3000, 80);
      await D.sleep(D.PACING.afterWorkerSaveMs);
      return true;
    }

    const cancelBtn = D.findButtonByText(modalNow, D.CANCEL_LABELS);
    if (cancelBtn && !cancelBtn.disabled) {
      cancelBtn.click();
    }
    return false;
  }

  async function maximizeCameraColumn() {
    for (let attempt = 0; attempt < 2; attempt++) {
      const sep = document.querySelector('main [role="separator"][aria-orientation="vertical"]');
      if (!sep || !D.isVisible(sep) || !sep.previousElementSibling) return false;
      const prevGrow = parseFloat(sep.previousElementSibling.style.flexGrow || '');
      if (Number.isFinite(prevGrow) && prevGrow <= 50.5) return true;

      const rect = sep.getBoundingClientRect();
      const startX = Math.round(rect.left + rect.width / 2);
      const startY = Math.round(rect.top + rect.height / 2);
      const containerW = (sep.parentElement && sep.parentElement.clientWidth) || window.innerWidth || 1600;
      const targetX = startX - Math.max(containerW, 1400);

      sep.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: startX,
        clientY: startY,
        button: 0,
        buttons: 1,
      }));
      await D.sleep(D.PACING.cameraDragStepMs);
      window.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: targetX,
        clientY: startY,
        button: 0,
        buttons: 1,
      }));
      await D.sleep(D.PACING.cameraDragStepMs);
      window.dispatchEvent(new MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: targetX,
        clientY: startY,
        button: 0,
        buttons: 0,
      }));
      await D.sleep(D.PACING.afterCameraMaxMs);

      const newGrow = parseFloat(sep.previousElementSibling.style.flexGrow || '');
      if (Number.isFinite(newGrow) && newGrow <= 50.5) return true;
    }
    return false;
  }

  async function applyPostLoadWorkspaceSetup() {
    let roiClicks = 0;
    let followOff = false;
    let cameraMaxed = false;
    let objectsTabActive = false;
    let reviewerSet = false;

    try {
      const aside = document.querySelector('aside');
      const settingsBtn = D.findAsideTabButton(aside, D.SETTINGS_TAB_LABELS);
      if (settingsBtn && settingsBtn.getAttribute('aria-pressed') !== 'true') {
        settingsBtn.click();
        await D.sleep(D.PACING.afterSettingsTabMs);
      }

      const roiBtn = await D.waitUntil(() => {
        const a = document.querySelector('aside');
        const b = D.findRoiPresetButton(a);
        return (b && !b.disabled) ? b : null;
      }, 7000, 120);

      if (roiBtn) {
        roiBtn.click();
        roiClicks++;
        await D.sleep(D.PACING.betweenRoiClicksMs);

        const liveRoiBtn = D.findRoiPresetButton(document.querySelector('aside'));
        if (liveRoiBtn && !liveRoiBtn.disabled) {
          liveRoiBtn.click();
          roiClicks++;
          await D.sleep(D.PACING.afterRoiAppliedMs);
        }
      }

      followOff = await setFollowSelectedObject(document.querySelector('aside'), false);
    } catch {
      // Best-effort post-load ROI/Settings setup; never fail sequence open.
    }

    try {
      cameraMaxed = await maximizeCameraColumn();
    } catch {
      // Best-effort post-load layout setup; never fail sequence open.
    }

    try {
      const objectsBtn = D.findAsideTabButton(document.querySelector('aside'), D.OBJECTS_TAB_LABELS);
      if (objectsBtn) {
        if (objectsBtn.getAttribute('aria-pressed') !== 'true') {
          objectsBtn.click();
          await D.sleep(D.PACING.afterObjectsTabMs);
        }
        objectsTabActive = objectsBtn.getAttribute('aria-pressed') === 'true';
      }
    } catch {
      // Best-effort switch back to Objects tab.
    }

    try {
      reviewerSet = await ensureReviewerWorkerRole();
    } catch {
      // Best-effort Worker Info Reviewer role selection.
    }

    return {
      roiApplied: roiClicks > 0,
      roiClicks,
      followOff,
      cameraMaxed,
      objectsTabActive,
      reviewerSet,
    };
  }

  async function jumpToFrame(targetFrame) {
    const desired = Math.max(1, Math.round(Number(targetFrame) || 1));

    // Fast path: direct Zustand store `goToIndex(..., { inspect: true })` in MAIN world
    if (document.documentElement.dataset.cvcMainHookReady) {
      const mainRes = await requestMainWorldCall(
        'cvc-ado-jump-frame',
        'cvc-ado-jump-frame-done',
        { frame: desired },
        16000
      );
      if (mainRes && mainRes.ok) {
        await D.sleep(mainRes.changed ? 140 : 40);
        return {
          ok: true,
          frame: mainRes.frame || desired,
          totalFrames: mainRes.totalFrames || 0,
          changed: Boolean(mainRes.changed),
        };
      }
      if (mainRes && !mainRes.fallback) {
        return { ok: false, error: mainRes.error || 'Failed to switch frame.' };
      }
    }

    // Fallback: DOM frame input navigation (without Enter+blur double-firing)
    const info = await D.waitUntil(() => {
      const fr = D.findFrameInput();
      return fr && !fr.input.disabled ? fr : null;
    }, 8000, 100);
    if (!info) {
      return { ok: false, error: 'Frame input on ado.treed.ai is unavailable or disabled.' };
    }

    const total = info.totalFrames || 0;
    let clampedDesired = desired;
    if (total > 0) clampedDesired = Math.min(total, desired);

    if (info.currentFrame === clampedDesired) {
      return { ok: true, frame: clampedDesired, totalFrames: total, changed: false };
    }

    const prevHeader = D.readAdoHeaderSpanText();
    info.input.focus();
    D.setReactInputValue(info.input, String(clampedDesired));
    await D.sleep(60);
    info.input.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    }));
    if (document.activeElement === info.input) {
      info.input.blur();
    }

    const startedAt = Date.now();
    await D.waitUntil(() => {
      const frNow = D.findFrameInput();
      if (!frNow || frNow.input.disabled) return false;
      if (frNow.currentFrame !== clampedDesired) return false;
      const hdrNow = D.readAdoHeaderSpanText();
      if (prevHeader && hdrNow && hdrNow !== prevHeader) return true;
      return Date.now() - startedAt >= 600;
    }, 12000, 100);

    await D.sleep(160);
    return { ok: true, frame: clampedDesired, totalFrames: total, changed: true };
  }

  async function selectObjectByTrackingId(trackingId, opts = {}) {
    const preserveCollapsed = Boolean(opts && opts.preserveCollapsed);
    const tidTarget = D.normText(trackingId);
    if (!tidTarget) return { found: false };

    // Fast path: direct engine `selectionStore.select` in MAIN world (zero aside clicks/waits)
    if (document.documentElement.dataset.cvcMainHookReady) {
      const mainSel = await requestMainWorldCall(
        'cvc-ado-select-tracking-id',
        'cvc-ado-select-tracking-id-done',
        { trackingId: tidTarget },
        2500
      );
      if (mainSel && mainSel.ok) {
        if (mainSel.found) {
          await D.sleep(120);
          return { found: true };
        }
        return { found: false };
      }
    }

    const aside = (preserveCollapsed && document.querySelector('aside'))
      ? document.querySelector('aside')
      : await D.ensureAsideExpanded();
    const objectsBtn = D.findAsideTabButton(aside, D.OBJECTS_TAB_LABELS);
    if (objectsBtn && objectsBtn.getAttribute('aria-pressed') !== 'true') {
      objectsBtn.click();
      await D.sleep(D.PACING.afterObjectsTabMs);
    }

    const liveAside = document.querySelector('aside') || aside;
    if (liveAside) {
      const catSelect = liveAside.querySelector('select');
      if (catSelect && catSelect.selectedIndex > 0 && catSelect.options && catSelect.options.length > 0) {
        catSelect.value = catSelect.options[0].value;
        catSelect.dispatchEvent(new Event('change', { bubbles: true }));
        await D.sleep(150);
      }
    }

    const targetBtn = await D.waitUntil(() => {
      const a = document.querySelector('aside');
      if (!a) return null;
      const listBtns = a.querySelectorAll('ul li button');
      for (const btn of listBtns) {
        if (!btn.isConnected) continue;
        const tidSpan = btn.querySelector('span.font-mono') || btn.querySelector('span');
        if (tidSpan && D.normText(tidSpan.textContent) === tidTarget) {
          return btn;
        }
      }
      return null;
    }, 3500, 100);

    if (!targetBtn) {
      return { found: false };
    }

    if (!preserveCollapsed) {
      targetBtn.scrollIntoView({ block: 'nearest' });
    }
    targetBtn.click();
    await D.sleep(140);
    return { found: true };
  }

  async function finalizeAsideAndSimplify(wasCollapsed) {
    try {
      const objectsBtn = D.findAsideTabButton(document.querySelector('aside'), D.OBJECTS_TAB_LABELS);
      if (objectsBtn && objectsBtn.getAttribute('aria-pressed') !== 'true') {
        objectsBtn.click();
        await D.sleep(120);
      }
    } catch {}
    if (wasCollapsed && !D.isAsideCollapsed()) {
      await D.setAsideCollapsed(true);
    }
    window.dispatchEvent(new CustomEvent('cvc-simplify-force-sync'));
  }

  async function executeJumpToObject({ frame, trackingId = '', focusObject = true }) {
    const myJumpId = ++activeJumpSeq;
    const cur = D.readAdoState();
    if (!cur.sequenceName) {
      return { ok: false, code: 'NO_SEQUENCE', error: 'No sequence loaded in ado.treed.ai tab.' };
    }
    if (cur.hasIdentityModal) {
      return { ok: false, code: 'IDENTITY_REQUIRED', error: 'Please fill Name & Email in the ado.treed.ai Identity modal first.' };
    }

    const wasCollapsed = D.isAsideCollapsed();
    D.acquireJumpLock();

    try {
      if (window.__CVC_ADO_BETTER__ && typeof window.__CVC_ADO_BETTER__.releaseHold === 'function') {
        window.__CVC_ADO_BETTER__.releaseHold();
      }

      const frRes = await jumpToFrame(frame);
      if (myJumpId !== activeJumpSeq) {
        return { ok: false, code: 'SUPERSEDED', error: 'Superseded by a newer jump.' };
      }
      if (!frRes.ok) {
        return { ok: false, code: 'FRAME_JUMP_FAILED', error: frRes.error || 'Failed to switch frame.' };
      }

      await D.exitSingleCameraFocusView();
      if (myJumpId !== activeJumpSeq) {
        return { ok: false, code: 'SUPERSEDED', error: 'Superseded by a newer jump.' };
      }

      const wantFocusObj = Boolean(focusObject) && String(trackingId || '').trim() !== '';
      await ensureFollowSelectedObject(wantFocusObj, { preserveCollapsed: wasCollapsed });
      if (myJumpId !== activeJumpSeq) {
        return { ok: false, code: 'SUPERSEDED', error: 'Superseded by a newer jump.' };
      }

      if (!wantFocusObj) {
        await finalizeAsideAndSimplify(wasCollapsed);
        if (myJumpId !== activeJumpSeq) {
          return { ok: false, code: 'SUPERSEDED', error: 'Superseded by a newer jump.' };
        }
        const reported = D.readAdoState();
        notifyState(reported);
        return { ok: true, found: null, frameOnly: true, frame: frRes.frame, state: reported };
      }

      const selRes = await selectObjectByTrackingId(trackingId, { preserveCollapsed: wasCollapsed });
      if (myJumpId !== activeJumpSeq) {
        return { ok: false, code: 'SUPERSEDED', error: 'Superseded by a newer jump.' };
      }
      if (!selRes.found) {
        await ensureFollowSelectedObject(false, { preserveCollapsed: wasCollapsed });
        if (myJumpId !== activeJumpSeq) {
          return { ok: false, code: 'SUPERSEDED', error: 'Superseded by a newer jump.' };
        }
        await finalizeAsideAndSimplify(wasCollapsed);
        if (myJumpId !== activeJumpSeq) {
          return { ok: false, code: 'SUPERSEDED', error: 'Superseded by a newer jump.' };
        }
        const reported = D.readAdoState();
        notifyState(reported);
        return {
          ok: true,
          found: false,
          frame: frRes.frame,
          trackingId: String(trackingId).trim(),
          state: reported,
        };
      }

      await D.exitSingleCameraFocusView();
      if (myJumpId !== activeJumpSeq) {
        return { ok: false, code: 'SUPERSEDED', error: 'Superseded by a newer jump.' };
      }
      await finalizeAsideAndSimplify(wasCollapsed);
      if (myJumpId !== activeJumpSeq) {
        return { ok: false, code: 'SUPERSEDED', error: 'Superseded by a newer jump.' };
      }
      const reported = D.readAdoState();
      notifyState(reported);
      return {
        ok: true,
        found: true,
        frame: frRes.frame,
        trackingId: String(trackingId).trim(),
        state: reported,
      };
    } finally {
      D.releaseJumpLock();
      if (myJumpId === activeJumpSeq) {
        window.dispatchEvent(new CustomEvent('cvc-simplify-force-sync'));
      }
    }
  }

  async function executeOpenSequence({ packageId, sequenceName, startFrame = 1, forceReload = false }) {
    const wasCollapsed = D.isAsideCollapsed();
    if (window.__CVC_ADO_BETTER__ && typeof window.__CVC_ADO_BETTER__.releaseHold === 'function') {
      window.__CVC_ADO_BETTER__.releaseHold();
    }
    const pkgId = D.normText(packageId);
    const seqTarget = D.normText(sequenceName);
    if (!pkgId || !seqTarget) {
      return { ok: false, code: 'BAD_ARGS', error: 'Missing packageId or sequenceName.' };
    }

    const cur = D.readAdoState();
    const wasAlreadySameSeq = Boolean(cur.sequenceName && cur.sequenceName.toLowerCase() === seqTarget.toLowerCase());
    if (!forceReload && wasAlreadySameSeq) {
      return { ok: true, alreadyOpen: true, sequenceName: cur.sequenceName, state: cur };
    }

    knownFollowState = null;

    // 1. Wait for toolbar button (or detect blocking Identity modal)
    const openPkgBtnOrIdentity = await D.waitUntil(() => {
      if (D.hasBlockingIdentityModal()) return { blocked: 'identity' };
      const existingModal = D.findModalByHeading(D.PACKAGE_MODAL_TITLES);
      if (existingModal) return { modal: existingModal };
      const btn = D.findButtonByText(document, ['open package', '패키지 열기']);
      if (btn && !btn.disabled) return { btn };
      return null;
    }, 20000, 150);

    if (!openPkgBtnOrIdentity) {
      return {
        ok: false,
        code: 'TOOLBAR_TIMEOUT',
        error: 'Timed out waiting for ado.treed.ai toolbar ("Open package"). Please verify the tab is logged in and ready.',
      };
    }
    if (openPkgBtnOrIdentity.blocked === 'identity') {
      return {
        ok: false,
        code: 'IDENTITY_REQUIRED',
        error: 'Please fill Name & Email in the ado.treed.ai Identity modal first, then click Open again.',
      };
    }

    let pkgModal = openPkgBtnOrIdentity.modal || null;
    if (!pkgModal && openPkgBtnOrIdentity.btn) {
      openPkgBtnOrIdentity.btn.click();
      pkgModal = await D.waitUntil(() => D.findModalByHeading(D.PACKAGE_MODAL_TITLES), 8000, 100);
    }
    if (!pkgModal) {
      return { ok: false, code: 'MODAL_MISSING', error: 'Could not open the "Open package" dialog on ado.treed.ai.' };
    }
    await D.sleep(D.PACING.afterModalOpenMs);

    pkgModal = D.findModalByHeading(D.PACKAGE_MODAL_TITLES) || pkgModal;
    // 2. Enter Package ID and submit Search
    const pkgInput = pkgModal.querySelector('form input[type="text"], form input');
    const submitBtn = pkgModal.querySelector('form button[type="submit"]');
    if (!pkgInput || !submitBtn) {
      return { ok: false, code: 'MODAL_FORM_MISSING', error: 'Package ID input/search button not found inside dialog.' };
    }

    const prevModalState = D.readPackageModalState(pkgModal);
    const prevSearchSig = prevModalState.pageSig;
    const prevHasList = prevModalState.listButtons.length > 0;
    const prevPkgVal = D.normText(pkgInput.value);

    D.setReactInputValue(pkgInput, pkgId);
    await D.sleep(D.PACING.afterInputMs);
    const readySubmitBtn = !submitBtn.disabled
      ? submitBtn
      : await D.waitUntil(() => {
          const m = D.findModalByHeading(D.PACKAGE_MODAL_TITLES);
          const b = m && m.querySelector('form button[type="submit"]');
          return (b && !b.disabled) ? b : null;
        }, 2500, 80);
    if (!readySubmitBtn) {
      return { ok: false, code: 'MODAL_FORM_DISABLED', error: 'Package ID search button stayed disabled on ado.treed.ai.' };
    }
    readySubmitBtn.click();

    const switchingPkg = prevHasList && prevPkgVal.toLowerCase() !== pkgId.toLowerCase();
    await D.waitUntil(() => {
      const m = D.findModalByHeading(D.PACKAGE_MODAL_TITLES);
      if (!m) return { closed: true };
      const st = D.readPackageModalState(m);
      if (st.loading || st.pageSig !== prevSearchSig || Boolean(st.errMsg)) return st;
      return null;
    }, switchingPkg ? D.PACING.searchStartWaitMs : D.PACING.samePkgStartWaitMs, 60);

    // 3. Paginate until target sequenceName is found
    const MAX_PAGES = 40;
    let matchedSeqName = '';
    for (let page = 0; page < MAX_PAGES; page++) {
      const state = await D.waitUntil(() => {
        const m = D.findModalByHeading(D.PACKAGE_MODAL_TITLES);
        if (!m) return { closed: true };
        const st = D.readPackageModalState(m);
        return st.ready ? st : null;
      }, 20000, 120);

      if (!state || state.closed) {
        return { ok: false, code: 'MODAL_CLOSED', error: 'Package modal closed before sequence could be selected.' };
      }

      await D.sleep(D.PACING.afterListReadyMs);
      const mLive = D.findModalByHeading(D.PACKAGE_MODAL_TITLES);
      if (!mLive) {
        return { ok: false, code: 'MODAL_CLOSED', error: 'Package modal closed while waiting for sequence list to settle.' };
      }
      const liveState = D.readPackageModalState(mLive);
      if (liveState.errMsg) {
        return { ok: false, code: 'PACKAGE_ERROR', error: liveState.errMsg };
      }

      for (const btn of liveState.listButtons) {
        const nameEl = btn.querySelector('span.truncate') || btn.querySelector('span');
        const nameTxt = D.normText(nameEl && nameEl.textContent);
        if (nameTxt.toLowerCase() === seqTarget.toLowerCase()) {
          matchedSeqName = nameTxt;
          break;
        }
      }
      if (matchedSeqName) break;

      const nextBtn = D.findButtonByText(mLive, ['next', '다음']);
      if (!nextBtn || nextBtn.disabled) {
        return {
          ok: false,
          code: 'SEQUENCE_NOT_FOUND',
          error: `Sequence "${seqTarget}" not found in package ${pkgId}.`,
        };
      }

      const prevSig = liveState.pageSig;
      await D.sleep(D.PACING.beforeNextClickMs);
      nextBtn.click();
      await D.waitUntil(() => {
        const m = D.findModalByHeading(D.PACKAGE_MODAL_TITLES);
        if (!m) return true;
        const st = D.readPackageModalState(m);
        return st.loading || st.pageSig !== prevSig;
      }, 1200, 60);
      await D.waitUntil(() => {
        const m = D.findModalByHeading(D.PACKAGE_MODAL_TITLES);
        if (!m) return false;
        const st = D.readPackageModalState(m);
        return st.ready && st.pageSig !== prevSig;
      }, 15000, 120);
      await D.sleep(D.PACING.afterPageChangeMs);
    }

    if (!matchedSeqName) {
      return { ok: false, code: 'SEQUENCE_NOT_FOUND', error: `Sequence "${seqTarget}" not found across package pages.` };
    }

    await D.sleep(D.PACING.beforeSeqClickMs);
    const mForClick = D.findModalByHeading(D.PACKAGE_MODAL_TITLES);
    if (!mForClick) {
      return { ok: false, code: 'MODAL_CLOSED', error: 'Package modal closed before sequence could be clicked.' };
    }
    const freshBtns = D.readPackageModalState(mForClick).listButtons;
    const freshTargetBtn = freshBtns.find((btn) => {
      const nameEl = btn.querySelector('span.truncate') || btn.querySelector('span');
      return D.normText(nameEl && nameEl.textContent).toLowerCase() === seqTarget.toLowerCase();
    });
    if (!freshTargetBtn) {
      return { ok: false, code: 'SEQUENCE_NOT_FOUND', error: `Sequence "${seqTarget}" disappeared from modal before click.` };
    }

    if (freshTargetBtn.disabled) {
      const warnEl = freshTargetBtn.querySelector('span[class*="amber"]') || freshTargetBtn.querySelectorAll('span')[1];
      const reason = D.normText(warnEl && warnEl.textContent) || 'Sequence is not SYNCED yet.';
      return { ok: false, code: 'SEQUENCE_BLOCKED', error: `${seqTarget}: ${reason}` };
    }

    freshTargetBtn.click();

    // 4. Handle Start Frame modal if sequence has > 1 frame
    const nextStep = await D.waitUntil(() => {
      const sfModal = D.findModalByHeading(D.START_FRAME_TITLES);
      if (sfModal) return { startModal: sfModal };
      if (!D.findModalByHeading(D.PACKAGE_MODAL_TITLES)) {
        return { pkgClosed: true };
      }
      if (!wasAlreadySameSeq) {
        const st = D.readAdoState();
        if (st.sequenceName && st.sequenceName.toLowerCase() === seqTarget.toLowerCase()) {
          return { loaded: st };
        }
      }
      return null;
    }, 22000, 120);

    if (!nextStep) {
      return {
        ok: false,
        code: 'OPEN_TIMEOUT',
        error: `Clicked "${seqTarget}" on ado.treed.ai, but sequence files did not finish opening in time.`,
      };
    }

    let startModalEl = nextStep.startModal || null;
    if (!startModalEl && nextStep.pkgClosed) {
      await D.sleep(180);
      startModalEl = D.findModalByHeading(D.START_FRAME_TITLES);
    }

    if (startModalEl) {
      await D.sleep(D.PACING.afterStartFrameModalMs);
      const sfModal = D.findModalByHeading(D.START_FRAME_TITLES) || startModalEl;
      const desiredFrame = Math.max(1, Number(startFrame) || 1);
      const numInput = sfModal.querySelector('input[inputmode="numeric"], input[type="text"], input');
      if (numInput && desiredFrame > 1) {
        D.setReactInputValue(numInput, String(desiredFrame));
        await D.sleep(D.PACING.afterStartFrameInputMs);
      }
      const confirmBtn = await D.waitUntil(() => {
        const m = D.findModalByHeading(D.START_FRAME_TITLES) || sfModal;
        const b = D.findButtonByText(m, ['open', '열기']);
        return (b && !b.disabled) ? b : null;
      }, 3000, 80);
      if (!confirmBtn) {
        return { ok: false, code: 'START_FRAME_ERROR', error: 'Invalid start frame or Open button disabled.' };
      }
      confirmBtn.click();
    }

    if (wasAlreadySameSeq) {
      await D.waitUntil(() => {
        const opBtn = D.findButtonByText(document, ['open package', '패키지 열기']);
        return opBtn && opBtn.disabled;
      }, 1200, 60);
    }

    // 5. Wait for target sequence to become active and finish loading in sub-toolbar
    const finalState = await D.waitUntil(() => {
      if (D.findModalByHeading(D.START_FRAME_TITLES)) return null;
      const opBtn = D.findButtonByText(document, ['open package', '패키지 열기']);
      if (opBtn && opBtn.disabled) return null;
      const st = D.readAdoState();
      return st.sequenceName && st.sequenceName.toLowerCase() === seqTarget.toLowerCase() ? st : null;
    }, 25000, 150);

    if (finalState) {
      await D.sleep(D.PACING.afterFinalLoadMs);
    }
    const reported = D.readAdoState();
    notifyState(reported);
    if (!reported.sequenceName || reported.sequenceName.toLowerCase() !== seqTarget.toLowerCase()) {
      return {
        ok: false,
        code: 'LOAD_VERIFY_TIMEOUT',
        error: `Triggered open for "${seqTarget}", but toolbar did not report the loaded sequence yet.`,
      };
    }

    let setup;
    D.acquireJumpLock();
    try {
      setup = await applyPostLoadWorkspaceSetup();
      await finalizeAsideAndSimplify(wasCollapsed);
    } finally {
      D.releaseJumpLock();
      window.dispatchEvent(new CustomEvent('cvc-simplify-force-sync'));
    }
    return { ok: true, sequenceName: reported.sequenceName, state: reported, setup };
  }

  window.__CVC_ADO_ACTIONS__ = {
    getFollowState: () => {
      const live = D.readAdoFollowSetting();
      return live !== null ? live : knownFollowState;
    },
    executeOpenSequence,
    executeJumpToObject,
  };
})();
