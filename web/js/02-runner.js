'use strict';

// -------------------------------------------------------------------
// Progress & API Check Execution
// -------------------------------------------------------------------
function setMetaLoadStatus(text, tone) {
  loadStatusText = text ? String(text) : '';
  loadStatusTone = tone || 'idle';
  var el = $('metaLoadStatus');
  if (!el) return;
  if (!loadStatusText) {
    el.hidden = true;
    el.textContent = '';
    el.className = 'meta-load-status';
  } else {
    el.hidden = false;
    el.textContent = loadStatusText;
    el.className = 'meta-load-status is-' + loadStatusTone;
  }
}

function updateSeqRowsProgressVisual(pct) {
  var panel = $('metaPanel');
  if (!panel) return;
  var clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  var ratio = (clamped / 100).toFixed(4);

  var emptyDrop = panel.querySelector('.meta-empty-drop');
  if (emptyDrop) {
    var emptyActive = Boolean(!lastData && (running || emptyDropLoading) && clamped > 0);
    emptyDrop.classList.toggle('is-loading', emptyActive);
    var fillEl = emptyDrop.querySelector('.meta-drop-progress-fill');
    if (fillEl) fillEl.style.transform = emptyActive ? ('scaleX(' + ratio + ')') : 'scaleX(0)';
  }

  var pctCss = clamped.toFixed(2) + '%';
  var rows = panel.querySelectorAll('.meta-seq-row');
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var sName = row.getAttribute('data-seq') || '';
    var isTarget = Boolean(running && ((sName && activeCheckSeqSet[sName]) || row.hasAttribute('data-placeholder')));
    if (row.classList.contains('is-row-reloading') !== isTarget) {
      row.classList.toggle('is-row-reloading', isTarget);
    }
    if (isTarget) {
      if (row._lastRowPctCss !== pctCss) {
        row._lastRowPctCss = pctCss;
        row.style.setProperty('--row-progress', pctCss);
      }
    } else if (row._lastRowPctCss) {
      row._lastRowPctCss = '';
      row.style.removeProperty('--row-progress');
    }
  }
}

function stopVisualProgressLoop() {
  if (visualRafId && typeof cancelAnimationFrame === 'function') {
    try { cancelAnimationFrame(visualRafId); } catch (e) {}
  }
  visualRafId = 0;
  visualLastTs = 0;
}

function scheduleVisualProgressTick() {
  if (!running || typeof requestAnimationFrame !== 'function') return;
  var insideSync = true;
  var syncTriggered = false;
  visualRafId = requestAnimationFrame(function (ts) {
    if (insideSync) {
      syncTriggered = true;
      return;
    }
    if (!running) return;
    var now = typeof ts === 'number' && ts > 0 ? ts : Date.now();
    var dt = visualLastTs > 0 ? Math.min(0.1, Math.max(0.004, (now - visualLastTs) / 1000)) : 0.016;
    visualLastTs = now;
    if (targetVisualPct < 90) {
      targetVisualPct = Math.min(90, targetVisualPct + (90 - targetVisualPct) * Math.min(1, dt * 0.7));
    }
    visualPct += (targetVisualPct - visualPct) * Math.min(1, dt * 8.5);
    updateSeqRowsProgressVisual(visualPct);
    scheduleVisualProgressTick();
  });
  insideSync = false;
  if (syncTriggered) {
    visualRafId = 0;
  }
}

function startProgressUi(targetCount) {
  emptyDropLoading = false;
  visualPct = 8;
  targetVisualPct = 22;
  visualLastTs = 0;
  var initMsg = reloadingSequenceName
    ? ('Reloading ' + reloadingSequenceName + '…')
    : ('Checking ' + (targetCount || loadedRawFiles.length || 1) + ' file(s)…');
  setMetaLoadStatus(initMsg, 'loading');
  updateSeqRowsProgressVisual(visualPct);

  stopVisualProgressLoop();
  scheduleVisualProgressTick();

  var oldWarn = $('oldCloseWarning');
  var oldTrack = $('oldProgressBarTrack');
  var oldFill = $('oldProgressBarFill');
  var oldLine = $('oldProgressLine');
  if (oldWarn) oldWarn.hidden = false;
  if (oldTrack) oldTrack.hidden = false;
  if (oldFill) oldFill.style.width = '18%';
  if (oldLine) oldLine.textContent = '데이터 읽는 중...';
  setOldStatus('검수 중...', 'loading');

  clearTimeout(pollTimer);
  pollTimer = null;
  var polledJobId = activeJobId;
  function schedulePoll(delayMs) {
    clearTimeout(pollTimer);
    if (!running || polledJobId !== activeJobId) return;
    pollTimer = setTimeout(function () {
      pollTimer = null;
      if (!running || polledJobId !== activeJobId) return;
      var pollUrl = polledJobId ? ('/api/progress?job_id=' + encodeURIComponent(polledJobId)) : '/api/progress';
      fetch(pollUrl)
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (p) {
          if (!p || !running || polledJobId !== activeJobId) return;
          var pct = p.total > 0 ? Math.min(96, Math.round((p.done / p.total) * 100)) : Math.round(visualPct);
          if (pct > targetVisualPct) {
            targetVisualPct = pct;
          }

          var lbl = PHASE_LABEL_EN[p.phase] || 'Processing';
          var prefix = reloadingSequenceName ? ('Reloading ' + reloadingSequenceName + ' · ') : '';
          var modernProg = p.total > 0
            ? (prefix + lbl + ' (' + p.done + '/' + p.total + ' · ' + fmtDurEn(p.elapsed) + ')')
            : (prefix + lbl);
          setMetaLoadStatus(modernProg, 'loading');

          if (oldLine) {
            var koLbl = PHASE_LABEL_KO[p.phase] || '진행 중';
            var progText = koLbl;
            if (p.total > 0) progText += ' [' + p.done + '/' + p.total + ']';
            if (p.current) progText += ' — ' + p.current;
            progText += ' (' + fmtDurKo(p.elapsed) + ')';
            oldLine.textContent = progText;
          }
          if (oldFill) {
            oldFill.style.width = Math.max(visualPct, pct) + '%';
          }
        })
        .catch(function () {})
        .finally(function () {
          schedulePoll(250);
        });
    }, delayMs);
  }
  schedulePoll(160);
}

function animateProgressToFull(payload, runToken) {
  clearTimeout(pollTimer);
  pollTimer = null;
  stopVisualProgressLoop();

  if (runToken !== activeRunToken || !running) {
    return Promise.resolve(null);
  }

  var startPct = Math.max(8, Math.min(99, Number(visualPct) || 8));
  var remaining = 100 - startPct;
  var durationMs = Math.max(180, Math.min(420, Math.round(remaining * 5.5)));

  if (typeof requestAnimationFrame !== 'function' || document.hidden) {
    visualPct = 100;
    targetVisualPct = 100;
    updateSeqRowsProgressVisual(100);
    return Promise.resolve(payload);
  }

  return new Promise(function (resolve) {
    var startTs = 0;
    var resolved = false;
    var safetyTimer = null;
    function finishFull() {
      if (resolved) return;
      resolved = true;
      clearTimeout(safetyTimer);
      if (runToken !== activeRunToken || !running) {
        resolve(null);
        return;
      }
      visualPct = 100;
      targetVisualPct = 100;
      updateSeqRowsProgressVisual(100);
      setTimeout(function () {
        resolve(runToken === activeRunToken ? payload : null);
      }, 45);
    }

    function step(ts) {
      if (resolved) return;
      if (runToken !== activeRunToken || !running) {
        resolved = true;
        clearTimeout(safetyTimer);
        resolve(null);
        return;
      }
      if (document.hidden) {
        finishFull();
        return;
      }
      var now = typeof ts === 'number' && ts > 0 ? ts : Date.now();
      if (!startTs) startTs = now;
      var elapsed = Math.max(0, now - startTs);
      var t = Math.min(1, elapsed / durationMs);
      var eased = 1 - Math.pow(1 - t, 3);
      visualPct = startPct + remaining * eased;
      updateSeqRowsProgressVisual(visualPct);
      if (t >= 1) {
        finishFull();
        return;
      }
      scheduleStep();
    }

    function scheduleStep() {
      var insideSync = true;
      var syncHit = false;
      visualRafId = requestAnimationFrame(function (ts) {
        if (insideSync) {
          syncHit = true;
          return;
        }
        step(ts);
      });
      insideSync = false;
      if (syncHit) {
        visualRafId = 0;
        finishFull();
      }
    }

    safetyTimer = setTimeout(finishFull, durationMs + 150);
    scheduleStep();
  });
}

function finishProgressUi(ok, statusMsgKo, modernMsg) {
  clearTimeout(pollTimer);
  pollTimer = null;
  stopVisualProgressLoop();
  emptyDropLoading = false;

  var oldWarn = $('oldCloseWarning');
  var oldTrack = $('oldProgressBarTrack');
  var oldFill = $('oldProgressBarFill');
  var oldLine = $('oldProgressLine');

  targetVisualPct = ok ? 100 : 0;
  visualPct = ok ? 100 : 0;
  updateSeqRowsProgressVisual(visualPct);
  if (modernMsg) {
    setMetaLoadStatus(modernMsg, ok ? 'ok' : 'error');
  } else if (!ok && statusMsgKo) {
    setMetaLoadStatus('Failed / Stopped', 'error');
  }
  if (oldFill) oldFill.style.width = '100%';
  if (oldLine) oldLine.textContent = ok ? '완료' : '';
  if (oldWarn) oldWarn.hidden = true;
  setOldStatus(statusMsgKo, ok ? '' : 'error');

  setTimeout(function () {
    if (!running) {
      if (oldTrack) oldTrack.hidden = true;
    }
  }, 600);
}

function buildSequenceList(data) {
  var list = [];
  var seen = {};
  var pkgs = Array.isArray(data && data.packages_info) ? data.packages_info : [];
  for (var i = 0; i < pkgs.length; i++) {
    var p = pkgs[i];
    var seqs = Array.isArray(p.sequences) ? p.sequences : [];
    for (var j = 0; j < seqs.length; j++) {
      var s = seqs[j];
      var sName = String(s.sequence_name || s.sequence_id || s.raw_file || '');
      if (!sName || seen[sName]) continue;
      seen[sName] = true;
      list.push({
        sequence_name: sName,
        sequence_id: String(s.sequence_id || sName),
        package_id: String(s.package_id || p.package_id || ''),
        package_name: String(s.package_name || p.package_name || ''),
        project_name: String(s.project_name || p.project_name || ''),
        raw_file: String(s.raw_file || ''),
        frame_count: Number(s.frame_count || 0),
        missing_frames: Array.isArray(s.missing_frames) ? s.missing_frames : [],
      });
    }
  }

  if (!list.length && data && Array.isArray(data.sequence_details)) {
    for (var k = 0; k < data.sequence_details.length; k++) {
      var d = data.sequence_details[k];
      var dName = String(d.sequence_name || '');
      if (!dName || seen[dName]) continue;
      seen[dName] = true;
      list.push({
        sequence_name: dName,
        sequence_id: dName,
        package_id: String(d.package_id || ''),
        package_name: String(d.package_name || ''),
        project_name: '',
        raw_file: String(d.raw_file || ''),
        frame_count: Number(d.frame_count || 0),
        missing_frames: Array.isArray(d.missing_frames) ? d.missing_frames : [],
      });
    }
  }

  if (!list.length && data && Array.isArray(data.sequence_names)) {
    for (var m = 0; m < data.sequence_names.length; m++) {
      var nm = String(data.sequence_names[m]);
      if (!nm || seen[nm]) continue;
      seen[nm] = true;
      list.push({
        sequence_name: nm,
        sequence_id: nm,
        package_id: '',
        package_name: data.package_name || '',
        project_name: '',
        raw_file: '',
        frame_count: 0,
        missing_frames: [],
      });
    }
  }
  return list;
}

function flashReloadElement(el, delayMs) {
  if (!el) return;
  el.classList.remove('reload-flash');
  el.style.animationDelay = '';
  void el.offsetWidth;
  if (delayMs > 0) el.style.animationDelay = delayMs + 'ms';
  el.classList.add('reload-flash');
}

function triggerReloadVisualFeedback() {
  flashReloadElement($('metaPanel'), 0);
  flashReloadElement($('filterFrameProcess'), 55);
  var cards = document.querySelectorAll('#resultsContainer .card');
  for (var i = 0; i < cards.length; i++) {
    flashReloadElement(cards[i], 90 + i * 45);
  }
  var stamp = $('reloadStamp');
  if (stamp) {
    stamp.textContent = '✓ Reloaded ' + fmtClockTime(Date.now());
    stamp.classList.add('is-visible');
    flashReloadElement(stamp, 0);
  }
}

var SECTION_RESULT_KEYS = ['cuboid_occlusion', 'cuboid', 'ratio', 'po_dim', 'occlusion', 'tracking_attr', 'addition', 'outside_roi', 'advisory'];

function rebuildDerivedResultFields(data) {
  var details = Array.isArray(data.sequence_details) ? data.sequence_details : [];
  var namesById = data.package_names_by_id && typeof data.package_names_by_id === 'object' ? data.package_names_by_id : {};
  var prevPkgs = Array.isArray(data.packages_info) ? data.packages_info : [];
  var pkgMetaMap = Object.create(null);
  for (var pi = 0; pi < prevPkgs.length; pi++) {
    var p = prevPkgs[pi];
    if (p && p.package_id) pkgMetaMap[p.package_id] = p;
  }

  var pkgOrder = [];
  var pkgSeqs = Object.create(null);
  var seqNames = [];
  var seqSeen = Object.create(null);
  var totalJson = 0;

  for (var di = 0; di < details.length; di++) {
    var d = details[di];
    if (!d) continue;
    var sName = String(d.sequence_name || '');
    if (sName && !seqSeen[sName]) {
      seqSeen[sName] = true;
      seqNames.push(sName);
    }
    totalJson += Number(d.frame_count || 0);
    var pid = String(d.package_id || '');
    if (!pkgSeqs[pid]) {
      pkgSeqs[pid] = [];
      pkgOrder.push(pid);
    }
    pkgSeqs[pid].push(d);
  }

  var activeNamesMap = Object.create(null);
  var packagesInfo = [];
  var pkgNamesList = [];
  for (var oi = 0; oi < pkgOrder.length; oi++) {
    var id = pkgOrder[oi];
    var seqsForPkg = pkgSeqs[id] || [];
    var existingPkg = pkgMetaMap[id] || {};
    var pName = existingPkg.package_name || namesById[id] || (seqsForPkg[0] && seqsForPkg[0].package_name) || id;
    var projName = existingPkg.project_name || (seqsForPkg[0] && seqsForPkg[0].project_name) || '';
    if (id) activeNamesMap[id] = pName;
    if (pName && pkgNamesList.indexOf(pName) === -1) pkgNamesList.push(pName);
    packagesInfo.push({
      package_id: id,
      package_name: pName,
      project_name: projName,
      sequences: seqsForPkg,
    });
  }

  data.packages_info = packagesInfo;
  data.package_names_by_id = activeNamesMap;
  data.package_count = packagesInfo.length;
  data.package_name = pkgNamesList.join(', ');
  data.delivery = pkgOrder.filter(Boolean).join(', ');
  data.sequence_names = seqNames;
  data.sequence_count = seqNames.length;
  data.json_count = totalJson;

  var totalErrCount = 0;
  ['cuboid', 'ratio', 'po_dim', 'occlusion', 'outside_roi', 'tracking_attr', 'addition'].forEach(function (k) {
    if (data[k]) totalErrCount += Number(data[k].error_count || 0);
  });
  data.error_count = totalErrCount;
  return data;
}

function pruneSequencesFromResult(seqNamesToDrop, rawFileNamesToDrop) {
  if (!lastData) return null;
  var dropSeq = Object.create(null);
  var dropRaw = Object.create(null);
  (seqNamesToDrop || []).forEach(function (n) { if (n) dropSeq[String(n)] = true; });
  (rawFileNamesToDrop || []).forEach(function (r) { if (r) dropRaw[String(r)] = true; });

  var prevDetails = Array.isArray(lastData.sequence_details) ? lastData.sequence_details : [];
  for (var i = 0; i < prevDetails.length; i++) {
    var d = prevDetails[i];
    if (!d) continue;
    if (d.raw_file && dropRaw[String(d.raw_file)] && d.sequence_name) {
      dropSeq[String(d.sequence_name)] = true;
    }
    if (d.sequence_name && dropSeq[String(d.sequence_name)] && d.raw_file) {
      dropRaw[String(d.raw_file)] = true;
    }
  }

  var cloned = {};
  Object.keys(lastData).forEach(function (k) { cloned[k] = lastData[k]; });

  SECTION_RESULT_KEYS.forEach(function (k) {
    var secObj = lastData[k];
    if (!secObj) return;
    var filteredRows = (Array.isArray(secObj.rows) ? secObj.rows : []).filter(function (r) {
      return !dropSeq[String((r && r.sequence) || '')];
    });
    var nextSec = {};
    Object.keys(secObj).forEach(function (sk) { nextSec[sk] = secObj[sk]; });
    nextSec.rows = filteredRows;
    if (k === 'advisory') {
      nextSec.warning_count = filteredRows.length;
      nextSec.error_count = 0;
    } else {
      nextSec.error_count = filteredRows.length;
    }
    cloned[k] = nextSec;
  });

  cloned.sequence_details = prevDetails.filter(function (d) {
    if (!d) return false;
    if (d.sequence_name && dropSeq[String(d.sequence_name)]) return false;
    if (d.raw_file && dropRaw[String(d.raw_file)]) return false;
    return true;
  });

  cloned.seq_errors = (Array.isArray(lastData.seq_errors) ? lastData.seq_errors : []).filter(function (e) {
    return !dropSeq[String((e && e.sequence) || '')];
  });

  return rebuildDerivedResultFields(cloned);
}

function mergeCheckResult(prevData, nextData, targetRawFiles) {
  if (!prevData) return nextData;
  var replaceSeq = Object.create(null);
  var replaceRaw = Object.create(null);

  (targetRawFiles || []).forEach(function (rf) {
    if (!rf) return;
    if (rf.name) replaceRaw[String(rf.name)] = true;
    var h = extractFileHint(rf);
    if (h && h.seq) replaceSeq[String(h.seq)] = true;
  });
  (Array.isArray(nextData.sequence_details) ? nextData.sequence_details : []).forEach(function (d) {
    if (d && d.sequence_name) replaceSeq[String(d.sequence_name)] = true;
    if (d && d.raw_file) replaceRaw[String(d.raw_file)] = true;
  });
  (Array.isArray(nextData.sequence_names) ? nextData.sequence_names : []).forEach(function (nm) {
    if (nm) replaceSeq[String(nm)] = true;
  });
  SECTION_RESULT_KEYS.forEach(function (k) {
    var rows = nextData[k] && Array.isArray(nextData[k].rows) ? nextData[k].rows : [];
    for (var ri = 0; ri < rows.length; ri++) {
      if (rows[ri] && rows[ri].sequence) replaceSeq[String(rows[ri].sequence)] = true;
    }
  });

  var merged = {};
  Object.keys(prevData).forEach(function (k) { merged[k] = prevData[k]; });
  Object.keys(nextData).forEach(function (k) {
    if (SECTION_RESULT_KEYS.indexOf(k) === -1 && k !== 'sequence_details' && k !== 'packages_info' && k !== 'package_names_by_id') {
      merged[k] = nextData[k];
    }
  });

  var namesMap = {};
  if (prevData.package_names_by_id) {
    Object.keys(prevData.package_names_by_id).forEach(function (id) { namesMap[id] = prevData.package_names_by_id[id]; });
  }
  if (nextData.package_names_by_id) {
    Object.keys(nextData.package_names_by_id).forEach(function (id) { namesMap[id] = nextData.package_names_by_id[id]; });
  }
  merged.package_names_by_id = namesMap;

  var prevDetails = Array.isArray(prevData.sequence_details) ? prevData.sequence_details : [];
  var nextDetails = Array.isArray(nextData.sequence_details) ? nextData.sequence_details : [];
  var nextBySeq = Object.create(null);
  var nextByRaw = Object.create(null);
  var usedNextIdx = Object.create(null);
  for (var nd = 0; nd < nextDetails.length; nd++) {
    var ndItem = nextDetails[nd];
    if (!ndItem) continue;
    if (ndItem.sequence_name) nextBySeq[String(ndItem.sequence_name)] = nd;
    if (ndItem.raw_file) nextByRaw[String(ndItem.raw_file)] = nd;
  }

  var mergedDetails = [];
  for (var pdIdx = 0; pdIdx < prevDetails.length; pdIdx++) {
    var pd = prevDetails[pdIdx];
    if (!pd) continue;
    var sKey = pd.sequence_name ? String(pd.sequence_name) : '';
    var rKey = pd.raw_file ? String(pd.raw_file) : '';
    var matchIdx = -1;
    if (sKey && Object.prototype.hasOwnProperty.call(nextBySeq, sKey)) {
      matchIdx = nextBySeq[sKey];
    } else if (rKey && Object.prototype.hasOwnProperty.call(nextByRaw, rKey)) {
      matchIdx = nextByRaw[rKey];
    }
    if (matchIdx >= 0) {
      mergedDetails.push(nextDetails[matchIdx]);
      usedNextIdx[matchIdx] = true;
    } else if (!(sKey && replaceSeq[sKey]) && !(rKey && replaceRaw[rKey])) {
      mergedDetails.push(pd);
    }
  }
  for (var ni = 0; ni < nextDetails.length; ni++) {
    if (!usedNextIdx[ni] && nextDetails[ni]) {
      mergedDetails.push(nextDetails[ni]);
    }
  }
  merged.sequence_details = mergedDetails;
  merged.packages_info = (Array.isArray(prevData.packages_info) ? prevData.packages_info : []).concat(
    Array.isArray(nextData.packages_info) ? nextData.packages_info : []
  );

  SECTION_RESULT_KEYS.forEach(function (k) {
    var prevSec = prevData[k] || {};
    var nextSec = nextData[k] || {};
    var prevRows = (Array.isArray(prevSec.rows) ? prevSec.rows : []).filter(function (r) {
      return !replaceSeq[String((r && r.sequence) || '')];
    });
    var nextRows = Array.isArray(nextSec.rows) ? nextSec.rows : [];
    var combined = prevRows.concat(nextRows);
    var outSec = {};
    Object.keys(prevSec).forEach(function (sk) { outSec[sk] = prevSec[sk]; });
    Object.keys(nextSec).forEach(function (sk) { outSec[sk] = nextSec[sk]; });
    outSec.rows = combined;
    if (k === 'advisory') {
      outSec.warning_count = combined.length;
      outSec.error_count = 0;
    } else {
      outSec.error_count = combined.length;
    }
    if (Array.isArray(prevSec.unknown_subclasses) || Array.isArray(nextSec.unknown_subclasses)) {
      var uMap = Object.create(null);
      (prevSec.unknown_subclasses || []).concat(nextSec.unknown_subclasses || []).forEach(function (u) { uMap[u] = true; });
      outSec.unknown_subclasses = Object.keys(uMap);
    }
    merged[k] = outSec;
  });

  var prevSeqErrs = (Array.isArray(prevData.seq_errors) ? prevData.seq_errors : []).filter(function (e) {
    return !replaceSeq[String((e && e.sequence) || '')];
  });
  merged.seq_errors = prevSeqErrs.concat(Array.isArray(nextData.seq_errors) ? nextData.seq_errors : []);

  // Merge and deduplicate missing_files, read_errors, and package_errors instead of overwriting prior warnings.
  var mfSeen = Object.create(null);
  var mergedMf = [];
  (Array.isArray(prevData.missing_files) ? prevData.missing_files : [])
    .concat(Array.isArray(nextData.missing_files) ? nextData.missing_files : [])
    .forEach(function (f) {
      var s = String(f || '');
      if (s && !mfSeen[s]) {
        mfSeen[s] = true;
        mergedMf.push(f);
      }
    });
  merged.missing_files = mergedMf.slice(0, 200);
  merged.missing_count = Math.max(mergedMf.length, Number(nextData.missing_count || 0));

  var reSeen = Object.create(null);
  var mergedRe = [];
  (Array.isArray(prevData.read_errors) ? prevData.read_errors : [])
    .concat(Array.isArray(nextData.read_errors) ? nextData.read_errors : [])
    .forEach(function (e) {
      if (!e) return;
      var rk = String(e.file || '') + '\u0000' + String(e.error || '');
      if (!reSeen[rk]) {
        reSeen[rk] = true;
        mergedRe.push(e);
      }
    });
  merged.read_errors = mergedRe;

  var peSeen = Object.create(null);
  var mergedPe = [];
  (Array.isArray(prevData.package_errors) ? prevData.package_errors : [])
    .concat(Array.isArray(nextData.package_errors) ? nextData.package_errors : [])
    .forEach(function (e) {
      if (!e) return;
      var pk = String(e.package_id || e.package || '') + '\u0000' + String(e.error || '');
      if (!peSeen[pk]) {
        peSeen[pk] = true;
        mergedPe.push(e);
      }
    });
  merged.package_errors = mergedPe;

  return rebuildDerivedResultFields(merged);
}

function updateSeqReloadButtonsUi() {
  var panel = $('metaPanel');
  if (!panel) return;
  var btns = panel.querySelectorAll('.seq-reload-btn');
  for (var i = 0; i < btns.length; i++) {
    var btn = btns[i];
    var seq = btn.getAttribute('data-reload-seq') || '';
    var isSpin = Boolean(running && reloadingSequenceName && seq === reloadingSequenceName);
    btn.disabled = Boolean(running);
    btn.classList.toggle('is-reloading', isSpin);
    btn.innerHTML = isSpin ? SEQ_RELOAD_SPIN_SVG : 'Reload';
    btn.title = isSpin ? 'Reloading sequence...' : 'Reload sequence';
  }
  var doneBtns = panel.querySelectorAll('.seq-done-btn');
  for (var j = 0; j < doneBtns.length; j++) {
    var dBtn = doneBtns[j];
    var dSeq = dBtn.getAttribute('data-done-seq') || '';
    var tr = dBtn.closest ? dBtn.closest('tr') : null;
    var isPh = Boolean(tr && tr.hasAttribute('data-placeholder'));
    var isDone = Boolean(dSeq && ensureSeqState(dSeq).work.done);
    dBtn.disabled = Boolean(isPh || isDone || running);
  }
}

function setRunUiIdle() {
  var stopBtn = $('stopBtn');
  var resetBtnEl = $('resetBtn');
  var oldRunBtn = $('oldRunBtn');
  var oldClearBtn = $('oldClearBtn');
  reloadingSequenceName = '';
  activeCheckSeqSet = Object.create(null);
  if ($('metaPanel')) $('metaPanel').classList.remove('is-reloading');
  if ($('summary')) $('summary').classList.remove('is-reloading');
  if (stopBtn) {
    stopBtn.hidden = true;
    stopBtn.disabled = true;
  }
  updateSeqReloadButtonsUi();
  updateSeqRowsProgressVisual(0);
  if (resetBtnEl) resetBtnEl.disabled = false;
  if (oldRunBtn) oldRunBtn.disabled = false;
  if (oldClearBtn) oldClearBtn.disabled = false;
  if (typeof renderSelectedSeqChips === 'function') renderSelectedSeqChips();
}

function stripPlaceholderSequences() {
  var hadPlaceholder = false;
  var next = [];
  for (var i = 0; i < sequenceList.length; i++) {
    if (sequenceList[i] && sequenceList[i].isPlaceholder) {
      hadPlaceholder = true;
    } else {
      next.push(sequenceList[i]);
    }
  }
  if (hadPlaceholder) {
    sequenceList = next;
  }
  return hadPlaceholder;
}

function stopActiveCheck(opts) {
  if (!running) return;
  opts = opts || {};
  var cancelJobId = activeJobId;
  var rollbackFiles = activeRollbackRawFiles;
  activeRunToken += 1;
  activeJobAborted = true;
  activeJobId = '';
  activeRollbackRawFiles = null;
  running = false;

  if (activeAbortController) {
    try { activeAbortController.abort(); } catch (e) {}
    activeAbortController = null;
  }
  if (Array.isArray(rollbackFiles)) {
    loadedRawFiles = rollbackFiles.slice();
    saveRawFilesToStorage();
    renderDropZones();
  }
  var removedPlaceholder = stripPlaceholderSequences();

  setRunUiIdle();
  if (removedPlaceholder) {
    renderMetaPanel();
  }
  if (!opts.silent) {
    showModernError('Validation stopped by user.');
    finishProgressUi(false, '중단됨: 사용자가 검수를 중지했습니다.');
  }

  fetch('/api/cancel_check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_id: cancelJobId || null }),
  }).catch(function () {});
}

function runChecksForFiles(filesToCheck, opts) {
  if (running) {
    stopActiveCheck({ silent: true });
  }
  opts = opts || {};
  var targetFiles = Array.isArray(filesToCheck) && filesToCheck.length ? filesToCheck : loadedRawFiles;
  if (!targetFiles.length) {
    showModernError('Please drop or select at least one raw .json file first.');
    setOldStatus('먼저 raw .json 파일을 드롭하거나 선택하세요.', 'error');
    return;
  }

  running = true;
  reloadingSequenceName = opts.reloadingSequence ? String(opts.reloadingSequence) : '';
  activeCheckSeqSet = Object.create(null);
  if (reloadingSequenceName) {
    activeCheckSeqSet[reloadingSequenceName] = true;
  } else {
    for (var tf = 0; tf < targetFiles.length; tf++) {
      var tfItem = targetFiles[tf];
      var tfHint = extractFileHint(tfItem);
      if (tfHint && tfHint.seq) activeCheckSeqSet[tfHint.seq] = true;
      if (tfItem && tfItem.name) {
        for (var sl = 0; sl < sequenceList.length; sl++) {
          if (sequenceList[sl].raw_file === tfItem.name) {
            activeCheckSeqSet[sequenceList[sl].sequence_name] = true;
          }
        }
      }
    }
  }
  activeJobAborted = false;
  var runToken = ++activeRunToken;
  var jobId = 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  activeJobId = jobId;
  activeRollbackRawFiles = Array.isArray(opts.rollbackRawFiles) ? opts.rollbackRawFiles.slice() : null;
  activeAbortController = typeof AbortController === 'function' ? new AbortController() : null;

  var stopBtn = $('stopBtn');
  var resetBtnEl = $('resetBtn');
  var oldRunBtn = $('oldRunBtn');
  var oldClearBtn = $('oldClearBtn');
  renderSelectedSeqChips();
  if (stopBtn) {
    stopBtn.hidden = false;
    stopBtn.disabled = false;
  }
  updateSeqReloadButtonsUi();
  if (resetBtnEl) resetBtnEl.disabled = true;
  if (oldRunBtn) oldRunBtn.disabled = true;
  if (oldClearBtn) oldClearBtn.disabled = true;
  if ($('metaPanel')) $('metaPanel').classList.add('is-reloading');
  if ($('summary')) $('summary').classList.add('is-reloading');

  showModernError('');
  if (lastData && sequenceList.some(function (s) { return s && s.isPlaceholder; })) {
    renderMetaPanel();
  }
  startProgressUi(targetFiles.length);

  var fetchOpts = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw_files: targetFiles, job_id: jobId }),
  };
  if (activeAbortController) fetchOpts.signal = activeAbortController.signal;

  fetchJson('/api/all_checks', fetchOpts)
    .then(function (data) {
      if (runToken !== activeRunToken) return null;
      return animateProgressToFull(data, runToken);
    })
    .then(function (data) {
      if (runToken !== activeRunToken || !data) return;
      running = false;
      activeJobId = '';
      activeRollbackRawFiles = null;
      activeAbortController = null;
      lastData = (opts.mergeMode && lastData)
        ? mergeCheckResult(lastData, data, targetFiles)
        : data;
      sequenceList = buildSequenceList(lastData);
      for (var i = 0; i < sequenceList.length; i++) {
        ensureSeqState(sequenceList[i].sequence_name);
      }

      if (opts.focusSequence && sequenceList.some(function (s) { return s.sequence_name === opts.focusSequence; })) {
        selectedSequence = opts.focusSequence;
      }
      var stillExists = sequenceList.some(function (s) { return s.sequence_name === selectedSequence; });
      if (!stillExists) {
        var nextPendingRun = sequenceList.filter(function (s) {
          return !ensureSeqState(s.sequence_name).work.done;
        })[0];
        selectedSequence = nextPendingRun
          ? nextPendingRun.sequence_name
          : (sequenceList.length ? sequenceList[0].sequence_name : '');
      }
      if (selectedSequence) {
        var activeRunWork = ensureSeqState(selectedSequence).work;
        if (!activeRunWork.done) activeRunWork.stopped = false;
      }
      try {
        if (selectedSequence) {
          localStorage.setItem(SELECTED_SEQ_STORAGE_KEY, selectedSequence);
        } else {
          localStorage.removeItem(SELECTED_SEQ_STORAGE_KEY);
        }
      } catch (e) {}

      oldFilters = { cuboid: '', ratio: '', po_dim: '', occlusion: '' };

      var totalErr = Number(lastData.error_count || 0);
      var doneSummary = reloadingSequenceName
        ? ('Reloaded ' + reloadingSequenceName + ' · ' + Number(lastData.json_count || 0) + ' JSON · ' + totalErr + ' err')
        : ('Loaded ' + sequenceList.length + ' seq · ' + Number(lastData.json_count || 0) + ' JSON · ' + totalErr + ' err');
      finishProgressUi(
        true,
        '완료: 시퀀스 ' + sequenceList.length + '개 / JSON ' + Number(lastData.json_count || 0) + '개 / 전체 ' + totalErr + '건',
        doneSummary
      );

      setRunUiIdle();
      if (selectedTaskObj && currentPkgSequences.length) {
        setPkgLoaderHint('Ready — select more sequences from ' + selectedTaskObj.task + ' or switch Task.', 'ok');
      } else {
        setPkgLoaderHint('', '');
      }
      renderMetaPanel();
      renderModernResults();
      if (typeof syncFrameFiltersToAdoBridge === 'function') {
        syncFrameFiltersToAdoBridge();
      }
      if (activeTab === 'old') {
        oldViewDirty = false;
        renderOldResults();
      } else {
        oldViewDirty = true;
      }
      triggerReloadVisualFeedback();
      if (typeof opts.onComplete === 'function') {
        opts.onComplete(lastData);
      }
    })
    .catch(function (err) {
      if (runToken !== activeRunToken) return;
      running = false;
      activeJobId = '';
      activeRollbackRawFiles = null;
      activeAbortController = null;
      if (Array.isArray(opts.rollbackRawFiles)) {
        loadedRawFiles = opts.rollbackRawFiles.slice();
        saveRawFilesToStorage();
        renderDropZones();
      }
      if (stripPlaceholderSequences()) {
        renderMetaPanel();
      }
      var wasAborted = activeJobAborted || (err && err.name === 'AbortError');
      var msg = wasAborted
        ? 'Validation stopped by user.'
        : (err && err.message ? err.message : 'Check execution failed.');
      showModernError(msg);
      finishProgressUi(false, wasAborted ? '중단됨: 사용자가 검수를 중지했습니다.' : ('오류: ' + msg));
    })
    .finally(function () {
      if (runToken !== activeRunToken) return;
      activeJobAborted = false;
      setRunUiIdle();
    });
}

function reloadSingleSequence(seqName, rawFileName, opts) {
  opts = opts || {};
  if (running) return false;
  if (!loadedRawFiles.length) {
    showModernError('Please drop or select at least one raw .json file first.');
    setOldStatus('먼저 raw .json 파일을 드롭하거나 선택하세요.', 'error');
    return false;
  }
  var targetRaw = seqName ? findRawFileForSequence(seqName) : null;
  if (!targetRaw && rawFileName) {
    for (var i = 0; i < loadedRawFiles.length; i++) {
      if (loadedRawFiles[i] && loadedRawFiles[i].name === rawFileName) {
        targetRaw = loadedRawFiles[i];
        break;
      }
    }
  }
  if (!targetRaw) {
    showModernError('Source .json file not found for sequence ' + (seqName || '') + '.');
    return false;
  }
  runChecksForFiles([targetRaw], {
    mergeMode: Boolean(lastData),
    focusSequence: seqName || undefined,
    reloadingSequence: seqName || '',
    onComplete: typeof opts.onComplete === 'function' ? opts.onComplete : undefined,
  });
  return true;
}

function runAllLoadedChecks() {
  if (running) {
    stopActiveCheck();
    return;
  }
  if (!loadedRawFiles.length) {
    showModernError('Please drop or select at least one raw .json file first.');
    setOldStatus('먼저 raw .json 파일을 드롭하거나 선택하세요.', 'error');
    return;
  }
  runChecksForFiles(loadedRawFiles, { mergeMode: false });
}

function runAllChecks() {
  if (running) {
    stopActiveCheck();
    return;
  }
  if (!loadedRawFiles.length) {
    showModernError('Please drop or select at least one raw .json file first.');
    setOldStatus('먼저 raw .json 파일을 드롭하거나 선택하세요.', 'error');
    return;
  }
  if (lastData && selectedSequence) {
    var activeRaw = findRawFileForSequence(selectedSequence);
    if (activeRaw) {
      runChecksForFiles([activeRaw], { mergeMode: true, focusSequence: selectedSequence });
      return;
    }
  }
  runChecksForFiles(loadedRawFiles, { mergeMode: false });
}
