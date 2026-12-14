(() => {
  'use strict';

  if (window.__CVC_ADO_DOM__) return;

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

  async function waitUntil(fn, timeoutMs = 12000, intervalMs = 120) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const res = fn();
      if (res) return res;
      await sleep(intervalMs);
    }
    return null;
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
    const btns = (root || document).querySelectorAll('button');
    for (const btn of btns) {
      const txt = normLow(btn.textContent);
      if (patterns.some((pat) => txt === pat || txt.includes(pat)) && isVisible(btn)) {
        return btn;
      }
    }
    return null;
  }

  function findSubToolbarEl() {
    const bars = Array.from(document.querySelectorAll('div.border-b')).filter(isVisible);
    for (const bar of bars) {
      if (bar.querySelector('span.truncate') || bar.querySelector('input')) {
        return bar;
      }
    }
    return null;
  }

  function readAdoHeaderSpanText() {
    const spans = Array.from(document.querySelectorAll('div.border-b span.truncate'));
    for (const sp of spans) {
      if (!isVisible(sp)) continue;
      const cls = String(sp.className || '');
      if (!cls.includes('text-[11px]')) continue;
      const raw = normText(sp.textContent);
      const low = raw.toLowerCase();
      if (!raw || EMPTY_DATASET_TEXTS.has(low)) continue;
      if (low === 'alchera ado' || low === '3d cuboid annotation tool') continue;
      return raw;
    }
    return '';
  }

  function findFrameInput() {
    const inputs = Array.from(document.querySelectorAll('div.border-b input'));
    for (const inp of inputs) {
      if (inp.closest('#cvc-simplify-root')) continue;
      const bar = inp.closest('div.border-b');
      if (bar && !isVisible(bar)) continue;
      if (!isVisible(inp) && !inp.closest('.cvc-fnav-native-hidden')) continue;
      const nextText = normText(inp.nextElementSibling && inp.nextElementSibling.textContent);
      if (/^\/\s*\d+/.test(nextText) || /\/\s*\d+\s*프레임/.test(nextText)) {
        const m = nextText.match(/\d+/);
        if (m) {
          return {
            input: inp,
            currentFrame: parseInt(normText(inp.value || '1'), 10) || 1,
            totalFrames: parseInt(m[0], 10) || 0,
          };
        }
      }
    }
    return null;
  }

  function readAdoState() {
    let sequenceName = '';
    const fullHeader = readAdoHeaderSpanText();
    if (fullHeader) {
      sequenceName = fullHeader.split('>')[0].trim();
    }

    let frameText = '';
    const frInfo = findFrameInput();
    if (frInfo) {
      frameText = `${frInfo.currentFrame} / ${frInfo.totalFrames}`;
    }

    return {
      sequenceName,
      frameText,
      hasIdentityModal: hasBlockingIdentityModal(),
      url: window.location.href,
    };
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
    const rangeSpan = Array.from(modal.querySelectorAll('span')).find((sp) =>
      String(sp.className || '').includes('tabular-nums')
    );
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

  function isAsideCollapsed() {
    const aside = document.querySelector('aside');
    if (!aside) return false;
    if (aside.getAttribute('aria-hidden') === 'true') return true;
    return aside.getBoundingClientRect().width <= 2;
  }

  async function setAsideCollapsed(shouldCollapse) {
    const want = Boolean(shouldCollapse);
    if (isAsideCollapsed() === want) return true;
    const toggleBtn = document.querySelector('div.border-b button.ml-4')
      || document.querySelector('div.border-b button');
    if (toggleBtn && isVisible(toggleBtn)) {
      toggleBtn.click();
      await waitUntil(() => isAsideCollapsed() === want, 1500, 50);
    }
    return isAsideCollapsed() === want;
  }

  async function ensureAsideExpanded() {
    let aside = document.querySelector('aside');
    if (aside && isVisible(aside)) return aside;
    await setAsideCollapsed(false);
    await sleep(160);
    return document.querySelector('aside') || aside;
  }

  async function exitSingleCameraFocusView() {
    const btns = Array.from(document.querySelectorAll('main button')).filter((b) => {
      if (!isVisible(b)) return false;
      const cls = String(b.className || '');
      return (
        cls.includes('rounded-full')
        && cls.includes('right-1.5')
        && cls.includes('top-1.5')
        && (cls.includes('amber-400') || cls.includes('text-amber-200'))
      );
    });
    if (!btns.length) return false;
    btns[0].click();
    await sleep(180);
    return true;
  }

  function readAdoFollowSetting() {
    try {
      const raw = window.localStorage && window.localStorage.getItem('ado-settings');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const val = parsed && parsed.state && parsed.state.followSelection;
      return typeof val === 'boolean' ? val : null;
    } catch {
      return null;
    }
  }

  let jumpLockDepth = 0;
  function acquireJumpLock() {
    jumpLockDepth += 1;
    document.documentElement.dataset.cvcJumpInProgress = '1';
  }
  function releaseJumpLock() {
    jumpLockDepth = Math.max(0, jumpLockDepth - 1);
    if (jumpLockDepth === 0) {
      delete document.documentElement.dataset.cvcJumpInProgress;
    }
  }
  function isJumpLocked() {
    return jumpLockDepth > 0 || document.documentElement.dataset.cvcJumpInProgress === '1';
  }

  function setNativeSelectValue(sel, value) {
    if (!sel) return false;
    const strVal = String(value);
    const proto = Object.getPrototypeOf(sel);
    const desc = (proto && Object.getOwnPropertyDescriptor(proto, 'value'))
      || Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (desc && typeof desc.set === 'function') {
      desc.set.call(sel, strVal);
    } else {
      sel.value = strVal;
    }
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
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

  function readCameraTileLabel(tileEl) {
    if (!tileEl) return '';
    const svg = tileEl.querySelector('svg[role="img"][aria-label]');
    if (svg) {
      const lbl = normText(svg.getAttribute('aria-label')).toUpperCase();
      if (lbl) return lbl;
    }
    const chip = tileEl.querySelector('button.rounded-full');
    if (chip) {
      const lbl = normText(chip.textContent).toUpperCase();
      if (lbl) return lbl;
    }
    const img = tileEl.querySelector('img[alt]');
    if (img) {
      const lbl = normText(img.getAttribute('alt')).toUpperCase();
      if (lbl) return lbl;
    }
    const spans = tileEl.querySelectorAll('span');
    for (const sp of spans) {
      if (sp.children.length > 0) continue;
      const txt = normText(sp.textContent).toUpperCase();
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

  function isIn2DBoxMode() {
    const main = document.querySelector('main');
    if (!main) return false;
    for (const sp of main.querySelectorAll('span')) {
      if (sp.isConnected && normText(sp.textContent) === '2D BOX' && isVisible(sp)) {
        return true;
      }
    }
    return false;
  }

  window.__CVC_ADO_DOM__ = {
    PACKAGE_MODAL_TITLES,
    START_FRAME_TITLES,
    SETTINGS_TAB_LABELS,
    OBJECTS_TAB_LABELS,
    FOLLOW_SELECTION_HINTS,
    WORKER_INFO_LABELS,
    REVIEWER_ROLE_LABELS,
    WORKER_SAVE_LABELS,
    CANCEL_LABELS,
    PACING,
    sleep,
    normText,
    normLow,
    isVisible,
    setReactInputValue,
    setNativeSelectValue,
    waitUntil,
    findModalByHeading,
    hasBlockingIdentityModal,
    findButtonByText,
    findSubToolbarEl,
    readAdoHeaderSpanText,
    findFrameInput,
    readAdoState,
    readPackageModalState,
    findAsideTabButton,
    findRoiPresetButton,
    isAsideCollapsed,
    setAsideCollapsed,
    ensureAsideExpanded,
    exitSingleCameraFocusView,
    readAdoFollowSetting,
    acquireJumpLock,
    releaseJumpLock,
    isJumpLocked,
    isCrossSectionCanvas,
    isLidar3DCanvas,
    readCameraTileLabel,
    findCameraStrip,
    normalizeSavedZ,
    isIn2DBoxMode,
  };
})();
