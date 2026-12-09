(() => {
  'use strict';

  if (window.__CVC_ADO_BRIDGE_LOADED__) return;
  window.__CVC_ADO_BRIDGE_LOADED__ = true;

  const EMPTY_DATASET_TEXTS = new Set([
    'load a dataset directory.',
    '데이터셋 디렉토리를 불러오세요.',
  ]);

  const PACKAGE_MODAL_TITLES = [
    'open a sequence from a package',
    '패키지에서 시퀀스 열기',
  ];

  const START_FRAME_TITLES = [
    'choose the start frame',
    '시작 프레임 고르기',
  ];

  const LOADING_SEQ_HINTS = [
    'loading sequences',
    '시퀀스 목록을 받는 중',
  ];

  const EMPTY_PROMPT_HINTS = [
    'enter a package id to see its sequences',
    '패키지 id 를 넣으면 그 패키지의 시퀀스가 보입니다',
  ];

  const PACKAGE_ERROR_HINTS = [
    'package not found',
    'could not load sequences',
    'this package has no sequences',
    '패키지를 찾지 못했습니다',
    '시퀀스가 없습니다',
    '조회에 실패',
  ];

  const SETTINGS_TAB_LABELS = ['settings', '설정'];
  const OBJECTS_TAB_LABELS = ['objects', '객체'];
  const ROI_PRESET_TARGETS = ['pjt64_cuboid', 'pj64_cuboid'];
  const FOLLOW_SELECTION_HINTS = ['follow selected object', '선택 객체 포커싱'];
  const WORKER_INFO_LABELS = ['worker info', '작업자 정보'];
  const REVIEWER_ROLE_LABELS = ['reviewer', '검수자'];
  const WORKER_SAVE_LABELS = ['save', '저장', 'start', '시작'];
  const CANCEL_LABELS = ['cancel', '취소'];

  const PACING = {
    afterModalOpenMs: 220,
    afterInputMs: 180,
    searchStartWaitMs: 3000,
    samePkgStartWaitMs: 500,
    afterListReadyMs: 240,
    beforeNextClickMs: 180,
    afterPageChangeMs: 140,
    beforeSeqClickMs: 220,
    afterStartFrameModalMs: 280,
    afterStartFrameInputMs: 160,
    afterFinalLoadMs: 200,
    afterSettingsTabMs: 260,
    betweenRoiClicksMs: 260,
    afterRoiAppliedMs: 220,
    afterFollowOffMs: 180,
    cameraDragStepMs: 50,
    afterCameraMaxMs: 120,
    afterObjectsTabMs: 200,
    afterWorkerModalMs: 220,
    afterRoleClickMs: 180,
    afterWorkerSaveMs: 220,
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function normText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function normLow(s) {
    return normText(s).toLowerCase();
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function setReactInputValue(el, value) {
    const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (desc && typeof desc.set === 'function') {
      desc.set.call(el, String(value));
    } else {
      el.value = String(value);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function getOpenOverlays() {
    return Array.from(document.querySelectorAll('div.fixed.inset-0')).filter(isVisible);
  }

  function findModalByHeading(titlePatterns) {
    const overlays = getOpenOverlays();
    for (const ov of overlays) {
      const headings = ov.querySelectorAll('h1, h2, h3');
      for (const h of headings) {
        const txt = normLow(h.textContent);
        if (titlePatterns.some((pat) => txt.includes(pat))) {
          return ov;
        }
      }
    }
    return null;
  }

  function hasBlockingIdentityModal() {
    for (const ov of getOpenOverlays()) {
      if (ov.querySelector('input[type="email"]')) return true;
      const headings = ov.querySelectorAll('h1, h2, h3');
      for (const h of headings) {
        const txt = normLow(h.textContent);
        if (txt.includes('identity') || txt.includes('your information') || txt.includes('작업자') || txt.includes('신원')) {
          return true;
        }
      }
    }
    return false;
  }

  function findButtonByText(root, patterns) {
    const btns = Array.from((root || document).querySelectorAll('button')).filter(isVisible);
    for (const btn of btns) {
      const txt = normLow(btn.textContent);
      if (patterns.some((pat) => txt === pat || txt.includes(pat))) {
        return btn;
      }
    }
    return null;
  }

  function readAdoState() {
    let sequenceName = '';
    const spans = Array.from(document.querySelectorAll('div.border-b span.truncate'));
    for (const sp of spans) {
      if (!isVisible(sp)) continue;
      const cls = String(sp.className || '');
      if (!cls.includes('text-[11px]')) continue;
      const raw = normText(sp.textContent);
      const low = raw.toLowerCase();
      if (!raw || EMPTY_DATASET_TEXTS.has(low)) continue;
      if (low === 'alchera ado' || low === '3d cuboid annotation tool') continue;
      const head = raw.split('>')[0].trim();
      if (head) {
        sequenceName = head;
        break;
      }
    }

    let frameText = '';
    const inputs = Array.from(document.querySelectorAll('div.border-b input'));
    for (const inp of inputs) {
      if (!isVisible(inp)) continue;
      const nextText = normText(inp.nextElementSibling && inp.nextElementSibling.textContent);
      if (/^\/\s*\d+/.test(nextText) || /\/\s*\d+\s*프레임/.test(nextText)) {
        const m = nextText.match(/\d+/);
        if (m) {
          frameText = `${normText(inp.value || '1')} / ${m[0]}`;
          break;
        }
      }
    }

    return {
      sequenceName,
      frameText,
      hasIdentityModal: hasBlockingIdentityModal(),
      url: window.location.href,
    };
  }

  async function waitUntil(fn, timeoutMs = 12000, intervalMs = 120) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const res = fn();
      if (res) return res;
      await sleep(intervalMs);
    }
    return null;
  }

  function readPackageModalState(modal) {
    const listButtons = Array.from(modal.querySelectorAll('ul li button'));
    const pEls = Array.from(modal.querySelectorAll('p'));
    let loading = false;
    let errMsg = '';
    for (const p of pEls) {
      const txt = normText(p.textContent);
      const low = txt.toLowerCase();
      if (!txt) continue;
      if (LOADING_SEQ_HINTS.some((h) => low.includes(h))) {
        loading = true;
        continue;
      }
      if (EMPTY_PROMPT_HINTS.some((h) => low.includes(h))) {
        continue;
      }
      if (PACKAGE_ERROR_HINTS.some((h) => low.includes(h)) || String(p.className || '').includes('rose')) {
        errMsg = txt;
      }
    }
    const rangeSpan = Array.from(modal.querySelectorAll('span')).find((sp) => {
      const cls = String(sp.className || '');
      return cls.includes('tabular-nums');
    });
    const rangeText = normText(rangeSpan && rangeSpan.textContent);
    const firstSeq = normText(
      listButtons[0] &&
      listButtons[0].querySelector('span.truncate') &&
      listButtons[0].querySelector('span.truncate').textContent
    );
    return {
      ready: !loading && (listButtons.length > 0 || Boolean(errMsg)),
      loading,
      errMsg,
      listButtons,
      pageSig: `${rangeText}|${firstSeq}|${listButtons.length}`,
    };
  }

  function findAsideTabButton(aside, labels) {
    if (!aside) return null;
    const buttons = aside.querySelectorAll('button');
    for (const btn of buttons) {
      if (!btn.isConnected) continue;
      const lbl = normLow(btn.getAttribute('aria-label') || btn.getAttribute('title') || btn.textContent);
      if (labels.includes(lbl)) return btn;
    }
    return null;
  }

  function findRoiPresetButton(aside) {
    if (!aside) return null;
    const buttons = aside.querySelectorAll('button');
    for (const btn of buttons) {
      if (!btn.isConnected) continue;
      const txt = normLow(btn.textContent);
      if (ROI_PRESET_TARGETS.includes(txt)) return btn;
    }
    return null;
  }

  async function disableFollowSelectedObject(aside) {
    if (!aside) return false;
    const spans = aside.querySelectorAll('span');
    for (const sp of spans) {
      if (!sp.isConnected) continue;
      const txt = normLow(sp.textContent);
      if (!FOLLOW_SELECTION_HINTS.some((h) => txt.includes(h))) continue;
      const row = sp.parentElement && sp.parentElement.parentElement;
      if (!row) continue;
      const offBtn = Array.from(row.querySelectorAll('button')).find(
        (b) => b.isConnected && normLow(b.textContent) === 'off'
      );
      if (offBtn) {
        offBtn.click();
        await sleep(PACING.afterFollowOffMs);
        return true;
      }
    }
    return false;
  }

  async function ensureReviewerWorkerRole() {
    const workerBtns = Array.from(document.querySelectorAll('button[aria-label]')).filter(isVisible);
    const infoBtn = workerBtns.find((b) =>
      WORKER_INFO_LABELS.includes(normLow(b.getAttribute('aria-label')))
    );
    if (!infoBtn) return false;

    const alreadyReviewer = Array.from(infoBtn.querySelectorAll('span')).some((sp) =>
      REVIEWER_ROLE_LABELS.includes(normLow(sp.textContent))
    );
    if (alreadyReviewer) return true;

    infoBtn.click();
    const modal = await waitUntil(() => findModalByHeading(WORKER_INFO_LABELS), 4000, 100);
    if (!modal) return false;
    await sleep(PACING.afterWorkerModalMs);

    const liveModal = findModalByHeading(WORKER_INFO_LABELS) || modal;
    const roleBtns = Array.from(liveModal.querySelectorAll('button'));
    const reviewerBtn = roleBtns.find((b) => {
      if (!b.isConnected) return false;
      const firstSpan = b.querySelector('span');
      return REVIEWER_ROLE_LABELS.includes(normLow(firstSpan ? firstSpan.textContent : b.textContent));
    });

    if (reviewerBtn && reviewerBtn.getAttribute('aria-pressed') !== 'true') {
      reviewerBtn.click();
      await sleep(PACING.afterRoleClickMs);
    }

    const modalNow = findModalByHeading(WORKER_INFO_LABELS) || liveModal;
    const saveBtn = findButtonByText(modalNow, WORKER_SAVE_LABELS);
    if (saveBtn && !saveBtn.disabled) {
      saveBtn.click();
      await waitUntil(() => !findModalByHeading(WORKER_INFO_LABELS), 3000, 80);
      await sleep(PACING.afterWorkerSaveMs);
      return true;
    }

    const cancelBtn = findButtonByText(modalNow, CANCEL_LABELS);
    if (cancelBtn && !cancelBtn.disabled) {
      cancelBtn.click();
    }
    return false;
  }

  async function maximizeCameraColumn() {
    for (let attempt = 0; attempt < 2; attempt++) {
      const sep = document.querySelector('main [role="separator"][aria-orientation="vertical"]');
      if (!sep || !isVisible(sep) || !sep.previousElementSibling) return false;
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
      await sleep(PACING.cameraDragStepMs);
      window.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: targetX,
        clientY: startY,
        button: 0,
        buttons: 1,
      }));
      await sleep(PACING.cameraDragStepMs);
      window.dispatchEvent(new MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: targetX,
        clientY: startY,
        button: 0,
        buttons: 0,
      }));
      await sleep(PACING.afterCameraMaxMs);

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
      const settingsBtn = findAsideTabButton(aside, SETTINGS_TAB_LABELS);
      if (settingsBtn && settingsBtn.getAttribute('aria-pressed') !== 'true') {
        settingsBtn.click();
        await sleep(PACING.afterSettingsTabMs);
      }

      const roiBtn = await waitUntil(() => {
        const a = document.querySelector('aside');
        const b = findRoiPresetButton(a);
        return (b && !b.disabled) ? b : null;
      }, 7000, 120);

      if (roiBtn) {
        roiBtn.click();
        roiClicks++;
        await sleep(PACING.betweenRoiClicksMs);

        const liveRoiBtn = findRoiPresetButton(document.querySelector('aside'));
        if (liveRoiBtn && !liveRoiBtn.disabled) {
          liveRoiBtn.click();
          roiClicks++;
          await sleep(PACING.afterRoiAppliedMs);
        }
      }

      followOff = await disableFollowSelectedObject(document.querySelector('aside'));
    } catch {
      // Best-effort post-load ROI/Settings setup; never fail sequence open.
    }

    try {
      cameraMaxed = await maximizeCameraColumn();
    } catch {
      // Best-effort post-load layout setup; never fail sequence open.
    }

    try {
      const objectsBtn = findAsideTabButton(document.querySelector('aside'), OBJECTS_TAB_LABELS);
      if (objectsBtn) {
        if (objectsBtn.getAttribute('aria-pressed') !== 'true') {
          objectsBtn.click();
          await sleep(PACING.afterObjectsTabMs);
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

  async function executeOpenSequence({ packageId, sequenceName, startFrame = 1, forceReload = false }) {
    const pkgId = normText(packageId);
    const seqTarget = normText(sequenceName);
    if (!pkgId || !seqTarget) {
      return { ok: false, code: 'BAD_ARGS', error: 'Missing packageId or sequenceName.' };
    }

    const cur = readAdoState();
    const wasAlreadySameSeq = Boolean(cur.sequenceName && cur.sequenceName.toLowerCase() === seqTarget.toLowerCase());
    if (!forceReload && wasAlreadySameSeq) {
      return { ok: true, alreadyOpen: true, sequenceName: cur.sequenceName, state: cur };
    }

    // 1. Wait for toolbar button (or detect blocking Identity modal)
    const openPkgBtnOrIdentity = await waitUntil(() => {
      if (hasBlockingIdentityModal()) return { blocked: 'identity' };
      const existingModal = findModalByHeading(PACKAGE_MODAL_TITLES);
      if (existingModal) return { modal: existingModal };
      const btn = findButtonByText(document, ['open package', '패키지 열기']);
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
      pkgModal = await waitUntil(() => findModalByHeading(PACKAGE_MODAL_TITLES), 8000, 100);
    }
    if (!pkgModal) {
      return { ok: false, code: 'MODAL_MISSING', error: 'Could not open the "Open package" dialog on ado.treed.ai.' };
    }
    await sleep(PACING.afterModalOpenMs);

    pkgModal = findModalByHeading(PACKAGE_MODAL_TITLES) || pkgModal;
    // 2. Enter Package ID and submit Search
    const pkgInput = pkgModal.querySelector('form input[type="text"], form input');
    const submitBtn = pkgModal.querySelector('form button[type="submit"]');
    if (!pkgInput || !submitBtn) {
      return { ok: false, code: 'MODAL_FORM_MISSING', error: 'Package ID input/search button not found inside dialog.' };
    }

    const prevModalState = readPackageModalState(pkgModal);
    const prevSearchSig = prevModalState.pageSig;
    const prevHasList = prevModalState.listButtons.length > 0;
    const prevPkgVal = normText(pkgInput.value);

    setReactInputValue(pkgInput, pkgId);
    await sleep(PACING.afterInputMs);
    const readySubmitBtn = !submitBtn.disabled
      ? submitBtn
      : await waitUntil(() => {
          const m = findModalByHeading(PACKAGE_MODAL_TITLES);
          const b = m && m.querySelector('form button[type="submit"]');
          return (b && !b.disabled) ? b : null;
        }, 2500, 80);
    if (!readySubmitBtn) {
      return { ok: false, code: 'MODAL_FORM_DISABLED', error: 'Package ID search button stayed disabled on ado.treed.ai.' };
    }
    readySubmitBtn.click();

    // Guard against stale list reuse: wait for React to start loading or swap list signature
    const switchingPkg = prevHasList && prevPkgVal.toLowerCase() !== pkgId.toLowerCase();
    await waitUntil(() => {
      const m = findModalByHeading(PACKAGE_MODAL_TITLES);
      if (!m) return { closed: true };
      const st = readPackageModalState(m);
      if (st.loading || st.pageSig !== prevSearchSig || Boolean(st.errMsg)) return st;
      return null;
    }, switchingPkg ? PACING.searchStartWaitMs : PACING.samePkgStartWaitMs, 60);

    // 3. Paginate until target sequenceName is found
    const MAX_PAGES = 40;
    let matchedSeqName = '';
    for (let page = 0; page < MAX_PAGES; page++) {
      const state = await waitUntil(() => {
        const m = findModalByHeading(PACKAGE_MODAL_TITLES);
        if (!m) return { closed: true };
        const st = readPackageModalState(m);
        return st.ready ? st : null;
      }, 20000, 120);

      if (!state || state.closed) {
        return { ok: false, code: 'MODAL_CLOSED', error: 'Package modal closed before sequence could be selected.' };
      }

      await sleep(PACING.afterListReadyMs);
      const mLive = findModalByHeading(PACKAGE_MODAL_TITLES);
      if (!mLive) {
        return { ok: false, code: 'MODAL_CLOSED', error: 'Package modal closed while waiting for sequence list to settle.' };
      }
      const liveState = readPackageModalState(mLive);
      if (liveState.errMsg) {
        return { ok: false, code: 'PACKAGE_ERROR', error: liveState.errMsg };
      }

      for (const btn of liveState.listButtons) {
        const nameEl = btn.querySelector('span.truncate') || btn.querySelector('span');
        const nameTxt = normText(nameEl && nameEl.textContent);
        if (nameTxt.toLowerCase() === seqTarget.toLowerCase()) {
          matchedSeqName = nameTxt;
          break;
        }
      }
      if (matchedSeqName) break;

      const nextBtn = findButtonByText(mLive, ['next', '다음']);
      if (!nextBtn || nextBtn.disabled) {
        return {
          ok: false,
          code: 'SEQUENCE_NOT_FOUND',
          error: `Sequence "${seqTarget}" not found in package ${pkgId}.`,
        };
      }

      const prevSig = liveState.pageSig;
      await sleep(PACING.beforeNextClickMs);
      nextBtn.click();
      await waitUntil(() => {
        const m = findModalByHeading(PACKAGE_MODAL_TITLES);
        if (!m) return true;
        const st = readPackageModalState(m);
        return st.loading || st.pageSig !== prevSig;
      }, 1200, 60);
      await waitUntil(() => {
        const m = findModalByHeading(PACKAGE_MODAL_TITLES);
        if (!m) return false;
        const st = readPackageModalState(m);
        return st.ready && st.pageSig !== prevSig;
      }, 15000, 120);
      await sleep(PACING.afterPageChangeMs);
    }

    if (!matchedSeqName) {
      return { ok: false, code: 'SEQUENCE_NOT_FOUND', error: `Sequence "${seqTarget}" not found across package pages.` };
    }

    await sleep(PACING.beforeSeqClickMs);
    const mForClick = findModalByHeading(PACKAGE_MODAL_TITLES);
    if (!mForClick) {
      return { ok: false, code: 'MODAL_CLOSED', error: 'Package modal closed before sequence could be clicked.' };
    }
    const freshBtns = readPackageModalState(mForClick).listButtons;
    const freshTargetBtn = freshBtns.find((btn) => {
      const nameEl = btn.querySelector('span.truncate') || btn.querySelector('span');
      return normText(nameEl && nameEl.textContent).toLowerCase() === seqTarget.toLowerCase();
    });
    if (!freshTargetBtn) {
      return { ok: false, code: 'SEQUENCE_NOT_FOUND', error: `Sequence "${seqTarget}" disappeared from modal before click.` };
    }

    if (freshTargetBtn.disabled) {
      const warnEl = freshTargetBtn.querySelector('span[class*="amber"]') || freshTargetBtn.querySelectorAll('span')[1];
      const reason = normText(warnEl && warnEl.textContent) || 'Sequence is not SYNCED yet.';
      return { ok: false, code: 'SEQUENCE_BLOCKED', error: `${seqTarget}: ${reason}` };
    }

    freshTargetBtn.click();

    // 4. Handle Start Frame modal if sequence has > 1 frame
    const nextStep = await waitUntil(() => {
      const sfModal = findModalByHeading(START_FRAME_TITLES);
      if (sfModal) return { startModal: sfModal };
      if (!findModalByHeading(PACKAGE_MODAL_TITLES)) {
        return { pkgClosed: true };
      }
      if (!wasAlreadySameSeq) {
        const st = readAdoState();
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
      await sleep(180);
      startModalEl = findModalByHeading(START_FRAME_TITLES);
    }

    if (startModalEl) {
      await sleep(PACING.afterStartFrameModalMs);
      const sfModal = findModalByHeading(START_FRAME_TITLES) || startModalEl;
      const desiredFrame = Math.max(1, Number(startFrame) || 1);
      const numInput = sfModal.querySelector('input[inputmode="numeric"], input[type="text"], input');
      if (numInput && desiredFrame > 1) {
        setReactInputValue(numInput, String(desiredFrame));
        await sleep(PACING.afterStartFrameInputMs);
      }
      const confirmBtn = await waitUntil(() => {
        const m = findModalByHeading(START_FRAME_TITLES) || sfModal;
        const b = findButtonByText(m, ['open', '열기']);
        return (b && !b.disabled) ? b : null;
      }, 3000, 80);
      if (!confirmBtn) {
        return { ok: false, code: 'START_FRAME_ERROR', error: 'Invalid start frame or Open button disabled.' };
      }
      confirmBtn.click();
    }

    if (wasAlreadySameSeq) {
      await waitUntil(() => {
        const opBtn = findButtonByText(document, ['open package', '패키지 열기']);
        return opBtn && opBtn.disabled;
      }, 1200, 60);
    }

    // 5. Wait for target sequence to become active and finish loading in sub-toolbar
    const finalState = await waitUntil(() => {
      if (findModalByHeading(START_FRAME_TITLES)) return null;
      const opBtn = findButtonByText(document, ['open package', '패키지 열기']);
      if (opBtn && opBtn.disabled) return null;
      const st = readAdoState();
      return st.sequenceName && st.sequenceName.toLowerCase() === seqTarget.toLowerCase() ? st : null;
    }, 25000, 150);

    if (finalState) {
      await sleep(PACING.afterFinalLoadMs);
    }
    const reported = readAdoState();
    pushStateUpdate(reported, true);
    if (!reported.sequenceName || reported.sequenceName.toLowerCase() !== seqTarget.toLowerCase()) {
      return {
        ok: false,
        code: 'LOAD_VERIFY_TIMEOUT',
        error: `Triggered open for "${seqTarget}", but toolbar did not report the loaded sequence yet.`,
      };
    }

    const setup = await applyPostLoadWorkspaceSetup();
    return { ok: true, sequenceName: reported.sequenceName, state: reported, setup };
  }

  let lastSig = '';
  let stateTimer = null;

  function pushStateUpdate(explicitState, force = false) {
    const st = explicitState || readAdoState();
    const sig = `${st.sequenceName}|${st.frameText}|${st.hasIdentityModal ? 1 : 0}`;
    if (!force && sig === lastSig) return;
    lastSig = sig;
    try {
      chrome.runtime.sendMessage({ action: 'ado_state_update', state: st }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // Extension context may have reloaded.
    }
  }

  function scheduleStateSync() {
    if (stateTimer) return;
    stateTimer = setTimeout(() => {
      stateTimer = null;
      pushStateUpdate();
    }, 450);
  }

  const observer = new MutationObserver(() => {
    if (!document.hidden) scheduleStateSync();
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pushStateUpdate(null, true);
  });
  setInterval(() => {
    if (!document.hidden) pushStateUpdate();
  }, 5000);
  setTimeout(() => pushStateUpdate(null, true), 300);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.action) return false;
    if (msg.action === 'ado_ping') {
      const st = readAdoState();
      pushStateUpdate(st);
      sendResponse({ ok: true, state: st });
      return false;
    }
    if (msg.action === 'ado_open_sequence') {
      executeOpenSequence(msg)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({
          ok: false,
          code: 'EXEC_ERROR',
          error: (err && err.message) || 'Unexpected error executing open sequence.',
        }));
      return true;
    }
    return false;
  });
})();
