'use strict';


var THEME_STORAGE_KEY = 'cvc_theme';
var TAB_STORAGE_KEY = 'cvc_active_tab';
var RAW_FILES_STORAGE_KEY = 'cvc_raw_files';
var SELECTED_SEQ_STORAGE_KEY = 'cvc_selected_sequence';
var MODERN_FILTERS_STORAGE_KEY = 'cvc_modern_filters_by_seq';

var MODERN_COLS = ['frame', 'tracking_id', 'class', 'error_type', 'message', 'camera'];
var MODERN_COL_LABELS = {
  class: 'class / subclass',
};
var CSV_COLS = ['package_id', 'package', 'sequence', 'frame', 'tracking_id', 'class', 'error_type', 'message', 'camera'];
var OLD_COLS = ['package_id', 'package', 'sequence', 'frame', 'tracking_id', 'error_type', 'message', 'camera'];
var TOOLORG_CLASSES = ['Unspecified', 'Vehicle', 'Person', 'Cycle', 'Mobility', 'Cart', 'Parking Obstacle'];

var UI_SVG_UPLOAD = '<svg class="ui-ico" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>';
var UI_SVG_UPLOAD_SM = '<svg class="ui-ico" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 10.5v2.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-2.5"/><polyline points="11 5.5 8 2.5 5 5.5"/><line x1="8" y1="2.5" x2="8" y2="10.5"/></svg>';
var UI_SVG_FILE_JSON = '<svg class="ui-ico" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2H4.5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5.5L9.5 2z"/><polyline points="9.5 2 9.5 5.5 13 5.5"/></svg>';
var UI_SVG_PLUS = '<svg class="ui-ico" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" y1="3.5" x2="8" y2="12.5"/><line x1="3.5" y1="8" x2="12.5" y2="8"/></svg>';
var UI_SVG_COPY = '<svg class="ui-ico" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.4"/><path d="M10.5 5.5V3.9a1.4 1.4 0 0 0-1.4-1.4H3.9a1.4 1.4 0 0 0-1.4 1.4v5.2a1.4 1.4 0 0 0 1.4 1.4h1.6"/></svg>';
var UI_SVG_CHECK = '<svg class="ui-ico" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3.5 8.5 6.5 11.5 12.5 4.5"/></svg>';
var UI_SVG_WARN = '<svg class="ui-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
var UI_SVG_FILTER = '<svg class="ui-ico" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="2 3 14 3 9.5 8.5 9.5 13 6.5 11.8 6.5 8.5 2 3"/></svg>';

var MODERN_SECTIONS = [
  {
    key: 'cuboid_occlusion',
    title: 'Cuboid & Occlusion Check Errors',
    csvSuffix: 'cuboid_occlusion',
    emptyMsg: 'No Cuboid or Occlusion errors found for this sequence.',
  },
  {
    key: 'ratio',
    title: 'Ratio / Class Check Errors',
    csvSuffix: 'ratio_class',
    emptyMsg: 'No Ratio / Class or Size Sync errors found for this sequence.',
  },
  {
    key: 'tracking_attr',
    title: 'Tracking / Attribute Check Errors',
    csvSuffix: 'tracking_attribute',
    emptyMsg: 'No Tracking / Attribute errors (class changes, missing IDs, or abnormal ID drops) found for this sequence.',
  },
  {
    key: 'addition',
    title: 'Heading Rule Check Errors',
    csvSuffix: 'heading_rule',
    emptyMsg: 'No Heading Rule errors (Parking Obstacle heading, Pillar heading, or Vehicle 180° flips) found for this sequence.',
  },
  {
    key: 'po_dim',
    title: 'PO Dim Check Errors',
    csvSuffix: 'po_dim',
    emptyMsg: 'No PO Dim errors found for this sequence.',
  },
  {
    key: 'advisory',
    title: 'Vehicle Size / Class Advisory Warnings',
    csvSuffix: 'vehicle_advisory_warnings',
    emptyMsg: 'No Vehicle size / classification advisory warnings for this sequence.',
    isAdvisory: true,
  },
];

var OLD_SECTIONS = [
  {
    key: 'cuboid',
    title: '1. Cuboid 검수 결과',
    csvSuffix: 'errors',
    filterKey: 'error_type',
    filterAllLabel: '전체 error_type',
    emptyMsg: '오류가 없습니다. ✅',
    statLabelLast: '오류 객체(행)',
  },
  {
    key: 'ratio',
    title: '2. Ratio/Class 검수 결과',
    csvSuffix: 'ratio_class',
    filterKey: 'error_type',
    filterAllLabel: '전체 error_type',
    emptyMsg: '오류가 없습니다. ✅',
    statLabelLast: '범위 이탈 객체(행)',
  },
  {
    key: 'po_dim',
    title: '3. PO dim 확인 대상',
    csvSuffix: 'POdim',
    filterKey: 'error_type',
    filterAllLabel: '전체 error_type',
    emptyMsg: 'PO dim 확인 대상이 없습니다. ✅',
    statLabelLast: '대상 (시퀀스 × 종류)',
    showSeqTargetStat: true,
  },
  {
    key: 'occlusion',
    title: '4. Occlusion 오류',
    csvSuffix: 'occlusion',
    filterKey: 'package',
    filterAllLabel: '전체 패키지',
    emptyMsg: '오류가 없습니다. ✅',
    statLabelLast: '오류 객체(행)',
    hideJsonCountStat: true,
  },
];

var PHASE_LABEL_KO = {
  idle: '대기 중',
  reading: '데이터 읽는 중',
  checking: '검수 중',
  done: '완료',
  error: '오류',
};

var PHASE_LABEL_EN = {
  idle: 'Idle',
  reading: 'Reading JSON files',
  checking: 'Running validation checks',
  done: 'Completed',
  error: 'Error',
};

function $(id) {
  return document.getElementById(id);
}

function esc(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function csvCell(val) {
  var s = String(val == null ? '' : val);
  if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-?\d+(?:\.\d+)?$/.test(s))) {
    s = "'" + s;
  }
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(val) {
  return UUID_RE.test(String(val || '').trim());
}

function fetchJson(url, opts) {
  return fetch(url, opts).then(function (resp) {
    return resp.text().then(function (txt) {
      var body = null;
      if (txt) {
        try { body = JSON.parse(txt); } catch (e) { body = null; }
      }
      if (!resp.ok) {
        throw new Error((body && body.error) || ('HTTP ' + resp.status));
      }
      if (body === null) {
        throw new Error('Server returned non-JSON response (HTTP ' + resp.status + ').');
      }
      return body;
    });
  });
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

function attachCopyButtonFeedback(btn, text, durationMs) {
  if (!btn || !text) return;
  copyTextToClipboard(text).then(function (ok) {
    if (!ok || !btn) return;
    var hadSvg = Boolean(btn.querySelector('svg'));
    var prevText = hadSvg ? '' : btn.textContent;
    if (hadSvg) {
      btn.innerHTML = UI_SVG_CHECK;
    } else {
      btn.textContent = '✓ Copied';
    }
    btn.classList.add('copied');
    if (btn._copyTimer) clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(function () {
      if (!btn) return;
      if (hadSvg) {
        btn.innerHTML = UI_SVG_COPY;
      } else {
        btn.textContent = prevText;
      }
      btn.classList.remove('copied');
      btn._copyTimer = null;
    }, durationMs || 1000);
  });
}

function openCustomModal(buildFn) {
  var oldModal = document.querySelector('.modal-backdrop');
  if (oldModal) {
    if (typeof oldModal._closeModal === 'function') {
      oldModal._closeModal();
    } else if (oldModal.parentNode) {
      oldModal.parentNode.removeChild(oldModal);
    }
  }

  var backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');

  function close() {
    document.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  }
  function onKeyDown(e) {
    if (e.key === 'Escape') close();
  }
  backdrop._closeModal = close;
  document.addEventListener('keydown', onKeyDown);
  backdrop.addEventListener('click', function (e) {
    if (e.target === backdrop) close();
  });

  buildFn(backdrop, close);
  document.body.appendChild(backdrop);
}

function downloadCsv(filename, rows, columns) {
  var cols = columns || CSV_COLS;
  var header = cols.map(function (c) {
    return (cols === CSV_COLS && MODERN_COL_LABELS[c]) ? csvCell(MODERN_COL_LABELS[c]) : c;
  }).join(',');
  var lines = [header];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    lines.push(cols.map(function (c) {
      var val = (c === 'class') ? getRowClassSubclass(r) : r[c];
      return csvCell(val);
    }).join(','));
  }
  var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

function fmtDurKo(sec) {
  if (sec == null || isNaN(sec)) return '0초';
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return sec + '초';
  var m = Math.floor(sec / 60);
  var s = sec % 60;
  return m < 60 ? (m + '분 ' + s + '초') : (Math.floor(m / 60) + '시간 ' + (m % 60) + '분');
}

function fmtDurEn(sec) {
  if (sec == null || isNaN(sec)) return '0s';
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return sec + 's';
  var m = Math.floor(sec / 60);
  var s = sec % 60;
  return m + 'm ' + s + 's';
}

function fmtClockTime(ms) {
  if (!ms || isNaN(ms)) return '—';
  var d = new Date(ms);
  if (isNaN(d.getTime())) return '—';
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

// Application state
var rawSavedTab = localStorage.getItem(TAB_STORAGE_KEY);
var activeTab = rawSavedTab === 'old' ? 'old' : (rawSavedTab === 'storage' ? 'storage' : 'modern');
var savedModernTheme = localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
var loadedRawFiles = [];
var lastData = null;
var sequenceList = [];
var selectedSequence = localStorage.getItem(SELECTED_SEQ_STORAGE_KEY) || '';
var dsState = { active_id: null, active_entry: null, entries: [], tasks: [] };
var dsPreviewId = null;
var dsPreviewEntry = null;
var dsPreviewTasks = [];
var dsSearchQuery = '';
var dsLogs = [];
var dsEditingTask = null;
var dsLogCurrentOnly = false;
var selectedTaskObj = null;
var seqCacheByPkg = Object.create(null);
var currentPkgSequences = [];
var selectedSeqMap = Object.create(null);
var pkgSeqLoading = false;
var pkgSeqError = '';
var pkgSeqFetchToken = 0;
var dsIndexStatus = {
  running: false,
  indexed_count: 0,
  total_count: 0,
  sequence_count: 0,
  errors: 0,
  complete: false,
};
var dsIndexPollTimer = null;
var reverseSearchMatches = [];
var reverseSearchTotal = 0;
var reverseSearchLoading = false;
var reverseSearchError = '';
var reverseSearchTimer = null;
var reverseSearchToken = 0;
function createDefaultGlobalFilterState() {
  return {
    excludeText: '',
    filterInputText: '',
    appliedText: '',
  };
}

function createDefaultSecState(secKey) {
  return {
    errorType: '',
    objClass: '',
    subClasses: [],
    groupSame: true,
    groupIdMin: false,
    applyFilter: true,
    collapsed: secKey === 'po_dim',
    hideRoiEdge: secKey === 'tracking_attr',
    roiEdgeMargin: 2,
    selectedFrames: Object.create(null),
  };
}

function loadModernStateBySeq() {
  try {
    var raw = localStorage.getItem(MODERN_FILTERS_STORAGE_KEY);
    if (!raw) return {};
    var parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (e) {
    return {};
  }
}

var modernSaveTimer = null;

function saveModernStateBySeq() {
  if (modernSaveTimer) {
    clearTimeout(modernSaveTimer);
    modernSaveTimer = null;
  }
  try {
    localStorage.setItem(MODERN_FILTERS_STORAGE_KEY, JSON.stringify(modernStateBySeq));
  } catch (e) {}
}

function scheduleSaveModernStateBySeq() {
  if (modernSaveTimer) {
    clearTimeout(modernSaveTimer);
  }
  modernSaveTimer = setTimeout(function () {
    modernSaveTimer = null;
    try {
      localStorage.setItem(MODERN_FILTERS_STORAGE_KEY, JSON.stringify(modernStateBySeq));
    } catch (e) {}
  }, 220);
}

function flushPendingModernStateSave() {
  if (modernSaveTimer) {
    saveModernStateBySeq();
  }
}

function hasSavedGlobalFilter(gf) {
  if (!gf || typeof gf !== 'object') return false;
  return Boolean(
    String(gf.excludeText || '').trim() ||
    String(gf.filterInputText || '').trim() ||
    String(gf.appliedText || '').trim()
  );
}

function preserveOnlyGlobalFilterForSeq(seqName) {
  if (!seqName || !Object.prototype.hasOwnProperty.call(modernStateBySeq, seqName)) return;
  var entry = modernStateBySeq[seqName];
  if (entry && hasSavedGlobalFilter(entry.globalFilter)) {
    modernStateBySeq[seqName] = {
      globalFilter: {
        excludeText: String(entry.globalFilter.excludeText || ''),
        filterInputText: String(entry.globalFilter.filterInputText || ''),
        appliedText: String(entry.globalFilter.appliedText || ''),
        updatedAt: (typeof entry.globalFilter.updatedAt === 'number' && !isNaN(entry.globalFilter.updatedAt))
          ? entry.globalFilter.updatedAt
          : 0,
      },
    };
  } else {
    delete modernStateBySeq[seqName];
  }
}

function ensureSeqState(seqName) {
  var key = seqName || '__default__';
  if (!modernStateBySeq[key] || typeof modernStateBySeq[key] !== 'object') {
    modernStateBySeq[key] = {};
  }
  var seqState = modernStateBySeq[key];
  if (!seqState.globalFilter || typeof seqState.globalFilter !== 'object') {
    seqState.globalFilter = createDefaultGlobalFilterState();
  } else {
    var gf = seqState.globalFilter;
    if (typeof gf.excludeText !== 'string') gf.excludeText = '';
    if ('maxFrame' in gf) delete gf.maxFrame;
    if (typeof gf.filterInputText !== 'string') gf.filterInputText = '';
    if (typeof gf.appliedText !== 'string') gf.appliedText = '';
  }
  if (!seqState.tables || typeof seqState.tables !== 'object') {
    seqState.tables = {};
  }
  if (!seqState.work || typeof seqState.work !== 'object') {
    seqState.work = {
      startTime: Date.now(),
      endTime: null,
      done: false,
      stopped: false,
      completedFrames: 0,
      filterExpr: '',
    };
  } else {
    var w = seqState.work;
    if (!w.startTime || isNaN(w.startTime)) w.startTime = Date.now();
    if (typeof w.done !== 'boolean') w.done = false;
    if (typeof w.stopped !== 'boolean') w.stopped = false;
    if (w.done) w.stopped = false;
    if (!w.done) w.endTime = null;
    if (typeof w.completedFrames !== 'number' || isNaN(w.completedFrames)) w.completedFrames = 0;
    if (typeof w.filterExpr !== 'string') w.filterExpr = '';
  }
  return seqState;
}

function getGlobalFilterState(seqName) {
  return ensureSeqState(seqName).globalFilter;
}

function getModernTableState(seqName, secKey) {
  var tables = ensureSeqState(seqName).tables;
  if (!tables[secKey] || typeof tables[secKey] !== 'object') {
    tables[secKey] = createDefaultSecState(secKey);
  } else {
    if (typeof tables[secKey].applyFilter !== 'boolean') tables[secKey].applyFilter = true;
    if (typeof tables[secKey].groupSame !== 'boolean') tables[secKey].groupSame = true;
    if (typeof tables[secKey].groupIdMin !== 'boolean') tables[secKey].groupIdMin = false;
    if (typeof tables[secKey].errorType !== 'string') tables[secKey].errorType = '';
    if (typeof tables[secKey].objClass !== 'string') tables[secKey].objClass = '';
    if (!Array.isArray(tables[secKey].subClasses)) {
      var legacySub = typeof tables[secKey].subClass === 'string' ? tables[secKey].subClass.trim() : '';
      tables[secKey].subClasses = legacySub ? [legacySub] : [];
    } else {
      var subSeen = Object.create(null);
      tables[secKey].subClasses = tables[secKey].subClasses.filter(function (s) {
        var v = String(s || '').trim();
        if (!v || subSeen[v]) return false;
        subSeen[v] = true;
        return true;
      });
    }
    if ('subClass' in tables[secKey]) delete tables[secKey].subClass;
    if (typeof tables[secKey].collapsed !== 'boolean') tables[secKey].collapsed = secKey === 'po_dim';
    if (typeof tables[secKey].hideRoiEdge !== 'boolean') tables[secKey].hideRoiEdge = secKey === 'tracking_attr';
    if (typeof tables[secKey].roiEdgeMargin !== 'number' || isNaN(tables[secKey].roiEdgeMargin)) tables[secKey].roiEdgeMargin = 2;
    if (!tables[secKey].selectedFrames || typeof tables[secKey].selectedFrames !== 'object') tables[secKey].selectedFrames = Object.create(null);
  }
  return tables[secKey];
}

var modernStateBySeq = loadModernStateBySeq();
var oldFilters = { cuboid: '', ratio: '', po_dim: '', occlusion: '' };
var running = false;
var reloadingSequenceName = '';
var activeCheckSeqSet = Object.create(null);
var loadStatusText = '';
var loadStatusTone = 'idle';
var SEQ_RELOAD_SPIN_SVG =
  '<svg class="seq-reload-spinner" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M13.5 8a5.5 5.5 0 1 1-1.45-3.72"></path>' +
    '<polyline points="13.5 2.5 13.5 5.5 10.5 5.5"></polyline>' +
  '</svg>';
var activeAbortController = null;
var activeJobAborted = false;
var activeJobId = '';
var activeRunToken = 0;
var activeRollbackRawFiles = null;
var fileLoadToken = 0;
var oldViewDirty = false;
var selectedErrorRowSig = '';
var headingFixBusy = false;
var headingFixFeedback = null;
var tcNullFixBusy = false;
var tcNullFixFeedback = null;
var adoBridgeConnected = false;
var adoBridgeVersion = '';
var adoTabsState = [];
var adoOpeningSeqMap = Object.create(null);
var _adoReqCounter = 0;
var _adoPendingReqs = Object.create(null);
var pollTimer = null;
var visualRafId = 0;
var visualLastTs = 0;
var visualPct = 0;
var targetVisualPct = 0;
var emptyDropLoading = false;

// -------------------------------------------------------------------
// Theme & Tab Switching
// -------------------------------------------------------------------
var THEME_SUN_SVG =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="8" cy="8" r="3.2"></circle>' +
    '<line x1="8" y1="1.6" x2="8" y2="2.8"></line>' +
    '<line x1="8" y1="13.2" x2="8" y2="14.4"></line>' +
    '<line x1="1.6" y1="8" x2="2.8" y2="8"></line>' +
    '<line x1="13.2" y1="8" x2="14.4" y2="8"></line>' +
    '<line x1="3.47" y1="3.47" x2="4.32" y2="4.32"></line>' +
    '<line x1="11.68" y1="11.68" x2="12.53" y2="12.53"></line>' +
    '<line x1="12.53" y1="3.47" x2="11.68" y2="4.32"></line>' +
    '<line x1="4.32" y1="11.68" x2="3.47" y2="12.53"></line>' +
  '</svg>';
var THEME_MOON_SVG =
  '<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M13.5 9.85A5.5 5.5 0 0 1 6.15 2.5a5.5 5.5 0 1 0 7.35 7.35z"></path>' +
  '</svg>';

function updateThemeToggleUi(theme) {
  var btns = [$('themeToggle'), $('storageThemeToggle')];
  var toLight = theme === 'dark';
  for (var i = 0; i < btns.length; i++) {
    var btn = btns[i];
    if (!btn) continue;
    btn.setAttribute('data-target-theme', toLight ? 'light' : 'dark');
    btn.innerHTML =
      '<span class="theme-toggle-icon" aria-hidden="true">' + (toLight ? THEME_SUN_SVG : THEME_MOON_SVG) + '</span>' +
      '<span class="theme-toggle-label">' + (toLight ? 'Light' : 'Dark') + '</span>';
    btn.title = toLight ? 'Switch to Light mode' : 'Switch to Dark mode';
  }
}

function applyEffectiveTheme() {
  var effective = activeTab === 'old' ? 'light' : savedModernTheme;
  document.documentElement.dataset.activeTab = activeTab;
  document.documentElement.dataset.theme = effective;
  updateThemeToggleUi(savedModernTheme);
}

function toggleModernTheme() {
  if (activeTab === 'old') return;
  savedModernTheme = savedModernTheme === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(THEME_STORAGE_KEY, savedModernTheme);
  } catch (e) {}
  applyEffectiveTheme();
  if (activeTab === 'old' && oldViewDirty && typeof renderOldResults === 'function') {
    oldViewDirty = false;
    renderOldResults();
  }
}

function switchTab(targetTab) {
  activeTab = targetTab === 'old' ? 'old' : (targetTab === 'storage' ? 'storage' : 'modern');
  try {
    localStorage.setItem(TAB_STORAGE_KEY, activeTab);
  } catch (e) {}

  var tabModern = $('tabModern');
  var tabOld = $('tabOld');
  var tabStorage = $('tabStorage');
  var modernView = $('modernView');
  var oldView = $('oldView');
  var storageView = $('storageView');

  if (tabModern) {
    tabModern.classList.toggle('active', activeTab === 'modern');
    tabModern.setAttribute('aria-selected', activeTab === 'modern' ? 'true' : 'false');
  }
  if (tabOld) {
    tabOld.classList.toggle('active', activeTab === 'old');
    tabOld.setAttribute('aria-selected', activeTab === 'old' ? 'true' : 'false');
  }
  if (tabStorage) {
    tabStorage.classList.toggle('active', activeTab === 'storage');
    tabStorage.setAttribute('aria-selected', activeTab === 'storage' ? 'true' : 'false');
  }
  if (modernView) modernView.classList.toggle('is-active', activeTab === 'modern');
  if (oldView) oldView.classList.toggle('is-active', activeTab === 'old');
  if (storageView) storageView.classList.toggle('is-active', activeTab === 'storage');

  applyEffectiveTheme();
  if (activeTab === 'old' && oldViewDirty && typeof renderOldResults === 'function') {
    oldViewDirty = false;
    renderOldResults();
  }
}

// -------------------------------------------------------------------
// Raw JSON File State, Storage & Synchronized Drop Zones
// -------------------------------------------------------------------
function extractFileHint(item) {
  var d = (item && item.data) || {};
  var p = d && typeof d.payload === 'object' && d.payload ? d.payload : d;
  var rawSeq = p.sequenceName || p.sequence_name || p.sequence || (p.metadata && (p.metadata.sequence || p.metadata.sequence_name)) || '';
  if (rawSeq && typeof rawSeq === 'object') {
    rawSeq = rawSeq.name || rawSeq.sequence_name || rawSeq.sequenceName || rawSeq.id || '';
  }
  var seq = rawSeq ? String(rawSeq) : '';
  var frameCount = 0;
  if (p.files && Array.isArray(p.files.ANNOTATION)) {
    frameCount = p.files.ANNOTATION.length;
  } else if (Array.isArray(p.frames)) {
    frameCount = p.frames.length;
  } else if (Array.isArray(p.object_list)) {
    frameCount = 1;
  }
  return { seq: String(seq), frameCount: frameCount };
}

function trimRawFileForStorage(item) {
  if (!item || typeof item !== 'object') return item;
  var rawData = item.data;
  if (!rawData || typeof rawData !== 'object') return item;
  var srcPayload = (rawData.payload && typeof rawData.payload === 'object') ? rawData.payload : rawData;
  var slimPayload = {};
  ['sequenceId', 'sequenceName', 'sequence_name', 'sequence', 'packageId', 'package_id', 'packageName', 'metadata', 'frames', 'object_list'].forEach(function (k) {
    if (srcPayload[k] !== undefined) slimPayload[k] = srcPayload[k];
  });
  if (srcPayload.files && typeof srcPayload.files === 'object') {
    var slimFiles = {};
    ['ANNOTATION', 'CALIBRATION', 'CONFIG', 'PCD', 'IMAGE'].forEach(function (fk) {
      if (Array.isArray(srcPayload.files[fk])) {
        slimFiles[fk] = srcPayload.files[fk].map(function (ent) {
          return (ent && typeof ent === 'object')
            ? { fileId: ent.fileId || '', fileName: ent.fileName || '' }
            : ent;
        });
      }
    });
    slimPayload.files = slimFiles;
  }
  return {
    name: item.name,
    source: item.source || 'file',
    data: rawData.payload ? { payload: slimPayload } : slimPayload,
  };
}

function saveRawFilesToStorage() {
  try {
    var slimList = loadedRawFiles.map(trimRawFileForStorage);
    localStorage.setItem(RAW_FILES_STORAGE_KEY, JSON.stringify(slimList));
  } catch (e) {}
}

function loadRawFilesFromStorage() {
  try {
    var raw = localStorage.getItem(RAW_FILES_STORAGE_KEY);
    if (!raw) return;
    var parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      loadedRawFiles = parsed.filter(function (f) {
        return f && typeof f.name === 'string' && f.data && typeof f.data === 'object';
      });
    }
  } catch (e) {
    loadedRawFiles = [];
  }
}

function buildDropChipsHtml(isKorean) {
  var titleText = isKorean
    ? ('✓ 로드된 Raw 파일 ' + loadedRawFiles.length + '개')
    : ('✓ Loaded ' + loadedRawFiles.length + ' file' + (loadedRawFiles.length > 1 ? 's' : ''));

  var chips = loadedRawFiles.map(function (f, idx) {
    var hint = extractFileHint(f);
    var badges = [];
    var baseName = String(f.name || '').replace(/\.json$/i, '');
    if (f.source === 'package') {
      badges.push('<span class="seq-badge">Server</span>');
    } else if (hint.seq && hint.seq !== baseName) {
      badges.push('<span class="seq-badge">' + esc(hint.seq) + '</span>');
    }
    if (hint.frameCount > 0) {
      badges.push('<span class="seq-badge">' + hint.frameCount + ' frames</span>');
    }
    var rmTitle = isKorean ? '파일 제거' : ('Remove ' + f.name);
    return (
      '<span class="drop-loaded-item" title="' + esc(f.name) + '">' +
        '<span class="drop-loaded-file-lbl">' + UI_SVG_FILE_JSON + '<span>' + esc(f.name) + '</span></span>' +
        badges.join('') +
        '<button type="button" class="chip-remove" data-remove-idx="' + idx + '" title="' + esc(rmTitle) + '" aria-label="' + esc(rmTitle) + '">&times;</button>' +
      '</span>'
    );
  }).join('');

  return (
    '<div class="drop-loaded-title">' + esc(titleText) + '</div>' +
    '<div class="drop-loaded-list">' + chips + '</div>' +
    '<div class="drop-sub">추가 <code>.json</code> 파일을 드롭하거나 클릭하여 덧붙이세요</div>'
  );
}

function renderDropZones() {
  var oldZone = $('oldDropZone');
  var oldContent = $('oldDropZoneContent');
  var oldClearBtn = $('oldClearBtn');

  var hasFiles = loadedRawFiles.length > 0;
  if (oldZone) oldZone.classList.toggle('has-files', hasFiles);
  if (oldClearBtn) oldClearBtn.style.display = hasFiles ? 'inline-block' : 'none';

  if (oldContent) {
    if (!hasFiles) {
      oldContent.innerHTML =
        '<div class="drop-icon" aria-hidden="true">' + UI_SVG_UPLOAD + '</div>' +
        '<div class="drop-title">여기에 raw 시퀀스 <code>.json</code> 파일을 드래그 앤 드롭하세요</div>' +
        '<div class="drop-sub">또는 클릭하여 파일 선택 — 로드된 시퀀스만 자동으로 검수합니다</div>';
    } else {
      oldContent.innerHTML = buildDropChipsHtml(true);
    }
  }
}

function showModernError(msg) {
  var box = $('errorBox');
  if (!box) return;
  if (!msg) {
    box.textContent = '';
    box.classList.remove('on');
  } else {
    box.textContent = msg;
    box.classList.add('on');
  }
}

function setOldStatus(msg, cls) {
  var st = $('oldStatusLine');
  if (!st) return;
  st.textContent = msg;
  st.className = 'old-status' + (cls ? ' ' + cls : '');
}

function readFileAsJson(file) {
  return new Promise(function (resolve, reject) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var obj = JSON.parse(String(reader.result || ''));
        if (!obj || typeof obj !== 'object') {
          reject(new Error(file.name + ': JSON root must be an object.'));
          return;
        }
        resolve({ name: file.name, data: obj });
      } catch (err) {
        reject(new Error(file.name + ': Invalid JSON (' + err.message + ')'));
      }
    };
    reader.onerror = function () {
      reject(new Error(file.name + ': Could not read file.'));
    };
    reader.readAsText(file, 'utf-8');
  });
}

function enqueueLoadedItems(parsedItems) {
  if (!Array.isArray(parsedItems) || !parsedItems.length) return;
  if (running) {
    stopActiveCheck({ silent: true });
  }
  if (!lastData) {
    emptyDropLoading = true;
    visualPct = 6;
    targetVisualPct = 18;
    setMetaLoadStatus('Loading ' + parsedItems.length + ' sequence(s)…', 'loading');
    updateSeqRowsProgressVisual(visualPct);
  }
  var prevRawFilesSnapshot = loadedRawFiles.slice();
  var focusSeq = '';
  var hasNewOrUpdated = false;
  for (var i = 0; i < parsedItems.length; i++) {
    var item = parsedItems[i];
    var hint = extractFileHint(item);
    var baseSeq = String(item.name || '').replace(/\.json$/i, '');
    var candidateSeq = hint.seq || baseSeq;
    var payload = (item.data && item.data.payload && typeof item.data.payload === 'object') ? item.data.payload : (item.data || {});
    var pkgId = String(payload.packageId || '');
    var pkgName = String(payload.packageName || '');
    var seqId = String(payload.sequenceId || candidateSeq || '');
    var existsInSeqList = false;

    for (var sIdx = 0; sIdx < sequenceList.length; sIdx++) {
      if (sequenceList[sIdx].raw_file === item.name || (hint.seq && sequenceList[sIdx].sequence_name === hint.seq) || (candidateSeq && sequenceList[sIdx].sequence_name === candidateSeq)) {
        candidateSeq = sequenceList[sIdx].sequence_name;
        existsInSeqList = true;
        break;
      }
    }

    var existingIdx = -1;
    for (var j = 0; j < loadedRawFiles.length; j++) {
      if (loadedRawFiles[j].name === item.name) {
        existingIdx = j;
        break;
      }
      if (hint.seq) {
        var existingHint = extractFileHint(loadedRawFiles[j]);
        if (existingHint.seq && existingHint.seq === hint.seq) {
          existingIdx = j;
          break;
        }
      }
    }

    if (existingIdx >= 0) {
      loadedRawFiles[existingIdx] = item;
      hasNewOrUpdated = true;
    } else {
      loadedRawFiles.push(item);
      hasNewOrUpdated = true;
    }

    if (candidateSeq) {
      if (lastData && !existsInSeqList) {
        sequenceList.push({
          sequence_name: candidateSeq,
          sequence_id: seqId,
          package_id: pkgId,
          package_name: pkgName,
          project_name: '',
          raw_file: String(item.name || ''),
          frame_count: 0,
          missing_frames: [],
          isPlaceholder: true,
        });
      } else {
        ensureSeqState(candidateSeq);
      }
      focusSeq = candidateSeq;
    }
  }

  saveRawFilesToStorage();
  renderDropZones();
  runChecksForFiles(parsedItems, {
    mergeMode: Boolean(lastData),
    focusSequence: focusSeq,
    rollbackRawFiles: hasNewOrUpdated ? prevRawFilesSnapshot : null,
  });
}

function handleFiles(fileList) {
  if (running) {
    stopActiveCheck({ silent: true });
  }
  var myLoadToken = ++fileLoadToken;
  var files = Array.prototype.slice.call(fileList || []);
  if (!files.length) return;

  var jsonFiles = files.filter(function (f) {
    return /\.json$/i.test(f.name) || f.type === 'application/json';
  });

  if (!jsonFiles.length) {
    showModernError('Only .json files are supported.');
    setOldStatus('.json 파일만 지원됩니다.', 'error');
    return;
  }

  showModernError('');
  emptyDropLoading = !lastData;
  if (emptyDropLoading) {
    visualPct = 6;
    targetVisualPct = 18;
    setMetaLoadStatus('Loading ' + jsonFiles.length + ' file(s)…', 'loading');
    updateSeqRowsProgressVisual(visualPct);
  }
  Promise.all(jsonFiles.map(readFileAsJson)).then(function (parsedItems) {
    if (myLoadToken !== fileLoadToken) return;
    enqueueLoadedItems(parsedItems);
  }).catch(function (err) {
    if (myLoadToken !== fileLoadToken) return;
    emptyDropLoading = false;
    updateSeqRowsProgressVisual(0);
    setMetaLoadStatus('Failed to load JSON', 'error');
    showModernError(err.message || 'Failed to parse JSON file.');
    setOldStatus('JSON 파싱 실패: ' + (err.message || '알 수 없는 오류'), 'error');
  });
}

function removeSequenceAndFile(opts) {
  if (running) return;
  opts = opts || {};
  var seqName = opts.seqName ? String(opts.seqName) : '';
  var rawFileName = opts.rawFileName ? String(opts.rawFileName) : '';
  var idx = typeof opts.idx === 'number' ? opts.idx : -1;

  if (idx < 0 || idx >= loadedRawFiles.length) {
    for (var i = 0; i < loadedRawFiles.length; i++) {
      var rf = loadedRawFiles[i];
      var hint = extractFileHint(rf);
      var rfSeq = hint.seq || String((rf && rf.name) || '').replace(/\.json$/i, '');
      if ((rawFileName && rf.name === rawFileName) || (seqName && (rfSeq === seqName || rf.name === seqName + '.json'))) {
        idx = i;
        break;
      }
    }
  }

  if (idx >= 0 && idx < loadedRawFiles.length) {
    var removedItem = loadedRawFiles[idx];
    if (!rawFileName && removedItem) rawFileName = String(removedItem.name || '');
    if (!seqName && removedItem) {
      var rmHint = extractFileHint(removedItem);
      seqName = rmHint.seq || String(removedItem.name || '').replace(/\.json$/i, '');
    }
    loadedRawFiles.splice(idx, 1);
  }

  if (!seqName && rawFileName) {
    for (var sIdx = 0; sIdx < sequenceList.length; sIdx++) {
      if (sequenceList[sIdx].raw_file === rawFileName) {
        seqName = sequenceList[sIdx].sequence_name;
        break;
      }
    }
  }

  if (seqName) {
    preserveOnlyGlobalFilterForSeq(seqName);
    saveModernStateBySeq();
  }

  saveRawFilesToStorage();
  renderDropZones();

  if (!loadedRawFiles.length && (!lastData || sequenceList.length <= 1)) {
    resetAllResults();
    return;
  }

  if (lastData) {
    var pruned = pruneSequencesFromResult(seqName ? [seqName] : [], rawFileName ? [rawFileName] : []);
    if (!pruned || !buildSequenceList(pruned).length) {
      if (loadedRawFiles.length > 0) {
        lastData = null;
        runChecksForFiles(loadedRawFiles, { mergeMode: false });
      } else {
        resetAllResults();
      }
      return;
    }
    lastData = pruned;
    sequenceList = buildSequenceList(lastData);
    var stillExists = sequenceList.some(function (s) { return s.sequence_name === selectedSequence; });
    if (!stillExists) {
      var nextPending = sequenceList.filter(function (s) {
        return !ensureSeqState(s.sequence_name).work.done;
      })[0];
      selectedSequence = nextPending
        ? nextPending.sequence_name
        : (sequenceList.length ? sequenceList[0].sequence_name : '');
    }
    if (selectedSequence) {
      var activeWork = ensureSeqState(selectedSequence).work;
      if (!activeWork.done) {
        activeWork.stopped = false;
      }
    }
    try {
      if (selectedSequence) {
        localStorage.setItem(SELECTED_SEQ_STORAGE_KEY, selectedSequence);
      } else {
        localStorage.removeItem(SELECTED_SEQ_STORAGE_KEY);
      }
    } catch (e) {}

    renderMetaPanel();
    renderModernResults();
    if (activeTab === 'old') {
      oldViewDirty = false;
      renderOldResults();
    } else {
      oldViewDirty = true;
    }
  } else if (!loadedRawFiles.length) {
    resetAllResults();
  }
}

function removeRawFileAt(idx) {
  if (running) return;
  if (idx < 0 || idx >= loadedRawFiles.length) return;
  var item = loadedRawFiles[idx];
  var hint = extractFileHint(item);
  var seqName = hint.seq || '';
  if (!seqName && item) {
    for (var sIdx = 0; sIdx < sequenceList.length; sIdx++) {
      if (sequenceList[sIdx].raw_file === item.name) {
        seqName = sequenceList[sIdx].sequence_name;
        break;
      }
    }
  }
  removeSequenceAndFile({ idx: idx, seqName: seqName, rawFileName: item ? item.name : '' });
}

function resetAllResults() {
  lastData = null;
  sequenceList = [];
  selectedSequence = '';
  oldViewDirty = false;
  selectedErrorRowSig = '';
  activeCheckSeqSet = Object.create(null);
  loadStatusText = '';
  loadStatusTone = 'idle';
  try { localStorage.removeItem(SELECTED_SEQ_STORAGE_KEY); } catch (e) {}
  Object.keys(modernStateBySeq).forEach(function (k) {
    preserveOnlyGlobalFilterForSeq(k);
  });
  saveModernStateBySeq();
  oldFilters = { cuboid: '', ratio: '', po_dim: '', occlusion: '' };
  headingFixFeedback = null;
  tcNullFixFeedback = null;
  if ($('fileInput')) $('fileInput').value = '';
  if ($('oldFileInput')) $('oldFileInput').value = '';

  showModernError('');
  var summary = $('summary');
  if (summary) {
    summary.classList.remove('is-reloading');
    summary.hidden = true;
  }
  if ($('metaPanel')) $('metaPanel').classList.remove('is-reloading');
  var reloadStamp = $('reloadStamp');
  if (reloadStamp) {
    reloadStamp.textContent = '';
    reloadStamp.classList.remove('is-visible');
  }
  var csvBtn = $('csvBtn');
  if (csvBtn) csvBtn.disabled = true;
  if ($('warnings')) $('warnings').innerHTML = '';
  if ($('filterFrameProcess')) $('filterFrameProcess').innerHTML = '';
  if ($('resultsContainer')) $('resultsContainer').innerHTML = '';
  renderMetaPanel();
  var oldContainer = $('oldResultsContainer');
  if (oldContainer) oldContainer.innerHTML = '';
  setOldStatus('', '');
  var oldProg = $('oldProgressLine');
  if (oldProg) oldProg.textContent = '';
}

function clearAllFiles() {
  if (running) return;
  fileLoadToken += 1;
  loadedRawFiles = [];
  saveRawFilesToStorage();
  renderDropZones();
  resetAllResults();
}

function wireMetaDropTarget(panelEl, inputEl) {
  if (!panelEl || !inputEl) return;

  panelEl.addEventListener('click', function (e) {
    var browseTarget = e.target.closest && (
      e.target.closest('.meta-empty-drop') ||
      e.target.closest('.meta-add-files-btn') ||
      e.target.closest('.meta-drop-footer')
    );
    if (!browseTarget) return;
    e.stopPropagation();
    inputEl.value = '';
    inputEl.click();
  });

  panelEl.addEventListener('keydown', function (e) {
    var dropTrigger = e.target.closest && (e.target.closest('.meta-empty-drop') || e.target.closest('.meta-drop-footer'));
    if (!dropTrigger) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      inputEl.value = '';
      inputEl.click();
    }
  });

  panelEl.addEventListener('dragover', function (e) {
    e.preventDefault();
    panelEl.classList.add('drag-over');
  });

  panelEl.addEventListener('dragleave', function (e) {
    if (!panelEl.contains(e.relatedTarget)) {
      panelEl.classList.remove('drag-over');
    }
  });

  panelEl.addEventListener('drop', function (e) {
    e.preventDefault();
    panelEl.classList.remove('drag-over');
    if (e.dataTransfer && e.dataTransfer.files) {
      handleFiles(e.dataTransfer.files);
    }
  });

  inputEl.addEventListener('change', function () {
    if (inputEl.files && inputEl.files.length) {
      handleFiles(inputEl.files);
    }
  });
}

function wireDropZone(zoneEl, inputEl) {
  if (!zoneEl || !inputEl) return;

  zoneEl.addEventListener('click', function (e) {
    if (e.target === inputEl) return;
    var rmBtn = e.target.closest && e.target.closest('.chip-remove');
    if (rmBtn) {
      e.stopPropagation();
      var idx = parseInt(rmBtn.getAttribute('data-remove-idx'), 10);
      removeRawFileAt(idx);
      return;
    }
    inputEl.value = '';
    inputEl.click();
  });

  zoneEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      inputEl.value = '';
      inputEl.click();
    }
  });

  zoneEl.addEventListener('dragover', function (e) {
    e.preventDefault();
    zoneEl.classList.add('drag-over');
  });

  zoneEl.addEventListener('dragleave', function (e) {
    if (!zoneEl.contains(e.relatedTarget)) {
      zoneEl.classList.remove('drag-over');
    }
  });

  zoneEl.addEventListener('drop', function (e) {
    e.preventDefault();
    zoneEl.classList.remove('drag-over');
    if (e.dataTransfer && e.dataTransfer.files) {
      handleFiles(e.dataTransfer.files);
    }
  });

  inputEl.addEventListener('change', function () {
    if (inputEl.files && inputEl.files.length) {
      handleFiles(inputEl.files);
    }
  });
}
