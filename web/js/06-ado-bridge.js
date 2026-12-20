'use strict';

// -------------------------------------------------------------------
// Vivaldi ADO Bridge Extension Intermediary
// -------------------------------------------------------------------
function getAdoTabsForSequence(seqName) {
  if (!seqName || !Array.isArray(adoTabsState) || !adoTabsState.length) return [];
  var low = String(seqName).trim().toLowerCase();
  return adoTabsState.filter(function (t) {
    return t && t.sequenceName && String(t.sequenceName).trim().toLowerCase() === low;
  });
}

function updateAdoBridgeUi() {
  var btn = $('adoBridgeStatusBtn');
  if (!btn) return;
  var lbl = btn.querySelector('.ado-bridge-lbl');
  if (adoBridgeConnected) {
    btn.classList.add('is-connected');
    btn.classList.remove('is-disconnected');
    var cnt = Array.isArray(adoTabsState) ? adoTabsState.length : 0;
    if (lbl) lbl.textContent = 'ADO Bridge: Connected' + (cnt > 0 ? (' (' + cnt + ' tab' + (cnt > 1 ? 's' : '') + ')') : '');
    btn.title = 'Vivaldi ADO Bridge v' + (adoBridgeVersion || '1.0.0') + ' connected — click to view open ado.treed.ai tabs';
  } else {
    btn.classList.remove('is-connected');
    btn.classList.add('is-disconnected');
    if (lbl) lbl.textContent = 'ADO Bridge: Not Connected';
    btn.title = 'Vivaldi ADO Extension not detected — click for 1-time install guide';
  }
}

function sendAdoBridgeRequest(action, payload, timeoutMs) {
  return new Promise(function (resolve, reject) {
    var reqId = 'ado_req_' + (++_adoReqCounter) + '_' + Date.now();
    var timer = setTimeout(function () {
      if (_adoPendingReqs[reqId]) {
        delete _adoPendingReqs[reqId];
        reject(new Error('Vivaldi ADO Extension did not respond in time.'));
      }
    }, timeoutMs || 45000);

    _adoPendingReqs[reqId] = { resolve: resolve, reject: reject, timer: timer };
    window.postMessage({
      source: 'cvc-web',
      requestId: reqId,
      action: action,
      payload: payload || {},
    }, window.location.origin);
  });
}

function buildAppliedFrameFiltersPayload() {
  var filters = {};
  var syncedSequences = [];
  var activeSequences = [];
  var seen = Object.create(null);
  var activeSeen = Object.create(null);
  var stateByLow = Object.create(null);

  if (typeof modernStateBySeq === 'object' && modernStateBySeq) {
    Object.keys(modernStateBySeq).forEach(function (k) {
      var lowK = String(k || '').trim().toLowerCase();
      if (lowK) stateByLow[lowK] = modernStateBySeq[k];
    });
  }

  function addSeqKey(seqName, isActive) {
    var k = String(seqName || '').trim();
    if (!k || k === '__default__') return;
    var low = k.toLowerCase();
    if (isActive && !activeSeen[low]) {
      activeSeen[low] = true;
      activeSequences.push(low);
    }
    if (seen[low]) return;
    seen[low] = k;
    syncedSequences.push(low);
  }

  if (typeof selectedSequence === 'string' && selectedSequence) addSeqKey(selectedSequence, true);
  if (Array.isArray(sequenceList)) {
    for (var i = 0; i < sequenceList.length; i++) {
      if (sequenceList[i] && sequenceList[i].sequence_name) addSeqKey(sequenceList[i].sequence_name, true);
    }
  }
  if (typeof modernStateBySeq === 'object' && modernStateBySeq) {
    Object.keys(modernStateBySeq).forEach(function (k) { addSeqKey(k, false); });
  }

  var emptyByLow = Object.create(null);
  if (typeof lastData === 'object' && lastData && lastData.cuboid && Array.isArray(lastData.cuboid.rows)) {
    for (var ri = 0; ri < lastData.cuboid.rows.length; ri++) {
      var row = lastData.cuboid.rows[ri];
      if (!row || String(row.error_type || '').trim().toLowerCase() !== 'empty_json') continue;
      var rSeq = String(row.sequence || '').trim();
      var rFrame = parseInt(row.set_num, 10);
      if (!rSeq || !isFinite(rFrame) || rFrame <= 0) continue;
      var rLow = rSeq.toLowerCase();
      if (!emptyByLow[rLow]) emptyByLow[rLow] = Object.create(null);
      emptyByLow[rLow][rFrame] = true;
      addSeqKey(rSeq, false);
    }
  }

  var nowTs = Date.now();
  Object.keys(seen).forEach(function (low) {
    var origName = seen[low];
    var entry = (typeof modernStateBySeq === 'object' && modernStateBySeq && modernStateBySeq[origName]) || stateByLow[low] || null;
    var gf = entry && entry.globalFilter;
    var appliedText = gf && typeof gf.appliedText === 'string' ? gf.appliedText.trim() : '';
    var emptyMap = emptyByLow[low];
    var emptyFrames = emptyMap
      ? Object.keys(emptyMap).map(function (n) { return parseInt(n, 10); }).filter(function (n) { return isFinite(n) && n > 0; }).sort(function (a, b) { return a - b; })
      : [];
    if (!appliedText && emptyFrames.length === 0) return;

    var totalFrames = 0;
    var checkNums = [];
    var excludedNums = [];
    if (appliedText) {
      var info = typeof computeCheckFramesForExpr === 'function'
        ? computeCheckFramesForExpr(origName, appliedText)
        : { totalFrames: 0, checkNums: [] };
      totalFrames = Number(info.totalFrames) || 0;
      checkNums = Array.isArray(info.checkNums) ? info.checkNums : [];
      var checkSet = Object.create(null);
      for (var c = 0; c < checkNums.length; c++) {
        checkSet[checkNums[c]] = true;
      }
      if (totalFrames > 0) {
        for (var f = 1; f <= totalFrames; f++) {
          if (!checkSet[f]) excludedNums.push(f);
        }
      }
    }
    var storedTs = (gf && typeof gf.updatedAt === 'number' && !isNaN(gf.updatedAt)) ? gf.updatedAt : 0;
    filters[low] = {
      sequenceName: origName,
      appliedText: appliedText,
      totalFrames: totalFrames,
      checkNums: checkNums,
      excludedNums: excludedNums,
      emptyFrames: emptyFrames,
      updatedAt: activeSeen[low] ? Math.max(nowTs, storedTs) : storedTs,
    };
  });

  return { filters: filters, syncedSequences: syncedSequences, activeSequences: activeSequences };
}

function syncFrameFiltersToAdoBridge() {
  if (!adoBridgeConnected && !document.documentElement.dataset.cvcAdoBridge) {
    return Promise.resolve(null);
  }
  return sendAdoBridgeRequest('sync_frame_filters', buildAppliedFrameFiltersPayload(), 4000)
    .catch(function () { return null; });
}

function postHudLayoutToServer(layout) {
  if (!layout || typeof layout !== 'object') return Promise.resolve(null);
  return fetch('/api/hud_layout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(layout),
  }).catch(function () { return null; });
}

function syncHudLayoutWithProject() {
  if (!adoBridgeConnected && !document.documentElement.dataset.cvcAdoBridge) {
    return Promise.resolve(null);
  }
  return fetch('/api/hud_layout')
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      var serverLayout = (data && data.ok && data.layout) ? data.layout : null;
      return sendAdoBridgeRequest('sync_hud_layout', { layout: serverLayout }, 4000);
    })
    .then(function (res) {
      if (res && res.ok && res.pushToServer && res.layout) {
        return postHudLayoutToServer(res.layout);
      }
      return res;
    })
    .catch(function () { return null; });
}

function refreshAdoTabsState() {
  return sendAdoBridgeRequest('list_ado_tabs', {}, 5000)
    .then(function (res) {
      if (res && res.ok) {
        adoBridgeConnected = true;
        if (res.version) adoBridgeVersion = res.version;
        adoTabsState = Array.isArray(res.tabs) ? res.tabs : [];
        updateAdoBridgeUi();
        syncFrameFiltersToAdoBridge();
        syncHudLayoutWithProject();
        if (lastData) renderMetaPanel();
      }
      return res;
    })
    .catch(function () {
      return null;
    });
}

function resolvePackageIdForSequence(seqName, pkgIdHint, pkgNameHint) {
  if (pkgIdHint && isUuid(pkgIdHint)) {
    return String(pkgIdHint).trim().toLowerCase();
  }
  var seqMeta = sequenceList.filter(function (s) { return s && s.sequence_name === seqName; })[0];
  if (seqMeta && seqMeta.package_id && isUuid(seqMeta.package_id)) {
    return String(seqMeta.package_id).trim().toLowerCase();
  }
  var raw = findRawFileForSequence(seqName);
  if (raw && raw.data) {
    var pl = (raw.data.payload && typeof raw.data.payload === 'object') ? raw.data.payload : raw.data;
    if (pl && pl.packageId && isUuid(pl.packageId)) {
      return String(pl.packageId).trim().toLowerCase();
    }
  }
  var nameCandidate = pkgNameHint || (seqMeta && seqMeta.package_name) || '';
  if (nameCandidate) {
    var matched = findTaskMatch(nameCandidate);
    if (matched && matched.package_id && isUuid(matched.package_id)) {
      return matched.package_id.toLowerCase();
    }
  }
  if (selectedTaskObj && selectedTaskObj.package_id && isUuid(selectedTaskObj.package_id)) {
    return selectedTaskObj.package_id.toLowerCase();
  }
  return '';
}

function showAdoInstallHelpModal() {
  openConfirmModal({
    title: 'Connect Vivaldi ADO Bridge Extension',
    descHtml: 'To open sequences automatically on <strong>https://ado.treed.ai/</strong> and track open tabs inside Vivaldi, load the unpacked extension included in this project:',
    listHtml:
      '<div><strong>1.</strong> Open a new tab in Vivaldi and go to <code>vivaldi://extensions</code></div>' +
      '<div><strong>2.</strong> Turn on <strong>Developer mode</strong> (top-right toggle)</div>' +
      '<div><strong>3.</strong> Click <strong>Load unpacked</strong> and select the <code>extension</code> folder inside your <code>cuboid-valid-check-plus</code> directory</div>' +
      '<div><strong>4.</strong> Refresh (<code>F5</code>) this page — the header badge will turn green (<strong>ADO Bridge: Connected</strong>).</div>',
    warnHtml: 'Runs 100% locally in your existing Vivaldi session (supports Vivaldi Tab Stacks, Workspaces, and multiple windows).',
    confirmText: 'Retry Connection',
    confirmClass: 'primary',
    onConfirm: function () {
      refreshAdoTabsState().then(function (res) {
        if (!res || !res.ok) {
          showModernError('Extension still not detected on this page. Ensure the extension is loaded in vivaldi://extensions, then press F5.');
        }
      });
    },
  });
}

function showAdoTabPickerModal(opts) {
  var tabs = Array.isArray(opts.tabs) ? opts.tabs : [];
  var seqTargetLow = String(opts.sequenceName || '').trim().toLowerCase();

  openCustomModal(function (backdrop, close) {
    var listHtml = tabs.map(function (t) {
      var curSeq = String(t.sequenceName || '').trim();
      var isSameSeq = curSeq && curSeq.toLowerCase() === seqTargetLow;
      var badges = [];
      badges.push('<span class="ado-tab-badge ' + (t.sameWindow ? 'is-win' : 'is-other-win') + '">' + (t.sameWindow ? 'This window' : 'Other window') + '</span>');
      if (t.groupTitle) {
        badges.push('<span class="ado-tab-badge is-group">' + esc(t.groupTitle) + '</span>');
      }
      if (t.discarded) {
        badges.push('<span class="ado-tab-badge is-hibernated">Hibernated</span>');
      }
      if (t.hasIdentityModal) {
        badges.push('<span class="ado-tab-badge is-warn">Needs Identity</span>');
      }
      if (isSameSeq) {
        badges.push('<span class="ado-tab-badge is-same">Already Open</span>');
      }
      var mainTitle = curSeq ? esc(curSeq) : ('<span class="ado-tab-empty">(Empty / No sequence loaded)</span>');
      var subLine = t.frameText
        ? ('Frame ' + esc(t.frameText))
        : esc(t.title || 'ado.treed.ai');
      return (
        '<button type="button" class="ado-tab-item' + (isSameSeq ? ' is-same-seq' : '') + '" data-pick-tab-id="' + esc(t.tabId) + '">' +
          '<div class="ado-tab-item-top">' +
            '<span class="ado-tab-seq">' + mainTitle + '</span>' +
            '<span class="ado-tab-meta-badges">' + badges.join('') + '</span>' +
          '</div>' +
          '<div class="ado-tab-item-sub">' + subLine + (t.openingSequence ? (' · Opening ' + esc(t.openingSequence) + '…') : '') + '</div>' +
        '</button>'
      );
    }).join('');

    backdrop.innerHTML =
      '<div class="modal-card ado-picker-card">' +
        '<h3 class="modal-title"><span>Open Sequence in Vivaldi ADO</span></h3>' +
        '<p class="modal-desc">Choose an existing <strong>ado.treed.ai</strong> tab to load/focus <code>' + esc(opts.sequenceName) + '</code>' +
          (opts.packageName ? (' (<code>' + esc(opts.packageName) + '</code>)') : '') +
          ', or open a new tab:</p>' +
        '<div class="ado-tab-picker-list">' + listHtml + '</div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="secondary ado-picker-cancel">Cancel</button>' +
          '<button type="button" class="primary ado-picker-new">+ Open in New Tab</button>' +
        '</div>' +
      '</div>';

    backdrop.querySelector('.ado-picker-cancel').addEventListener('click', close);
    backdrop.querySelector('.ado-picker-new').addEventListener('click', function () {
      close();
      executeOpenSequenceInAdo({
        packageId: opts.packageId,
        sequenceName: opts.sequenceName,
        createNewTab: true,
        forceReload: true,
      });
    });

    var tabBtns = backdrop.querySelectorAll('[data-pick-tab-id]');
    for (var i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', function () {
        var tid = Number(this.getAttribute('data-pick-tab-id'));
        var pickedTab = tabs.filter(function (t) { return t && Number(t.tabId) === tid; })[0] || null;
        var curSeq = pickedTab && pickedTab.sequenceName ? String(pickedTab.sequenceName).trim() : '';
        var isSameSeq = Boolean(curSeq && seqTargetLow && curSeq.toLowerCase() === seqTargetLow);
        close();

        var curTabSummary = curSeq
          ? ('Currently loaded: <strong>' + esc(curSeq) + '</strong>' + (pickedTab && pickedTab.frameText ? (' · Frame ' + esc(pickedTab.frameText)) : ''))
          : ('Currently loaded: <strong>(Empty / No sequence loaded)</strong>' + (pickedTab && pickedTab.discarded ? ' · Hibernated' : ''));
        var locParts = [];
        if (pickedTab) {
          locParts.push(pickedTab.sameWindow ? 'This window' : 'Other window');
          if (pickedTab.groupTitle) locParts.push('Tab Stack: ' + pickedTab.groupTitle);
        }
        var listDetailsHtml =
          '<div>• Target Tab: ' + curTabSummary + (locParts.length ? (' <em>(' + esc(locParts.join(' · ')) + ')</em>') : '') + '</div>' +
          '<div>• Sequence: <strong>' + esc(opts.sequenceName) + '</strong>' + (opts.packageName ? (' (' + esc(opts.packageName) + ')') : '') + '</div>';

        if (isSameSeq) {
          openCustomModal(function (warnBackdrop, closeWarn) {
            var warnDetailsHtml =
              '<strong>Save Reminder Before Reloading Sequence:</strong>' +
              '<ul>' +
                '<li>Choosing <strong>Reload Sequence</strong> will reopen <strong>' + esc(opts.sequenceName) + '</strong> from frame 1 (replacing the current session) and auto-apply ROI/layout settings.</li>' +
                '<li>Make sure you have clicked <strong>Save</strong> on <strong>https://ado.treed.ai/</strong> in that tab first if you want to keep unsaved edits.</li>' +
                '<li>Choosing <strong>Focus Only</strong> simply switches to that tab without reloading.</li>' +
              '</ul>';

            warnBackdrop.innerHTML =
              '<div class="modal-card">' +
                '<h3 class="modal-title">' +
                  '<span class="modal-warn-icon" aria-hidden="true">' + UI_SVG_WARN + '</span>' +
                  '<span>Sequence Already Open in This Tab</span>' +
                '</h3>' +
                '<p class="modal-desc">This Vivaldi <strong>ado.treed.ai</strong> tab already has <code>' + esc(opts.sequenceName) + '</code> open. Choose whether to <strong>Focus Only</strong> or <strong>Reload Sequence</strong>:</p>' +
                '<div class="modal-id-list">' + listDetailsHtml + '</div>' +
                '<div class="modal-warn-box">' + warnDetailsHtml + '</div>' +
                '<div class="modal-actions">' +
                  '<button type="button" class="secondary ado-warn-cancel">Cancel</button>' +
                  '<button type="button" class="secondary ado-warn-focus">Focus Only</button>' +
                  '<button type="button" class="primary ado-warn-reload">Reload Sequence</button>' +
                '</div>' +
              '</div>';

            warnBackdrop.querySelector('.ado-warn-cancel').addEventListener('click', closeWarn);
            warnBackdrop.querySelector('.ado-warn-focus').addEventListener('click', function () {
              closeWarn();
              sendAdoBridgeRequest('focus_ado_tab', { tabId: tid }, 5000).catch(function () {});
            });
            warnBackdrop.querySelector('.ado-warn-reload').addEventListener('click', function () {
              closeWarn();
              executeOpenSequenceInAdo({
                packageId: opts.packageId,
                sequenceName: opts.sequenceName,
                targetTabId: tid,
                createNewTab: false,
                forceReload: true,
              });
            });
          });
          return;
        }

        var warnDetailsHtml =
          '<strong>Save Reminder Before Overwriting Tab:</strong>' +
          '<ul>' +
            '<li>Please make sure you have clicked <strong>Save</strong> on <strong>https://ado.treed.ai/</strong> in that tab before continuing, otherwise unsaved annotation edits in that tab may be lost.</li>' +
            '<li>Tip: To keep that existing tab untouched, click <strong>Cancel</strong> and choose <strong>+ Open in New Tab</strong> instead.</li>' +
          '</ul>';

        showActionWarningModal({
          title: '⚠️ Load Into Existing ADO Tab?',
          descHtml: 'Loading <code>' + esc(opts.sequenceName) + '</code> into this existing <strong>ado.treed.ai</strong> tab will replace what is currently open inside that tab.',
          listHtml: listDetailsHtml,
          warnHtml: warnDetailsHtml,
          confirmText: 'Yes, Load Into This Tab',
          confirmClass: 'primary',
          onConfirm: function () {
            executeOpenSequenceInAdo({
              packageId: opts.packageId,
              sequenceName: opts.sequenceName,
              targetTabId: tid,
              createNewTab: false,
              forceReload: true,
            });
          },
        });
      });
    }
  });
}

function showAdoOpenTabsModal() {
  refreshAdoTabsState().then(function (res) {
    if (!res || !res.ok) {
      showAdoInstallHelpModal();
      return;
    }
    var tabs = Array.isArray(res.tabs) ? res.tabs : [];
    openCustomModal(function (backdrop, close) {
      var listHtml = !tabs.length
        ? '<div class="ado-tab-none">No <code>https://ado.treed.ai/</code> tabs are currently open in Vivaldi. Click <strong>Open</strong> on any sequence row to create one.</div>'
        : tabs.map(function (t) {
            var badges = [];
            badges.push('<span class="ado-tab-badge ' + (t.sameWindow ? 'is-win' : 'is-other-win') + '">' + (t.sameWindow ? 'This window' : 'Other window') + '</span>');
            if (t.groupTitle) badges.push('<span class="ado-tab-badge is-group">' + esc(t.groupTitle) + '</span>');
            if (t.discarded) badges.push('<span class="ado-tab-badge is-hibernated">Hibernated</span>');
            return (
              '<button type="button" class="ado-tab-item" data-focus-tab-id="' + esc(t.tabId) + '">' +
                '<div class="ado-tab-item-top">' +
                  '<span class="ado-tab-seq">' + (t.sequenceName ? esc(t.sequenceName) : '<span class="ado-tab-empty">(Empty / No sequence)</span>') + '</span>' +
                  '<span class="ado-tab-meta-badges">' + badges.join('') + '</span>' +
                '</div>' +
                '<div class="ado-tab-item-sub">' + (t.frameText ? ('Frame ' + esc(t.frameText)) : esc(t.title || 'ado.treed.ai')) + ' · Click to focus tab</div>' +
              '</button>'
            );
          }).join('');

      backdrop.innerHTML =
        '<div class="modal-card ado-picker-card">' +
          '<h3 class="modal-title"><span>Vivaldi ADO Bridge · Connected (' + tabs.length + ' tab' + (tabs.length === 1 ? '' : 's') + ')</span></h3>' +
          '<p class="modal-desc">Active <strong>https://ado.treed.ai/</strong> tabs detected across your Vivaldi windows &amp; Tab Stacks:</p>' +
          '<div class="ado-tab-picker-list">' + listHtml + '</div>' +
          '<div class="modal-actions">' +
            '<button type="button" class="primary ado-tabs-close">Close</button>' +
          '</div>' +
        '</div>';

      backdrop.querySelector('.ado-tabs-close').addEventListener('click', close);
      var focusBtns = backdrop.querySelectorAll('[data-focus-tab-id]');
      for (var i = 0; i < focusBtns.length; i++) {
        focusBtns[i].addEventListener('click', function () {
          var tid = Number(this.getAttribute('data-focus-tab-id'));
          close();
          sendAdoBridgeRequest('focus_ado_tab', { tabId: tid }, 5000).catch(function () {});
        });
      }
    });
  });
}

function executeOpenSequenceInAdo(opts) {
  if (!opts || !opts.packageId || !opts.sequenceName) return;
  var seqName = opts.sequenceName;
  adoOpeningSeqMap[seqName] = true;
  showModernError('');
  renderMetaPanel();
  syncFrameFiltersToAdoBridge();

  sendAdoBridgeRequest('open_sequence', {
    packageId: opts.packageId,
    sequenceName: seqName,
    startFrame: 1,
    targetTabId: opts.targetTabId,
    createNewTab: Boolean(opts.createNewTab),
    forceReload: Boolean(opts.forceReload),
  }, 80000)
    .then(function (res) {
      if (!res || !res.ok) {
        throw new Error((res && res.error) || 'Failed to open sequence on ado.treed.ai.');
      }
    })
    .catch(function (err) {
      showModernError('Open in ADO failed: ' + ((err && err.message) || 'Unknown error'));
    })
    .finally(function () {
      delete adoOpeningSeqMap[seqName];
      refreshAdoTabsState().then(function (r) {
        if (!r || !r.ok || !lastData) renderMetaPanel();
      });
    });
}

var adoOpenBusy = false;

function openSequenceInAdo(seqName, pkgIdHint, pkgNameHint) {
  if (!seqName || adoOpenBusy) return;
  if (!adoBridgeConnected) {
    adoOpenBusy = true;
    refreshAdoTabsState().then(function (res) {
      adoOpenBusy = false;
      if (res && res.ok) {
        openSequenceInAdo(seqName, pkgIdHint, pkgNameHint);
      } else {
        showAdoInstallHelpModal();
      }
    }).catch(function () {
      adoOpenBusy = false;
    });
    return;
  }

  var pkgId = resolvePackageIdForSequence(seqName, pkgIdHint, pkgNameHint);
  if (!pkgId) {
    showModernError('Could not resolve Package ID UUID for sequence "' + seqName + '". Load via Task/Data Storage or use a .json with packageId.');
    return;
  }

  var seqMeta = sequenceList.filter(function (s) { return s && s.sequence_name === seqName; })[0];
  var pkgLabel = pkgNameHint || (seqMeta && seqMeta.package_name) || pkgId;

  adoOpenBusy = true;
  sendAdoBridgeRequest('list_ado_tabs', {}, 6000)
    .then(function (res) {
      adoOpenBusy = false;
      if (!res || !res.ok) {
        throw new Error((res && res.error) || 'Failed to query Vivaldi tabs.');
      }
      var tabs = Array.isArray(res.tabs) ? res.tabs : [];
      adoTabsState = tabs;
      updateAdoBridgeUi();
      if (tabs.length === 0) {
        executeOpenSequenceInAdo({
          packageId: pkgId,
          sequenceName: seqName,
          createNewTab: true,
          forceReload: true,
        });
      } else {
        showAdoTabPickerModal({
          sequenceName: seqName,
          packageName: pkgLabel,
          packageId: pkgId,
          tabs: tabs,
        });
      }
    })
    .catch(function (err) {
      adoOpenBusy = false;
      showModernError('ADO Bridge error: ' + ((err && err.message) || 'Could not list Vivaldi tabs.'));
    });
}

var adoJumpBusy = false;

function selectResultRowForButton(btnEl) {
  if (!btnEl || !btnEl.closest) return;
  var tr = btnEl.closest('tbody tr[data-err-sig]');
  if (!tr) return;
  var rootEl = $('resultsContainer');
  if (!rootEl) return;
  var sig = tr.getAttribute('data-err-sig') || '';
  var prevSelected = rootEl.querySelectorAll('tbody tr.is-row-selected');
  for (var i = 0; i < prevSelected.length; i++) {
    if (prevSelected[i] !== tr) prevSelected[i].classList.remove('is-row-selected');
  }
  if (sig) selectedErrorRowSig = sig;
  tr.classList.add('is-row-selected');
}

function showMissingObjectJumpModal(opts) {
  var frame = opts.frame;
  var tid = opts.trackingId;
  var checkRes = opts.checkRes || {};
  var frameMissing = checkRes.frame_exists === false;
  var descHtml = frameMissing
    ? 'Frame <strong>Fr' + esc(frame) + '</strong> was not found on Bridge for <strong>' + esc(opts.sequenceName) + '</strong>' +
      (checkRes.total_frames ? ' (sequence has <strong>' + esc(checkRes.total_frames) + '</strong> frame(s)).' : '.')
    : 'Tracking ID <strong>#' + esc(tid) + '</strong> does not exist at <strong>Fr' + esc(frame) + '</strong> in <strong>' + esc(opts.sequenceName) + '</strong> (it may have been deleted, re-IDed, or belong to a different file).';

  openCustomModal(function (backdrop, close) {
    var btnCancel = null;
    var btnGoFrame = null;

    backdrop.innerHTML =
      '<div class="modal-card">' +
        '<h3 class="modal-title">' +
          '<span class="modal-warn-icon" aria-hidden="true">' + UI_SVG_WARN + '</span>' +
          '<span>Tracking ID #' + esc(tid) + ' not found at Fr' + esc(frame) + '</span>' +
        '</h3>' +
        '<p class="modal-desc">' + descHtml + '</p>' +
        '<div class="modal-warn-box">' +
          '<strong>Options:</strong> You can cancel and stay here, or jump to <strong>ado.treed.ai</strong> at <strong>Fr' + esc(frame) + '</strong> only (multi-camera view, without selecting any ID).' +
        '</div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="secondary modal-cancel-btn">Stay Here</button>' +
          '<button type="button" class="primary modal-go-frame-btn">Jump to Fr' + esc(frame) + ' Only</button>' +
        '</div>' +
      '</div>';

    btnCancel = backdrop.querySelector('.modal-cancel-btn');
    btnGoFrame = backdrop.querySelector('.modal-go-frame-btn');
    btnCancel.addEventListener('click', close);
    btnGoFrame.addEventListener('click', function () {
      close();
      executeAdoJumpToObject({
        packageId: opts.packageId,
        packageName: opts.packageName,
        sequenceName: opts.sequenceName,
        frame: frame,
        trackingId: '',
        focusObject: false,
        btnEl: opts.btnEl,
      });
    });
  });
}

function executeAdoJumpToObject(opts) {
  if (adoJumpBusy) return Promise.resolve();
  adoJumpBusy = true;
  if (opts.btnEl) opts.btnEl.classList.add('is-loading');
  syncFrameFiltersToAdoBridge();

  return sendAdoBridgeRequest(
    'jump_to_object',
    {
      packageId: opts.packageId || '',
      packageName: opts.packageName || '',
      sequenceName: opts.sequenceName || '',
      frame: opts.frame,
      trackingId: opts.focusObject === false ? '' : (opts.trackingId || ''),
      focusObject: opts.focusObject !== false,
    },
    95000
  )
    .then(function (res) {
      if (!res || !res.ok) {
        var errMsg = (res && res.error) || 'Failed to jump on ado.treed.ai.';
        if (/Unsupported bridge action/i.test(errMsg)) {
          errMsg += ' Please click Reload on "Cuboid Check+ ADO Bridge (Vivaldi)" in vivaldi://extensions (v1.0.5) and refresh (F5).';
        }
        showModernError('ADO Bridge jump error: ' + errMsg);
        return;
      }
      if (opts.focusObject !== false && res.found === false) {
        showModernError(
          'Jumped to Fr' + res.frame + ' on ado.treed.ai, but ID #' + (res.trackingId || opts.trackingId) +
          ' was not found in the active Objects list.'
        );
      }
    })
    .catch(function (err) {
      showModernError('ADO Bridge jump error: ' + ((err && err.message) || 'Unknown error.'));
    })
    .finally(function () {
      adoJumpBusy = false;
      if (opts.btnEl) opts.btnEl.classList.remove('is-loading');
    });
}

function handleTrackingIdJumpClick(btnEl) {
  if (!btnEl || adoJumpBusy) return;
  selectResultRowForButton(btnEl);

  var tid = String(btnEl.getAttribute('data-tid') || '').trim();
  var frame = parseInt(String(btnEl.getAttribute('data-frame') || ''), 10);
  var seqName = String(btnEl.getAttribute('data-seq') || selectedSequence || '').trim();
  var pkgIdHint = String(btnEl.getAttribute('data-pkg-id') || '').trim();
  var pkgNameHint = String(btnEl.getAttribute('data-pkg-name') || '').trim();

  if (!tid || isNaN(frame) || frame < 1 || !seqName) return;

  function proceedWithBridge() {
    var pkgId = resolvePackageIdForSequence(seqName, pkgIdHint, pkgNameHint);
    var seqMeta = sequenceList.filter(function (s) { return s && s.sequence_name === seqName; })[0];
    var pkgName = pkgNameHint || (seqMeta && seqMeta.package_name) || pkgId;

    adoJumpBusy = true;
    btnEl.classList.add('is-loading');

    var qs =
      '?sequence=' + encodeURIComponent(seqName) +
      '&frame=' + encodeURIComponent(String(frame)) +
      '&tracking_id=' + encodeURIComponent(tid) +
      (pkgId ? ('&package_id=' + encodeURIComponent(pkgId)) : '');

    fetch('/api/check_frame_object' + qs)
      .then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, fallback: true }; })
      .then(function (checkRes) {
        adoJumpBusy = false;
        btnEl.classList.remove('is-loading');

        if (checkRes && checkRes.ok && checkRes.exists === false) {
          showMissingObjectJumpModal({
            packageId: pkgId,
            packageName: pkgName,
            sequenceName: seqName,
            frame: frame,
            trackingId: tid,
            checkRes: checkRes,
            btnEl: btnEl,
          });
          return;
        }

        executeAdoJumpToObject({
          packageId: pkgId,
          packageName: pkgName,
          sequenceName: seqName,
          frame: frame,
          trackingId: tid,
          focusObject: true,
          btnEl: btnEl,
        });
      });
  }

  if (adoBridgeConnected) {
    proceedWithBridge();
    return;
  }

  adoJumpBusy = true;
  btnEl.classList.add('is-loading');
  refreshAdoTabsState().then(function (res) {
    adoJumpBusy = false;
    btnEl.classList.remove('is-loading');
    if (res && res.ok && adoBridgeConnected) {
      proceedWithBridge();
    } else {
      showAdoInstallHelpModal();
    }
  }).catch(function () {
    adoJumpBusy = false;
    btnEl.classList.remove('is-loading');
    showAdoInstallHelpModal();
  });
}

function initAdoBridge() {
  window.addEventListener('message', function (event) {
    if (event.source !== window || event.origin !== window.location.origin) return;
    var msg = event.data;
    if (!msg || msg.source !== 'cvc-ado-ext') return;

    if (msg.type === 'bridge_ready') {
      adoBridgeConnected = true;
      if (msg.version) adoBridgeVersion = msg.version;
      updateAdoBridgeUi();
      refreshAdoTabsState();
      return;
    }

    if (msg.type === 'ado_tabs_state') {
      adoBridgeConnected = true;
      adoTabsState = Array.isArray(msg.tabs) ? msg.tabs : [];
      updateAdoBridgeUi();
      if (lastData) renderMetaPanel();
      return;
    }

    if (msg.type === 'hud_layout_changed' && msg.layout && typeof msg.layout === 'object') {
      postHudLayoutToServer(msg.layout);
      return;
    }

    if (msg.type === 'response' && msg.requestId && _adoPendingReqs[msg.requestId]) {
      var entry = _adoPendingReqs[msg.requestId];
      delete _adoPendingReqs[msg.requestId];
      clearTimeout(entry.timer);
      entry.resolve(msg.data);
    }
  });

  var bridgeBtn = $('adoBridgeStatusBtn');
  if (bridgeBtn) {
    bridgeBtn.addEventListener('click', function () {
      if (adoBridgeConnected) showAdoOpenTabsModal();
      else showAdoInstallHelpModal();
    });
  }

  if (document.documentElement.dataset.cvcAdoBridge) {
    adoBridgeConnected = true;
    adoBridgeVersion = document.documentElement.dataset.cvcAdoBridge;
    updateAdoBridgeUi();
    refreshAdoTabsState();
  } else {
    updateAdoBridgeUi();
    setTimeout(function () {
      if (document.documentElement.dataset.cvcAdoBridge || !adoBridgeConnected) {
        refreshAdoTabsState();
      }
    }, 600);
  }
}
