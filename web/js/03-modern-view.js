'use strict';

// -------------------------------------------------------------------
// Tab 1 (Modern Unified Interface) — Strictly Selected Sequence
// -------------------------------------------------------------------
var _seqRowsCache = {
  dataRef: null,
  sections: Object.create(null),
};

function getSequenceRows(sectionKey, seqName) {
  if (!lastData || !seqName) return [];
  if (_seqRowsCache.dataRef !== lastData) {
    _seqRowsCache.dataRef = lastData;
    _seqRowsCache.sections = Object.create(null);
  }
  var bySeq = _seqRowsCache.sections[sectionKey];
  if (!bySeq) {
    bySeq = Object.create(null);
    var allRows = (lastData[sectionKey] && Array.isArray(lastData[sectionKey].rows)) ? lastData[sectionKey].rows : [];
    for (var i = 0; i < allRows.length; i++) {
      var r = allRows[i];
      var s = String((r && r.sequence) || '');
      if (!s) continue;
      if (!bySeq[s]) bySeq[s] = [];
      bySeq[s].push(r);
    }
    if (sectionKey === 'ratio') {
      var seqKeys = Object.keys(bySeq);
      for (var k = 0; k < seqKeys.length; k++) {
        bySeq[seqKeys[k]] = mergeSameFrameIdRatioRows(bySeq[seqKeys[k]]);
      }
    }
    _seqRowsCache.sections[sectionKey] = bySeq;
  }
  return bySeq[String(seqName)] || [];
}

var _metaRenderRaf = 0;
function scheduleMetaPanelRender() {
  if (typeof requestAnimationFrame !== 'function') {
    renderMetaPanel();
    return;
  }
  if (_metaRenderRaf) return;
  _metaRenderRaf = requestAnimationFrame(function () {
    _metaRenderRaf = 0;
    renderMetaPanel();
  });
}

function getEffectiveSectionCountForSeq(secKey, seqName) {
  var rows = getSequenceRows(secKey, seqName);
  if (secKey !== 'tracking_attr' || !rows.length) return rows.length;
  var st = getModernTableState(seqName, 'tracking_attr');
  if (!st.hideRoiEdge) return rows.length;
  var cnt = 0;
  for (var i = 0; i < rows.length; i++) {
    var res = applyRoiEdgeFilterToRow(rows[i], st);
    if (res.row) cnt += 1;
  }
  return cnt;
}

function countErrorsForSequence(seqName) {
  return (
    getEffectiveSectionCountForSeq('cuboid_occlusion', seqName) +
    getEffectiveSectionCountForSeq('ratio', seqName) +
    getEffectiveSectionCountForSeq('tracking_attr', seqName) +
    getEffectiveSectionCountForSeq('addition', seqName) +
    getEffectiveSectionCountForSeq('po_dim', seqName)
  );
}

function selectSequence(seqName) {
  if (!seqName || seqName === selectedSequence) return;
  selectedErrorRowSig = '';
  var prevSeq = selectedSequence;
  if (prevSeq) {
    var prevWork = ensureSeqState(prevSeq).work;
    if (!prevWork.done) {
      prevWork.stopped = true;
    }
  }
  selectedSequence = seqName;
  var nextWork = ensureSeqState(seqName).work;
  if (!nextWork.done) {
    nextWork.stopped = false;
  }
  try { localStorage.setItem(SELECTED_SEQ_STORAGE_KEY, selectedSequence); } catch (e) {}

  // Strict in-memory switch only — NEVER re-runs checks
  renderMetaPanel();
  renderModernResults();
  renderOldResults();
}

function applyDoneForSequence(targetSeq, rawFileName) {
  if (!targetSeq || running) return;
  var curWork = ensureSeqState(targetSeq).work;
  if (curWork.done) return;

  function evaluateAndApplyDone() {
    var latestWork = ensureSeqState(targetSeq).work;
    if (latestWork.done) return;
    var gf = getGlobalFilterState(targetSeq);

    function performApplyDone() {
      var draftTrim = String(gf.filterInputText || '').trim();
      if (draftTrim && draftTrim !== String(gf.appliedText || '').trim()) {
        gf.appliedText = draftTrim;
      }
      var bd = computeSequenceFrameBreakdown(targetSeq);
      latestWork.done = true;
      latestWork.stopped = false;
      latestWork.endTime = Date.now();
      latestWork.completedFrames = bd.checkCount;
      latestWork.filterExpr = bd.checkLabel;
      renderMetaPanel();
      if (selectedSequence === targetSeq) {
        renderModernResults();
      }
    }

    var totalSeqErr = countErrorsForSequence(targetSeq);
    if (totalSeqErr > 0) {
      var sectionDetails = [];
      for (var si = 0; si < MODERN_SECTIONS.length; si++) {
        var sec = MODERN_SECTIONS[si];
        var cnt = getEffectiveSectionCountForSeq(sec.key, targetSeq);
        if (cnt > 0) {
          sectionDetails.push('<div>• <strong>' + esc(sec.title) + ':</strong> ' + cnt + ' error(s)</div>');
        }
      }
      showActionWarningModal({
        title: '⚠️ Warning: Errors Still Remain in Sequence',
        descHtml:
          'Sequence <code>' + esc(targetSeq) + '</code> still has <strong>' + totalSeqErr +
          ' validation error(s)</strong> after reloading. Are you sure you want to apply <strong>Done</strong> for this sequence anyway?',
        listHtml: sectionDetails.join(''),
        warnHtml:
          '<strong>Confirmation Notice:</strong>' +
          '<ul>' +
            '<li>Use this option only if remaining errors are accepted warnings or unfixable cases.</li>' +
            '<li>After marking Done, End Time will be recorded and checked frame count will lock until Undo.</li>' +
          '</ul>',
        confirmText: 'Yes, Apply Done Anyway',
        confirmClass: 'primary',
        onConfirm: performApplyDone,
      });
      return;
    }

    performApplyDone();
  }

  // Always reload the sequence first so warning check & Done reflect latest Bridge state
  reloadSingleSequence(targetSeq, rawFileName, {
    onComplete: evaluateAndApplyDone,
  });
}

function renderMetaPanel() {
  var panel = $('metaPanel');
  if (!panel) return;

  var totalDoneFrames = 0;
  var totalAllFrames = 0;
  for (var q = 0; q < sequenceList.length; q++) {
    if (sequenceList[q] && sequenceList[q].isPlaceholder) continue;
    var sName = sequenceList[q].sequence_name;
    var sqW = ensureSeqState(sName).work;
    var sTotal = getSequenceTotalFrames(sName);
    totalAllFrames += Number(sTotal || 0);
    if (sqW.done) {
      totalDoneFrames += Number(sqW.completedFrames || 0);
    }
  }

  var svgDone = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="3.5 8.5 6.5 11.5 12.5 4.5"></polyline></svg>';
  var svgUndo = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6.5H10a3.5 3.5 0 1 1 0 7H7.5"></path><polyline points="6 4 3.5 6.5 6 9"></polyline></svg>';
  var svgDelete = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="4" x2="12" y2="12"></line><line x1="12" y1="4" x2="4" y2="12"></line></svg>';
  var svgOpen = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5h4v4"></path><line x1="7" y1="9" x2="13.5" y2="2.5"></line><path d="M13.5 9.5v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3"></path></svg>';

  var tableBodyHtml = '';
  if (!lastData) {
    var emptyActive = Boolean(running || emptyDropLoading);
    var emptyRatio = emptyActive ? (Math.max(0, Math.min(100, Number(visualPct) || 8)) / 100).toFixed(4) : '0';
    var emptyTransformStyle = emptyActive ? (' style="transform:scaleX(' + emptyRatio + ')"') : '';
    tableBodyHtml =
      '<tr>' +
        '<td colspan="10" class="meta-empty-drop-cell">' +
          '<div class="meta-empty-drop' + (emptyActive ? ' is-loading' : '') + '" role="button" tabindex="0" title="Drag &amp; drop raw .json file(s) here or click to browse">' +
            '<div class="meta-drop-progress-fill" id="metaDropProgressFill"' + emptyTransformStyle + '></div>' +
            '<div class="meta-empty-icon" aria-hidden="true">' + UI_SVG_UPLOAD + '</div>' +
            '<div class="meta-empty-title">Drag &amp; Drop or Add <code>.json</code></div>' +
            '<div class="meta-empty-sub">Drop raw <code>.json</code> sequence file(s) here or click to browse — checks run automatically</div>' +
          '</div>' +
        '</td>' +
      '</tr>';
  } else if (sequenceList.length) {
    tableBodyHtml = sequenceList.map(function (seq, idx) {
      var isPlaceholder = Boolean(seq.isPlaceholder);
      var totalErr = isPlaceholder ? 0 : countErrorsForSequence(seq.sequence_name);
      var bd = isPlaceholder
        ? { totalFrames: '—', missLabel: '—', checkLabel: '—', missCount: 0 }
        : computeSequenceFrameBreakdown(seq.sequence_name);
      var totalFrames = bd.totalFrames;
      var isActive = !isPlaceholder && seq.sequence_name === selectedSequence;
      var isRowReloading = !isPlaceholder && Boolean(running && reloadingSequenceName && seq.sequence_name === reloadingSequenceName);
      var isRowProgress = Boolean(running && (isPlaceholder || activeCheckSeqSet[seq.sequence_name]));
      var sqWork = isPlaceholder
        ? { done: false, stopped: false, startTime: null, endTime: null }
        : ensureSeqState(seq.sequence_name).work;
      if (isActive && !sqWork.done && sqWork.stopped) {
        sqWork.stopped = false;
      }
      var pillCls = isPlaceholder ? 'seq-err-pill' : (totalErr > 0 ? 'seq-err-pill bad' : 'seq-err-pill ok');
      var errText = isPlaceholder ? '—' : String(totalErr);
      var pkgName = isPlaceholder ? '—' : (seq.package_name || lastData.package_name || '—');

      var timeHtml;
      if (isPlaceholder) {
        timeHtml = '—';
      } else {
        var startStr = fmtClockTime(sqWork.startTime);
        timeHtml = startStr + ' → ';
        if (sqWork.done && sqWork.endTime) {
          var durStr = fmtDurEn(Math.max(0, (sqWork.endTime - sqWork.startTime) / 1000));
          timeHtml += fmtClockTime(sqWork.endTime) + ' (' + durStr + ')';
        } else {
          timeHtml += '—';
        }
      }

      var openTabs = isPlaceholder ? [] : getAdoTabsForSequence(seq.sequence_name);
      var isAdoOpen = openTabs.length > 0;
      var isAdoOpening = !isPlaceholder && (
        Boolean(adoOpeningSeqMap[seq.sequence_name]) ||
        adoTabsState.some(function (t) {
          return t && t.openingSequence && String(t.openingSequence).toLowerCase() === String(seq.sequence_name).toLowerCase();
        })
      );

      var statusHtml;
      if (isPlaceholder) {
        statusHtml = '<span class="seq-done-status is-pending">Loading…</span>';
      } else if (isAdoOpening) {
        statusHtml = '<span class="seq-done-status is-opening">Opening…</span>';
      } else if (sqWork.done && isAdoOpen) {
        statusHtml =
          '<span class="seq-status-stack">' +
            '<span class="seq-done-status is-done">Done</span>' +
            '<span class="seq-done-status is-open" title="Open in ' + openTabs.length + ' Vivaldi ADO tab(s)">Open</span>' +
          '</span>';
      } else if (isAdoOpen) {
        statusHtml = '<span class="seq-done-status is-open" title="Open in ' + openTabs.length + ' Vivaldi ADO tab(s)">Open</span>';
      } else if (sqWork.done) {
        statusHtml = '<span class="seq-done-status is-done">Done</span>';
      } else if (sqWork.stopped) {
        statusHtml = '<span class="seq-done-status is-stop">Stop</span>';
      } else {
        statusHtml = '<span class="seq-done-status is-pending">Pending</span>';
      }

      var rowStyleAttr = isRowProgress ? (' style="--row-progress:' + Math.round(visualPct || 14) + '%"') : '';
      return (
        '<tr class="meta-seq-row' + (isActive ? ' is-active' : '') + (isPlaceholder ? ' is-placeholder' : '') + (isRowProgress ? ' is-row-reloading' : '') + '" data-seq="' + esc(seq.sequence_name) + '"' + (isPlaceholder ? ' data-placeholder="1"' : '') + rowStyleAttr + ' title="' + (isPlaceholder ? ('Loading ' + esc(seq.raw_file || seq.sequence_name) + '...') : ('Click to inspect ' + esc(seq.raw_file || seq.sequence_name))) + '">' +
          '<td>' + (idx + 1) + '</td>' +
          '<td>' +
            '<div class="cell-copy-wrap">' +
              '<span class="meta-seq-name">' + esc(seq.sequence_name) + '</span>' +
              (isPlaceholder ? '' : '<button type="button" class="inline-copy-btn" data-copy-val="' + esc(seq.sequence_name) + '" title="Copy sequence name" aria-label="Copy sequence name">' + UI_SVG_COPY + '</button>') +
              (isActive ? '<span class="seq-active-tag">Active</span>' : '') +
            '</div>' +
          '</td>' +
          '<td>' +
            '<div class="cell-copy-wrap">' +
              '<span>' + esc(pkgName) + '</span>' +
              (pkgName && pkgName !== '—'
                ? '<button type="button" class="inline-copy-btn" data-copy-val="' + esc(pkgName) + '" title="Copy package name" aria-label="Copy package name">' + UI_SVG_COPY + '</button>'
                : '') +
            '</div>' +
          '</td>' +
          '<td><strong>' + totalFrames + '</strong></td>' +
          '<td><span class="frame-range-cell' + (bd.missCount > 0 ? ' is-miss' : '') + '">' + esc(bd.missLabel) + '</span></td>' +
          '<td><span class="frame-range-cell is-check">' + esc(bd.checkLabel) + '</span></td>' +
          '<td><span class="' + pillCls + '">' + esc(errText) + '</span></td>' +
          '<td><code>' + esc(timeHtml) + '</code></td>' +
          '<td>' + statusHtml + '</td>' +
          '<td>' +
            '<div class="meta-action-cell">' +
              '<button type="button" class="seq-open-btn' + (isAdoOpen ? ' is-ado-open' : '') + '" data-open-seq="' + esc(seq.sequence_name) + '" data-open-pkg-id="' + esc(seq.package_id || '') + '" data-open-pkg-name="' + esc(seq.package_name || '') + '"' + ((isPlaceholder || isAdoOpening) ? ' disabled' : '') + ' title="' + (isAdoOpening ? 'Opening in ado.treed.ai…' : (isAdoOpen ? ('Open in ado.treed.ai (' + openTabs.length + ' tab open — click to switch or open another)') : 'Open in ado.treed.ai (Vivaldi)')) + '" aria-label="Open in ado.treed.ai">' + (isAdoOpening ? SEQ_RELOAD_SPIN_SVG : svgOpen) + '<span>Open</span></button>' +
              '<button type="button" class="seq-done-btn" data-done-seq="' + esc(seq.sequence_name) + '" data-done-raw="' + esc(seq.raw_file || '') + '"' + ((isPlaceholder || sqWork.done || running) ? ' disabled' : '') + ' title="Reload, check warnings &amp; apply done" aria-label="Apply done">' + svgDone + '</button>' +
              '<button type="button" class="seq-reload-btn' + (isRowReloading ? ' is-reloading' : '') + '" data-reload-seq="' + esc(seq.sequence_name) + '" data-reload-raw="' + esc(seq.raw_file || '') + '"' + ((isPlaceholder || running) ? ' disabled' : '') + ' title="' + (isRowReloading ? 'Reloading sequence...' : 'Reload sequence') + '" aria-label="Reload sequence">' + (isRowReloading ? SEQ_RELOAD_SPIN_SVG : 'Reload') + '</button>' +
              '<button type="button" class="seq-undo-btn" data-undo-seq="' + esc(seq.sequence_name) + '"' + ((isPlaceholder || !sqWork.done) ? ' disabled' : '') + ' title="Undo done" aria-label="Undo done">' + svgUndo + '</button>' +
              '<button type="button" class="seq-delete-btn" data-del-seq="' + esc(seq.sequence_name) + '" data-del-raw="' + esc(seq.raw_file || '') + '"' + (isPlaceholder ? ' disabled' : '') + ' title="Remove sequence" aria-label="Remove sequence">' + svgDelete + '</button>' +
            '</div>' +
          '</td>' +
        '</tr>'
      );
    }).join('');
  } else {
    tableBodyHtml = '<tr><td colspan="10" class="meta-empty">No sequences found in payload.</td></tr>';
  }

  var dropFooterHtml = lastData
    ? '<div class="meta-drop-footer" role="button" tabindex="0" title="Drag & drop .json file(s) here or click to browse">' +
        '<span>' + UI_SVG_UPLOAD_SM + '<span>Drag &amp; drop <code>.json</code> file(s) directly into Sequence Info (or click here to add)</span></span>' +
      '</div>'
    : '';

  panel.innerHTML =
    '<div class="meta-head-bar">' +
      '<div class="meta-pkg-summary">' +
        '<span class="meta-block-title" style="margin:0;">Sequence Info (' + sequenceList.length + ')</span>' +
        '<span class="pill">Total Frame Check: ' + totalDoneFrames + ' / ' + totalAllFrames + '</span>' +
        '<span class="ffp-hint">Click any row to inspect</span>' +
        '<span class="meta-load-status' + (loadStatusText ? (' is-' + esc(loadStatusTone)) : '') + '" id="metaLoadStatus"' + (loadStatusText ? '' : ' hidden') + '>' + esc(loadStatusText) + '</span>' +
      '</div>' +
      '<div class="meta-done-summary">' +
        '<button type="button" class="meta-add-files-btn" title="Drop .json files onto Sequence Info or click to add">' + UI_SVG_PLUS + '<span>Add .json</span></button>' +
      '</div>' +
    '</div>' +
    '<div class="meta-table-wrap">' +
      '<table class="meta-seq-table">' +
        '<thead><tr>' +
          '<th>#</th>' +
          '<th>SEQUENCE</th>' +
          '<th>PACKAGE</th>' +
          '<th>TOTAL FRAMES</th>' +
          '<th>MISS FRAMES</th>' +
          '<th>CHECK FRAMES</th>' +
          '<th>ERRORS</th>' +
          '<th>START → END</th>' +
          '<th>STATUS</th>' +
          '<th>ACTION</th>' +
        '</tr></thead>' +
        '<tbody>' + tableBodyHtml + '</tbody>' +
      '</table>' +
    '</div>' +
    dropFooterHtml;

  var seqRows = panel.querySelectorAll('.meta-seq-row');
  for (var b = 0; b < seqRows.length; b++) {
    seqRows[b].addEventListener('click', function (e) {
      if (this.hasAttribute('data-placeholder')) return;
      if (e.target.closest && (e.target.closest('.seq-open-btn') || e.target.closest('.seq-done-btn') || e.target.closest('.seq-undo-btn') || e.target.closest('.seq-reload-btn') || e.target.closest('.seq-delete-btn') || e.target.closest('.inline-copy-btn'))) return;
      selectSequence(this.getAttribute('data-seq'));
    });
  }

  var openAdoBtns = panel.querySelectorAll('.seq-open-btn');
  for (var oa = 0; oa < openAdoBtns.length; oa++) {
    openAdoBtns[oa].addEventListener('click', function (e) {
      e.stopPropagation();
      var oSeq = this.getAttribute('data-open-seq') || '';
      var oPkgId = this.getAttribute('data-open-pkg-id') || '';
      var oPkgName = this.getAttribute('data-open-pkg-name') || '';
      openSequenceInAdo(oSeq, oPkgId, oPkgName);
    });
  }

  var reloadBtns = panel.querySelectorAll('.seq-reload-btn');
  for (var rl = 0; rl < reloadBtns.length; rl++) {
    reloadBtns[rl].addEventListener('click', function (e) {
      e.stopPropagation();
      var targetSeq = this.getAttribute('data-reload-seq') || '';
      var targetRaw = this.getAttribute('data-reload-raw') || '';
      reloadSingleSequence(targetSeq, targetRaw);
    });
  }

  var doneRowBtns = panel.querySelectorAll('.seq-done-btn');
  for (var dn = 0; dn < doneRowBtns.length; dn++) {
    doneRowBtns[dn].addEventListener('click', function (e) {
      e.stopPropagation();
      var targetSeq = this.getAttribute('data-done-seq') || '';
      var targetRaw = this.getAttribute('data-done-raw') || '';
      applyDoneForSequence(targetSeq, targetRaw);
    });
  }

  var delBtns = panel.querySelectorAll('.seq-delete-btn');
  for (var dl = 0; dl < delBtns.length; dl++) {
    delBtns[dl].addEventListener('click', function (e) {
      e.stopPropagation();
      if (running) return;
      var delSeq = this.getAttribute('data-del-seq') || '';
      var delRaw = this.getAttribute('data-del-raw') || '';
      var targetLabel = delSeq || delRaw || 'this sequence';
      var seqErr = delSeq ? countErrorsForSequence(delSeq) : 0;
      var sqWork = delSeq ? ensureSeqState(delSeq).work : null;
      var isLastSeq = sequenceList.length <= 1;
      showActionWarningModal({
        title: '⚠️ Warning: Remove Sequence',
        descHtml: 'Are you sure you want to remove sequence <code>' + esc(targetLabel) + '</code> from <strong>Sequence Info</strong>?',
        warnHtml:
          '<ul>' +
            (delRaw
              ? '<li>Raw JSON file <code>' + esc(delRaw) + '</code> and its check results will be removed from the current session.</li>'
              : '<li>This sequence and its validation results will be removed from the current session.</li>') +
            (sqWork && sqWork.done ? '<li>This sequence is currently marked <strong>Done</strong> (' + sqWork.completedFrames + ' frames).</li>' : '') +
            (seqErr > 0 ? '<li>This sequence currently has <strong>' + seqErr + '</strong> validation error(s).</li>' : '') +
            (isLastSeq ? '<li>Since this is the last sequence, the <strong>Sequence Info</strong> table will reset to empty.</li>' : '') +
          '</ul>',
        confirmText: 'Yes, Remove Sequence',
        confirmClass: 'danger',
        onConfirm: function () {
          removeSequenceAndFile({ seqName: delSeq, rawFileName: delRaw });
        },
      });
    });
  }

  var copyBtns = panel.querySelectorAll('.inline-copy-btn');
  for (var cp = 0; cp < copyBtns.length; cp++) {
    copyBtns[cp].addEventListener('click', function (e) {
      e.stopPropagation();
      var btn = this;
      var val = btn.getAttribute('data-copy-val') || '';
      if (!val) return;
      copyTextToClipboard(val).then(function (ok) {
        if (ok && btn) {
          btn.innerHTML = UI_SVG_CHECK;
          btn.classList.add('copied');
          setTimeout(function () {
            if (btn) {
              btn.innerHTML = UI_SVG_COPY;
              btn.classList.remove('copied');
            }
          }, 1000);
        }
      });
    });
  }

  var undoBtns = panel.querySelectorAll('.seq-undo-btn');
  for (var u = 0; u < undoBtns.length; u++) {
    undoBtns[u].addEventListener('click', function (e) {
      e.stopPropagation();
      var targetSeq = this.getAttribute('data-undo-seq');
      var w = ensureSeqState(targetSeq).work;
      if (!w.done) return;
      var seqErr = countErrorsForSequence(targetSeq);
      showActionWarningModal({
        title: '⚠️ Warning: Undo Done Status',
        descHtml: 'Are you sure you want to undo the <strong>Done</strong> status for sequence <code>' + esc(targetSeq) + '</code>?',
        warnHtml:
          '<ul>' +
            '<li>Recorded End Time (<strong>' + esc(fmtClockTime(w.endTime)) + '</strong>) and completed frame count (<strong>' + w.completedFrames + ' frames</strong>) will be cleared.</li>' +
            '<li>Start Time will reset to now until you apply Done again.</li>' +
            (seqErr > 0 ? '<li>Note: This sequence still has <strong>' + seqErr + '</strong> validation error(s).</li>' : '') +
          '</ul>',
        confirmText: 'Yes, Undo Done Status',
        confirmClass: 'danger',
        onConfirm: function () {
          w.done = false;
          w.stopped = (targetSeq !== selectedSequence);
          w.endTime = null;
          w.completedFrames = 0;
          w.filterExpr = '';
          w.startTime = Date.now();
          renderMetaPanel();
        },
      });
    });
  }
}

function renderHighlightedMessage(val, re, onMatch) {
  var text = String(val || '');
  if (!text) return '';
  var out = '';
  var lastIdx = 0;
  var m;
  re.lastIndex = 0;
  while ((m = re.exec(text)) !== null) {
    out += esc(text.slice(lastIdx, m.index)) + onMatch(m);
    lastIdx = m.index + m[0].length;
  }
  out += esc(text.slice(lastIdx));
  return out;
}

function formatTrackingAttrMessageHtml(val) {
  return renderHighlightedMessage(
    val,
    /(\bframes?\s*:?\s*)(\d+(?:\s*[,~-]\s*\d+)*)|\b(Fr\d+(?:\s*[,~-]\s*\d+)*)|(\d+\s*(?:→|vs)\s*\d+\s+IDs)|(\d+\s+interior\s+IDs\s+(?:vanished|still\s+missing|missing))/gi,
    function (m) {
      if (m[1]) {
        return esc(m[1]) + '<span class="msg-frame-hl">' + esc(m[2]) + '</span>';
      }
      return '<span class="msg-frame-hl">' + esc(m[3] || m[4] || m[5]) + '</span>';
    }
  );
}

function formatRatioMessageHtml(val) {
  return renderHighlightedMessage(
    val,
    /\b(length|width|height)(?=\s+(?:is\s+)?too\b)|(\()(Fr?\d+(?:\s*[,~-]\s*\d+)*)(\))|(\bfrom\s+)(\d+(?:\.\d+)?\s*~\s*\d+(?:\.\d+)?)(\s+instead\b)|(\bsize not synced\s*\()([^)]+)(\))|(\bframes?\s*:?\s*)(\d+(?:\s*[,~-]\s*\d+)*)|(\d+(?:\.\d+)?×\d+(?:\.\d+)?×\d+(?:\.\d+)?m)/gi,
    function (m) {
      if (m[1]) {
        return '<span class="msg-frame-hl">' + esc(m[1]) + '</span>';
      }
      if (m[2]) {
        return esc(m[2]) + '<span class="msg-frame-hl">' + esc(m[3]) + '</span>' + esc(m[4]);
      }
      if (m[5]) {
        return esc(m[5]) + '<span class="msg-frame-hl">' + esc(m[6]) + '</span>' + esc(m[7]);
      }
      if (m[8]) {
        return esc(m[8]) + '<span class="msg-frame-hl">' + esc(m[9]) + '</span>' + esc(m[10]);
      }
      if (m[11]) {
        return esc(m[11]) + '<span class="msg-frame-hl">' + esc(m[12]) + '</span>';
      }
      return '<span class="msg-frame-hl">' + esc(m[13]) + '</span>';
    }
  );
}

function formatAdditionMessageHtml(val) {
  return renderHighlightedMessage(
    val,
    /(\bframes?\s*:?\s*)(\d+(?:\s*[,~-]\s*\d+)*)|\b(Fr\d+(?:\s*[,~-]\s*\d+)*)|(~180°\s+(?:yaw\s+)?flip)|(Δ\s*\d+(?:\.\d+)?°)|(length\s*\([^)]+\)\s*[<>]\s*width\s*\([^)]+\))|(yaw\s+is\s+-?\d+(?:\.\d+)?°)/gi,
    function (m) {
      if (m[1]) {
        return esc(m[1]) + '<span class="msg-frame-hl">' + esc(m[2]) + '</span>';
      }
      return '<span class="msg-frame-hl">' + esc(m[3] || m[4] || m[5] || m[6] || m[7]) + '</span>';
    }
  );
}

function renderModernCell(col, row, secKey) {
  var val = row && row[col] != null ? String(row[col]) : '';
  if (col === 'class') {
    var baseCls = getRowClass(row);
    var subCls = formatSubClassLabel(getRowSubClass(row));
    return (
      '<td class="class-cell">' +
        '<div class="class-stack">' +
          '<span class="class-badge" data-class="' + esc(baseCls) + '">' + esc(baseCls) + '</span>' +
          (subCls ? '<span class="subclass-badge">' + esc(subCls) + '</span>' : '') +
        '</div>' +
      '</td>'
    );
  }
  if (col === 'error_type') {
    return '<td><span class="tag">' + esc(val) + '</span></td>';
  }
  if (col === 'tracking_id') {
    var trimmedTid = val.trim();
    if (!trimmedTid) return '<td class="tid-cell"></td>';
    var rowFrameNum = parseInt(String(row && row.frame != null ? row.frame : ''), 10);
    var tidTokens = trimmedTid.split(/\s*,\s*/).filter(Boolean);
    if (!isNaN(rowFrameNum) && rowFrameNum >= 1 && tidTokens.length) {
      var rowSeq = (row && row.sequence != null ? String(row.sequence) : '') || selectedSequence || '';
      var rowPkgId = row && row.package_id != null ? String(row.package_id) : '';
      var rowPkgName = row && row.package != null ? String(row.package) : '';
      return (
        '<td class="tid-cell"><div class="tid-btn-group">' +
          tidTokens.map(function (tok) {
            return (
              '<button type="button" class="tid-jump-btn"' +
                ' data-tid="' + esc(tok) + '"' +
                ' data-frame="' + rowFrameNum + '"' +
                ' data-seq="' + esc(rowSeq) + '"' +
                ' data-pkg-id="' + esc(rowPkgId) + '"' +
                ' data-pkg-name="' + esc(rowPkgName) + '"' +
                ' title="Jump to Fr' + rowFrameNum + ' · ID #' + esc(tok) + ' on ado.treed.ai">' +
                esc(tok) +
              '</button>'
            );
          }).join('') +
        '</div></td>'
      );
    }
    return '<td class="tid-cell"><code>' + esc(val) + '</code></td>';
  }
  if (col === 'message') {
    if (secKey === 'tracking_attr') {
      return '<td class="msg-cell">' + formatTrackingAttrMessageHtml(val) + '</td>';
    }
    if (secKey === 'addition') {
      return '<td class="msg-cell">' + formatAdditionMessageHtml(val) + '</td>';
    }
    if (secKey === 'ratio') {
      return '<td class="msg-cell">' + formatRatioMessageHtml(val) + '</td>';
    }
    return '<td class="msg-cell">' + esc(val) + '</td>';
  }
  return '<td>' + esc(val) + '</td>';
}

function getAvailableFrames(rows) {
  var seen = Object.create(null);
  var frames = [];
  for (var i = 0; i < rows.length; i++) {
    var f = rows[i] && rows[i].frame != null ? String(rows[i].frame) : '';
    if (!seen[f]) {
      seen[f] = true;
      frames.push(f);
    }
  }
  frames.sort(function (a, b) {
    if (a === '' && b !== '') return 1;
    if (b === '' && a !== '') return -1;
    var na = Number(a), nb = Number(b);
    if (!isNaN(na) && !isNaN(nb) && a !== '' && b !== '') return na - nb;
    return a.localeCompare(b);
  });
  return frames;
}

function extractFrameNumbersFromExpr(expr, maxFrameLimit) {
  var rawText = String(expr || '').trim();
  if (!rawText) return [];
  var hasMax = maxFrameLimit && maxFrameLimit > 0;
  var cap = hasMax ? Math.min(maxFrameLimit, 100000) : 100000;
  var minAllowed = hasMax ? 1 : 0;
  var seen = Object.create(null);

  var stripped = rawText.replace(/(?:frames?\s*[:#-]?\s*)?(\d+)\s*[~-]\s*(?:frames?\s*[:#-]?\s*)?(\d+)/gi, function (_, aStr, bStr) {
    var a = parseInt(aStr, 10);
    var b = parseInt(bStr, 10);
    var lo = Math.max(minAllowed, Math.min(a, b));
    var hi = Math.min(cap, Math.max(a, b));
    if (hi - lo > 100000) hi = lo + 100000;
    for (var k = lo; k <= hi; k++) {
      seen[k] = true;
    }
    return ' ';
  });

  var nums = stripped.match(/\d+/g) || [];
  for (var i = 0; i < nums.length; i++) {
    var n = parseInt(nums[i], 10);
    if (n >= minAllowed && n <= cap) {
      seen[n] = true;
    }
  }

  var out = Object.keys(seen).map(function (k) { return parseInt(k, 10); });
  out.sort(function (a, b) { return a - b; });
  return out;
}

function parseFrameRangeExpr(expr, availableFrames) {
  var trimmed = String(expr || '').trim();
  if (!trimmed) {
    return { active: false, valid: true, selectedSet: null, frameNumbers: [] };
  }
  var frameNumbers = extractFrameNumbersFromExpr(trimmed, 0);
  var numSet = Object.create(null);
  for (var i = 0; i < frameNumbers.length; i++) {
    numSet[frameNumbers[i]] = true;
  }

  var selectedSet = Object.create(null);
  for (var j = 0; j < availableFrames.length; j++) {
    var fr = availableFrames[j];
    if (/^\d+$/.test(fr)) {
      var fn = parseInt(fr, 10);
      if (numSet[fn]) {
        selectedSet[fr] = true;
      }
    }
  }

  return {
    active: true,
    valid: frameNumbers.length > 0,
    selectedSet: selectedSet,
    frameNumbers: frameNumbers,
  };
}

function formatCompactFrameRanges(nums, minRangeLen) {
  if (!nums || !nums.length) return '';
  var minLen = (typeof minRangeLen === 'number' && minRangeLen >= 2) ? minRangeLen : 3;
  var parts = [];
  var start = nums[0];
  var prev = nums[0];
  for (var i = 1; i <= nums.length; i++) {
    var cur = i < nums.length ? nums[i] : null;
    if (cur !== null && cur === prev + 1) {
      prev = cur;
      continue;
    }
    var runLen = prev - start + 1;
    if (runLen >= minLen) {
      parts.push(start + '~' + prev);
    } else {
      for (var k = start; k <= prev; k++) {
        parts.push(String(k));
      }
    }
    start = cur;
    prev = cur;
  }
  return parts.join(',');
}

function computeRemainingFrames(excludeText, maxFrameVal) {
  var rawText = String(excludeText || '').trim();
  var maxNum = parseInt(String(maxFrameVal || '').trim(), 10);
  if (!rawText || !maxNum || isNaN(maxNum) || maxNum < 1) {
    return '';
  }
  if (maxNum > 100000) maxNum = 100000;

  var excludedNums = extractFrameNumbersFromExpr(rawText, maxNum);
  var excluded = Object.create(null);
  for (var i = 0; i < excludedNums.length; i++) {
    excluded[excludedNums[i]] = true;
  }

  var remaining = [];
  for (var f = 1; f <= maxNum; f++) {
    if (!excluded[f]) {
      remaining.push(f);
    }
  }
  return formatCompactFrameRanges(remaining);
}

function getSequenceTotalFrames(seqName) {
  if (!seqName) return 0;
  var seqMeta = sequenceList.filter(function (s) { return s.sequence_name === seqName; })[0];
  if (seqMeta && seqMeta.frame_count > 0) {
    return Number(seqMeta.frame_count);
  }
  var rawItem = findRawFileForSequence(seqName);
  if (rawItem) {
    var hint = extractFileHint(rawItem);
    if (hint && hint.frameCount > 0) return Number(hint.frameCount);
  }
  var errFrames = getAllErrorFramesForSequence(seqName);
  var maxNum = 0;
  for (var i = 0; i < errFrames.length; i++) {
    var n = parseInt(String(errFrames[i] || ''), 10);
    if (!isNaN(n) && n > maxNum) maxNum = n;
  }
  return maxNum;
}

function getSequenceMissingFrames(seqName) {
  if (!seqName) return [];
  var seen = Object.create(null);
  var out = [];
  function addFrame(num) {
    var n = parseInt(String(num), 10);
    if (!isNaN(n) && n > 0 && !seen[n]) {
      seen[n] = true;
      out.push(n);
    }
  }

  var seqMeta = sequenceList.filter(function (s) { return s.sequence_name === seqName; })[0];
  if (seqMeta && Array.isArray(seqMeta.missing_frames)) {
    for (var i = 0; i < seqMeta.missing_frames.length; i++) {
      addFrame(seqMeta.missing_frames[i]);
    }
  }

  var rawItem = findRawFileForSequence(seqName);
  var payload = rawItem && rawItem.data
    ? ((rawItem.data.payload && typeof rawItem.data.payload === 'object') ? rawItem.data.payload : rawItem.data)
    : null;
  var files = payload && payload.files && typeof payload.files === 'object' ? payload.files : null;
  if (files) {
    var pcdKeys = Object.create(null);
    var annKeys = Object.create(null);
    var imgCams = Object.create(null);
    var allCamSet = Object.create(null);
    var allSlotSet = Object.create(null);
    function prefixOf(fn) {
      var m = String(fn || '').match(/^(\d+)_/);
      return m ? parseInt(m[1], 10) : null;
    }
    var pcds = Array.isArray(files.PCD) ? files.PCD : [];
    var anns = Array.isArray(files.ANNOTATION) ? files.ANNOTATION : [];
    var imgs = Array.isArray(files.IMAGE) ? files.IMAGE : [];
    for (var p = 0; p < pcds.length; p++) {
      var pk = prefixOf(pcds[p].fileName);
      if (pk !== null) { pcdKeys[pk] = true; allSlotSet[pk] = true; }
    }
    for (var a = 0; a < anns.length; a++) {
      var ak = prefixOf(anns[a].fileName);
      if (ak !== null) { annKeys[ak] = true; allSlotSet[ak] = true; }
    }
    for (var im = 0; im < imgs.length; im++) {
      var ifn = String(imgs[im].fileName || '');
      var ik = prefixOf(ifn);
      if (ik !== null) {
        allSlotSet[ik] = true;
        var cm = ifn.match(/Camera(\d+)/i);
        var camTok = cm ? cm[1] : ifn;
        allCamSet[camTok] = true;
        if (!imgCams[ik]) imgCams[ik] = Object.create(null);
        imgCams[ik][camTok] = true;
      }
    }
    var slotKeys = Object.keys(allSlotSet).map(function (k) { return parseInt(k, 10); });
    slotKeys.sort(function (x, y) { return x - y; });
    var expectedCams = Object.keys(allCamSet).length;
    if (slotKeys.length > 0 && anns.length === Object.keys(annKeys).length) {
      for (var sIdx = 0; sIdx < slotKeys.length; sIdx++) {
        var sk = slotKeys[sIdx];
        var missingPcd = pcds.length > 0 && !pcdKeys[sk];
        var missingAnn = anns.length > 0 && !annKeys[sk];
        var missingImg = expectedCams > 0 && (!imgCams[sk] || Object.keys(imgCams[sk]).length < expectedCams);
        if (missingPcd || missingAnn || missingImg) {
          addFrame(sIdx + 1);
        }
      }
    }
  }

  out.sort(function (a, b) { return a - b; });
  return out;
}

function formatCountAndFrames(nums) {
  if (!nums || !nums.length) return '0';
  return nums.length + ' - frame ' + formatCompactFrameRanges(nums);
}

function formatFramesOnly(nums) {
  if (!nums || !nums.length) return '0';
  return 'Frame ' + formatCompactFrameRanges(nums);
}

function computeCheckFramesForExpr(seqName, exprText) {
  var totalFrames = getSequenceTotalFrames(seqName);
  var rawFilter = String(exprText || '').trim();
  var missNums = getSequenceMissingFrames(seqName);
  var missSet = Object.create(null);
  for (var m = 0; m < missNums.length; m++) {
    missSet[missNums[m]] = true;
  }
  var checkNums = [];

  if (totalFrames > 0) {
    if (rawFilter) {
      var rawCheck = extractFrameNumbersFromExpr(rawFilter, totalFrames);
      for (var i = 0; i < rawCheck.length; i++) {
        if (!missSet[rawCheck[i]]) checkNums.push(rawCheck[i]);
      }
    } else {
      for (var f = 1; f <= totalFrames; f++) {
        if (!missSet[f]) checkNums.push(f);
      }
    }
  } else if (rawFilter) {
    var rawOnly = extractFrameNumbersFromExpr(rawFilter, 0);
    for (var j = 0; j < rawOnly.length; j++) {
      if (!missSet[rawOnly[j]]) checkNums.push(rawOnly[j]);
    }
  }

  return {
    totalFrames: totalFrames,
    checkNums: checkNums,
    missNums: missNums,
    fromFilter: Boolean(rawFilter),
  };
}

function computeSequenceFrameBreakdown(seqName) {
  var gf = getGlobalFilterState(seqName);
  var rawFilter = String(gf.filterInputText || gf.appliedText || '').trim();
  var info = computeCheckFramesForExpr(seqName, rawFilter);

  return {
    totalFrames: info.totalFrames,
    checkCount: info.checkNums.length,
    checkNums: info.checkNums,
    checkLabel: formatFramesOnly(info.checkNums),
    missCount: info.missNums.length,
    missNums: info.missNums,
    missLabel: formatCountAndFrames(info.missNums),
    fromFilter: info.fromFilter,
  };
}

function copyTextToClipboard(text) {
  if (!text) return Promise.resolve(false);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return false; });
  }
  try {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return Promise.resolve(Boolean(ok));
  } catch (e) {
    return Promise.resolve(false);
  }
}

function getRowClass(r) {
  var c = r && r.class != null ? String(r.class).trim() : '';
  return c || 'Unspecified';
}

function getRowSubClass(r) {
  if (r && r.sub_class != null && String(r.sub_class).trim() !== '') {
    return String(r.sub_class).trim().toLowerCase();
  }
  var base = getRowClass(r);
  var combined = r && r.class_subclass != null ? String(r.class_subclass).trim() : '';
  if (combined && combined.indexOf(base + ' ') === 0) {
    return combined.slice(base.length + 1).trim();
  }
  return '';
}

function formatSubClassLabel(raw) {
  var s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'suv') return 'SUV';
  if (s === 'speedbump') return 'Speed Bump';
  return s.split('_').filter(Boolean).map(function (w) {
    if (w === 'suv') return 'SUV';
    if (w === 'u') return 'U';
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
}

function getRowClassSubclass(r) {
  var base = getRowClass(r);
  var sub = formatSubClassLabel(getRowSubClass(r));
  if (sub) return base + ' ' + sub;
  if (r && r.class_subclass != null && String(r.class_subclass).trim() !== '') {
    return String(r.class_subclass).trim();
  }
  return base;
}

function mergeRatioMessages(messages) {
  var head = '';
  var seen = Object.create(null);
  var clauses = [];

  var normalizedMsgs = [];
  for (var mIdx = 0; mIdx < (messages || []).length; mIdx++) {
    var rawMsg = String(messages[mIdx] || '').trim();
    if (!rawMsg) continue;
    var splitParts = rawMsg.split(/\s*·\s*/).filter(Boolean);
    normalizedMsgs.push({
      parts: splitParts,
      count: splitParts.length,
      idx: mIdx,
    });
  }
  // Prefer richer combined messages (more clauses) first so subset rows do not reorder clauses.
  normalizedMsgs.sort(function (a, b) {
    if (b.count !== a.count) return b.count - a.count;
    return a.idx - b.idx;
  });

  for (var i = 0; i < normalizedMsgs.length; i++) {
    var parts = normalizedMsgs[i].parts;
    var msgHead = '';
    for (var j = 0; j < parts.length; j++) {
      var part = parts[j].trim();
      if (!part) continue;
      var prefixMatch = /^(\[[^\]]+\]\s+)/.exec(part);
      var body = part;
      var partHead = '';
      if (prefixMatch) {
        partHead = prefixMatch[1];
        body = part.slice(partHead.length).trim();
        if (!msgHead) msgHead = partHead;
        if (!head) head = partHead;
      } else if (msgHead) {
        partHead = msgHead;
      } else if (head) {
        partHead = head;
      }
      var canon = (partHead || '') + body;
      if (!seen[canon]) {
        seen[canon] = true;
        clauses.push({ head: partHead, body: body, raw: part });
      }
    }
  }

  if (!clauses.length) return '';
  // Keep "size diff most used: ..." / "not sync size..." clauses at the end after dimension size errors.
  var nonSync = [];
  var syncClauses = [];
  for (var ci = 0; ci < clauses.length; ci++) {
    if (/^(?:not sync size|size diff most used)\b/i.test(clauses[ci].body || clauses[ci].raw || '')) {
      syncClauses.push(clauses[ci]);
    } else {
      nonSync.push(clauses[ci]);
    }
  }
  var orderedClauses = nonSync.concat(syncClauses);
  var leadHead = orderedClauses[0].head || head;
  return orderedClauses.map(function (c, idx) {
    if (idx === 0) {
      return c.head ? (c.head + c.body) : c.raw;
    }
    if (leadHead && c.head === leadHead) {
      return c.body;
    }
    return c.head ? (c.head + c.body) : c.raw;
  }).join(' · ');
}

function mergeSameFrameIdRatioRows(rows) {
  if (!rows || rows.length <= 1) return rows || [];
  var byKey = Object.create(null);
  var out = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    var tid = r.tracking_id == null ? '' : String(r.tracking_id).trim();
    if (!tid) {
      out.push(r);
      continue;
    }
    var frameStr = r.frame == null ? '' : String(r.frame).trim();
    var seqStr = r.sequence == null ? '' : String(r.sequence).trim();
    var errTypeKey = r.error_type == null ? '' : String(r.error_type).trim();
    var key = [seqStr, frameStr, tid, errTypeKey].join('\u0000');
    var entry = byKey[key];
    if (!entry) {
      entry = {
        _mergedEntry: true,
        row: cloneRowWithOverrides(r, { tracking_id: tid }),
        messages: r.message ? [String(r.message)] : [],
        types: r.error_type ? [String(r.error_type)] : [],
        typeSet: Object.create(null),
        cameras: [],
        camSet: Object.create(null),
      };
      if (r.error_type) entry.typeSet[String(r.error_type)] = true;
      String(r.camera || '').split(',').forEach(function (c) {
        var tc = c.trim();
        if (tc && !entry.camSet[tc]) {
          entry.camSet[tc] = true;
          entry.cameras.push(tc);
        }
      });
      byKey[key] = entry;
      out.push(entry);
    } else {
      if (r.message) entry.messages.push(String(r.message));
      var et = r.error_type == null ? '' : String(r.error_type).trim();
      if (et && !entry.typeSet[et]) {
        entry.typeSet[et] = true;
        entry.types.push(et);
      }
      String(r.camera || '').split(',').forEach(function (c) {
        var tc = c.trim();
        if (tc && !entry.camSet[tc]) {
          entry.camSet[tc] = true;
          entry.cameras.push(tc);
        }
      });
    }
  }

  return out.map(function (item) {
    if (!item || !item._mergedEntry) return item;
    return cloneRowWithOverrides(item.row, {
      error_type: item.types.join('+'),
      message: mergeRatioMessages(item.messages),
      camera: item.cameras.join(', '),
    });
  });
}

function groupRowsByFrameErrorMessage(rows) {
  var map = Object.create(null);
  var order = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    var frameStr = r.frame == null ? '' : String(r.frame);
    var classStr = getRowClass(r);
    var subStr = getRowSubClass(r);
    var clsSubStr = getRowClassSubclass(r);
    var errStr = r.error_type == null ? '' : String(r.error_type);
    var msgStr = r.message == null ? '' : String(r.message);
    var key = frameStr + '\u0000' + clsSubStr + '\u0000' + errStr + '\u0000' + msgStr;
    var entry = map[key];
    if (!entry) {
      entry = {
        frame: frameStr,
        class: classStr,
        sub_class: subStr,
        class_subclass: clsSubStr,
        error_type: errStr,
        message: msgStr,
        trackingIds: [],
        trackingSet: Object.create(null),
        cameras: [],
        cameraSet: Object.create(null),
      };
      map[key] = entry;
      order.push(entry);
    }
    var tid = r.tracking_id == null ? '' : String(r.tracking_id).trim();
    if (tid && !entry.trackingSet[tid]) {
      entry.trackingSet[tid] = true;
      entry.trackingIds.push(tid);
    }
    var cam = r.camera == null ? '' : String(r.camera).trim();
    if (cam && !entry.cameraSet[cam]) {
      entry.cameraSet[cam] = true;
      entry.cameras.push(cam);
    }
  }

  return order.map(function (e) {
    e.trackingIds.sort(function (a, b) {
      var na = Number(a), nb = Number(b);
      if (!isNaN(na) && !isNaN(nb) && a !== '' && b !== '') return na - nb;
      return a.localeCompare(b);
    });
    return {
      frame: e.frame,
      tracking_id: e.trackingIds.join(','),
      class: e.class,
      sub_class: e.sub_class,
      class_subclass: e.class_subclass,
      error_type: e.error_type,
      message: e.message,
      camera: e.cameras.join(', '),
    };
  });
}

function compareFrameValues(a, b) {
  var sa = a == null ? '' : String(a).trim();
  var sb = b == null ? '' : String(b).trim();
  var na = Number(sa), nb = Number(sb);
  var aNum = sa !== '' && !isNaN(na);
  var bNum = sb !== '' && !isNaN(nb);
  if (aNum && bNum) return na - nb;
  if (aNum !== bNum) return aNum ? -1 : 1;
  return sa.localeCompare(sb);
}

function groupRowsByIdMinFrame(rows) {
  if (!rows || !rows.length) return [];
  var byKey = Object.create(null);
  var items = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    var tid = r.tracking_id == null ? '' : String(r.tracking_id).trim();
    var clsSubStr = getRowClassSubclass(r);
    var errStr = r.error_type == null ? '' : String(r.error_type);
    var msgStr = r.message == null ? '' : String(r.message);

    if (!tid) {
      items.push({ row: r, cameras: r.camera ? [String(r.camera).trim()] : [], idx: i });
      continue;
    }

    var key = [tid, clsSubStr, errStr].join('\u0001');
    var existing = byKey[key];
    var cam = r.camera == null ? '' : String(r.camera).trim();
    if (!existing) {
      existing = {
        row: r,
        messages: msgStr ? [msgStr] : [],
        cameras: cam ? [cam] : [],
        camSet: Object.create(null),
        idx: i,
      };
      if (cam) existing.camSet[cam] = true;
      byKey[key] = existing;
      items.push(existing);
    } else {
      if (msgStr) existing.messages.push(msgStr);
      var cmp = compareFrameValues(r.frame, existing.row.frame);
      if (cmp < 0) {
        existing.row = r;
        existing.cameras = cam ? [cam] : [];
        existing.camSet = Object.create(null);
        if (cam) existing.camSet[cam] = true;
      } else if (cmp === 0 && cam && !existing.camSet[cam]) {
        existing.camSet[cam] = true;
        existing.cameras.push(cam);
      }
    }
  }

  items.sort(function (a, b) {
    var fCmp = compareFrameValues(a.row.frame, b.row.frame);
    if (fCmp !== 0) return fCmp;
    var ta = a.row.tracking_id == null ? '' : String(a.row.tracking_id).trim();
    var tb = b.row.tracking_id == null ? '' : String(b.row.tracking_id).trim();
    var na = Number(ta), nb = Number(tb);
    if (ta !== '' && tb !== '' && !isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
    var tCmp = ta.localeCompare(tb);
    if (tCmp !== 0) return tCmp;
    return a.idx - b.idx;
  });

  return items.map(function (it) {
    var r = it.row;
    var mergedMsg = (it.messages && it.messages.length > 1)
      ? mergeRatioMessages(it.messages)
      : (r.message || '');
    return {
      frame: r.frame,
      tracking_id: r.tracking_id,
      class: r.class,
      sub_class: r.sub_class,
      class_subclass: r.class_subclass,
      error_type: r.error_type,
      message: mergedMsg,
      camera: it.cameras.length ? it.cameras.join(', ') : (r.camera == null ? '' : String(r.camera)),
    };
  });
}

function getAllErrorFramesForSequence(seqName) {
  var combined = [].concat(
    getSequenceRows('cuboid_occlusion', seqName),
    getSequenceRows('ratio', seqName),
    getSequenceRows('tracking_attr', seqName),
    getSequenceRows('addition', seqName),
    getSequenceRows('po_dim', seqName)
  );
  return getAvailableFrames(combined);
}

function cloneRowWithOverrides(row, overrides) {
  var out = {};
  var keys = Object.keys(row || {});
  for (var i = 0; i < keys.length; i++) {
    out[keys[i]] = row[keys[i]];
  }
  var ovKeys = Object.keys(overrides || {});
  for (var j = 0; j < ovKeys.length; j++) {
    out[ovKeys[j]] = overrides[ovKeys[j]];
  }
  return out;
}

function filterNumsBySet(arr, allowedNumSet) {
  var out = [];
  for (var i = 0; i < (arr || []).length; i++) {
    var n = parseInt(String(arr[i]), 10);
    if (!isNaN(n) && allowedNumSet[n]) out.push(n);
  }
  return out;
}

function filterTrackingAttrRowByAllowedFrames(r, allowedNumSet, selectedSet) {
  if (!r) return null;
  var et = String(r.error_type || '');
  if (et === 'id_missing') {
    var keptLines = [];
    var firstAdjFrame = null;

    if (Array.isArray(r.gap_details) && r.gap_details.length) {
      var keptGaps = [];
      for (var gIdx = 0; gIdx < r.gap_details.length; gIdx++) {
        var g = r.gap_details[gIdx];
        if (!g) continue;
        var prevAll = Array.isArray(g.prev_frames) ? g.prev_frames : [];
        var nextAll = Array.isArray(g.next_frames) ? g.next_frames : [];
        var fMiss = filterNumsBySet(g.missing_frames, allowedNumSet);
        if (!fMiss.length) continue;
        if (firstAdjFrame === null && prevAll.length) firstAdjFrame = prevAll[prevAll.length - 1];
        var hint = g.hint_prefix
          ? (g.hint_prefix + fMiss.length + 'f, ego ' + (g.hint_ego || '') + ']')
          : '';
        keptGaps.push({
          sub: g.sub,
          prev_frames: prevAll,
          missing_frames: fMiss,
          next_frames: nextAll,
          hint_prefix: g.hint_prefix,
          hint_ego: g.hint_ego,
          edge_dist: g.edge_dist,
          crosses_roi: g.crosses_roi,
        });
        keptLines.push(
          '[' + (g.sub || '') + '] Fr' + formatCompactFrameRanges(prevAll) +
          ' | miss Fr' + formatCompactFrameRanges(fMiss) +
          ' | seen Fr' + formatCompactFrameRanges(nextAll) + hint
        );
      }
      if (!keptLines.length) return null;
      var maxEdgeDist = null;
      var allGapsHaveDist = true;
      for (var kd = 0; kd < keptGaps.length; kd++) {
        var ed = keptGaps[kd].edge_dist;
        if (ed == null || isNaN(Number(ed))) {
          allGapsHaveDist = false;
          break;
        }
        if (maxEdgeDist === null || Number(ed) > maxEdgeDist) maxEdgeDist = Number(ed);
      }
      return cloneRowWithOverrides(r, {
        frame: firstAdjFrame !== null ? firstAdjFrame : r.frame,
        message: keptLines.join('\n'),
        gap_details: keptGaps,
        roi_edge_dist: allGapsHaveDist ? maxEdgeDist : null,
      });
    }

    // Text fallback if structured gap_details are unavailable (supports compact & legacy formats)
    var msgLines = String(r.message || '').split(/\r?\n/);
    var parsedAnyLine = false;
    for (var mIdx = 0; mIdx < msgLines.length; mIdx++) {
      var line = msgLines[mIdx];
      var lm = line.match(/^\[([^\]]+)\]\s*Fr?([^|]+)\|\s*miss\s+Fr?([^|]+)\|\s*seen\s+Fr?([^\[\n]+)(.*)$/i)
        || line.match(/^\[([^\]]+)\]\s*appear at frame\s+([^|]+)\|\s*Missing at frame\s+([^|]+)\|\s*Seen at frame\s+([^\[\n]+)(.*)$/i);
      if (!lm) continue;
      parsedAnyLine = true;
      var pAll = extractFrameNumbersFromExpr(lm[2], 0);
      var mNums = filterNumsBySet(extractFrameNumbersFromExpr(lm[3], 0), allowedNumSet);
      var nAll = extractFrameNumbersFromExpr(lm[4], 0);
      if (!mNums.length) continue;
      if (firstAdjFrame === null && pAll.length) firstAdjFrame = pAll[pAll.length - 1];
      keptLines.push(
        '[' + lm[1] + '] Fr' + formatCompactFrameRanges(pAll) +
        ' | miss Fr' + formatCompactFrameRanges(mNums) +
        ' | seen Fr' + formatCompactFrameRanges(nAll) + (lm[5] || '')
      );
    }
    if (parsedAnyLine) {
      if (!keptLines.length) return null;
      return cloneRowWithOverrides(r, {
        frame: firstAdjFrame !== null ? firstAdjFrame : r.frame,
        message: keptLines.join('\n'),
      });
    }
  }

  var fr = r.frame != null ? String(r.frame) : '';
  return selectedSet[fr] ? r : null;
}

function getFrameFilteredRowsForSection(secKey) {
  var allSeqRows = getSequenceRows(secKey, selectedSequence);
  var st = getModernTableState(selectedSequence, secKey);
  var gf = getGlobalFilterState(selectedSequence);

  if (!st.applyFilter || !String(gf.appliedText || '').trim()) {
    return allSeqRows;
  }

  var availableFrames = getAvailableFrames(allSeqRows);
  var parsed = parseFrameRangeExpr(gf.appliedText, availableFrames);
  if (!parsed.active) return allSeqRows;

  if (secKey === 'tracking_attr') {
    var allowedNumSet = Object.create(null);
    for (var i = 0; i < parsed.frameNumbers.length; i++) {
      allowedNumSet[parsed.frameNumbers[i]] = true;
    }
    var filteredTrack = [];
    for (var j = 0; j < allSeqRows.length; j++) {
      var adj = filterTrackingAttrRowByAllowedFrames(allSeqRows[j], allowedNumSet, parsed.selectedSet);
      if (adj) filteredTrack.push(adj);
    }
    return filteredTrack;
  }

  if (secKey === 'ratio') {
    var allowedRatioSet = Object.create(null);
    for (var ri = 0; ri < parsed.frameNumbers.length; ri++) {
      allowedRatioSet[parsed.frameNumbers[ri]] = true;
    }
    var filteredRatio = [];
    for (var rj = 0; rj < allSeqRows.length; rj++) {
      var rr = allSeqRows[rj];
      if (!rr) continue;
      if (String(rr.error_type || '') === 'size_sync' && Array.isArray(rr.all_frames) && rr.all_frames.length) {
        var matchedAll = filterNumsBySet(rr.all_frames, allowedRatioSet);
        if (!matchedAll.length) continue;
        var curFrameNum = parseInt(String(rr.frame), 10);
        if (!isNaN(curFrameNum) && allowedRatioSet[curFrameNum]) {
          filteredRatio.push(rr);
        } else {
          filteredRatio.push(cloneRowWithOverrides(rr, { frame: matchedAll[0] }));
        }
        continue;
      }
      var rFr = rr.frame != null ? String(rr.frame) : '';
      if (parsed.selectedSet[rFr]) filteredRatio.push(rr);
    }
    return filteredRatio;
  }

  return allSeqRows.filter(function (r) {
    var fr = r && r.frame != null ? String(r.frame) : '';
    return Boolean(parsed.selectedSet[fr]);
  });
}

function applyRoiEdgeFilterToRow(r, st) {
  if (!r || !st || !st.hideRoiEdge) return { row: r, hidden: false };
  if (String(r.error_type || '') !== 'id_missing') return { row: r, hidden: false };
  var margin = Number(st.roiEdgeMargin);
  if (isNaN(margin)) return { row: r, hidden: false };

  if (Array.isArray(r.gap_details) && r.gap_details.length) {
    var keptGaps = [];
    var keptLines = [];
    var firstAdj = null;
    var droppedAny = false;
    for (var i = 0; i < r.gap_details.length; i++) {
      var g = r.gap_details[i];
      if (!g) continue;
      var gHidden = Boolean(
        g.crosses_roi ||
        (g.edge_dist != null && g.edge_dist !== '' && !isNaN(Number(g.edge_dist)) && Number(g.edge_dist) <= margin)
      );
      if (gHidden) {
        droppedAny = true;
        continue;
      }
      var prevAll = Array.isArray(g.prev_frames) ? g.prev_frames : [];
      var fMiss = Array.isArray(g.missing_frames) ? g.missing_frames : [];
      var nextAll = Array.isArray(g.next_frames) ? g.next_frames : [];
      if (firstAdj === null && prevAll.length) firstAdj = prevAll[prevAll.length - 1];
      var hint = g.hint_prefix
        ? (g.hint_prefix + fMiss.length + 'f, ego ' + (g.hint_ego || '') + ']')
        : '';
      keptGaps.push(g);
      keptLines.push(
        '[' + (g.sub || '') + '] Fr' + formatCompactFrameRanges(prevAll) +
        ' | miss Fr' + formatCompactFrameRanges(fMiss) +
        ' | seen Fr' + formatCompactFrameRanges(nextAll) + hint
      );
    }
    if (!keptGaps.length) {
      return { row: null, hidden: true };
    }
    if (!droppedAny) {
      return { row: r, hidden: false };
    }
    return {
      row: cloneRowWithOverrides(r, {
        frame: firstAdj !== null ? firstAdj : r.frame,
        message: keptLines.join('\n'),
        gap_details: keptGaps,
      }),
      hidden: false,
    };
  }

  if (r.roi_edge_dist == null || r.roi_edge_dist === '' || isNaN(Number(r.roi_edge_dist))) {
    return { row: r, hidden: false };
  }
  if (Number(r.roi_edge_dist) <= margin) {
    return { row: null, hidden: true };
  }
  return { row: r, hidden: false };
}

function getRoiAdjustedFrameRows(secKey) {
  var frameRows = getFrameFilteredRowsForSection(secKey);
  if (secKey !== 'tracking_attr') {
    return { rows: frameRows, roiHiddenCount: 0 };
  }
  var st = getModernTableState(selectedSequence, secKey);
  if (!st.hideRoiEdge) {
    return { rows: frameRows, roiHiddenCount: 0 };
  }
  var kept = [];
  var hiddenCount = 0;
  for (var i = 0; i < frameRows.length; i++) {
    var res = applyRoiEdgeFilterToRow(frameRows[i], st);
    if (res.hidden || !res.row) {
      hiddenCount += 1;
    } else {
      kept.push(res.row);
    }
  }
  return { rows: kept, roiHiddenCount: hiddenCount };
}

function getRowsBeforeSubclassForSection(secKey) {
  var st = getModernTableState(selectedSequence, secKey);
  var rows = getRoiAdjustedFrameRows(secKey).rows;

  if (st.errorType) {
    rows = rows.filter(function (r) { return String((r && r.error_type) || '') === st.errorType; });
  }
  if (st.objClass) {
    rows = rows.filter(function (r) { return getRowClass(r) === st.objClass; });
  }
  return rows;
}

function getAvailableSubclasses(rows) {
  var seen = Object.create(null);
  var list = [];
  for (var i = 0; i < (rows || []).length; i++) {
    var sub = getRowSubClass(rows[i]);
    if (sub && !seen[sub]) {
      seen[sub] = true;
      list.push(sub);
    }
  }
  list.sort(function (a, b) {
    return a.toUpperCase().localeCompare(b.toUpperCase());
  });
  return list;
}

function getBaseFilteredRawRowsForSection(secKey) {
  var st = getModernTableState(selectedSequence, secKey);
  var rows = getRowsBeforeSubclassForSection(secKey);

  if (secKey === 'ratio' && Array.isArray(st.subClasses) && st.subClasses.length > 0) {
    var subSet = Object.create(null);
    for (var sc = 0; sc < st.subClasses.length; sc++) {
      subSet[st.subClasses[sc]] = true;
    }
    rows = rows.filter(function (r) { return Boolean(subSet[getRowSubClass(r)]); });
  }
  return rows;
}

function getFilteredRawRowsForSection(secKey) {
  var st = getModernTableState(selectedSequence, secKey);
  var rows = getBaseFilteredRawRowsForSection(secKey);
  var selKeys = Object.keys(st.selectedFrames || {}).filter(function (k) {
    return Boolean(st.selectedFrames[k]);
  });
  if (selKeys.length > 0) {
    var anyMatched = rows.some(function (r) {
      var fr = r && r.frame != null ? String(r.frame).trim() : '';
      return Boolean(st.selectedFrames[fr]);
    });
    if (anyMatched) {
      rows = rows.filter(function (r) {
        var fr = r && r.frame != null ? String(r.frame).trim() : '';
        return Boolean(st.selectedFrames[fr]);
      });
    }
  }
  return rows;
}

function renderFilterFrameProcess(seqMeta) {
  var host = $('filterFrameProcess');
  if (!host) return;

  var gf = getGlobalFilterState(selectedSequence);
  var seqErrorFrames = getAllErrorFramesForSequence(selectedSequence);

  function refreshStatusAndPills() {
    var statusPill = host.querySelector('#ffpStatusPill');
    var filterInput = host.querySelector('#ffpFilterInput');

    var appliedTrim = String(gf.appliedText || '').trim();
    if (statusPill) {
      if (!appliedTrim) {
        statusPill.textContent = 'All frames shown';
        statusPill.style.background = '';
        statusPill.style.color = '';
      } else {
        var appliedCheckInfo = computeCheckFramesForExpr(selectedSequence, appliedTrim);
        var appliedCheckCount = appliedCheckInfo.checkNums.length;
        var checkUnit = appliedCheckCount === 1 ? 'frame check' : 'frames check';
        statusPill.innerHTML =
          'Applied: <strong class="ffp-applied-count">' +
          esc(appliedCheckCount + ' ' + checkUnit) +
          '</strong> matched (' + esc(appliedTrim) + ')';
        statusPill.style.background = 'var(--ok-bg)';
        statusPill.style.color = 'var(--ok)';
      }
    }

    var draftParsed = parseFrameRangeExpr(gf.filterInputText, seqErrorFrames);
    if (filterInput) {
      filterInput.classList.toggle('is-invalid', draftParsed.active && !draftParsed.valid);
    }
  }

  var seqState = ensureSeqState(selectedSequence);
  var work = seqState.work;
  var seqTotalFrames = getSequenceTotalFrames(selectedSequence);

  host.innerHTML =
    '<div class="ffp-head">' +
      '<div class="ffp-title-wrap">' +
        '<strong>' + UI_SVG_FILTER + '<span>Filter Frame Process</span></strong>' +
        '<span class="pill">Sequence Frames: ' + seqTotalFrames + '</span>' +
        '<span class="pill" id="ffpStatusPill"></span>' +
      '</div>' +
      '<div class="ffp-head-actions">' +
        '<button type="button" class="ffp-btn" id="ffpResetBtn">Clear Filter</button>' +
      '</div>' +
    '</div>' +

    '<div class="ffp-section">' +
      '<div class="ffp-calc-grid">' +
        '<div class="ffp-field">' +
          '<label for="ffpExcludeInput">Frames to Exclude (e.g. frame 3, frame 4, 5~7, 10...)</label>' +
          '<input type="text" class="ffp-input" id="ffpExcludeInput" autocomplete="one-time-code" aria-autocomplete="none" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-form-type="other" value="' + esc(gf.excludeText) + '" placeholder="e.g. frame 3, frame 4, frame 5, frame 6, frame 7..." />' +
        '</div>' +
        '<div class="ffp-field">' +
          '<label for="ffpFilterInput">Remaining Frames Filter Check (' + (seqTotalFrames <= 1 ? seqTotalFrames : (seqTotalFrames === 2 ? '1,2' : '1~' + seqTotalFrames)) + ', editable)</label>' +
          '<div class="ffp-output-row">' +
            '<input type="text" class="ffp-input ffp-text-input" id="ffpFilterInput" autocomplete="one-time-code" aria-autocomplete="none" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-form-type="other" value="' + esc(gf.filterInputText) + '" placeholder="e.g. frame 1, frame 2, frame 3 or 1,2,3,4~9..." />' +
            '<button type="button" class="ffp-btn" id="ffpCopyBtn"' + (String(gf.filterInputText || '').trim() ? '' : ' disabled') + '>Copy</button>' +
            '<button type="button" class="ffp-btn primary" id="ffpDoneBtn">Apply Filter</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';

  var excludeEl = host.querySelector('#ffpExcludeInput');
  var filterInputEl = host.querySelector('#ffpFilterInput');
  var copyBtn = host.querySelector('#ffpCopyBtn');
  var doneBtn = host.querySelector('#ffpDoneBtn');
  var resetBtn = host.querySelector('#ffpResetBtn');

  function updateCalculator() {
    var rem = computeRemainingFrames(gf.excludeText, seqTotalFrames);
    gf.filterInputText = rem;
    if (filterInputEl) filterInputEl.value = rem;
    if (copyBtn) copyBtn.disabled = !String(rem || '').trim();
    refreshStatusAndPills();
    scheduleMetaPanelRender();
  }

  if (excludeEl) {
    excludeEl.addEventListener('input', function () {
      gf.excludeText = this.value;
      scheduleSaveModernStateBySeq();
      updateCalculator();
    });
  }

  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var val = filterInputEl ? filterInputEl.value : '';
      if (!val) return;
      copyTextToClipboard(val).then(function (ok) {
        if (ok && copyBtn) {
          var oldText = copyBtn.textContent;
          copyBtn.textContent = '✓ Copied';
          setTimeout(function () {
            if (copyBtn) copyBtn.textContent = oldText;
          }, 1200);
        }
      });
    });
  }

  function applyFilterToSubscribedTables() {
    gf.appliedText = String(gf.filterInputText || '').trim();
    saveModernStateBySeq();
    if (typeof syncFrameFiltersToAdoBridge === 'function') syncFrameFiltersToAdoBridge();
    refreshStatusAndPills();
    renderMetaPanel();
    refreshAllModernSectionCards();
  }

  if (filterInputEl) {
    filterInputEl.addEventListener('input', function () {
      gf.filterInputText = this.value;
      if (copyBtn) copyBtn.disabled = !String(this.value || '').trim();
      scheduleSaveModernStateBySeq();
      refreshStatusAndPills();
      scheduleMetaPanelRender();
    });
    filterInputEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyFilterToSubscribedTables();
      }
    });
  }

  if (doneBtn) {
    doneBtn.addEventListener('click', applyFilterToSubscribedTables);
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', function () {
      gf.excludeText = '';
      gf.filterInputText = '';
      gf.appliedText = '';
      if (excludeEl) excludeEl.value = '';
      if (filterInputEl) {
        filterInputEl.value = '';
        filterInputEl.classList.remove('is-invalid');
      }
      if (copyBtn) copyBtn.disabled = true;
      saveModernStateBySeq();
      if (typeof syncFrameFiltersToAdoBridge === 'function') syncFrameFiltersToAdoBridge();
      refreshStatusAndPills();
      renderMetaPanel();
      refreshAllModernSectionCards();
    });
  }

  refreshStatusAndPills();
}

var modernCardRefreshers = [];

function refreshAllModernSectionCards() {
  for (var i = 0; i < modernCardRefreshers.length; i++) {
    modernCardRefreshers[i]({ animate: true });
  }
  updateTopCombinedCsvButton();
}

function swapBodyWithSmoothSlide(bodyEl, nextHtml, animate) {
  if (!bodyEl) return;
  if (bodyEl._lastBodyHtml === nextHtml) return;
  bodyEl._lastBodyHtml = nextHtml;
  if (!animate) {
    bodyEl.innerHTML = nextHtml;
    return;
  }
  if (bodyEl._slideTimer) {
    clearTimeout(bodyEl._slideTimer);
    bodyEl._slideTimer = null;
  }
  var rect = typeof bodyEl.getBoundingClientRect === 'function' ? bodyEl.getBoundingClientRect() : null;
  var prevH = rect ? rect.height : Number(bodyEl.offsetHeight || 0);

  bodyEl.style.height = '';
  bodyEl.style.overflow = '';
  bodyEl.style.transition = '';
  bodyEl.innerHTML = nextHtml;

  var nextH = Number(bodyEl.scrollHeight || 0);
  if (prevH > 0 && nextH > 0 && Math.abs(prevH - nextH) > 2 && typeof requestAnimationFrame === 'function') {
    bodyEl.style.overflow = 'hidden';
    bodyEl.style.height = prevH + 'px';
    bodyEl.style.transition = 'none';
    void bodyEl.offsetHeight;
    requestAnimationFrame(function () {
      bodyEl.style.transition = 'height 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
      bodyEl.style.height = nextH + 'px';
    });
    bodyEl._slideTimer = setTimeout(function () {
      bodyEl.style.height = '';
      bodyEl.style.overflow = '';
      bodyEl.style.transition = '';
      bodyEl._slideTimer = null;
    }, 300);
  }
  var firstChild = bodyEl.firstElementChild;
  if (firstChild && firstChild.classList) {
    firstChild.classList.add('sec-table-fade');
  }
}

function updateTopCombinedCsvButton() {
  var topCsvBtn = $('csvBtn');
  if (!topCsvBtn || !lastData || !selectedSequence) return;
  var total = 0;
  for (var i = 0; i < MODERN_SECTIONS.length; i++) {
    total += getFilteredRawRowsForSection(MODERN_SECTIONS[i].key).length;
  }
  topCsvBtn.disabled = total === 0;
}

function findRawFileForSequence(seqName) {
  if (!seqName || !loadedRawFiles.length) return null;
  for (var i = 0; i < loadedRawFiles.length; i++) {
    var item = loadedRawFiles[i];
    if (!item || !item.data) continue;
    var payload = (item.data.payload && typeof item.data.payload === 'object') ? item.data.payload : item.data;
    if (String(payload.sequenceName || '') === String(seqName)) return item;
    if (String(payload.sequenceId || '') === String(seqName)) return item;
  }
  for (var j = 0; j < loadedRawFiles.length; j++) {
    var item2 = loadedRawFiles[j];
    var baseName = String((item2 && item2.name) || '').replace(/\.json$/i, '');
    if (baseName === String(seqName)) return item2;
  }
  return loadedRawFiles.length === 1 ? loadedRawFiles[0] : null;
}

function getHeadingRuleCandidates(rows) {
  var PRIORITY_CIRCLE = { bollard: true, bollard_circle: true, pillar_circle: true };
  var PRIORITY_SQUARE = { cone: true };
  var byTid = Object.create(null);
  var order = [];
  for (var i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    if (!r || (r.error_type !== 'heading_rule' && r.error_type !== 'pillar_heading')) continue;
    var tid = r.tracking_id == null ? '' : String(r.tracking_id).trim();
    if (!tid) continue;
    var subRaw = getRowSubClass(r);
    var msg = String(r.message || '');
    var isPillarErr = r.error_type === 'pillar_heading';
    var isNearSquareMsg = /near-sq|4-way\s+Alt\+2/i.test(msg);
    var isParallelMsg = /parallel heading/i.test(msg);
    var needsSwap = /swap\s+L↔W|length\s*\([^)]+\)\s*[<>]\s*width/i.test(msg);
    if (!byTid[tid]) {
      var isCircle = Boolean(PRIORITY_CIRCLE[subRaw]);
      var isSquare = Boolean(PRIORITY_SQUARE[subRaw]);
      var isPriority = isCircle || isSquare;
      byTid[tid] = {
        tid: tid,
        subClass: subRaw,
        subLabel: formatSubClassLabel(subRaw) || (isPillarErr ? 'Pillar' : 'Parking Obstacle'),
        isPriority: isPriority,
        isCircle: isCircle,
        isSquare: isSquare,
        isPillarErr: isPillarErr,
        isNearSquare: isNearSquareMsg,
        isParallel: isParallelMsg,
        needsSwap: needsSwap,
        shortcut: '',
        frames: [],
        frameSet: Object.create(null),
      };
      order.push(byTid[tid]);
    } else {
      if (isNearSquareMsg) byTid[tid].isNearSquare = true;
      if (isParallelMsg) byTid[tid].isParallel = true;
      if (needsSwap) byTid[tid].needsSwap = true;
    }
    var fr = r.frame == null ? '' : String(r.frame);
    if (fr && !byTid[tid].frameSet[fr]) {
      byTid[tid].frameSet[fr] = true;
      byTid[tid].frames.push(fr);
    }
  }
  for (var j = 0; j < order.length; j++) {
    var c = order[j];
    if (c.isCircle) {
      c.shortcut = 'Alt+1 (0° to ego)';
    } else if (c.isSquare) {
      c.shortcut = 'Alt+2 (head +X)';
    } else if (c.isNearSquare && !c.needsSwap) {
      c.shortcut = '4-way Alt+2 (L↔W safe)';
    } else if (c.isParallel && !c.needsSwap) {
      c.shortcut = 'Parallel Majority (180°)';
    } else if (c.isPillarErr) {
      c.shortcut = c.needsSwap ? 'Swap L↔W & Align +X' : 'Align +X';
    } else {
      c.shortcut = c.needsSwap ? 'Swap L↔W (Alt+3 / Alt+2)' : 'Alt+3 / Alt+2';
    }
  }
  order.sort(function (a, b) {
    if (a.isPriority !== b.isPriority) return a.isPriority ? -1 : 1;
    var na = Number(a.tid), nb = Number(b.tid);
    if (!isNaN(na) && !isNaN(nb)) return na - nb;
    return a.tid.localeCompare(b.tid);
  });
  return order;
}

function openConfirmModal(opts) {
  var oldModal = document.querySelector('.modal-backdrop');
  if (oldModal && oldModal.parentNode) oldModal.parentNode.removeChild(oldModal);

  var backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');

  var rawTitle = String(opts.title || '');
  var isWarnModal = rawTitle.indexOf('⚠️') === 0;
  var cleanTitle = isWarnModal ? rawTitle.replace(/^⚠️\s*/, '') : rawTitle;
  var confirmCls = opts.confirmClass || 'primary';
  backdrop.innerHTML =
    '<div class="modal-card">' +
      '<h3 class="modal-title">' +
        (isWarnModal ? ('<span class="modal-warn-icon" aria-hidden="true">' + UI_SVG_WARN + '</span>') : '') +
        '<span>' + esc(cleanTitle) + '</span>' +
      '</h3>' +
      '<p class="modal-desc">' + opts.descHtml + '</p>' +
      (opts.listHtml ? '<div class="modal-id-list">' + opts.listHtml + '</div>' : '') +
      (opts.warnHtml ? '<div class="modal-warn-box">' + opts.warnHtml + '</div>' : '') +
      '<div class="modal-actions">' +
        '<button type="button" class="secondary modal-cancel-btn">Cancel</button>' +
        '<button type="button" class="' + esc(confirmCls) + ' modal-confirm-btn">' + esc(opts.confirmText || 'Confirm') + '</button>' +
      '</div>' +
    '</div>';

  function close() {
    document.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  }
  function onKeyDown(e) {
    if (e.key === 'Escape') close();
  }

  document.addEventListener('keydown', onKeyDown);
  backdrop.querySelector('.modal-cancel-btn').addEventListener('click', close);
  backdrop.addEventListener('click', function (e) {
    if (e.target === backdrop) close();
  });
  backdrop.querySelector('.modal-confirm-btn').addEventListener('click', function () {
    close();
    if (opts.onConfirm) opts.onConfirm();
  });

  document.body.appendChild(backdrop);
}

function showActionWarningModal(opts) {
  openConfirmModal({
    title: opts.title,
    descHtml: opts.descHtml,
    listHtml: opts.listHtml || '',
    warnHtml: opts.warnHtml || '',
    confirmText: opts.confirmText || 'Continue',
    confirmClass: opts.confirmClass || 'primary',
    onConfirm: opts.onConfirm,
  });
}

function showBatchFixConfirmModal(opts) {
  var warnHtml =
    '<strong>Important Synchronization Notice:</strong>' +
    '<ul>' +
      '<li>Please make sure you have clicked <strong>Save</strong> on <strong>https://ado.treed.ai</strong> before applying so unsaved browser edits do not overwrite this fix.</li>' +
      '<li>' + esc(opts.writeNote) + '</li>' +
      '<li>After completion, this tool will automatically reload validation checks, and you should refresh (F5) or reload the sequence on <strong>https://ado.treed.ai</strong>.</li>' +
    '</ul>';
  openConfirmModal({
    title: opts.title,
    descHtml: opts.descHtml,
    listHtml: opts.listHtml,
    warnHtml: warnHtml,
    confirmText: 'Yes, Apply for All Frames',
    confirmClass: 'primary',
    onConfirm: opts.onConfirm,
  });
}

function showHeadingFixConfirmModal(seqName, selectedItems, onConfirm) {
  var listHtml = selectedItems.map(function (it) {
    return (
      '<div>• <strong>ID #' + esc(it.tid) + '</strong> (' + esc(it.subLabel) + ') — ' +
      esc(it.shortcut) + ' across ' + it.frames.length + ' flagged frame(s)</div>'
    );
  }).join('');

  showBatchFixConfirmModal({
    title: 'Confirm Auto-Fix Heading Across All Frames',
    descHtml:
      'Are you sure you want to apply this heading alignment change for <strong>' + selectedItems.length +
      ' selected ID(s)</strong> across all frames in sequence <code>' + esc(seqName) + '</code>?',
    listHtml: listHtml,
    writeNote: 'This action writes the updated orientation JSON files directly to the Bridge server for all affected frames.',
    onConfirm: onConfirm,
  });
}

function renderHeadingFixPanel(card, allSeqRows) {
  var host = card.querySelector('.heading-fix-host');
  if (!host) return;
  var candidates = getHeadingRuleCandidates(allSeqRows);
  var seqFeedback = (headingFixFeedback && headingFixFeedback.seq === selectedSequence) ? headingFixFeedback : null;

  if (!candidates.length && !seqFeedback) {
    host.innerHTML = '';
    return;
  }

  if (!candidates.length && seqFeedback) {
    host.innerHTML =
      '<div class="heading-fix-feedback' + (seqFeedback.ok ? '' : ' error') + '">' +
        esc(seqFeedback.message) +
      '</div>';
    return;
  }

  var selectedMap = Object.create(null);
  for (var i = 0; i < candidates.length; i++) {
    selectedMap[candidates[i].tid] = true;
  }

  var hasPriority = candidates.some(function (c) { return c.isPriority; });

  host.innerHTML =
    '<div class="heading-fix-panel">' +
      '<div class="heading-fix-head">' +
        '<div class="heading-fix-title">' +
          '<span>Auto-Fix Heading Alignment (Alt+1 / Alt+2 / Alt+3 / Smart Pillar)</span>' +
          '<span class="pill">' + candidates.length + ' ID(s) with fixable heading errors</span>' +
        '</div>' +
        '<div class="heading-fix-actions">' +
          (hasPriority ? '<button type="button" class="hf-prio-btn">Select Bollard &amp; Cone</button>' : '') +
          '<button type="button" class="hf-all-btn">Select All</button>' +
          '<button type="button" class="hf-clear-btn">Clear</button>' +
          '<button type="button" class="primary hf-apply-btn"></button>' +
        '</div>' +
      '</div>' +
      '<div class="heading-fix-notice">' +
        '<strong>Note:</strong> This tool does not sync live browser memory with <strong>https://ado.treed.ai</strong>. ' +
        'Please click <strong>Save</strong> on the web tool first before applying. Once applied, refresh (F5) or reload the sequence on <strong>https://ado.treed.ai</strong> (and reload the .json file if working offline).' +
      '</div>' +
      (seqFeedback
        ? '<div class="heading-fix-feedback' + (seqFeedback.ok ? '' : ' error') + '">' + esc(seqFeedback.message) + '</div>'
        : '') +
      '<div class="heading-fix-chips"></div>' +
    '</div>';

  var chipsHost = host.querySelector('.heading-fix-chips');
  var applyBtn = host.querySelector('.hf-apply-btn');

  function syncChipsAndBtn() {
    var selectedCount = 0;
    chipsHost.innerHTML = candidates.map(function (c) {
      var checked = Boolean(selectedMap[c.tid]);
      if (checked) selectedCount++;
      return (
        '<label class="heading-id-chip' + (checked ? ' is-selected' : '') + '">' +
          '<input type="checkbox" class="hf-chk" data-tid="' + esc(c.tid) + '"' + (checked ? ' checked' : '') + ' />' +
          '<span><strong>#' + esc(c.tid) + '</strong> · ' + esc(c.subLabel) + ' · ' + esc(c.shortcut) + ' (' + c.frames.length + 'f)</span>' +
          (c.isPriority ? '<span class="prio-badge">Priority</span>' : '') +
        '</label>'
      );
    }).join('');

    var chks = chipsHost.querySelectorAll('.hf-chk');
    for (var k = 0; k < chks.length; k++) {
      chks[k].addEventListener('change', function () {
        selectedMap[this.getAttribute('data-tid')] = this.checked;
        syncChipsAndBtn();
      });
    }

    if (applyBtn) {
      applyBtn.disabled = headingFixBusy || selectedCount === 0;
      applyBtn.textContent = headingFixBusy
        ? 'Applying Fix...'
        : 'Apply Heading Fix (' + selectedCount + ' ID' + (selectedCount === 1 ? '' : 's') + ')';
    }
  }

  var prioBtn = host.querySelector('.hf-prio-btn');
  if (prioBtn) {
    prioBtn.addEventListener('click', function () {
      for (var i = 0; i < candidates.length; i++) {
        selectedMap[candidates[i].tid] = candidates[i].isPriority;
      }
      syncChipsAndBtn();
    });
  }
  host.querySelector('.hf-all-btn').addEventListener('click', function () {
    for (var i = 0; i < candidates.length; i++) {
      selectedMap[candidates[i].tid] = true;
    }
    syncChipsAndBtn();
  });
  host.querySelector('.hf-clear-btn').addEventListener('click', function () {
    for (var i = 0; i < candidates.length; i++) {
      selectedMap[candidates[i].tid] = false;
    }
    syncChipsAndBtn();
  });

  applyBtn.addEventListener('click', function () {
    if (headingFixBusy) return;
    var chosen = candidates.filter(function (c) { return Boolean(selectedMap[c.tid]); });
    if (!chosen.length) return;
    var rawFile = findRawFileForSequence(selectedSequence);
    if (!rawFile) {
      headingFixFeedback = {
        seq: selectedSequence,
        ok: false,
        message: 'Could not find the raw sequence JSON file for "' + selectedSequence + '". Please drop the .json file again.',
      };
      renderHeadingFixPanel(card, allSeqRows);
      return;
    }

    showHeadingFixConfirmModal(selectedSequence, chosen, function () {
      headingFixBusy = true;
      headingFixFeedback = null;
      syncChipsAndBtn();
      fetch('/api/fix_heading', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          raw_file: rawFile,
          tracking_ids: chosen.map(function (c) { return c.tid; }),
          scope: 'all',
        }),
      })
        .then(function (resp) {
          return resp.json().then(function (body) {
            if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
            return body;
          });
        })
        .then(function (res) {
          headingFixBusy = false;
          headingFixFeedback = {
            seq: selectedSequence,
            ok: true,
            message: 'Updated heading alignment for ' + Number(res.updated_objects || 0) +
              ' object(s) across ' + Number(res.updated_frames || 0) +
              ' frame(s). Checks reloaded. Please refresh (F5) or reopen this sequence on https://ado.treed.ai.',
          };
          runAllChecks();
        })
        .catch(function (err) {
          headingFixBusy = false;
          headingFixFeedback = {
            seq: selectedSequence,
            ok: false,
            message: 'Failed to apply heading fix: ' + (err && err.message ? err.message : 'Unknown error'),
          };
          renderHeadingFixPanel(card, allSeqRows);
        });
    });
  });

  syncChipsAndBtn();
}

function getTcNullCandidates(rows) {
  var byTid = Object.create(null);
  var order = [];
  for (var i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    if (!r || String(r.error_type || '') !== 'tc_null') continue;
    var tid = r.tracking_id == null ? '' : String(r.tracking_id).trim();
    if (!tid) continue;
    if (!byTid[tid]) {
      byTid[tid] = {
        tid: tid,
        cls: getRowClass(r),
        sub: formatSubClassLabel(getRowSubClass(r)),
        frames: [],
        frameSet: Object.create(null),
        cameras: [],
        camSet: Object.create(null),
        count: 0,
      };
      order.push(byTid[tid]);
    }
    var item = byTid[tid];
    item.count += 1;
    var fStr = r.frame == null ? '' : String(r.frame).trim();
    if (fStr && !item.frameSet[fStr]) {
      item.frameSet[fStr] = true;
      item.frames.push(fStr);
    }
    var camStr = r.camera == null ? '' : String(r.camera).trim();
    if (camStr && !item.camSet[camStr]) {
      item.camSet[camStr] = true;
      item.cameras.push(camStr);
    }
  }
  order.sort(function (a, b) {
    var na = Number(a.tid), nb = Number(b.tid);
    if (!isNaN(na) && !isNaN(nb)) return na - nb;
    return a.tid.localeCompare(b.tid);
  });
  return order;
}

function showTcNullFixConfirmModal(seqName, selectedItems, onConfirm) {
  var listHtml = selectedItems.map(function (it) {
    var label = it.sub || it.cls;
    var camsText = it.cameras.length ? ' · cameras: ' + it.cameras.join(', ') : '';
    return (
      '<div>• <strong>ID #' + esc(it.tid) + '</strong> (' + esc(label) + ') — ' +
      'truncation = 0' + esc(camsText) + ' across ' + it.frames.length + ' flagged frame(s)</div>'
    );
  }).join('');

  showBatchFixConfirmModal({
    title: 'Confirm Auto-Fix tc_null Across All Frames',
    descHtml:
      'Are you sure you want to set <strong>truncation = 0</strong> for <strong>' + selectedItems.length +
      ' selected ID(s)</strong> across all frames in sequence <code>' + esc(seqName) + '</code>?',
    listHtml: listHtml,
    writeNote: 'This action writes the updated truncation = 0 JSON files directly to the Bridge server for all affected frames.',
    onConfirm: onConfirm,
  });
}

function renderTcNullFixPanel(card, allSeqRows) {
  var host = card.querySelector('.heading-fix-host');
  if (!host) return;

  var candidates = getTcNullCandidates(allSeqRows);
  var seqFeedback = (tcNullFixFeedback && tcNullFixFeedback.seq === selectedSequence) ? tcNullFixFeedback : null;

  if (!candidates.length && !seqFeedback) {
    host.innerHTML = '';
    return;
  }

  if (!candidates.length && seqFeedback) {
    host.innerHTML =
      '<div class="heading-fix-feedback' + (seqFeedback.ok ? '' : ' error') + '">' +
        esc(seqFeedback.message) +
      '</div>';
    return;
  }

  var selectedMap = Object.create(null);
  for (var i = 0; i < candidates.length; i++) {
    selectedMap[candidates[i].tid] = true;
  }

  host.innerHTML =
    '<div class="heading-fix-panel">' +
      '<div class="heading-fix-head">' +
        '<div class="heading-fix-title">' +
          '<span>Auto-Fix Camera Truncation (Set tc_null = 0)</span>' +
          '<span class="pill">' + candidates.length + ' ID(s) with tc_null errors</span>' +
        '</div>' +
        '<div class="heading-fix-actions">' +
          '<button type="button" class="tc-all-btn">Select All</button>' +
          '<button type="button" class="tc-clear-btn">Clear</button>' +
          '<button type="button" class="primary tc-apply-btn"></button>' +
        '</div>' +
      '</div>' +
      '<div class="heading-fix-notice">' +
        '<strong>Note:</strong> This tool does not sync live browser memory with <strong>https://ado.treed.ai</strong>. ' +
        'Please click <strong>Save</strong> on the web tool first before applying. Once applied, refresh (F5) or reload the sequence on <strong>https://ado.treed.ai</strong> (and reload the .json file if working offline).' +
      '</div>' +
      (seqFeedback
        ? '<div class="heading-fix-feedback' + (seqFeedback.ok ? '' : ' error') + '">' + esc(seqFeedback.message) + '</div>'
        : '') +
      '<div class="heading-fix-chips"></div>' +
    '</div>';

  var chipsHost = host.querySelector('.heading-fix-chips');
  var applyBtn = host.querySelector('.tc-apply-btn');

  function syncChipsAndBtn() {
    var selectedCount = 0;
    chipsHost.innerHTML = candidates.map(function (c) {
      var checked = Boolean(selectedMap[c.tid]);
      if (checked) selectedCount++;
      var label = c.sub || c.cls;
      var camText = c.cameras.length ? ' · ' + c.cameras.join(', ') : '';
      return (
        '<label class="heading-id-chip' + (checked ? ' is-selected' : '') + '">' +
          '<input type="checkbox" class="tc-id-chk" data-tid="' + esc(c.tid) + '"' + (checked ? ' checked' : '') + ' />' +
          '<span><strong>#' + esc(c.tid) + '</strong> · ' + esc(label) + esc(camText) + ' (' + c.frames.length + 'f)</span>' +
        '</label>'
      );
    }).join('');

    var chks = chipsHost.querySelectorAll('.tc-id-chk');
    for (var k = 0; k < chks.length; k++) {
      chks[k].addEventListener('change', function () {
        selectedMap[this.getAttribute('data-tid')] = this.checked;
        syncChipsAndBtn();
      });
    }

    if (applyBtn) {
      applyBtn.disabled = tcNullFixBusy || selectedCount === 0;
      applyBtn.textContent = tcNullFixBusy
        ? 'Applying Fix...'
        : 'Apply tc_null Fix (' + selectedCount + ' ID' + (selectedCount === 1 ? '' : 's') + ')';
    }
  }

  host.querySelector('.tc-all-btn').addEventListener('click', function () {
    for (var i = 0; i < candidates.length; i++) {
      selectedMap[candidates[i].tid] = true;
    }
    syncChipsAndBtn();
  });
  host.querySelector('.tc-clear-btn').addEventListener('click', function () {
    for (var i = 0; i < candidates.length; i++) {
      selectedMap[candidates[i].tid] = false;
    }
    syncChipsAndBtn();
  });

  applyBtn.addEventListener('click', function () {
    if (tcNullFixBusy) return;
    var chosen = candidates.filter(function (c) { return Boolean(selectedMap[c.tid]); });
    if (!chosen.length) return;
    var rawFile = findRawFileForSequence(selectedSequence);
    if (!rawFile) {
      tcNullFixFeedback = {
        seq: selectedSequence,
        ok: false,
        message: 'Could not find the raw sequence JSON file for "' + selectedSequence + '". Please drop the .json file again.',
      };
      renderTcNullFixPanel(card, allSeqRows);
      return;
    }

    showTcNullFixConfirmModal(selectedSequence, chosen, function () {
      tcNullFixBusy = true;
      tcNullFixFeedback = null;
      syncChipsAndBtn();
      fetch('/api/fix_tc_null', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          raw_file: rawFile,
          tracking_ids: chosen.map(function (c) { return c.tid; }),
        }),
      })
        .then(function (resp) {
          return resp.json().then(function (body) {
            if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
            return body;
          });
        })
        .then(function (res) {
          tcNullFixBusy = false;
          tcNullFixFeedback = {
            seq: selectedSequence,
            ok: true,
            message: 'Set truncation = 0 for ' + Number(res.updated_objects || 0) +
              ' object(s) across ' + Number(res.updated_frames || 0) +
              ' frame(s). Checks reloaded. Please refresh (F5) or reopen this sequence on https://ado.treed.ai.',
          };
          runAllChecks();
        })
        .catch(function (err) {
          tcNullFixBusy = false;
          tcNullFixFeedback = {
            seq: selectedSequence,
            ok: false,
            message: 'Failed to apply tc_null fix: ' + (err && err.message ? err.message : 'Unknown error'),
          };
          renderTcNullFixPanel(card, allSeqRows);
        });
    });
  });

  syncChipsAndBtn();
}

var customSelectDocBound = false;

function closeAllCustomSelects(exceptWrap) {
  if (typeof document === 'undefined' || !document.querySelectorAll) return;
  var openWraps = document.querySelectorAll('.ui-select.is-open');
  for (var i = 0; i < openWraps.length; i++) {
    var w = openWraps[i];
    if (exceptWrap && w === exceptWrap) continue;
    w.classList.remove('is-open');
    var trg = w.querySelector('.ui-select-trigger');
    if (trg) trg.setAttribute('aria-expanded', 'false');
  }
}

function bindGlobalCustomSelectDismiss() {
  if (customSelectDocBound || typeof document === 'undefined' || !document.addEventListener) return;
  customSelectDocBound = true;
  document.addEventListener('click', function (e) {
    var inside = e && e.target && e.target.closest ? e.target.closest('.ui-select') : null;
    closeAllCustomSelects(inside || null);
  });
  document.addEventListener('keydown', function (e) {
    if (e && e.key === 'Escape') {
      closeAllCustomSelects(null);
    }
  });
}

function splitOptionLabelAndCount(text) {
  var m = String(text || '').match(/^(.*?)\s*\((\d+)\)\s*$/);
  if (!m) return { label: String(text || ''), count: null };
  return { label: m[1].trim(), count: Number(m[2]) };
}

function syncCustomSelect(nativeSel) {
  if (!nativeSel || !nativeSel._uiWrap) return;
  var wrap = nativeSel._uiWrap;
  var trigger = wrap.querySelector('.ui-select-trigger');
  var valueEl = wrap.querySelector('.ui-select-value');
  var listEl = wrap.querySelector('.ui-select-scroll');
  if (trigger) {
    trigger.disabled = Boolean(nativeSel.disabled);
    if (nativeSel.disabled && wrap.classList.contains('is-open')) {
      wrap.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
    }
  }

  var opts = [];
  if (nativeSel.options && nativeSel.options.length != null) {
    for (var i = 0; i < nativeSel.options.length; i++) {
      opts.push({
        value: String(nativeSel.options[i].value || ''),
        text: String(nativeSel.options[i].textContent || nativeSel.options[i].innerText || ''),
        selected: Boolean(nativeSel.options[i].selected),
      });
    }
  }
  var curVal = nativeSel.value != null ? String(nativeSel.value) : '';
  var selectedText = '';
  for (var j = 0; j < opts.length; j++) {
    if (opts[j].value === curVal || opts[j].selected) {
      selectedText = opts[j].text;
      if (opts[j].value === curVal) break;
    }
  }
  if (!selectedText && opts.length) selectedText = opts[0].text;
  if (valueEl) valueEl.textContent = selectedText;

  if (!listEl) return;
  var checkSvg = '<svg class="ui-select-opt-check" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 8.5 6.5 12 13 4.5"></polyline></svg>';
  listEl.innerHTML = opts.map(function (opt) {
    var isSel = opt.value === curVal || (curVal === '' && opt.value === '');
    if (curVal !== '') isSel = opt.value === curVal;
    var parts = splitOptionLabelAndCount(opt.text);
    var zeroCls = (parts.count === 0 && opt.value !== '') ? ' is-zero' : '';
    return (
      '<button type="button" role="option" class="ui-select-option' + (isSel ? ' is-selected' : '') + zeroCls + '" data-val="' + esc(opt.value) + '" aria-selected="' + (isSel ? 'true' : 'false') + '">' +
        '<span class="ui-select-opt-main">' + checkSvg + '<span>' + esc(parts.label) + '</span></span>' +
        (parts.count !== null ? '<span class="ui-select-opt-count">' + parts.count + '</span>' : '') +
      '</button>'
    );
  }).join('');

  var optBtns = listEl.querySelectorAll('.ui-select-option');
  for (var k = 0; k < optBtns.length; k++) {
    optBtns[k].addEventListener('click', function (e) {
      e.stopPropagation();
      var nextVal = this.getAttribute('data-val') || '';
      var changed = String(nativeSel.value || '') !== nextVal;
      nativeSel.value = nextVal;
      closeAllCustomSelects(null);
      syncCustomSelect(nativeSel);
      if (changed) {
        var ev;
        if (typeof Event === 'function') {
          ev = new Event('change', { bubbles: true });
        } else if (document.createEvent) {
          ev = document.createEvent('Event');
          ev.initEvent('change', true, false);
        }
        if (ev && typeof nativeSel.dispatchEvent === 'function') {
          nativeSel.dispatchEvent(ev);
        }
      }
    });
  }
}

function enhanceCustomSelect(nativeSel) {
  if (!nativeSel || nativeSel._uiWrap || !nativeSel.parentNode || typeof document.createElement !== 'function') return;
  bindGlobalCustomSelectDismiss();

  var wrap = document.createElement('div');
  wrap.className = 'ui-select';
  var chevronSvg = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 6 8 10 12 6"></polyline></svg>';
  wrap.innerHTML =
    '<button type="button" class="ui-select-trigger" aria-haspopup="listbox" aria-expanded="false"' + (nativeSel.title ? ' title="' + esc(nativeSel.title) + '"' : '') + '>' +
      '<span class="ui-select-value"></span>' +
      '<span class="ui-select-chevron" aria-hidden="true">' + chevronSvg + '</span>' +
    '</button>' +
    '<div class="ui-select-dropdown">' +
      '<div class="ui-select-dropdown-inner">' +
        '<div class="ui-select-scroll" role="listbox"></div>' +
      '</div>' +
    '</div>';

  var parent = nativeSel.parentNode;
  if (typeof parent.insertBefore === 'function' && typeof wrap.appendChild === 'function') {
    parent.insertBefore(wrap, nativeSel);
    nativeSel.classList.add('ui-native-select');
    nativeSel.setAttribute('tabindex', '-1');
    nativeSel.setAttribute('aria-hidden', 'true');
    wrap.appendChild(nativeSel);
    nativeSel._uiWrap = wrap;

    var trigger = wrap.querySelector('.ui-select-trigger');
    if (trigger) {
      trigger.addEventListener('click', function (e) {
        e.stopPropagation();
        if (nativeSel.disabled) return;
        var willOpen = !wrap.classList.contains('is-open');
        closeAllCustomSelects(willOpen ? wrap : null);
        wrap.classList.toggle('is-open', willOpen);
        this.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      });
    }
    syncCustomSelect(nativeSel);
  }
}

function buildSectionFooterSummary(rows) {
  var frameSet = Object.create(null);
  var frameNums = [];
  var idSet = Object.create(null);
  var idList = [];

  for (var i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    if (!r) continue;
    if (r.frame != null && r.frame !== '') {
      var fNum = parseInt(String(r.frame), 10);
      if (!isNaN(fNum) && fNum > 0 && !frameSet[fNum]) {
        frameSet[fNum] = true;
        frameNums.push(fNum);
      }
    }
    if (r.tracking_id != null) {
      var tidParts = String(r.tracking_id).split(',');
      for (var tp = 0; tp < tidParts.length; tp++) {
        var tid = tidParts[tp].trim();
        if (tid && tid !== '-' && !idSet[tid]) {
          idSet[tid] = true;
          idList.push(tid);
        }
      }
    }
  }

  frameNums.sort(function (a, b) { return a - b; });
  idList.sort(function (a, b) {
    var aDig = /^\d+$/.test(a);
    var bDig = /^\d+$/.test(b);
    if (aDig && bDig) return Number(a) - Number(b);
    if (aDig) return -1;
    if (bDig) return 1;
    return a.localeCompare(b);
  });

  var framesCompact = frameNums.length ? formatCompactFrameRanges(frameNums) : '';
  var idsDisplay = idList.join(', ');
  var idsCopy = idList.join(',');

  return {
    frameCount: frameNums.length,
    framesCompact: framesCompact,
    idCount: idList.length,
    idsDisplay: idsDisplay,
    idsCopy: idsCopy,
  };
}

function buildErrorRowSig(secKey, r) {
  if (!r) return '';
  return [
    secKey || '',
    r.frame != null ? String(r.frame) : '',
    r.tracking_id != null ? String(r.tracking_id) : '',
    r.error_type != null ? String(r.error_type) : '',
    r.message != null ? String(r.message) : '',
  ].join('|');
}

function renderModernSectionCard(sec) {
  var st = getModernTableState(selectedSequence, sec.key);
  var allSeqRows = getSequenceRows(sec.key, selectedSequence);
  var allErrTypes = {};
  for (var i = 0; i < allSeqRows.length; i++) {
    var et = allSeqRows[i] && allSeqRows[i].error_type ? String(allSeqRows[i].error_type) : '';
    if (et) allErrTypes[et] = (allErrTypes[et] || 0) + 1;
  }
  var sortedTypes = Object.keys(allErrTypes).sort();
  if (st.errorType && !Object.prototype.hasOwnProperty.call(allErrTypes, st.errorType)) {
    st.errorType = '';
    saveModernStateBySeq();
  }
  if (st.objClass && TOOLORG_CLASSES.indexOf(st.objClass) === -1) {
    st.objClass = '';
    saveModernStateBySeq();
  }

  var groupIdMinHtml = sec.key === 'ratio'
    ? '<label class="group-toggle' + (st.groupIdMin ? ' is-active' : '') + '" title="Keep each tracking ID error once at its minimum offending frame">' +
        '<input type="checkbox" class="modern-group-idmin-chk"' + (st.groupIdMin ? ' checked' : '') + ' />' +
        '<span>Group ID min</span>' +
      '</label>'
    : '';

  var roiMargins = [
    { v: 0, lbl: '≤ 0m (Cross ROI)' },
    { v: 1, lbl: '≤ 1.0m' },
    { v: 1.5, lbl: '≤ 1.5m' },
    { v: 2, lbl: '≤ 2.0m' },
    { v: 3, lbl: '≤ 3.0m' },
    { v: 4, lbl: '≤ 4.0m' },
    { v: 5, lbl: '≤ 5.0m' },
  ];
  var roiEdgeFilterHtml = sec.key === 'tracking_attr'
    ? '<label class="group-toggle' + (st.hideRoiEdge ? ' is-active' : '') + '" title="Hide id_missing tracks whose gap endpoints stay near/across the ROI boundary">' +
        '<input type="checkbox" class="modern-hide-roi-chk"' + (st.hideRoiEdge ? ' checked' : '') + ' />' +
        '<span>Hide ROI-edge missing</span>' +
      '</label>' +
      '<select class="modern-roi-margin" title="Max ROI boundary clearance for hiding near-ROI id_missing"' + (st.hideRoiEdge ? '' : ' disabled') + '>' +
        roiMargins.map(function (opt) {
          var isSel = Math.abs(Number(st.roiEdgeMargin) - opt.v) < 1e-6;
          return '<option value="' + opt.v + '"' + (isSel ? ' selected' : '') + '>' + esc(opt.lbl) + '</option>';
        }).join('') +
      '</select>'
    : '';

  var hasOldJump = sec.key === 'cuboid_occlusion' || sec.key === 'ratio';
  var footerHtml =
    '<div class="sec-card-footer">' +
      '<div class="sec-footer-summary"></div>' +
      (hasOldJump
        ? '<div class="sec-footer-actions">' +
            '<button type="button" class="secondary sec-old-jump-btn" title="Open active sequence in Old Interface">View in Old Interface →</button>' +
          '</div>'
        : '') +
    '</div>' +
    '<div class="sec-frame-select-bar" hidden></div>';

  var card = document.createElement('div');
  card.className = 'card' + (st.collapsed ? ' is-collapsed' : '');
  card.setAttribute('data-modern-sec', sec.key);
  card.innerHTML =
    '<div class="toolbar">' +
      '<div class="toolbar-left">' +
        '<button type="button" class="sec-title-toggle" aria-expanded="' + (st.collapsed ? 'false' : 'true') + '" title="Expand or collapse section">' +
          '<span class="sec-collapse-btn" aria-hidden="true">' +
            '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<polyline points="4 6 8 10 12 6"></polyline>' +
            '</svg>' +
          '</span>' +
          '<strong>' + esc(sec.title) + '</strong>' +
        '</button>' +
        '<select class="modern-filter" data-sec="' + esc(sec.key) + '" title="Filter by error_type"></select>' +
        '<select class="modern-class-filter" data-sec="' + esc(sec.key) + '" title="Filter by Object Class"></select>' +
        '<button type="button" class="apply-filter-btn' + (st.applyFilter ? ' is-active' : '') + '" aria-pressed="' + (st.applyFilter ? 'true' : 'false') + '" title="Toggle whether this table follows Filter Frame Process above">' +
          'Frame Filter' +
        '</button>' +
        '<label class="group-toggle' + (st.groupSame ? ' is-active' : '') + '" title="Combine rows with the same frame, class, error_type, and message">' +
          '<input type="checkbox" class="modern-group-chk"' + (st.groupSame ? ' checked' : '') + ' />' +
          '<span>Group same error &amp; message</span>' +
        '</label>' +
        groupIdMinHtml +
        roiEdgeFilterHtml +
      '</div>' +
      '<div class="toolbar-right">' +
        '<span class="pill sec-count-pill"></span>' +
        '<button type="button" class="secondary modern-csv-btn" data-sec="' + esc(sec.key) + '">Export CSV</button>' +
      '</div>' +
    '</div>' +
    '<div class="sec-collapsible-body">' +
      '<div class="sec-collapsible-inner">' +
        '<div class="heading-fix-host"></div>' +
        '<div class="sec-table-body"></div>' +
        footerHtml +
      '</div>' +
    '</div>';

  var latestFilteredRaw = [];

  function refreshFilterDropdowns() {
    var adj = getRoiAdjustedFrameRows(sec.key);
    var frameRows = adj.rows;

    // error_type dropdown reflects rows filtered by frames + active class filter
    var errSel = card.querySelector('.modern-filter');
    if (errSel) {
      var rowsForErr = st.objClass
        ? frameRows.filter(function (r) { return getRowClass(r) === st.objClass; })
        : frameRows;
      var errCounts = {};
      for (var j = 0; j < rowsForErr.length; j++) {
        var eType = rowsForErr[j] && rowsForErr[j].error_type ? String(rowsForErr[j].error_type) : '';
        if (eType) errCounts[eType] = (errCounts[eType] || 0) + 1;
      }
      errSel.innerHTML = '<option value="">All error types (' + rowsForErr.length + ')</option>' +
        sortedTypes.map(function (et) {
          return '<option value="' + esc(et) + '"' + (et === st.errorType ? ' selected' : '') + '>' + esc(et) + ' (' + (errCounts[et] || 0) + ')</option>';
        }).join('');
      syncCustomSelect(errSel);
    }

    // class dropdown always lists all 7 ToolOrg classes with current error count (0 only when none)
    var clsSel = card.querySelector('.modern-class-filter');
    if (clsSel) {
      var rowsForCls = st.errorType
        ? frameRows.filter(function (r) { return String((r && r.error_type) || '') === st.errorType; })
        : frameRows;
      var clsCounts = {};
      for (var c = 0; c < TOOLORG_CLASSES.length; c++) {
        clsCounts[TOOLORG_CLASSES[c]] = 0;
      }
      for (var k = 0; k < rowsForCls.length; k++) {
        var cn = getRowClass(rowsForCls[k]);
        clsCounts[cn] = (clsCounts[cn] || 0) + 1;
      }
      var clsOrder = TOOLORG_CLASSES.slice();
      Object.keys(clsCounts).forEach(function (kName) {
        if (clsOrder.indexOf(kName) === -1) clsOrder.push(kName);
      });
      clsSel.innerHTML = '<option value="">All classes (' + rowsForCls.length + ')</option>' +
        clsOrder.map(function (clsName) {
          var cnt = clsCounts[clsName] || 0;
          return '<option value="' + esc(clsName) + '"' + (clsName === st.objClass ? ' selected' : '') + '>' + esc(clsName) + ' (' + cnt + ')</option>';
        }).join('');
      syncCustomSelect(clsSel);
    }
  }

  function refreshCardBody(opts) {
    var animate = Boolean(opts && opts.animate);
    refreshFilterDropdowns();

    var availSubclasses = [];
    if (sec.key === 'ratio') {
      availSubclasses = getAvailableSubclasses(getRowsBeforeSubclassForSection('ratio'));
      var curSubs = Array.isArray(st.subClasses) ? st.subClasses : [];
      var validSubs = curSubs.filter(function (s) { return availSubclasses.indexOf(s) !== -1; });
      if (validSubs.length !== curSubs.length) {
        st.subClasses = validSubs;
        saveModernStateBySeq();
      }
    }

    // Collect available error frames before applying per-table selectedFrames filter
    var baseFilteredRaw = getBaseFilteredRawRowsForSection(sec.key);
    var availFrames = getAvailableFrames(baseFilteredRaw);
    var availSet = Object.create(null);
    for (var af = 0; af < availFrames.length; af++) {
      availSet[availFrames[af]] = true;
    }
    var selMap = st.selectedFrames || Object.create(null);
    Object.keys(selMap).forEach(function (k) {
      if (!availSet[k] || !selMap[k]) delete selMap[k];
    });
    st.selectedFrames = selMap;

    latestFilteredRaw = getFilteredRawRowsForSection(sec.key);
    var displayRows = latestFilteredRaw;
    if (sec.key === 'ratio' && st.groupIdMin) {
      displayRows = groupRowsByIdMinFrame(displayRows);
    }
    if (st.groupSame) {
      displayRows = groupRowsByFrameErrorMessage(displayRows);
    }

    var applyBtn = card.querySelector('.apply-filter-btn');
    if (applyBtn) {
      applyBtn.classList.toggle('is-active', Boolean(st.applyFilter));
      applyBtn.setAttribute('aria-pressed', st.applyFilter ? 'true' : 'false');
      applyBtn.textContent = 'Frame Filter';
    }

    var countPill = card.querySelector('.sec-count-pill');
    if (countPill) {
      var roiHidden = getRoiAdjustedFrameRows(sec.key).roiHiddenCount;
      var hiddenSuffix = roiHidden > 0 ? (' · ' + roiHidden + ' ROI-edge hidden') : '';
      var anyGrouped = st.groupSame || (sec.key === 'ratio' && st.groupIdMin);
      if (anyGrouped && displayRows.length !== latestFilteredRaw.length) {
        countPill.textContent = displayRows.length + ' grouped (' + latestFilteredRaw.length + ' raw)' + hiddenSuffix;
      } else {
        countPill.textContent = displayRows.length + ' row' + (displayRows.length === 1 ? '' : 's') + hiddenSuffix;
      }
    }

    var csvBtnEl = card.querySelector('.modern-csv-btn');
    if (csvBtnEl) {
      csvBtnEl.disabled = latestFilteredRaw.length === 0;
    }

    var bodyEl = card.querySelector('.sec-table-body');
    if (bodyEl) {
      var nextBodyHtml;
      if (!displayRows.length) {
        nextBodyHtml = '<div class="empty">' + esc(allSeqRows.length ? 'No rows match the selected filters.' : sec.emptyMsg) + '</div>';
      } else {
        var thead = '<thead><tr>' + MODERN_COLS.map(function (c) {
          return '<th>' + esc(MODERN_COL_LABELS[c] || c) + '</th>';
        }).join('') + '</tr></thead>';
        var tbody = '<tbody>' + displayRows.map(function (r) {
          var sig = buildErrorRowSig(sec.key, r);
          var selCls = (selectedErrorRowSig && selectedErrorRowSig === sig) ? ' class="is-row-selected"' : '';
          return '<tr data-err-sig="' + esc(sig) + '"' + selCls + '>' + MODERN_COLS.map(function (c) { return renderModernCell(c, r, sec.key); }).join('') + '</tr>';
        }).join('') + '</tbody>';
        nextBodyHtml = '<div class="table-scroll"><table>' + thead + tbody + '</table></div>';
      }
      swapBodyWithSmoothSlide(bodyEl, nextBodyHtml, animate);
    }

    var footerSumEl = card.querySelector('.sec-footer-summary');
    if (footerSumEl) {
      var filterTags = [];
      if (st.errorType) filterTags.push(st.errorType);
      if (st.objClass) filterTags.push(st.objClass);
      var filterTagHtml = filterTags.length
        ? '<span class="sec-footer-filter-tag" title="Filtered by Error Type / Class">' + esc(filterTags.join(' · ')) + '</span>'
        : '';
      var fInfo = buildSectionFooterSummary(latestFilteredRaw);
      var hasSubclassBar = (sec.key === 'ratio' && availSubclasses.length > 0);
      if (!fInfo.frameCount && !fInfo.idCount && !hasSubclassBar) {
        footerSumEl.innerHTML = filterTagHtml + '<span class="sec-footer-empty">No error frames or tracking IDs</span>';
      } else {
        var chips = [];
        if (filterTagHtml) chips.push(filterTagHtml);
        if (fInfo.frameCount > 0) {
          chips.push(
            '<span class="sec-footer-chip" title="Error frames (' + fInfo.frameCount + '): ' + esc(fInfo.framesCompact) + '">' +
              '<span class="chip-lbl">Error Frames (' + fInfo.frameCount + '):</span>' +
              '<span class="chip-val">' + esc(fInfo.framesCompact) + '</span>' +
              '<button type="button" class="sec-footer-copy-btn" data-copy-val="' + esc(fInfo.framesCompact) + '" title="Copy error frames">Copy</button>' +
            '</span>'
          );
        }
        if (fInfo.idCount > 0) {
          chips.push(
            '<span class="sec-footer-chip" title="Error IDs (' + fInfo.idCount + '): ' + esc(fInfo.idsDisplay) + '">' +
              '<span class="chip-lbl">Error IDs (' + fInfo.idCount + '):</span>' +
              '<span class="chip-val">' + esc(fInfo.idsDisplay) + '</span>' +
              '<button type="button" class="sec-footer-copy-btn" data-copy-val="' + esc(fInfo.idsCopy) + '" title="Copy error IDs">Copy</button>' +
            '</span>'
          );
        }
        if (hasSubclassBar) {
          var selectedSubs = Array.isArray(st.subClasses) ? st.subClasses : [];
          var subBtnsHtml = availSubclasses.map(function (subKey) {
            var isSubSel = selectedSubs.indexOf(subKey) !== -1;
            return (
              '<button type="button" class="sec-subclass-btn' + (isSubSel ? ' is-selected' : '') + '" data-subclass="' + esc(subKey) + '" aria-pressed="' + (isSubSel ? 'true' : 'false') + '" title="Toggle subclass ' + esc(subKey.toUpperCase()) + '">' +
                esc(subKey.toUpperCase()) +
              '</button>'
            );
          }).join('');
          var subClearHtml =
            '<button type="button" class="sec-subclass-clear-btn"' + (selectedSubs.length ? '' : ' disabled') + ' title="Clear subclass selection">' +
              (selectedSubs.length ? ('Clear (' + selectedSubs.length + ')') : 'Clear') +
            '</button>';
          chips.push(
            '<span class="sec-footer-chip sec-footer-subclass-chip" title="Click one or more subclasses to filter Ratio / Class Check Errors">' +
              '<span class="chip-lbl">Error Subclass (' + availSubclasses.length + '):</span>' +
              '<span class="sec-subclass-list">' + subBtnsHtml + '</span>' +
              subClearHtml +
            '</span>'
          );
        }
        footerSumEl.innerHTML = chips.join('');
        var subBtns = footerSumEl.querySelectorAll('.sec-subclass-btn');
        for (var sb = 0; sb < subBtns.length; sb++) {
          subBtns[sb].addEventListener('click', function () {
            var targetSub = this.getAttribute('data-subclass') || '';
            if (!targetSub) return;
            var curList = Array.isArray(st.subClasses) ? st.subClasses.slice() : [];
            var idxSub = curList.indexOf(targetSub);
            if (idxSub >= 0) {
              curList.splice(idxSub, 1);
            } else {
              curList.push(targetSub);
            }
            st.subClasses = curList;
            saveModernStateBySeq();
            refreshCardBody({ animate: true });
            updateTopCombinedCsvButton();
          });
        }
        var subClearBtn = footerSumEl.querySelector('.sec-subclass-clear-btn');
        if (subClearBtn) {
          subClearBtn.addEventListener('click', function () {
            if (!st.subClasses || !st.subClasses.length) return;
            st.subClasses = [];
            saveModernStateBySeq();
            refreshCardBody({ animate: true });
            updateTopCombinedCsvButton();
          });
        }
        var fCopyBtns = footerSumEl.querySelectorAll('.sec-footer-copy-btn');
        for (var fc = 0; fc < fCopyBtns.length; fc++) {
          fCopyBtns[fc].addEventListener('click', function () {
            var btn = this;
            var copyVal = btn.getAttribute('data-copy-val') || '';
            if (!copyVal) return;
            copyTextToClipboard(copyVal).then(function (ok) {
              if (ok && btn) {
                btn.textContent = '✓ Copied';
                btn.classList.add('is-copied');
                setTimeout(function () {
                  if (btn) {
                    btn.textContent = 'Copy';
                    btn.classList.remove('is-copied');
                  }
                }, 1200);
              }
            });
          });
        }
      }
    }

    var frameBarEl = card.querySelector('.sec-frame-select-bar');
    if (frameBarEl) {
      if (!availFrames.length) {
        frameBarEl.hidden = true;
        frameBarEl.innerHTML = '';
      } else {
        frameBarEl.hidden = false;
        var selectedCount = 0;
        for (var sc = 0; sc < availFrames.length; sc++) {
          if (st.selectedFrames[availFrames[sc]]) selectedCount += 1;
        }
        var chipsHtml = availFrames.map(function (fr) {
          var isSel = Boolean(st.selectedFrames[fr]);
          var labelText = fr === '' ? '(seq)' : fr;
          return (
            '<button type="button" class="sec-frame-chip' + (isSel ? ' is-selected' : '') + '" data-frame="' + esc(fr) + '" aria-pressed="' + (isSel ? 'true' : 'false') + '">' +
              esc(labelText) +
            '</button>'
          );
        }).join('');
        var clearHtml =
          '<button type="button" class="sec-frame-clear-btn"' + (selectedCount > 0 ? '' : ' disabled') + '>' +
            (selectedCount > 0 ? ('Clear (' + selectedCount + ')') : 'Clear') +
          '</button>';
        frameBarEl.innerHTML =
          '<span class="sec-frame-bar-lbl">Select Error Frames:</span>' +
          '<div class="sec-frame-chips">' + chipsHtml + clearHtml + '</div>';

        var frameBtns = frameBarEl.querySelectorAll('.sec-frame-chip');
        for (var fb = 0; fb < frameBtns.length; fb++) {
          frameBtns[fb].addEventListener('click', function () {
            var targetFr = this.getAttribute('data-frame');
            if (st.selectedFrames[targetFr]) {
              delete st.selectedFrames[targetFr];
            } else {
              st.selectedFrames[targetFr] = true;
            }
            saveModernStateBySeq();
            refreshCardBody({ animate: true });
            updateTopCombinedCsvButton();
          });
        }

        var clearSelBtn = frameBarEl.querySelector('.sec-frame-clear-btn');
        if (clearSelBtn) {
          clearSelBtn.addEventListener('click', function () {
            st.selectedFrames = Object.create(null);
            saveModernStateBySeq();
            refreshCardBody({ animate: true });
            updateTopCombinedCsvButton();
          });
        }
      }
    }
  }

  modernCardRefreshers.push(refreshCardBody);

  var tableBodyHost = card.querySelector('.sec-table-body');
  if (tableBodyHost) {
    tableBodyHost.addEventListener('click', function (e) {
      if (e && e.target && e.target.closest && e.target.closest('.tid-jump-btn')) {
        return;
      }
      if (typeof window !== 'undefined' && window.getSelection && String(window.getSelection()).length > 0) {
        return;
      }
      var tr = e && e.target && e.target.closest ? e.target.closest('tbody tr[data-err-sig]') : null;
      if (!tr) return;
      var sig = tr.getAttribute('data-err-sig') || '';
      var wasSelected = Boolean(sig && selectedErrorRowSig === sig && tr.classList.contains('is-row-selected'));
      var rootEl = $('resultsContainer') || card;
      var prevSelected = rootEl.querySelectorAll('tbody tr.is-row-selected');
      for (var p = 0; p < prevSelected.length; p++) {
        prevSelected[p].classList.remove('is-row-selected');
      }
      if (wasSelected) {
        selectedErrorRowSig = '';
      } else {
        selectedErrorRowSig = sig;
        tr.classList.add('is-row-selected');
      }
    });
  }

  var collapseToggle = card.querySelector('.sec-title-toggle');
  if (collapseToggle) {
    collapseToggle.addEventListener('click', function () {
      st.collapsed = !st.collapsed;
      card.classList.toggle('is-collapsed', Boolean(st.collapsed));
      this.setAttribute('aria-expanded', st.collapsed ? 'false' : 'true');
      saveModernStateBySeq();
    });
  }

  var sel = card.querySelector('.modern-filter');
  if (sel) {
    enhanceCustomSelect(sel);
    sel.addEventListener('change', function () {
      st.errorType = this.value;
      saveModernStateBySeq();
      refreshCardBody({ animate: true });
      updateTopCombinedCsvButton();
    });
  }

  var clsSel = card.querySelector('.modern-class-filter');
  if (clsSel) {
    enhanceCustomSelect(clsSel);
    clsSel.addEventListener('change', function () {
      st.objClass = this.value;
      saveModernStateBySeq();
      refreshCardBody({ animate: true });
      updateTopCombinedCsvButton();
    });
  }

  var groupChk = card.querySelector('.modern-group-chk');
  if (groupChk) {
    groupChk.addEventListener('change', function () {
      st.groupSame = this.checked;
      if (this.parentElement) this.parentElement.classList.toggle('is-active', Boolean(st.groupSame));
      saveModernStateBySeq();
      refreshCardBody({ animate: true });
    });
  }

  var groupIdMinChk = card.querySelector('.modern-group-idmin-chk');
  if (groupIdMinChk) {
    groupIdMinChk.addEventListener('change', function () {
      st.groupIdMin = this.checked;
      if (this.parentElement) this.parentElement.classList.toggle('is-active', Boolean(st.groupIdMin));
      saveModernStateBySeq();
      refreshCardBody({ animate: true });
    });
  }

  var hideRoiChk = card.querySelector('.modern-hide-roi-chk');
  var roiMarginSel = card.querySelector('.modern-roi-margin');
  if (roiMarginSel) {
    enhanceCustomSelect(roiMarginSel);
  }
  if (hideRoiChk) {
    hideRoiChk.addEventListener('change', function () {
      st.hideRoiEdge = this.checked;
      if (this.parentElement) this.parentElement.classList.toggle('is-active', Boolean(st.hideRoiEdge));
      if (roiMarginSel) {
        roiMarginSel.disabled = !st.hideRoiEdge;
        syncCustomSelect(roiMarginSel);
      }
      saveModernStateBySeq();
      renderMetaPanel();
      refreshCardBody({ animate: true });
      updateTopCombinedCsvButton();
    });
  }
  if (roiMarginSel) {
    roiMarginSel.addEventListener('change', function () {
      var parsedMargin = parseFloat(this.value);
      st.roiEdgeMargin = isNaN(parsedMargin) ? 2 : parsedMargin;
      syncCustomSelect(roiMarginSel);
      saveModernStateBySeq();
      renderMetaPanel();
      refreshCardBody({ animate: true });
      updateTopCombinedCsvButton();
    });
  }

  var applyBtnEl = card.querySelector('.apply-filter-btn');
  if (applyBtnEl) {
    applyBtnEl.addEventListener('click', function () {
      st.applyFilter = !st.applyFilter;
      saveModernStateBySeq();
      refreshCardBody({ animate: true });
      updateTopCombinedCsvButton();
    });
  }

  var csvBtn = card.querySelector('.modern-csv-btn');
  if (csvBtn) {
    csvBtn.addEventListener('click', function () {
      var fname = (selectedSequence || 'sequence') + '_' + sec.csvSuffix + '.csv';
      downloadCsv(fname, latestFilteredRaw, CSV_COLS);
    });
  }

  var oldJumpBtn = card.querySelector('.sec-old-jump-btn');
  if (oldJumpBtn) {
    oldJumpBtn.addEventListener('click', function () {
      jumpToOldInterfaceSequence(sec.key, selectedSequence);
    });
  }

  if (sec.key === 'cuboid_occlusion') {
    renderTcNullFixPanel(card, allSeqRows);
  } else if (sec.key === 'addition') {
    renderHeadingFixPanel(card, allSeqRows);
  }

  refreshCardBody();
  return card;
}

function renderModernResults() {
  var summary = $('summary');
  var warnings = $('warnings');
  var container = $('resultsContainer');

  if (!lastData || !summary || !container) return;
  summary.hidden = false;

  var seqMeta = sequenceList.filter(function (s) { return s.sequence_name === selectedSequence; })[0];

  if (warnings) {
    var warnBlocks = [];
    if (lastData.missing_count > 0) {
      warnBlocks.push('Missing JSON files: ' + lastData.missing_count);
    }
    if (Array.isArray(lastData.seq_errors) && lastData.seq_errors.length) {
      warnBlocks.push('Sequence-level errors (' + lastData.seq_errors.length + '): ' + lastData.seq_errors.slice(0, 5).map(function (e) { return e.sequence || e.error || JSON.stringify(e); }).join('; '));
    }
    if (Array.isArray(lastData.read_errors) && lastData.read_errors.length) {
      warnBlocks.push('Read failures (' + lastData.read_errors.length + '): ' + lastData.read_errors.slice(0, 5).map(function (e) { return (e.file || '') + ' ' + (e.error || ''); }).join('; '));
    }
    var unknownSub = lastData.ratio && Array.isArray(lastData.ratio.unknown_subclasses) ? lastData.ratio.unknown_subclasses : [];
    if (unknownSub.length) {
      warnBlocks.push('Unmapped subclasses skipped in Ratio / Class check: ' + unknownSub.join(', '));
    }
    warnings.innerHTML = warnBlocks.length
      ? '<div class="warn"><strong>Notices</strong><ul>' + warnBlocks.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></div>'
      : '';
  }

  renderFilterFrameProcess(seqMeta);

  modernCardRefreshers = [];
  container.innerHTML = '';
  for (var s = 0; s < MODERN_SECTIONS.length; s++) {
    container.appendChild(renderModernSectionCard(MODERN_SECTIONS[s]));
  }

  updateTopCombinedCsvButton();
}

function exportAllModernCsv() {
  if (!lastData || !selectedSequence) return;
  var rows = [];
  for (var s = 0; s < MODERN_SECTIONS.length; s++) {
    rows = rows.concat(getFilteredRawRowsForSection(MODERN_SECTIONS[s].key));
  }
  if (!rows.length) return;
  downloadCsv((selectedSequence || 'sequence') + '_all_checks.csv', rows, CSV_COLS);
}
