'use strict';

// -------------------------------------------------------------------
// Tab 2 (Old Interface) — 4 Separate Original Korean Check Tables
// -------------------------------------------------------------------
function buildOldNotesHtml(data) {
  if (!data) return '';
  var parts = [];
  if (data.missing_count > 0) {
    var mf = (data.missing_files || []).slice(0, 50).map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('');
    var extra = (data.missing_files || []).length > 50 ? '<li>... 외 ' + (data.missing_files.length - 50) + '건</li>' : '';
    parts.push(
      '<details class="old-notes"><summary>누락된 JSON 파일 ' + Number(data.missing_count || 0) + '개 (전체 검수는 정상 진행됨)</summary>' +
        '<ul>' + mf + extra + '</ul></details>'
    );
  }
  if (Array.isArray(data.seq_errors) && data.seq_errors.length) {
    parts.push(
      '<details class="old-notes" open><summary>시퀀스 단위 오류 (' + data.seq_errors.length + '건)</summary>' +
        '<ul>' + data.seq_errors.map(function (e) {
          return '<li>' + esc((e.package_id || '') + ' / ' + (e.sequence || '') + ' — ' + (e.error || '')) + '</li>';
        }).join('') + '</ul></details>'
    );
  }
  if (Array.isArray(data.read_errors) && data.read_errors.length) {
    parts.push(
      '<details class="old-notes"><summary>읽기 실패 (' + data.read_errors.length + '건)</summary>' +
        '<ul>' + data.read_errors.slice(0, 50).map(function (e) {
          return '<li>' + esc((e.file || '') + ': ' + (e.error || '')) + '</li>';
        }).join('') + '</ul></details>'
    );
  }
  if (Array.isArray(data.package_errors) && data.package_errors.length) {
    parts.push(
      '<div class="old-note-box"><b>패키지 오류 (' + data.package_errors.length + '건)</b>' +
        data.package_errors.map(function (e) {
          return esc((e.package_id || '') + ': ' + (e.error || ''));
        }).join('<br>') +
      '</div>'
    );
  }
  return parts.join('');
}

function getOldSectionRows(secKey, allPayloadRows) {
  var list = Array.isArray(allPayloadRows) ? allPayloadRows : [];
  if (secKey === 'po_dim') {
    var poGroups = Object.create(null);
    var poOut = [];
    for (var pi = 0; pi < list.length; pi++) {
      var pr = list[pi];
      if (!pr) continue;
      var pid = pr.package_id != null ? String(pr.package_id) : '';
      var pkg = pr.package != null ? String(pr.package) : pid;
      var seq = pr.sequence != null ? String(pr.sequence) : '';
      var rawMsg = pr.old_message != null ? String(pr.old_message) : String(pr.message || '');
      var gt = pr.sub_class ? String(pr.sub_class).trim().toUpperCase() : '';
      if (!gt) {
        var bm = /^\[([^\]]+)\]/.exec(rawMsg);
        gt = bm ? bm[1].toUpperCase() : '';
      }
      var gKey = [pid, seq, gt].join('\u0000');
      var frNum = parseInt(String(pr.frame != null ? pr.frame : 0), 10);
      if (isNaN(frNum)) frNum = 0;
      var existing = poGroups[gKey];
      if (!existing) {
        existing = {
          package_id: pid,
          package: pkg,
          sequence: seq,
          frame: frNum,
          tracking_id: '',
          error_type: 'po_dim',
          message: gt ? ('[' + gt + '] sizes are not the same in this sequence') : rawMsg,
          camera: '',
        };
        poGroups[gKey] = existing;
        poOut.push(existing);
      } else if (frNum < existing.frame) {
        existing.frame = frNum;
      }
    }
    poOut.sort(function (a, b) {
      return (
        String(a.package).localeCompare(String(b.package)) ||
        String(a.sequence).localeCompare(String(b.sequence)) ||
        (a.frame - b.frame) ||
        String(a.message).localeCompare(String(b.message))
      );
    });
    return poOut;
  }

  var out = [];
  for (var i = 0; i < list.length; i++) {
    var r = list[i];
    if (!r) continue;
    if (secKey === 'ratio' && String(r.error_type || '') === 'size_sync') {
      continue;
    }
    out.push(
      cloneRowWithOverrides(r, {
        error_type: r.old_error_type || r.error_type || '',
        message: r.old_message != null ? r.old_message : (r.message || ''),
      })
    );
  }
  return out;
}

function renderOldSection(sec) {
  var payload = (lastData && lastData[sec.key]) || { rows: [], error_count: 0 };
  var allPayloadRows = Array.isArray(payload.rows) ? payload.rows : [];
  var rows = getOldSectionRows(sec.key, allPayloadRows);
  var errCount = rows.length;

  var seqTargetCount = 0;
  if (sec.showSeqTargetStat) {
    var seqSet = Object.create(null);
    for (var si = 0; si < rows.length; si++) {
      var sr = rows[si] || {};
      var sk = (sr.package_id != null ? String(sr.package_id) : '') + '\u0000' + (sr.sequence != null ? String(sr.sequence) : '');
      if (!seqSet[sk]) {
        seqSet[sk] = true;
        seqTargetCount += 1;
      }
    }
  }

  var counts = {};
  for (var i = 0; i < rows.length; i++) {
    var fv = rows[i] && rows[i][sec.filterKey] != null ? String(rows[i][sec.filterKey]) : '';
    if (fv) counts[fv] = (counts[fv] || 0) + 1;
  }
  var keys = Object.keys(counts).sort();
  var selectedFilter = oldFilters[sec.key] || '';
  if (selectedFilter && !Object.prototype.hasOwnProperty.call(counts, selectedFilter)) {
    selectedFilter = '';
    oldFilters[sec.key] = '';
  }
  var filtered = selectedFilter
    ? rows.filter(function (r) { return String((r && r[sec.filterKey]) || '') === selectedFilter; })
    : rows;

  var statHtml =
    '<div class="old-summary-grid">' +
      '<div class="old-stat"><div class="num">' + Number(lastData.package_count || 0) + '</div><div class="label">검수한 패키지</div></div>' +
      '<div class="old-stat"><div class="num">' + Number(lastData.sequence_count || 0) + '</div><div class="label">검수한 시퀀스</div></div>' +
      (sec.hideJsonCountStat
        ? ''
        : '<div class="old-stat"><div class="num">' + Number(lastData.json_count || 0) + '</div><div class="label">검사한 JSON 파일</div></div>') +
      (sec.showSeqTargetStat
        ? '<div class="old-stat"><div class="num">' + seqTargetCount + '</div><div class="label">대상 시퀀스</div></div>'
        : '') +
      '<div class="old-stat ' + (errCount > 0 ? 'error' : 'ok') + '"><div class="num">' + errCount + '</div><div class="label">' + esc(sec.statLabelLast) + '</div></div>' +
    '</div>';

  var unknownWarnHtml = '';
  if (sec.key === 'ratio' && Array.isArray(payload.unknown_subclasses) && payload.unknown_subclasses.length) {
    unknownWarnHtml =
      '<div class="old-note-box" style="margin-bottom:12px;"><b>미등록 서브클래스 (' + payload.unknown_subclasses.length + '건)</b>' +
      esc(payload.unknown_subclasses.join(', ')) + '</div>';
  }

  var opts = '<option value="">' + esc(sec.filterAllLabel) + '</option>' +
    keys.map(function (k) {
      return '<option value="' + esc(k) + '"' + (k === selectedFilter ? ' selected' : '') + '>' + esc(k) + ' (' + counts[k] + ')</option>';
    }).join('');

  var countDesc = rows.length !== filtered.length
    ? ('총 ' + filtered.length + '건 (전체 ' + rows.length + '건 중)')
    : ('총 ' + rows.length + '건');

  var tableHtml = '';
  if (!filtered.length) {
    tableHtml = '<div class="old-empty-note">' + esc(sec.emptyMsg) + '</div>';
  } else {
    var th = '<thead><tr>' + OLD_COLS.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead>';
    var tb = '<tbody>' + filtered.map(function (r) {
      var rSeq = r && r.sequence != null ? String(r.sequence) : '';
      return '<tr data-old-seq="' + esc(rSeq) + '">' + OLD_COLS.map(function (c) {
        var cls = c === 'message' ? ' class="old-msg-cell"' : '';
        var val = r && r[c] != null ? r[c] : '';
        return '<td' + cls + '>' + esc(val) + '</td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody>';
    tableHtml = '<div class="old-table-wrap"><table>' + th + tb + '</table></div>';
  }

  var modernTargetKey = resolveModernTargetKey(sec.key);
  var modernSecObj = MODERN_SECTIONS.filter(function (s) { return s.key === modernTargetKey; })[0];
  var modernTargetLabel = modernSecObj ? modernSecObj.title : 'New Interface';
  var backArrowSvg =
    '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
      '<line x1="13" y1="8" x2="3" y2="8"></line>' +
      '<polyline points="7.5 3.5 3 8 7.5 12.5"></polyline>' +
    '</svg>';

  var wrapper = document.createElement('div');
  wrapper.setAttribute('data-old-sec', sec.key);
  wrapper.innerHTML =
    '<div class="old-section-head">' +
      '<h2 class="old-section-title">' + esc(sec.title) + '</h2>' +
      '<button type="button" class="old-back-modern-btn" data-old-sec="' + esc(sec.key) + '" title="Switch back to New Interface (' + esc(modernTargetLabel) + ')">' +
        backArrowSvg +
        '<span>New Interface</span>' +
      '</button>' +
    '</div>' +
    statHtml +
    '<div class="old-panel">' +
      unknownWarnHtml +
      '<div class="old-toolbar">' +
        '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">' +
          '<h2 style="margin:0;">검수 결과</h2>' +
          '<select class="old-filter" data-sec="' + esc(sec.key) + '">' + opts + '</select>' +
        '</div>' +
        '<div class="old-toolbar-actions">' +
          '<span style="font-size:12.5px;color:#6b7280;">' + esc(countDesc) + '</span>' +
          '<button type="button" class="old-btn-secondary old-csv-btn"' + (filtered.length ? '' : ' disabled') + '>CSV로 저장</button>' +
        '</div>' +
      '</div>' +
      tableHtml +
    '</div>';

  var sel = wrapper.querySelector('.old-filter');
  if (sel) {
    sel.addEventListener('change', function () {
      oldFilters[sec.key] = this.value;
      renderOldResults();
    });
  }

  var csvBtn = wrapper.querySelector('.old-csv-btn');
  if (csvBtn) {
    csvBtn.addEventListener('click', function () {
      var pkgPart = lastData.package_name || 'raw_check';
      downloadCsv((sec.csvSuffix || sec.key) + '_' + pkgPart + '.csv', filtered, OLD_COLS);
    });
  }

  var backModernBtn = wrapper.querySelector('.old-back-modern-btn');
  if (backModernBtn) {
    backModernBtn.addEventListener('click', function () {
      jumpToModernInterfaceSection(sec.key);
    });
  }

  return wrapper;
}

function resolveModernTargetKey(oldSecKey) {
  if (oldSecKey === 'ratio') return 'ratio';
  if (oldSecKey === 'po_dim') return 'po_dim';
  return 'cuboid_occlusion';
}

function jumpToModernInterfaceSection(oldSecKey) {
  var modernKey = resolveModernTargetKey(oldSecKey);
  if (selectedSequence) {
    var st = getModernTableState(selectedSequence, modernKey);
    if (st.collapsed) {
      st.collapsed = false;
      saveModernStateBySeq();
    }
  }
  switchTab('modern');
  renderModernResults();

  var container = $('resultsContainer');
  if (!container) return;
  var targetCard = container.querySelector('[data-modern-sec="' + modernKey + '"]');
  if (!targetCard) return;

  function scrollCard() {
    if (typeof targetCard.scrollIntoView === 'function') {
      targetCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(scrollCard);
  } else {
    scrollCard();
  }
}

function resolveOldTargetKey(modernSecKey, targetSeq) {
  if (modernSecKey === 'ratio') return 'ratio';
  if (modernSecKey === 'cuboid_occlusion') {
    var hasCuboid = getSequenceRows('cuboid', targetSeq).length > 0;
    var hasOcc = getSequenceRows('occlusion', targetSeq).length > 0;
    if (!hasCuboid && hasOcc) return 'occlusion';
    return 'cuboid';
  }
  return 'cuboid';
}

function jumpToOldInterfaceSequence(modernSecKey, targetSeq) {
  if (targetSeq && targetSeq !== selectedSequence) {
    selectedSequence = targetSeq;
  }
  var targetOldKey = resolveOldTargetKey(modernSecKey, selectedSequence);
  if (oldFilters[targetOldKey]) {
    oldFilters[targetOldKey] = '';
  }
  switchTab('old');
  renderOldResults();

  var container = $('oldResultsContainer');
  if (!container) return;
  var secWrap = container.querySelector('[data-old-sec="' + targetOldKey + '"]');
  if (!secWrap) return;

  function applyScroll() {
    if (typeof secWrap.scrollIntoView === 'function') {
      secWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(applyScroll);
  } else {
    applyScroll();
  }
}

function renderOldResults() {
  var container = $('oldResultsContainer');
  if (!container) return;
  container.innerHTML = '';
  if (!lastData) return;

  for (var i = 0; i < OLD_SECTIONS.length; i++) {
    container.appendChild(renderOldSection(OLD_SECTIONS[i]));
  }

  var notesHtml = buildOldNotesHtml(lastData);
  if (notesHtml) {
    var notesDiv = document.createElement('div');
    notesDiv.className = 'old-panel';
    notesDiv.innerHTML = notesHtml;
    container.appendChild(notesDiv);
  }
}
