'use strict';

const ADO_URL_MATCHES = ['https://ado.treed.ai/*'];
const CVC_URL_MATCHES = ['http://127.0.0.1:5050/*', 'http://localhost:5050/*'];
const ADO_HOME_URL = 'https://ado.treed.ai/';

const adoStateByTab = new Map(); // tabId -> { sequenceName, frameText, hasIdentityModal, updatedAt }
const openingByTab = new Map();  // tabId -> sequenceName
const openedMetaByTab = new Map(); // tabId -> { packageId, packageName, sequenceName }
const SESSION_META_KEY = 'cvc_opened_meta_by_tab';
const SESSION_CAM360_ENABLED_KEY = 'cvc_cam360_enabled';
const FRAME_FILTERS_STORAGE_KEY = 'cvc_applied_frame_filters';
const HUD_LAYOUT_STORAGE_KEY = 'cvc_simplify_hud_layout';
const EXT_VERSION = (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '1.0.43';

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

const CVC_SENDER_ORIGIN_RE = /^http:\/\/(127\.0\.0\.1|localhost):5050(?:\/|$)/;
const ADO_SENDER_ORIGIN_RE = /^https:\/\/ado\.treed\.ai(?:\/|$)/;

function getSenderUrl(sender) {
  return String((sender && ((sender.tab && sender.tab.url) || sender.url)) || '');
}

function isTrustedExtensionSender(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  return !sender.tab && getSenderUrl(sender).startsWith(chrome.runtime.getURL(''));
}

function isCvcSender(sender) {
  return Boolean(sender && sender.id === chrome.runtime.id && CVC_SENDER_ORIGIN_RE.test(getSenderUrl(sender)));
}

function isAdoSender(sender) {
  return Boolean(sender && sender.id === chrome.runtime.id && ADO_SENDER_ORIGIN_RE.test(getSenderUrl(sender)));
}

let _metaLoadPromise = null;
async function ensureOpenedMetaLoaded() {
  if (_metaLoadPromise) return _metaLoadPromise;
  _metaLoadPromise = (async () => {
    if (!chrome.storage || !chrome.storage.session) return;
    try {
      const data = await chrome.storage.session.get(SESSION_META_KEY);
      const raw = data && data[SESSION_META_KEY];
      if (!raw || typeof raw !== 'object') return;
      const openTabs = await chrome.tabs.query({ url: ADO_URL_MATCHES });
      const liveIds = new Set(openTabs.map((t) => t.id));
      let pruned = false;
      for (const [k, v] of Object.entries(raw)) {
        const tid = Number(k);
        if (!tid || !liveIds.has(tid) || !v || typeof v !== 'object') {
          pruned = true;
          continue;
        }
        if (!openedMetaByTab.has(tid)) {
          openedMetaByTab.set(tid, {
            packageId: String(v.packageId || ''),
            packageName: String(v.packageName || ''),
            sequenceName: String(v.sequenceName || ''),
          });
        }
      }
      if (pruned) persistOpenedMeta();
    } catch {
      // Ignore storage read failure.
    }
  })();
  return _metaLoadPromise;
}

function persistOpenedMeta() {
  if (!chrome.storage || !chrome.storage.session) return;
  const obj = {};
  for (const [tid, meta] of openedMetaByTab.entries()) {
    obj[String(tid)] = meta;
  }
  chrome.storage.session.set({ [SESSION_META_KEY]: obj }).catch(() => {});
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function parseVivaldiGroup(tab, stackLabels) {
  let groupId = typeof tab.groupId === 'number' ? tab.groupId : -1;
  let groupTitle = '';
  let groupColor = '';

  if (groupId >= 0 && chrome.tabGroups && typeof chrome.tabGroups.get === 'function') {
    try {
      const grp = await chrome.tabGroups.get(groupId);
      if (grp) {
        groupTitle = String(grp.title || '').trim() || `Group #${groupId}`;
        groupColor = String(grp.color || '');
      }
    } catch {
      // Vivaldi may report unsupported groupId or non-Chromium group state.
    }
  }

  // Vivaldi native Tab Stacks expose `vivExtData` with a JSON payload containing `group`
  if (!groupTitle && typeof tab.vivExtData === 'string' && tab.vivExtData) {
    try {
      const ext = JSON.parse(tab.vivExtData);
      if (ext && ext.group) {
        const key = String(ext.group);
        if (!stackLabels.has(key)) {
          stackLabels.set(key, `Stack ${stackLabels.size + 1}`);
        }
        groupTitle = stackLabels.get(key);
      }
    } catch {
      // Ignore unparseable vivExtData.
    }
  }

  return { groupId, groupTitle, groupColor };
}

function isAdoTabUrl(tab, { allowPending = true } = {}) {
  if (!tab) return false;
  const cur = String(tab.url || '');
  if (cur.startsWith(ADO_HOME_URL)) return true;
  if (allowPending) {
    const pending = String(tab.pendingUrl || '');
    if (pending.startsWith(ADO_HOME_URL) && (!cur || cur === 'about:blank')) {
      return true;
    }
  }
  return false;
}

async function focusVivaldiTab(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!isAdoTabUrl(tab, { allowPending: true })) {
    throw new Error('Target tab is not an https://ado.treed.ai/ page.');
  }
  if (typeof tab.windowId === 'number') {
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }
  await chrome.tabs.update(tabId, { active: true });
  return tab;
}

function waitForTabComplete(tabId, timeoutMs = 22000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    function cleanup() {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      if (timer) clearTimeout(timer);
    }

    function done(tab) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(tab);
    }

    function fail(err) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    }

    function onUpdated(updatedId, changeInfo, tab) {
      if (updatedId !== tabId) return;
      if ((changeInfo.status === 'complete' || (tab && tab.status === 'complete')) && tab && !tab.discarded) {
        done(tab);
      }
    }

    function onRemoved(removedId) {
      if (removedId === tabId) {
        fail(new Error('Target ado.treed.ai tab was closed.'));
      }
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    timer = setTimeout(() => {
      chrome.tabs.get(tabId)
        .then((tab) => {
          if (tab && !tab.discarded) done(tab);
          else fail(new Error('Timed out waiting for ado.treed.ai tab to finish loading.'));
        })
        .catch(() => fail(new Error('Target ado.treed.ai tab is no longer available.')));
    }, timeoutMs);

    chrome.tabs.get(tabId)
      .then((tab) => {
        if (tab && tab.status === 'complete' && !tab.discarded) {
          done(tab);
        }
      })
      .catch((err) => fail(err));
  });
}

function sendTabMessageWithTimeout(tabId, message, timeoutMs = 1000) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    try {
      chrome.tabs.sendMessage(tabId, message, (resp) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(resp || null);
      });
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    }
  });
}

async function ensureAdoContentScript(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!isAdoTabUrl(tab, { allowPending: true })) {
    throw new Error('Target tab is not an https://ado.treed.ai/ page.');
  }
  if (tab.discarded) {
    await focusVivaldiTab(tabId);
    await waitForTabComplete(tabId, 25000);
    await sleep(500);
    const liveTab = await chrome.tabs.get(tabId);
    if (!isAdoTabUrl(liveTab, { allowPending: false })) {
      throw new Error('Target tab is not an https://ado.treed.ai/ page.');
    }
  } else if (tab.status !== 'complete') {
    await waitForTabComplete(tabId, 25000);
    await sleep(500);
    const liveTab = await chrome.tabs.get(tabId);
    if (!isAdoTabUrl(liveTab, { allowPending: false })) {
      throw new Error('Target tab is not an https://ado.treed.ai/ page.');
    }
  } else if (!isAdoTabUrl(tab, { allowPending: false })) {
    throw new Error('Target tab is not an https://ado.treed.ai/ page.');
  }

  let ping = await sendTabMessageWithTimeout(tabId, { action: 'ado_ping' }, 1200);
  if (ping && ping.ok) {
    if (ping.state) adoStateByTab.set(tabId, { ...ping.state, updatedAt: Date.now() });
    return ping.state || {};
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['ado-main-hook.js'],
      world: 'MAIN',
    });
  } catch {
    // Main-world hook may already be injected at document_start.
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['ado-dom.js', 'ado-actions.js', 'ado-better.js', 'ado-simplify.js', 'ado-cam360.js', 'content-ado.js'],
  });
  await sleep(180);

  ping = await sendTabMessageWithTimeout(tabId, { action: 'ado_ping' }, 2500);
  if (ping && ping.ok) {
    if (ping.state) adoStateByTab.set(tabId, { ...ping.state, updatedAt: Date.now() });
    return ping.state || {};
  }
  throw new Error('Could not attach to ado.treed.ai tab script. Try refreshing that tab once.');
}

async function collectAdoTabs(senderWindowId, opts = {}) {
  const pingTabs = opts.pingTabs !== false;
  await ensureOpenedMetaLoaded();
  const rawTabs = await chrome.tabs.query({ url: ADO_URL_MATCHES });
  const stackLabels = new Map();

  // First pass collects Vivaldi stack IDs deterministically in window/index order
  const ordered = [...rawTabs].sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index));
  const results = await Promise.all(ordered.map(async (tab) => {
    const grp = await parseVivaldiGroup(tab, stackLabels);
    let st = adoStateByTab.get(tab.id) || null;
    let lastPingOk = false;
    if (pingTabs && !tab.discarded && tab.status === 'complete') {
      const ping = await sendTabMessageWithTimeout(tab.id, { action: 'ado_ping' }, 700);
      if (ping && ping.ok && ping.state) {
        st = { ...ping.state, updatedAt: Date.now() };
        adoStateByTab.set(tab.id, st);
        lastPingOk = true;
      }
    }
    return {
      tabId: tab.id,
      windowId: tab.windowId,
      index: tab.index,
      title: tab.title || 'ado.treed.ai',
      url: tab.url || ADO_HOME_URL,
      active: Boolean(tab.active),
      pinned: Boolean(tab.pinned),
      discarded: Boolean(tab.discarded),
      lastPingOk,
      sameWindow: typeof senderWindowId === 'number' ? tab.windowId === senderWindowId : false,
      groupId: grp.groupId,
      groupTitle: grp.groupTitle,
      groupColor: grp.groupColor,
      sequenceName: (st && st.sequenceName) || '',
      frameText: (st && st.frameText) || '',
      hasIdentityModal: Boolean(st && st.hasIdentityModal),
      openingSequence: openingByTab.get(tab.id) || '',
      packageId: (openedMetaByTab.get(tab.id) && openedMetaByTab.get(tab.id).packageId) || '',
    };
  }));

  results.sort((a, b) => {
    if (a.sameWindow !== b.sameWindow) return a.sameWindow ? -1 : 1;
    if (a.windowId !== b.windowId) return a.windowId - b.windowId;
    return a.index - b.index;
  });
  return results;
}

let broadcastTimer = null;
async function broadcastTabsStateNow() {
  try {
    const cvcTabs = await chrome.tabs.query({ url: CVC_URL_MATCHES });
    if (!cvcTabs.length) return;
    const senderWin = cvcTabs[0].windowId;
    const tabs = await collectAdoTabs(senderWin, { pingTabs: false });
    for (const ct of cvcTabs) {
      chrome.tabs.sendMessage(ct.id, { type: 'ado_tabs_state', tabs }, () => {
        void chrome.runtime.lastError;
      });
    }
  } catch {
    // Ignore errors during browser startup/shutdown.
  }
}

function scheduleBroadcastTabsState() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    broadcastTabsStateNow();
  }, 150);
}

async function handleOpenSequence(payload, senderWindowId) {
  const packageId = String((payload && payload.packageId) || '').trim();
  const sequenceName = String((payload && payload.sequenceName) || '').trim();
  const startFrame = Math.max(1, Number((payload && payload.startFrame) || 1) || 1);
  const createNewTab = Boolean(payload && payload.createNewTab);
  const forceReload = Boolean(payload && payload.forceReload);
  const targetTabId = payload && payload.targetTabId != null ? Number(payload.targetTabId) : null;

  if (!packageId || !sequenceName) {
    return { ok: false, error: 'Missing packageId or sequenceName.' };
  }

  let tabId = null;
  if (createNewTab || !targetTabId) {
    const created = await chrome.tabs.create({
      url: ADO_HOME_URL,
      windowId: typeof senderWindowId === 'number' ? senderWindowId : undefined,
      active: true,
    });
    tabId = created.id;
    await focusVivaldiTab(tabId);
    await waitForTabComplete(tabId, 25000);
    await sleep(500);
  } else {
    tabId = targetTabId;
    await focusVivaldiTab(tabId);
    await sleep(250);
  }

  const curState = await ensureAdoContentScript(tabId);
  if (!forceReload && curState && curState.sequenceName && curState.sequenceName.toLowerCase() === sequenceName.toLowerCase()) {
    await broadcastTabsStateNow();
    return { ok: true, tabId, alreadyOpen: true, sequenceName: curState.sequenceName, state: curState };
  }

  openingByTab.set(tabId, sequenceName);
  scheduleBroadcastTabsState();

  try {
    const resp = await sendTabMessageWithTimeout(
      tabId,
      { action: 'ado_open_sequence', packageId, sequenceName, startFrame, forceReload },
      75000
    );
    if (!resp) {
      return { ok: false, error: 'Timed out waiting for ado.treed.ai tab to open sequence.' };
    }
    if (resp.state) {
      adoStateByTab.set(tabId, { ...resp.state, updatedAt: Date.now() });
    }
    if (resp.ok) {
      await ensureOpenedMetaLoaded();
      openedMetaByTab.set(tabId, {
        packageId,
        packageName: String((payload && payload.packageName) || ''),
        sequenceName: resp.sequenceName || sequenceName,
      });
      persistOpenedMeta();
    }
    return { ...resp, tabId };
  } finally {
    openingByTab.delete(tabId);
    scheduleBroadcastTabsState();
  }
}

async function handleJumpToObject(payload, senderWindowId) {
  const packageId = String((payload && payload.packageId) || '').trim();
  const packageName = String((payload && payload.packageName) || '').trim();
  const sequenceName = String((payload && payload.sequenceName) || '').trim();
  const frame = Math.max(1, Number((payload && payload.frame) || 1) || 1);
  const trackingId = String((payload && payload.trackingId) != null ? payload.trackingId : '').trim();
  const focusObject = !payload || payload.focusObject !== false;

  if (!sequenceName) {
    return { ok: false, error: 'Missing sequenceName.' };
  }

  const tabs = await collectAdoTabs(senderWindowId);
  const seqLow = sequenceName.toLowerCase();
  const pkgLow = packageId.toLowerCase();

  // Priority 1: exact sequence + packageId match (first tab wins)
  let matchedTab = tabs.find(
    (t) =>
      t.sequenceName
      && t.sequenceName.toLowerCase() === seqLow
      && pkgLow
      && t.packageId
      && t.packageId.toLowerCase() === pkgLow
  );

  // Priority 2: manually opened tab with matching sequenceName & unknown packageId
  if (!matchedTab) {
    matchedTab = tabs.find(
      (t) =>
        t.sequenceName
        && t.sequenceName.toLowerCase() === seqLow
        && (!t.packageId || !pkgLow)
    );
  }

  if (matchedTab) {
    await focusVivaldiTab(matchedTab.tabId);
    await sleep(80);
    if (!matchedTab.lastPingOk || matchedTab.discarded) {
      await ensureAdoContentScript(matchedTab.tabId);
    }
    const resp = await sendTabMessageWithTimeout(
      matchedTab.tabId,
      { action: 'ado_jump_to_object', frame, trackingId, focusObject },
      30000
    );
    if (!resp) {
      return { ok: false, error: 'Timed out jumping to frame on ado.treed.ai tab.' };
    }
    if (resp.state) {
      adoStateByTab.set(matchedTab.tabId, { ...resp.state, updatedAt: Date.now() });
    }
    scheduleBroadcastTabsState();
    return { ...resp, tabId: matchedTab.tabId, reusedTab: true };
  }

  if (!packageId) {
    return {
      ok: false,
      code: 'NO_PACKAGE_ID',
      error: `No open ado.treed.ai tab matches "${sequenceName}" and no Package ID is available to open a new tab.`,
    };
  }

  const openRes = await handleOpenSequence(
    { packageId, packageName, sequenceName, startFrame: frame, createNewTab: true, forceReload: false },
    senderWindowId
  );
  if (!openRes || !openRes.ok) {
    return openRes || { ok: false, error: 'Failed to open sequence in a new ado.treed.ai tab.' };
  }

  const jumpRes = await sendTabMessageWithTimeout(
    openRes.tabId,
    { action: 'ado_jump_to_object', frame, trackingId, focusObject },
    30000
  );
  if (!jumpRes) {
    return { ok: false, tabId: openRes.tabId, error: 'Opened sequence, but timed out selecting object on ado.treed.ai.' };
  }
  if (jumpRes.state) {
    adoStateByTab.set(openRes.tabId, { ...jumpRes.state, updatedAt: Date.now() });
  }
  scheduleBroadcastTabsState();
  return { ...jumpRes, tabId: openRes.tabId, reusedTab: false, openedNewTab: true };
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureOpenedMetaLoaded();
  const hadState = adoStateByTab.delete(tabId);
  const hadOpening = openingByTab.delete(tabId);
  const hadMeta = openedMetaByTab.delete(tabId);
  if (hadMeta) persistOpenedMeta();
  if (hadState || hadOpening || hadMeta) {
    scheduleBroadcastTabsState();
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.url && !String(changeInfo.url).startsWith(ADO_HOME_URL)) {
    await ensureOpenedMetaLoaded();
    const hadState = adoStateByTab.delete(tabId);
    const hadOpening = openingByTab.delete(tabId);
    const hadMeta = openedMetaByTab.delete(tabId);
    if (hadMeta) persistOpenedMeta();
    if (hadState || hadOpening || hadMeta) {
      scheduleBroadcastTabsState();
    }
    return;
  }
  if (tab && String(tab.url || '').startsWith(ADO_HOME_URL) && (changeInfo.status === 'complete' || changeInfo.discarded === false)) {
    scheduleBroadcastTabsState();
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.action || !sender || sender.id !== chrome.runtime.id) return false;
  const senderTabId = sender.tab ? sender.tab.id : null;
  const senderWinId = sender.tab ? sender.tab.windowId : undefined;

  if (msg.action === 'ado_state_update' && senderTabId != null) {
    if (!isAdoSender(sender)) return false;
    const st = msg.state || {};
    adoStateByTab.set(senderTabId, { ...st, updatedAt: Date.now() });
    ensureOpenedMetaLoaded().then(() => {
      const prevMeta = openedMetaByTab.get(senderTabId);
      if (prevMeta && st.sequenceName && prevMeta.sequenceName && st.sequenceName.toLowerCase() !== prevMeta.sequenceName.toLowerCase()) {
        openedMetaByTab.delete(senderTabId);
        persistOpenedMeta();
      }
    });
    if (st.sequenceName && openingByTab.get(senderTabId) === st.sequenceName) {
      openingByTab.delete(senderTabId);
    }
    scheduleBroadcastTabsState();
    sendResponse({ ok: true });
    return false;
  }

  if (msg.action === 'list_ado_tabs') {
    if (!isCvcSender(sender) && !isTrustedExtensionSender(sender)) return false;
    collectAdoTabs(senderWinId)
      .then((tabs) => sendResponse({ ok: true, version: EXT_VERSION, tabs }))
      .catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'Failed to list Vivaldi tabs.' }));
    return true;
  }

  if (msg.action === 'focus_ado_tab') {
    if (!isCvcSender(sender) && !isTrustedExtensionSender(sender)) return false;
    const tabId = Number(msg.payload && msg.payload.tabId);
    if (!tabId) {
      sendResponse({ ok: false, error: 'Missing tabId.' });
      return false;
    }
    focusVivaldiTab(tabId)
      .then(() => sendResponse({ ok: true, tabId }))
      .catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'Failed to focus tab.' }));
    return true;
  }

  if (msg.action === 'open_sequence') {
    if (!isCvcSender(sender)) return false;
    handleOpenSequence(msg.payload || {}, senderWinId)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'Failed to open sequence on ado.treed.ai.' }));
    return true;
  }

  if (msg.action === 'jump_to_object') {
    if (!isCvcSender(sender)) return false;
    handleJumpToObject(msg.payload || {}, senderWinId)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'Failed to jump to object on ado.treed.ai.' }));
    return true;
  }

  if (msg.action === 'sync_frame_filters') {
    if (!isCvcSender(sender)) return false;
    (async () => {
      const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
      const incoming = payload.filters && typeof payload.filters === 'object' ? payload.filters : {};
      const syncedSeqs = Array.isArray(payload.syncedSequences) ? payload.syncedSequences : [];
      const activeSeqs = new Set(
        (Array.isArray(payload.activeSequences) ? payload.activeSequences : [])
          .map((s) => String(s || '').trim().toLowerCase())
          .filter(Boolean)
      );
      const curData = await chrome.storage.local.get(FRAME_FILTERS_STORAGE_KEY).catch(() => ({}));
      const nextFilters = (curData && curData[FRAME_FILTERS_STORAGE_KEY] && typeof curData[FRAME_FILTERS_STORAGE_KEY] === 'object')
        ? { ...curData[FRAME_FILTERS_STORAGE_KEY] }
        : {};

      for (const s of syncedSeqs) {
        const low = String(s || '').trim().toLowerCase();
        if (low && !Object.prototype.hasOwnProperty.call(incoming, low)) {
          delete nextFilters[low];
        }
      }
      for (const [k, val] of Object.entries(incoming)) {
        const low = String(k || '').trim().toLowerCase();
        if (!low || !val || typeof val !== 'object') continue;
        const prev = nextFilters[low];
        const nextApplied = String(val.appliedText || '');
        const nextTotal = Number(val.totalFrames) || 0;
        const nextChecks = Array.isArray(val.checkNums) ? val.checkNums : [];
        const nextExcl = Array.isArray(val.excludedNums) ? val.excludedNums : [];
        const nextEmpty = Array.isArray(val.emptyFrames) ? val.emptyFrames : [];
        const changed = !prev
          || String(prev.appliedText || '') !== nextApplied
          || Number(prev.totalFrames || 0) !== nextTotal
          || JSON.stringify(prev.excludedNums || []) !== JSON.stringify(nextExcl)
          || JSON.stringify(prev.emptyFrames || []) !== JSON.stringify(nextEmpty);
        const tsCandidate = Number(val.updatedAt) || 0;
        const prevTs = prev ? (Number(prev.updatedAt) || 0) : 0;
        const nextUpdatedAt = activeSeqs.has(low)
          ? Math.max(prevTs, tsCandidate || Date.now())
          : (changed ? (tsCandidate || Date.now()) : (prevTs || tsCandidate));
        nextFilters[low] = {
          sequenceName: String(val.sequenceName || k),
          appliedText: nextApplied,
          totalFrames: nextTotal,
          checkNums: nextChecks,
          excludedNums: nextExcl,
          emptyFrames: nextEmpty,
          updatedAt: nextUpdatedAt,
        };
      }

      const filterEntries = Object.entries(nextFilters);
      if (filterEntries.length > 500) {
        filterEntries.sort((a, b) => {
          const aAct = activeSeqs.has(a[0]) ? 1 : 0;
          const bAct = activeSeqs.has(b[0]) ? 1 : 0;
          if (aAct !== bAct) return bAct - aAct;
          return (Number(b[1] && b[1].updatedAt) || 0) - (Number(a[1] && a[1].updatedAt) || 0);
        });
        const keep = new Set(filterEntries.slice(0, 500).map(([k]) => k));
        for (const k of Object.keys(nextFilters)) {
          if (!keep.has(k)) delete nextFilters[k];
        }
      }

      await chrome.storage.local.set({ [FRAME_FILTERS_STORAGE_KEY]: nextFilters });
      const adoTabs = await chrome.tabs.query({ url: ADO_URL_MATCHES });
      for (const tab of adoTabs) {
        chrome.tabs.sendMessage(tab.id, { action: 'frame_filters_updated', filters: nextFilters }, () => {
          void chrome.runtime.lastError;
        });
      }
      sendResponse({ ok: true, count: Object.keys(nextFilters).length });
    })().catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'Failed to sync frame filters.' }));
    return true;
  }

  if (msg.action === 'save_hud_layout') {
    if (!isAdoSender(sender) && !isTrustedExtensionSender(sender)) return false;
    (async () => {
      const layout = normalizeHudLayout(Object.assign({}, msg.layout || {}, {
        updatedAt: Math.max(Date.now(), Number((msg.layout && msg.layout.updatedAt) || 0)),
      }));
      await chrome.storage.local.set({ [HUD_LAYOUT_STORAGE_KEY]: layout });
      const adoTabs = await chrome.tabs.query({ url: ADO_URL_MATCHES });
      for (const tab of adoTabs) {
        chrome.tabs.sendMessage(tab.id, { action: 'hud_layout_updated', layout }, () => {
          void chrome.runtime.lastError;
        });
      }
      const cvcTabs = await chrome.tabs.query({ url: CVC_URL_MATCHES });
      for (const tab of cvcTabs) {
        chrome.tabs.sendMessage(tab.id, { type: 'hud_layout_changed', layout }, () => {
          void chrome.runtime.lastError;
        });
      }
      sendResponse({ ok: true, layout });
    })().catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'Failed to save HUD layout.' }));
    return true;
  }

  if (msg.action === 'sync_hud_layout') {
    if (!isCvcSender(sender)) return false;
    (async () => {
      const incomingRaw = msg.payload && msg.payload.layout;
      const incoming = normalizeHudLayout(incomingRaw);
      const curData = await chrome.storage.local.get(HUD_LAYOUT_STORAGE_KEY).catch(() => ({}));
      const stored = normalizeHudLayout(curData && curData[HUD_LAYOUT_STORAGE_KEY]);
      if (incoming.updatedAt >= stored.updatedAt && incoming.updatedAt > 0) {
        await chrome.storage.local.set({ [HUD_LAYOUT_STORAGE_KEY]: incoming });
        const adoTabs = await chrome.tabs.query({ url: ADO_URL_MATCHES });
        for (const tab of adoTabs) {
          chrome.tabs.sendMessage(tab.id, { action: 'hud_layout_updated', layout: incoming }, () => {
            void chrome.runtime.lastError;
          });
        }
        sendResponse({ ok: true, layout: incoming, pushToServer: false });
      } else if (stored.updatedAt > incoming.updatedAt) {
        sendResponse({ ok: true, layout: stored, pushToServer: true });
      } else {
        sendResponse({ ok: true, layout: stored, pushToServer: false });
      }
    })().catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'Failed to sync HUD layout.' }));
    return true;
  }

  if (msg.action === 'get_cam360_enabled') {
    if (!isAdoSender(sender) && !isTrustedExtensionSender(sender)) return false;
    if (!chrome.storage || !chrome.storage.session) {
      sendResponse({ ok: true, enabled: false });
      return false;
    }
    chrome.storage.session.get(SESSION_CAM360_ENABLED_KEY)
      .then((data) => sendResponse({ ok: true, enabled: Boolean(data && data[SESSION_CAM360_ENABLED_KEY]) }))
      .catch(() => sendResponse({ ok: true, enabled: false }));
    return true;
  }

  if (msg.action === 'set_cam360_enabled') {
    if (!isAdoSender(sender) && !isTrustedExtensionSender(sender)) return false;
    const enabled = Boolean(msg.enabled);
    if (!chrome.storage || !chrome.storage.session) {
      sendResponse({ ok: true, enabled: false });
      return false;
    }
    chrome.storage.session.set({ [SESSION_CAM360_ENABLED_KEY]: enabled })
      .then(() => sendResponse({ ok: true, enabled }))
      .catch(() => sendResponse({ ok: false, error: 'Failed to update session 360 state.' }));
    return true;
  }

  if (msg.action === 'ensure_main_hook' && senderTabId != null) {
    if (!isAdoSender(sender)) return false;
    chrome.scripting.executeScript({
      target: { tabId: senderTabId },
      files: ['ado-main-hook.js'],
      world: 'MAIN',
    })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'Failed to inject MAIN hook.' }));
    return true;
  }

  return false;
});
