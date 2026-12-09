(function () {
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
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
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
  var reverseSearchQuery = '';
  var reverseSearchLoading = false;
  var reverseSearchError = '';
  var reverseSearchTimer = null;
  var reverseSearchToken = 0;
  function createDefaultGlobalFilterState() {
    return {
      excludeText: '',
      maxFrame: '',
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
      String(gf.maxFrame || '').trim() ||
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
          maxFrame: entry.globalFilter.maxFrame == null ? '' : entry.globalFilter.maxFrame,
          filterInputText: String(entry.globalFilter.filterInputText || ''),
          appliedText: String(entry.globalFilter.appliedText || ''),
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
      if (gf.maxFrame == null) gf.maxFrame = '';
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

  function resetFiltersForSeq(seqName) {
    if (!seqName) return;
    preserveOnlyGlobalFilterForSeq(seqName);
    saveModernStateBySeq();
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
  var seqDiagnosticsByName = Object.create(null);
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
  var visualTimer = null;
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

  function saveRawFilesToStorage() {
    try {
      localStorage.setItem(RAW_FILES_STORAGE_KEY, JSON.stringify(loadedRawFiles));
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
        badges.push('<span class="seq-badge">' + hint.frameCount + (isKorean ? ' frames' : ' frames') + '</span>');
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

    var subHtml = isKorean
      ? '추가 <code>.json</code> 파일을 드롭하거나 클릭하여 덧붙이세요'
      : 'Drop more <code>.json</code> files or click here to add / replace';

    return (
      '<div class="drop-loaded-title">' + esc(titleText) + '</div>' +
      '<div class="drop-loaded-list">' + chips + '</div>' +
      '<div class="drop-sub">' + subHtml + '</div>'
    );
  }

  function renderDropZones() {
    var modernZone = $('dropZone');
    var modernContent = $('dropZoneContent');
    var oldZone = $('oldDropZone');
    var oldContent = $('oldDropZoneContent');
    var clearBtn = $('clearBtn');
    var oldClearBtn = $('oldClearBtn');

    var hasFiles = loadedRawFiles.length > 0;
    if (modernZone) modernZone.classList.toggle('has-files', hasFiles);
    if (oldZone) oldZone.classList.toggle('has-files', hasFiles);
    if (clearBtn) clearBtn.style.display = hasFiles ? 'inline-block' : 'none';
    if (oldClearBtn) oldClearBtn.style.display = hasFiles ? 'inline-block' : 'none';

    if (modernContent) {
      if (!hasFiles) {
        modernContent.innerHTML =
          '<div class="drop-icon" aria-hidden="true">' + UI_SVG_UPLOAD + '</div>' +
          '<div class="drop-title">Drag &amp; drop raw <code>.json</code> sequence file(s) here</div>' +
          '<div class="drop-sub">or click to browse — dropped sequence(s) load and check automatically</div>';
      } else {
        modernContent.innerHTML = buildDropChipsHtml(false);
      }
    }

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
      enqueueLoadedItems(parsedItems);
    }).catch(function (err) {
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
    if (seqName && Object.prototype.hasOwnProperty.call(seqDiagnosticsByName, seqName)) {
      delete seqDiagnosticsByName[seqName];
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
      renderOldResults();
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
    seqDiagnosticsByName = Object.create(null);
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

  // -------------------------------------------------------------------
  // Progress & API Check Execution
  // -------------------------------------------------------------------
  function setMetaLoadStatus(text, tone) {
    loadStatusText = text ? String(text) : '';
    loadStatusTone = tone || (loadStatusText ? 'idle' : 'idle');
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
    clearInterval(visualTimer);
    visualTimer = null;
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

    clearInterval(pollTimer);
    var polledJobId = activeJobId;
    pollTimer = setInterval(function () {
      var pollUrl = polledJobId ? ('/api/progress?job_id=' + encodeURIComponent(polledJobId)) : '/api/progress';
      fetch(pollUrl)
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (p) {
          if (!p || !running) return;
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
        .catch(function () {});
    }, 120);
  }

  function animateProgressToFull(payload, runToken) {
    clearInterval(pollTimer);
    pollTimer = null;
    stopVisualProgressLoop();

    if (runToken !== activeRunToken || !running) {
      return Promise.resolve(null);
    }

    var startPct = Math.max(8, Math.min(99, Number(visualPct) || 8));
    var remaining = 100 - startPct;
    var durationMs = Math.max(180, Math.min(420, Math.round(remaining * 5.5)));

    if (typeof requestAnimationFrame !== 'function') {
      visualPct = 100;
      targetVisualPct = 100;
      updateSeqRowsProgressVisual(100);
      return Promise.resolve(payload);
    }

    return new Promise(function (resolve) {
      var startTs = 0;
      function finishFull() {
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
        if (runToken !== activeRunToken || !running) {
          resolve(null);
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

      scheduleStep();
    });
  }

  function finishProgressUi(ok, statusMsgKo, modernMsg) {
    clearInterval(pollTimer);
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

  var SECTION_RESULT_KEYS = ['cuboid_occlusion', 'cuboid', 'ratio', 'po_dim', 'occlusion', 'tracking_attr', 'addition', 'outside_roi'];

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
      nextSec.error_count = filteredRows.length;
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
      outSec.error_count = combined.length;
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
    var runBtn = $('runBtn');
    var stopBtn = $('stopBtn');
    var resetBtnEl = $('resetBtn');
    var clearBtn = $('clearBtn');
    var oldRunBtn = $('oldRunBtn');
    var oldClearBtn = $('oldClearBtn');
    reloadingSequenceName = '';
    activeCheckSeqSet = Object.create(null);
    if ($('metaPanel')) $('metaPanel').classList.remove('is-reloading');
    if ($('summary')) $('summary').classList.remove('is-reloading');
    if (runBtn) {
      runBtn.disabled = false;
      runBtn.classList.remove('is-stopping');
      runBtn.textContent = 'Reload';
    }
    if (stopBtn) {
      stopBtn.hidden = true;
      stopBtn.disabled = true;
    }
    updateSeqReloadButtonsUi();
    updateSeqRowsProgressVisual(0);
    if (resetBtnEl) resetBtnEl.disabled = false;
    if (clearBtn) clearBtn.disabled = false;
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

    var runBtn = $('runBtn');
    var stopBtn = $('stopBtn');
    var resetBtnEl = $('resetBtn');
    var clearBtn = $('clearBtn');
    var oldRunBtn = $('oldRunBtn');
    var oldClearBtn = $('oldClearBtn');
    if (runBtn) {
      runBtn.disabled = false;
      runBtn.classList.add('is-stopping');
      runBtn.textContent = 'Stop';
    }
    renderSelectedSeqChips();
    if (stopBtn) {
      stopBtn.hidden = false;
      stopBtn.disabled = false;
    }
    updateSeqReloadButtonsUi();
    if (resetBtnEl) resetBtnEl.disabled = true;
    if (clearBtn) clearBtn.disabled = true;
    if (oldRunBtn) oldRunBtn.disabled = true;
    if (oldClearBtn) oldClearBtn.disabled = true;
    if ($('metaPanel')) $('metaPanel').classList.add('is-reloading');
    if ($('summary')) $('summary').classList.add('is-reloading');

    showModernError('');
    var startMs = Date.now();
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

    fetch('/api/all_checks', fetchOpts)
      .then(function (resp) {
        return resp.json().then(function (body) {
          if (!resp.ok) {
            throw new Error((body && body.error) || ('HTTP ' + resp.status));
          }
          return body;
        });
      })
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
        renderOldResults();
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

  function updateMetaPanelSelection() {
    var rows = document.querySelectorAll('#metaPanel .meta-seq-row');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var isActive = row.getAttribute('data-seq') === selectedSequence;
      row.classList.toggle('is-active', isActive);
    }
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
      /(\bframes?\s*:?\s*)(\d+(?:\s*[,~-]\s*\d+)*)|(\d+\s*(?:→|vs)\s*\d+\s+IDs)|(\d+\s+interior\s+IDs\s+(?:vanished|still\s+missing|missing))/gi,
      function (m) {
        if (m[1]) {
          return esc(m[1]) + '<span class="msg-frame-hl">' + esc(m[2]) + '</span>';
        }
        return '<span class="msg-frame-hl">' + esc(m[3] || m[4]) + '</span>';
      }
    );
  }

  function formatRatioMessageHtml(val) {
    return renderHighlightedMessage(
      val,
      /\b(length|width|height)(?=\s+(?:is\s+)?too\b)|(\()(F\d+(?:\s*[,~-]\s*\d+)*)(\))|(\bfrom\s+)(\d+(?:\.\d+)?\s*~\s*\d+(?:\.\d+)?)(\s+instead\b)|(\bsize not synced\s*\()([^)]+)(\))|(\bframes?\s*:?\s*)(\d+(?:\s*[,~-]\s*\d+)*)|(\d+(?:\.\d+)?×\d+(?:\.\d+)?×\d+(?:\.\d+)?m)/gi,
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
      /(\bframes?\s*:?\s*)(\d+(?:\s*[,~-]\s*\d+)*)|(~180°\s+yaw\s+flip)|(Δ\s*\d+(?:\.\d+)?°)|(length\s*\([^)]+\)\s*[<>]\s*width\s*\([^)]+\))|(yaw\s+is\s+-?\d+(?:\.\d+)?°)/gi,
      function (m) {
        if (m[1]) {
          return esc(m[1]) + '<span class="msg-frame-hl">' + esc(m[2]) + '</span>';
        }
        return '<span class="msg-frame-hl">' + esc(m[3] || m[4] || m[5] || m[6]) + '</span>';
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

  function computeSequenceCompletedFrames(seqName) {
    var bd = computeSequenceFrameBreakdown(seqName);
    return {
      count: bd.checkCount,
      expr: bd.checkLabel,
      fromFilter: bd.fromFilter,
      breakdown: bd,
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
            '[' + (g.sub || '') + '] F' + formatCompactFrameRanges(prevAll) +
            ' | miss F' + formatCompactFrameRanges(fMiss) +
            ' | seen F' + formatCompactFrameRanges(nextAll) + hint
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
        var lm = line.match(/^\[([^\]]+)\]\s*F([^|]+)\|\s*miss\s+F([^|]+)\|\s*seen\s+F([^\[\n]+)(.*)$/i)
          || line.match(/^\[([^\]]+)\]\s*appear at frame\s+([^|]+)\|\s*Missing at frame\s+([^|]+)\|\s*Seen at frame\s+([^\[\n]+)(.*)$/i);
        if (!lm) continue;
        parsedAnyLine = true;
        var pAll = extractFrameNumbersFromExpr(lm[2], 0);
        var mNums = filterNumsBySet(extractFrameNumbersFromExpr(lm[3], 0), allowedNumSet);
        var nAll = extractFrameNumbersFromExpr(lm[4], 0);
        if (!mNums.length) continue;
        if (firstAdjFrame === null && pAll.length) firstAdjFrame = pAll[pAll.length - 1];
        keptLines.push(
          '[' + lm[1] + '] F' + formatCompactFrameRanges(pAll) +
          ' | miss F' + formatCompactFrameRanges(mNums) +
          ' | seen F' + formatCompactFrameRanges(nAll) + (lm[5] || '')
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
          '[' + (g.sub || '') + '] F' + formatCompactFrameRanges(prevAll) +
          ' | miss F' + formatCompactFrameRanges(fMiss) +
          ' | seen F' + formatCompactFrameRanges(nextAll) + hint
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
      var isNearSquareMsg = /near-square|4-way\s+Alt\+2/i.test(msg);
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
          needsSwap: needsSwap,
          shortcut: '',
          frames: [],
          frameSet: Object.create(null),
        };
        order.push(byTid[tid]);
      } else {
        if (isNearSquareMsg) byTid[tid].isNearSquare = true;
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
        '<details class="old-notes"><summary>누락된 JSON 파일 ' + data.missing_count + '개 (전체 검수는 정상 진행됨)</summary>' +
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
            message: '[' + gt + '] sizes are not the same in this sequence',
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

  // -------------------------------------------------------------------
  // Data Storage & Server Loader (Task / Sequence Cascading Search)
  // -------------------------------------------------------------------
  function formatByteSize(bytes) {
    var b = Number(bytes || 0);
    if (!b || isNaN(b)) return '0 B';
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function setPkgLoaderHint(msg, tone) {
    var el = $('pkgLoaderHint');
    if (!el) return;
    if (!msg) {
      el.innerHTML = 'Select a Task, paste <code>Task Sequence</code>, or search a Sequence directly.';
      el.className = 'pkg-loader-hint';
      return;
    }
    el.textContent = String(msg);
    el.className = 'pkg-loader-hint' + (tone ? (' is-' + tone) : '');
  }

  function setDsFeedback(msg, tone) {
    var el = $('dsFeedback');
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
      el.className = 'ds-feedback';
      return;
    }
    el.hidden = false;
    el.textContent = String(msg);
    el.className = 'ds-feedback' + (tone ? (' is-' + tone) : '');
  }

  function renderDsActiveBadge() {
    var badge = $('dsActiveBadge');
    if (!badge) return;
    if (dsState && dsState.active_entry) {
      var ent = dsState.active_entry;
      badge.textContent = String(ent.filename || 'Active CSV') + ' (' + Number(ent.task_count || 0) + ')';
      badge.classList.add('is-loaded');
      badge.title = 'Active Data Storage file: ' + (ent.filename || '') + ' (' + (ent.uploaded_at || '') + ') — click to manage';
    } else {
      badge.textContent = 'No CSV loaded';
      badge.classList.remove('is-loaded');
      badge.title = 'Click to open Data Storage and upload a .csv or .xlsx file';
    }
  }

  function renderStorageTab() {
    var histPill = $('dsHistoryCountPill');
    var histBody = $('dsHistoryBody');
    var prevLabel = $('dsPreviewLabel');
    var taskPill = $('dsTaskCountPill');
    var taskBody = $('dsTaskTableBody');

    var entries = (dsState && Array.isArray(dsState.entries)) ? dsState.entries : [];
    var activeId = dsState ? dsState.active_id : null;
    if (histPill) {
      histPill.textContent = entries.length + ' file' + (entries.length === 1 ? '' : 's');
    }

    if (histBody) {
      if (!entries.length) {
        histBody.innerHTML = '<tr><td colspan="7" class="meta-empty">No files uploaded yet.</td></tr>';
      } else {
        histBody.innerHTML = entries.map(function (ent, idx) {
          var isAct = ent.id === activeId;
          var isPrev = ent.id === dsPreviewId;
          var vList = Array.isArray(ent.vendors) ? ent.vendors : [];
          var vText = vList.length ? (vList.slice(0, 4).join(', ') + (vList.length > 4 ? ' +' + (vList.length - 4) : '')) : '—';
          return (
            '<tr class="' + (isAct ? 'is-ds-active' : '') + (isPrev ? ' is-ds-preview' : '') + '">' +
              '<td>' + (idx + 1) + '</td>' +
              '<td><strong>' + esc(ent.filename || '') + '</strong> <span class="ds-size-tag">' + esc(formatByteSize(ent.size_bytes)) + '</span></td>' +
              '<td><code>' + esc(ent.uploaded_at || '—') + '</code></td>' +
              '<td><strong>' + Number(ent.task_count || 0) + '</strong></td>' +
              '<td title="' + esc(vList.join(', ')) + '">' + esc(vText) + '</td>' +
              '<td>' + (isAct ? '<span class="ds-badge-active">Active</span>' : '<span class="ds-badge-hist">Saved</span>') + '</td>' +
              '<td>' +
                '<div class="ds-action-cell">' +
                  '<button type="button" class="secondary ds-row-btn" data-ds-use="' + esc(ent.id) + '"' + (isAct ? ' disabled' : '') + ' title="' + (isAct ? 'Currently active' : 'Activate this file for Task search') + '">' + (isAct ? 'In Use' : 'Use') + '</button>' +
                  '<button type="button" class="secondary ds-row-btn" data-ds-view="' + esc(ent.id) + '" title="Preview tasks inside this file">' + (isPrev ? 'Viewing' : 'View') + '</button>' +
                  '<button type="button" class="danger ds-row-btn" data-ds-del="' + esc(ent.id) + '" title="Delete this file from Data Storage">Delete</button>' +
                '</div>' +
              '</td>' +
            '</tr>'
          );
        }).join('');
      }
    }

    var tasks = Array.isArray(dsPreviewTasks) ? dsPreviewTasks : [];
    var q = String(dsSearchQuery || '').trim().toLowerCase();
    var filtered = !q ? tasks : tasks.filter(function (t) {
      return String(t.task || '').toLowerCase().indexOf(q) >= 0 ||
        String(t.vendor || '').toLowerCase().indexOf(q) >= 0 ||
        String(t.package_id || '').toLowerCase().indexOf(q) >= 0;
    });

    if (prevLabel) {
      if (dsPreviewEntry) {
        var isPrevActive = dsPreviewEntry.id === activeId;
        prevLabel.innerHTML = 'Viewing <code>' + esc(dsPreviewEntry.filename || '') + '</code>' +
          (isPrevActive ? ' (<strong>Active</strong>)' : ' (History preview)');
      } else {
        prevLabel.textContent = 'Upload or select a file above to inspect Task mappings.';
      }
    }
    if (taskPill) {
      taskPill.textContent = (q ? (filtered.length + ' / ' + tasks.length) : String(tasks.length)) + ' task(s)';
    }
    var addToggleBtn = $('dsAddTaskToggleBtn');
    if (addToggleBtn) {
      addToggleBtn.disabled = !dsPreviewEntry;
    }
    if (!dsPreviewEntry && $('dsAddTaskForm')) {
      $('dsAddTaskForm').hidden = true;
    }
    if (taskBody) {
      if (!filtered.length) {
        taskBody.innerHTML = '<tr><td colspan="5" class="meta-empty">' +
          (tasks.length ? 'No matching tasks found.' : 'No Task mappings loaded.') + '</td></tr>';
      } else {
        var MAX_ROWS = 250;
        var shown = filtered.slice(0, MAX_ROWS);
        var editLow = dsEditingTask ? String(dsEditingTask).toLowerCase() : '';
        var html = shown.map(function (t, idx) {
          var tName = String(t.task || '');
          if (editLow && tName.toLowerCase() === editLow) {
            return (
              '<tr class="is-ds-editing" data-orig-task="' + esc(tName) + '">' +
                '<td>' + (idx + 1) + '</td>' +
                '<td><input type="text" class="combo-input ds-inline-input" data-edit-field="task" value="' + esc(tName) + '" /></td>' +
                '<td><input type="text" class="combo-input ds-inline-input" data-edit-field="vendor" value="' + esc(t.vendor || '') + '" /></td>' +
                '<td><input type="text" class="combo-input ds-inline-input ds-inline-uuid" data-edit-field="package_id" value="' + esc(t.package_id || '') + '" /></td>' +
                '<td>' +
                  '<div class="ds-action-cell">' +
                    '<button type="button" class="primary ds-row-btn" data-ds-save-edit="' + esc(tName) + '">Save</button>' +
                    '<button type="button" class="secondary ds-row-btn" data-ds-cancel-edit="1">Cancel</button>' +
                  '</div>' +
                '</td>' +
              '</tr>'
            );
          }
          return (
            '<tr>' +
              '<td>' + (idx + 1) + '</td>' +
              '<td><strong>' + esc(tName) + '</strong></td>' +
              '<td>' + (t.vendor ? '<span class="ds-vendor-pill">' + esc(t.vendor) + '</span>' : '—') + '</td>' +
              '<td>' +
                '<div class="cell-copy-wrap">' +
                  '<code>' + esc(t.package_id || '') + '</code>' +
                  '<button type="button" class="inline-copy-btn" data-copy-val="' + esc(t.package_id || '') + '" title="Copy Package ID" aria-label="Copy Package ID">' + UI_SVG_COPY + '</button>' +
                '</div>' +
              '</td>' +
              '<td>' +
                '<div class="ds-action-cell">' +
                  '<button type="button" class="secondary ds-row-btn" data-ds-load-task="' + esc(tName) + '" data-ds-load-pkg="' + esc(t.package_id || '') + '" data-ds-load-vendor="' + esc(t.vendor || '') + '">Load</button>' +
                  '<button type="button" class="secondary ds-row-btn" data-ds-edit-task="' + esc(tName) + '" title="Edit this Task row inside DataStorage">Edit</button>' +
                  '<button type="button" class="danger ds-row-btn" data-ds-del-task="' + esc(tName) + '" data-ds-del-pkg="' + esc(t.package_id || '') + '" title="Delete this Task row from DataStorage">Delete</button>' +
                '</div>' +
              '</td>' +
            '</tr>'
          );
        }).join('');
        if (filtered.length > MAX_ROWS) {
          html += '<tr><td colspan="5" class="meta-empty">Showing first ' + MAX_ROWS + ' of ' + filtered.length + ' tasks — refine search above to see more.</td></tr>';
        }
        taskBody.innerHTML = html;
      }
    }
    renderStorageLogs();
  }

  function formatEditLogDiff(rec) {
    if (!rec) return '';
    var act = String(rec.action || '').toLowerCase();
    var b = rec.before || null;
    var a = rec.after || null;
    if (act === 'add' && a) {
      return 'Added <strong>' + esc(a.task || '') + '</strong>' +
        (a.vendor ? ' <span class="ds-vendor-pill">' + esc(a.vendor) + '</span>' : '') +
        ' → <code>' + esc(a.package_id || '') + '</code>';
    }
    if (act === 'delete' && b) {
      return 'Deleted <strong>' + esc(b.task || '') + '</strong>' +
        (b.vendor ? ' <span class="ds-vendor-pill">' + esc(b.vendor) + '</span>' : '') +
        ' (<code>' + esc(b.package_id || '') + '</code>)';
    }
    if (act === 'edit' && b && a) {
      var parts = [];
      if ((b.task || '') !== (a.task || '')) {
        parts.push('Task: <code>' + esc(b.task || '') + '</code> → <code>' + esc(a.task || '') + '</code>');
      } else {
        parts.push('<strong>' + esc(a.task || '') + '</strong>');
      }
      if ((b.vendor || '') !== (a.vendor || '')) {
        parts.push('Vendor: <code>' + esc(b.vendor || '—') + '</code> → <code>' + esc(a.vendor || '—') + '</code>');
      }
      if ((b.package_id || '') !== (a.package_id || '')) {
        parts.push('UUID: <code>' + esc(b.package_id || '') + '</code> → <code>' + esc(a.package_id || '') + '</code>');
      }
      return parts.join(' · ');
    }
    return esc(JSON.stringify({ before: b, after: a }));
  }

  function renderStorageLogs() {
    var body = $('dsLogTableBody');
    var pill = $('dsLogCountPill');
    var list = Array.isArray(dsLogs) ? dsLogs : [];
    var filtered = (dsLogCurrentOnly && dsPreviewId)
      ? list.filter(function (r) { return r && r.entry_id === dsPreviewId; })
      : list;
    if (pill) {
      pill.textContent = filtered.length + ' log(s)';
    }
    if (!body) return;
    if (!filtered.length) {
      body.innerHTML = '<tr><td colspan="5" class="meta-empty">No edit logs' + (dsLogCurrentOnly ? ' for this file' : '') + ' yet.</td></tr>';
      return;
    }
    body.innerHTML = filtered.slice(0, 150).map(function (rec, idx) {
      var act = String(rec.action || '').toLowerCase();
      var badgeCls = act === 'add' ? 'is-add' : (act === 'delete' ? 'is-delete' : 'is-edit');
      return (
        '<tr>' +
          '<td>' + (idx + 1) + '</td>' +
          '<td><code>' + esc(rec.timestamp || '') + '</code></td>' +
          '<td><span class="ds-log-badge ' + badgeCls + '">' + esc(act.toUpperCase()) + '</span></td>' +
          '<td><code>' + esc(rec.filename || rec.entry_id || '') + '</code></td>' +
          '<td class="ds-log-diff">' + formatEditLogDiff(rec) + '</td>' +
        '</tr>'
      );
    }).join('');
  }

  function formatIndexSummary(st) {
    st = st || dsIndexStatus || {};
    var idx = Number(st.indexed_count || 0);
    var tot = Number(st.total_count || 0);
    if (st.running) return 'Indexing ' + idx + '/' + tot + '…';
    if (tot > 0 && idx >= tot) return 'Indexed ' + idx + '/' + tot + ' (' + Number(st.sequence_count || 0) + ' seq)';
    return 'Indexed ' + idx + '/' + tot;
  }

  function updateIndexStatusUi(status) {
    if (status && typeof status === 'object') {
      dsIndexStatus = status;
    }
    var st = dsIndexStatus || {};
    var pill = $('dsIndexStatusPill');
    var syncBtn = $('dsSyncIndexBtn');
    if (pill) {
      pill.textContent = 'Seq ' + formatIndexSummary(st);
      pill.classList.toggle('is-complete', Boolean(st.complete && !st.running));
      pill.classList.toggle('is-running', Boolean(st.running));
    }
    if (syncBtn) {
      syncBtn.disabled = Boolean(st.running || !st.total_count);
      syncBtn.textContent = st.running ? 'Syncing…' : 'Sync Index';
    }
    if (st.running) {
      ensureIndexStatusPolling();
    } else if (dsIndexPollTimer) {
      clearTimeout(dsIndexPollTimer);
      dsIndexPollTimer = null;
    }
  }

  function ensureIndexStatusPolling() {
    if (dsIndexPollTimer) return;
    dsIndexPollTimer = setTimeout(function () {
      dsIndexPollTimer = null;
      fetch('/api/datastorage/index_status')
        .then(function (resp) { return resp.json(); })
        .then(function (body) {
          var st = body && body.index_status;
          if (st) {
            updateIndexStatusUi(st);
            if (!selectedTaskObj && $('pkgSeqDropdown') && !$('pkgSeqDropdown').hidden) {
              var q = String(($('pkgSeqInput') && $('pkgSeqInput').value) || '').trim();
              if (q) {
                runReverseSequenceSearch(q, { silent: true });
              } else {
                renderReverseSeqDropdown();
              }
            }
          }
        })
        .catch(function () {});
    }, 1500);
  }

  function triggerSequenceIndexSync(force) {
    fetch('/api/datastorage/sync_index', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: Boolean(force) }),
    })
      .then(function (resp) { return resp.json(); })
      .then(function (body) {
        if (body && body.index_status) {
          updateIndexStatusUi(body.index_status);
          if (!selectedTaskObj && $('pkgSeqDropdown') && !$('pkgSeqDropdown').hidden) {
            renderReverseSeqDropdown();
          }
        }
      })
      .catch(function () {});
  }

  function applyDataStorageState(state, opts) {
    opts = opts || {};
    dsState = state && typeof state === 'object' ? state : { active_id: null, active_entry: null, entries: [], tasks: [] };
    if (Array.isArray(state && state.logs)) {
      dsLogs = state.logs;
    }
    if (opts.previewActive || !dsPreviewId || !dsState.entries.some(function (e) { return e.id === dsPreviewId; })) {
      dsPreviewId = dsState.active_id;
      dsPreviewEntry = dsState.active_entry;
      dsPreviewTasks = Array.isArray(dsState.tasks) ? dsState.tasks : [];
    } else if (dsPreviewId === dsState.active_id) {
      dsPreviewEntry = dsState.active_entry;
      dsPreviewTasks = Array.isArray(dsState.tasks) ? dsState.tasks : [];
    }
    renderDsActiveBadge();
    renderStorageTab();
    if (state && state.index_status) {
      updateIndexStatusUi(state.index_status);
    }
    if ($('pkgTaskDropdown') && !$('pkgTaskDropdown').hidden) {
      renderTaskDropdown();
    }
  }

  function applyDataStorageMutation(data) {
    if (!data || typeof data !== 'object') return;
    if (data.state && typeof data.state === 'object') {
      dsState = data.state;
    }
    if (data.entry) {
      dsPreviewId = data.entry.id;
      dsPreviewEntry = data.entry;
    }
    if (Array.isArray(data.tasks)) {
      dsPreviewTasks = data.tasks;
    }
    if (Array.isArray(data.logs)) {
      dsLogs = data.logs;
    }
    if (data.index_status) {
      updateIndexStatusUi(data.index_status);
    }
    renderDsActiveBadge();
    renderStorageTab();
    if ($('pkgTaskDropdown') && !$('pkgTaskDropdown').hidden) {
      renderTaskDropdown();
    }
  }

  function fetchDataStorage() {
    return fetch('/api/datastorage')
      .then(function (resp) { return resp.json(); })
      .then(function (data) {
        applyDataStorageState(data, { previewActive: true });
        return data;
      })
      .catch(function () {});
  }

  function uploadDataStorageFile(file) {
    if (!file) return;
    var fd = new FormData();
    fd.append('file', file, file.name);
    setDsFeedback('Uploading and parsing "' + file.name + '"…', 'loading');
    setPkgLoaderHint('Uploading "' + file.name + '" to Data Storage…', 'loading');
    fetch('/api/datastorage/upload', { method: 'POST', body: fd })
      .then(function (resp) {
        return resp.json().then(function (body) {
          if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
          return body;
        });
      })
      .then(function (data) {
        dsEditingTask = null;
        applyDataStorageState(data, { previewActive: true });
        var ent = data.entry || data.active_entry || {};
        var okMsg = 'Saved & activated "' + (ent.filename || file.name) + '" (' + Number(ent.task_count || 0) + ' tasks).';
        setDsFeedback(okMsg, 'ok');
        setPkgLoaderHint(okMsg, 'ok');
      })
      .catch(function (err) {
        var msg = 'Upload failed: ' + (err && err.message ? err.message : 'Unknown error');
        setDsFeedback(msg, 'error');
        setPkgLoaderHint(msg, 'error');
      });
  }

  function activateDataStorageEntry(entryId) {
    if (!entryId) return;
    fetch('/api/datastorage/' + encodeURIComponent(entryId) + '/activate', { method: 'POST' })
      .then(function (resp) {
        return resp.json().then(function (body) {
          if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
          return body;
        });
      })
      .then(function (data) {
        dsEditingTask = null;
        applyDataStorageState(data, { previewActive: true });
        var ent = data.active_entry || {};
        setDsFeedback('Activated "' + (ent.filename || entryId) + '" (' + Number(ent.task_count || 0) + ' tasks).', 'ok');
      })
      .catch(function (err) {
        setDsFeedback('Failed to activate file: ' + (err && err.message ? err.message : 'Unknown error'), 'error');
      });
  }

  function previewDataStorageEntry(entryId) {
    if (!entryId) return;
    fetch('/api/datastorage/' + encodeURIComponent(entryId))
      .then(function (resp) {
        return resp.json().then(function (body) {
          if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
          return body;
        });
      })
      .then(function (data) {
        dsEditingTask = null;
        dsPreviewId = entryId;
        dsPreviewEntry = data.entry || null;
        dsPreviewTasks = Array.isArray(data.tasks) ? data.tasks : [];
        renderStorageTab();
      })
      .catch(function (err) {
        setDsFeedback('Failed to load preview: ' + (err && err.message ? err.message : 'Unknown error'), 'error');
      });
  }

  function submitAddTask() {
    if (!dsPreviewId) {
      setDsFeedback('Select or upload a file in Data Storage first.', 'error');
      return;
    }
    var task = String(($('dsNewTaskInput') && $('dsNewTaskInput').value) || '').trim();
    var vendor = String(($('dsNewVendorInput') && $('dsNewVendorInput').value) || '').trim();
    var pkgId = String(($('dsNewPkgInput') && $('dsNewPkgInput').value) || '').trim();
    if (!task) {
      setDsFeedback('Task name cannot be empty.', 'error');
      return;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pkgId)) {
      setDsFeedback('Package ID must be a valid UUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx).', 'error');
      return;
    }
    setDsFeedback('Adding "' + task + '" inside DataStorage…', 'loading');
    fetch('/api/datastorage/' + encodeURIComponent(dsPreviewId) + '/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: task, vendor: vendor, package_id: pkgId }),
    })
      .then(function (resp) {
        return resp.json().then(function (body) {
          if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
          return body;
        });
      })
      .then(function (data) {
        if ($('dsNewTaskInput')) $('dsNewTaskInput').value = '';
        if ($('dsNewVendorInput')) $('dsNewVendorInput').value = '';
        if ($('dsNewPkgInput')) $('dsNewPkgInput').value = '';
        if ($('dsAddTaskForm')) $('dsAddTaskForm').hidden = true;
        dsEditingTask = null;
        applyDataStorageMutation(data);
        setDsFeedback('Added "' + task + '" (saved in DataStorage/ & logged).', 'ok');
      })
      .catch(function (err) {
        setDsFeedback('Failed to add task: ' + (err && err.message ? err.message : 'Unknown error'), 'error');
      });
  }

  function submitInlineEditTask(trEl, originalTask) {
    if (!dsPreviewId || !trEl || !originalTask) return;
    var taskInput = trEl.querySelector('[data-edit-field="task"]');
    var vendorInput = trEl.querySelector('[data-edit-field="vendor"]');
    var pkgInput = trEl.querySelector('[data-edit-field="package_id"]');
    var task = String((taskInput && taskInput.value) || '').trim();
    var vendor = String((vendorInput && vendorInput.value) || '').trim();
    var pkgId = String((pkgInput && pkgInput.value) || '').trim();
    if (!task) {
      setDsFeedback('Task name cannot be empty.', 'error');
      return;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pkgId)) {
      setDsFeedback('Package ID must be a valid UUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx).', 'error');
      return;
    }
    setDsFeedback('Saving edit for "' + originalTask + '"…', 'loading');
    fetch('/api/datastorage/' + encodeURIComponent(dsPreviewId) + '/tasks', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ original_task: originalTask, task: task, vendor: vendor, package_id: pkgId }),
    })
      .then(function (resp) {
        return resp.json().then(function (body) {
          if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
          return body;
        });
      })
      .then(function (data) {
        dsEditingTask = null;
        applyDataStorageMutation(data);
        setDsFeedback('Updated "' + task + '" (saved in DataStorage/ & logged).', 'ok');
      })
      .catch(function (err) {
        setDsFeedback('Failed to update task: ' + (err && err.message ? err.message : 'Unknown error'), 'error');
      });
  }

  function confirmDeleteTask(taskName, pkgId) {
    if (!dsPreviewId || !taskName) return;
    var fname = (dsPreviewEntry && dsPreviewEntry.filename) || dsPreviewId;
    showActionWarningModal({
      title: '⚠️ Warning: Delete Task Row',
      descHtml: 'Delete <code>' + esc(taskName) + '</code> from <strong>' + esc(fname) + '</strong>?',
      warnHtml:
        '<ul>' +
          '<li>Package ID: <code>' + esc(pkgId || '') + '</code></li>' +
          '<li>Only the parsed DataStorage copy inside <code>DataStorage/</code> is edited and logged; original uploaded files remain untouched.</li>' +
        '</ul>',
      confirmText: 'Yes, Delete Task',
      confirmClass: 'danger',
      onConfirm: function () {
        setDsFeedback('Deleting "' + taskName + '"…', 'loading');
        fetch('/api/datastorage/' + encodeURIComponent(dsPreviewId) + '/tasks', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ task: taskName }),
        })
          .then(function (resp) {
            return resp.json().then(function (body) {
              if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
              return body;
            });
          })
          .then(function (data) {
            if (dsEditingTask && dsEditingTask.toLowerCase() === taskName.toLowerCase()) {
              dsEditingTask = null;
            }
            applyDataStorageMutation(data);
            setDsFeedback('Deleted "' + taskName + '" (logged in Edit Log).', 'ok');
          })
          .catch(function (err) {
            setDsFeedback('Delete failed: ' + (err && err.message ? err.message : 'Unknown error'), 'error');
          });
      },
    });
  }

  function deleteDataStorageEntry(entryId) {
    if (!entryId) return;
    var targetEnt = (dsState.entries || []).filter(function (e) { return e.id === entryId; })[0];
    var fname = targetEnt ? targetEnt.filename : entryId;
    showActionWarningModal({
      title: '⚠️ Warning: Delete Stored File',
      descHtml: 'Delete <code>' + esc(fname) + '</code> from <strong>Data Storage</strong>?',
      warnHtml: '<ul><li>The stored CSV/XLSX copy will be removed permanently. If it is currently active, the newest remaining file will become active automatically.</li></ul>',
      confirmText: 'Yes, Delete File',
      confirmClass: 'danger',
      onConfirm: function () {
        fetch('/api/datastorage/' + encodeURIComponent(entryId), { method: 'DELETE' })
          .then(function (resp) {
            return resp.json().then(function (body) {
              if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
              return body;
            });
          })
          .then(function (data) {
            applyDataStorageState(data, { previewActive: true });
            setDsFeedback('Deleted "' + fname + '".', 'ok');
          })
          .catch(function (err) {
            setDsFeedback('Delete failed: ' + (err && err.message ? err.message : 'Unknown error'), 'error');
          });
      },
    });
  }

  function findTaskMatch(token) {
    var raw = String(token || '').trim();
    if (!raw) return null;
    var low = raw.toLowerCase();
    var tasks = (dsState && Array.isArray(dsState.tasks)) ? dsState.tasks : [];
    var shortNorm = /^d\d+$/i.test(raw) ? ('cuboid_' + low) : low;
    for (var i = 0; i < tasks.length; i++) {
      var t = tasks[i];
      var tl = String(t.task || '').toLowerCase();
      if (tl === low || tl === shortNorm || String(t.package_id || '').toLowerCase() === low) {
        return t;
      }
    }
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
      return { task: raw, package_id: low, vendor: '' };
    }
    return null;
  }

  function getSelectedSequencesInOrder() {
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < currentPkgSequences.length; i++) {
      var s = currentPkgSequences[i];
      if (s && s.sequence_id && selectedSeqMap[s.sequence_id] && !seen[s.sequence_id]) {
        seen[s.sequence_id] = true;
        out.push(s);
      }
    }
    Object.keys(selectedSeqMap).forEach(function (sid) {
      if (selectedSeqMap[sid] && !seen[sid]) {
        seen[sid] = true;
        out.push(selectedSeqMap[sid]);
      }
    });
    return out;
  }

  function renderSelectedSeqChips() {
    var chipsEl = $('pkgSelectedChips');
    var applyBtn = $('pkgApplyBtn');
    var chosen = getSelectedSequencesInOrder();
    if (applyBtn) {
      applyBtn.disabled = !selectedTaskObj || chosen.length === 0 || pkgSeqLoading || running;
      applyBtn.textContent = chosen.length > 0 ? ('Apply (' + chosen.length + ')') : 'Apply';
    }
    if (!chipsEl) return;
    if (!chosen.length) {
      chipsEl.innerHTML = '';
      return;
    }
    chipsEl.innerHTML = chosen.map(function (s) {
      return (
        '<span class="pkg-chip" title="' + esc(s.sequence_name) + '">' +
          '<span>' + esc(s.sequence_name) + '</span>' +
          '<button type="button" class="pkg-chip-rm" data-rm-seq-id="' + esc(s.sequence_id) + '" aria-label="Remove ' + esc(s.sequence_name) + '">&times;</button>' +
        '</span>'
      );
    }).join('');
  }

  function renderTaskDropdown() {
    var dd = $('pkgTaskDropdown');
    var input = $('pkgTaskInput');
    if (!dd || !input) return;
    var q = String(input.value || '').trim().toLowerCase();
    var tasks = (dsState && Array.isArray(dsState.tasks)) ? dsState.tasks : [];
    var list = !q ? tasks : tasks.filter(function (t) {
      return String(t.task || '').toLowerCase().indexOf(q) >= 0 ||
        String(t.vendor || '').toLowerCase().indexOf(q) >= 0 ||
        String(t.package_id || '').toLowerCase().indexOf(q) >= 0;
    });

    if (!tasks.length && !q) {
      dd.innerHTML = '<div class="combo-empty">No CSV/XLSX loaded in Data Storage yet. Upload a file or paste a Package UUID.</div>';
      dd.hidden = false;
      return;
    }
    if (!list.length) {
      var uuidMatch = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q);
      if (uuidMatch) {
        dd.innerHTML =
          '<button type="button" class="combo-item" data-pick-uuid="' + esc(q) + '">' +
            '<span class="combo-item-main"><code>' + esc(q) + '</code></span>' +
            '<span class="combo-item-meta">Direct UUID</span>' +
          '</button>';
      } else {
        var rawInputVal = String(input.value || '').trim();
        var jumpHtml = rawInputVal.length >= 4
          ? '<button type="button" class="combo-item combo-jump-btn" data-jump-rev-seq="' + esc(rawInputVal) + '">' +
              '<span class="combo-item-main">Search sequence <code>' + esc(rawInputVal) + '</code> across all Tasks →</span>' +
              '<span class="combo-item-meta">Reverse Lookup</span>' +
            '</button>'
          : '';
        dd.innerHTML = '<div class="combo-empty">No matching Task found in active Data Storage.</div>' + jumpHtml;
      }
      dd.hidden = false;
      return;
    }

    var MAX_ITEMS = 120;
    var shown = list.slice(0, MAX_ITEMS);
    var head = '<div class="combo-dd-head"><span>' + list.length + ' task(s)' +
      (list.length > MAX_ITEMS ? ' (showing ' + MAX_ITEMS + ')' : '') + '</span></div>';
    var itemsHtml = shown.map(function (t) {
      var isSel = selectedTaskObj && selectedTaskObj.package_id === t.package_id;
      return (
        '<button type="button" class="combo-item' + (isSel ? ' is-selected' : '') + '" data-pick-task="' + esc(t.task) + '" data-pick-pkg="' + esc(t.package_id) + '" data-pick-vendor="' + esc(t.vendor || '') + '">' +
          '<span class="combo-item-main">' + esc(t.task) + '</span>' +
          '<span class="combo-item-meta">' +
            (t.vendor ? '<span class="ds-vendor-pill">' + esc(t.vendor) + '</span>' : '') +
            '<code>' + esc(String(t.package_id || '').slice(0, 8)) + '…</code>' +
          '</span>' +
        '</button>'
      );
    }).join('');
    dd.innerHTML = head + '<div class="combo-dd-scroll">' + itemsHtml + '</div>';
    dd.hidden = false;
  }

  function getFilteredSequencesForDropdown() {
    var input = $('pkgSeqInput');
    var q = String((input && input.value) || '').trim().toLowerCase();
    if (!q) return currentPkgSequences;
    return currentPkgSequences.filter(function (s) {
      return String(s.sequence_name || '').toLowerCase().indexOf(q) >= 0;
    });
  }

  function renderReverseSeqDropdown() {
    var dd = $('pkgSeqDropdown');
    var input = $('pkgSeqInput');
    if (!dd || !input) return;
    var q = String(input.value || '').trim();
    var st = dsIndexStatus || {};
    var needsSyncBtn = Number(st.total_count || 0) > 0 && Number(st.indexed_count || 0) < Number(st.total_count || 0) && !st.running;

    var head =
      '<div class="combo-dd-head">' +
        '<span>Reverse Search' + (q ? (' · <strong>' + reverseSearchMatches.length + '</strong>' + (reverseSearchTotal > reverseSearchMatches.length ? (' / ' + reverseSearchTotal) : '') + ' match(es)') : '') + '</span>' +
        '<span class="combo-dd-actions">' +
          '<span class="combo-index-pill' + (st.running ? ' is-running' : (st.complete ? ' is-complete' : '')) + '">' + esc(formatIndexSummary(st)) + '</span>' +
          (needsSyncBtn ? '<button type="button" class="combo-mini-btn" data-rev-sync="1" title="Index remaining packages from Bridge">Sync</button>' : '') +
        '</span>' +
      '</div>';

    if (!q) {
      dd.innerHTML = head + '<div class="combo-empty">Type or paste a Sequence name (e.g. <code>20261015_235217_00</code>) to find which Task(s) contain it.</div>';
      dd.hidden = false;
      return;
    }
    if (reverseSearchLoading && !reverseSearchMatches.length) {
      dd.innerHTML = head + '<div class="combo-empty">Searching indexed sequences across Tasks…</div>';
      dd.hidden = false;
      return;
    }
    if (reverseSearchError) {
      dd.innerHTML = head + '<div class="combo-empty is-err">' + esc(reverseSearchError) + '</div>';
      dd.hidden = false;
      return;
    }
    if (!reverseSearchMatches.length) {
      var suffix = st.running
        ? (' (still indexing ' + Number(st.indexed_count || 0) + '/' + Number(st.total_count || 0) + ' packages…)')
        : (Number(st.indexed_count || 0) < Number(st.total_count || 0) ? ' — click Sync above to index remaining packages.' : '.');
      dd.innerHTML = head + '<div class="combo-empty">No indexed Task contains <code>' + esc(q) + '</code>' + suffix + '</div>';
      dd.hidden = false;
      return;
    }

    var itemsHtml = reverseSearchMatches.map(function (m) {
      var stUp = String(m.status || '').toUpperCase();
      var synced = stUp === 'SYNCED';
      return (
        '<button type="button" class="combo-item combo-rev-item' + (synced ? '' : ' is-blocked-rev') + '"' +
          ' data-rev-task="' + esc(m.task) + '"' +
          ' data-rev-pkg="' + esc(m.package_id) + '"' +
          ' data-rev-vendor="' + esc(m.vendor || '') + '"' +
          ' data-rev-seq-id="' + esc(m.sequence_id) + '"' +
          ' data-rev-seq-name="' + esc(m.sequence_name) + '"' +
          ' data-rev-status="' + esc(stUp) + '">' +
          '<div class="combo-rev-top">' +
            '<span class="combo-rev-task">' + esc(m.task) + '</span>' +
            (m.vendor ? '<span class="ds-vendor-pill">' + esc(m.vendor) + '</span>' : '') +
            '<span class="seq-status-tag ' + (synced ? 'is-synced' : 'is-blocked') + '">' + esc(stUp || 'UNKNOWN') + '</span>' +
          '</div>' +
          '<div class="combo-rev-seq"><code>' + esc(m.sequence_name) + '</code></div>' +
        '</button>'
      );
    }).join('');
    dd.innerHTML = head + '<div class="combo-dd-scroll">' + itemsHtml + '</div>';
    dd.hidden = false;
  }

  function runReverseSequenceSearch(query, opts) {
    opts = opts || {};
    var q = String(query || '').trim();
    reverseSearchQuery = q;
    reverseSearchError = '';
    if (!q) {
      reverseSearchMatches = [];
      reverseSearchTotal = 0;
      reverseSearchLoading = false;
      if (!opts.silent) renderReverseSeqDropdown();
      return;
    }
    var tok = ++reverseSearchToken;
    if (!opts.silent) {
      reverseSearchLoading = true;
      renderReverseSeqDropdown();
    }
    fetch('/api/sequence_search?q=' + encodeURIComponent(q) + '&limit=80')
      .then(function (resp) {
        return resp.json().then(function (body) {
          if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
          return body;
        });
      })
      .then(function (body) {
        if (tok !== reverseSearchToken) return;
        reverseSearchLoading = false;
        reverseSearchMatches = Array.isArray(body.matches) ? body.matches : [];
        reverseSearchTotal = Number(body.total_matches || reverseSearchMatches.length);
        if (body.index_status) updateIndexStatusUi(body.index_status);
        if (!selectedTaskObj) renderReverseSeqDropdown();
      })
      .catch(function (err) {
        if (tok !== reverseSearchToken) return;
        reverseSearchLoading = false;
        reverseSearchError = (err && err.message) ? err.message : 'Reverse search failed.';
        if (!selectedTaskObj) renderReverseSeqDropdown();
      });
  }

  function pickReverseMatch(m) {
    if (!m || !m.package_id) return;
    var seqObj = {
      sequence_id: String(m.sequence_id || ''),
      sequence_name: String(m.sequence_name || ''),
      status: String(m.status || ''),
    };
    var synced = seqObj.status.toUpperCase() === 'SYNCED';
    var taskObj = {
      task: String(m.task || m.package_id),
      package_id: String(m.package_id).toLowerCase(),
      vendor: String(m.vendor || ''),
    };
    if (!synced) {
      selectTask(taskObj, { autoSelectSeq: seqObj.sequence_name });
      return;
    }
    selectTask(taskObj, {
      preserveSelection: true,
      preselectedSeq: seqObj,
      openSeqDropdown: false,
    });
  }

  function renderSeqDropdown() {
    if (!selectedTaskObj) {
      renderReverseSeqDropdown();
      return;
    }
    var dd = $('pkgSeqDropdown');
    if (!dd) return;
    if (pkgSeqLoading) {
      dd.innerHTML = '<div class="combo-empty">Loading sequences from Bridge for <strong>' + esc(selectedTaskObj.task) + '</strong>…</div>';
      dd.hidden = false;
      return;
    }
    if (pkgSeqError) {
      dd.innerHTML = '<div class="combo-empty is-err">' + esc(pkgSeqError) + '</div>';
      dd.hidden = false;
      return;
    }
    if (!currentPkgSequences.length) {
      dd.innerHTML = '<div class="combo-empty">No sequences found in this package on Bridge.</div>';
      dd.hidden = false;
      return;
    }

    var filtered = getFilteredSequencesForDropdown();
    var chosenCount = getSelectedSequencesInOrder().length;
    var head =
      '<div class="combo-dd-head">' +
        '<span>' + filtered.length + ' / ' + currentPkgSequences.length + ' seq' +
          (chosenCount ? (' · <strong>' + chosenCount + ' selected</strong>') : '') + '</span>' +
        '<span class="combo-dd-actions">' +
          '<button type="button" class="combo-mini-btn" data-seq-act="select-visible">Select visible</button>' +
          '<button type="button" class="combo-mini-btn" data-seq-act="clear"' + (chosenCount ? '' : ' disabled') + '>Clear</button>' +
        '</span>' +
      '</div>';

    if (!filtered.length) {
      dd.innerHTML = head + '<div class="combo-empty">No sequences match "' + esc($('pkgSeqInput').value) + '".</div>';
      dd.hidden = false;
      return;
    }

    var itemsHtml = filtered.map(function (s) {
      var st = String(s.status || '').toUpperCase();
      var synced = st === 'SYNCED';
      var checked = Boolean(selectedSeqMap[s.sequence_id]);
      return (
        '<button type="button" class="combo-item' + (checked ? ' is-selected' : '') + (synced ? '' : ' is-disabled') + '" data-toggle-seq-id="' + esc(s.sequence_id) + '"' + (synced ? '' : ' disabled title="Sequence status is ' + esc(st || 'UNKNOWN') + ' (must be SYNCED)"') + '>' +
          '<span class="combo-item-main">' +
            '<span class="combo-chk" aria-hidden="true">' + (checked ? UI_SVG_CHECK : '') + '</span>' +
            '<span>' + esc(s.sequence_name) + '</span>' +
          '</span>' +
          '<span class="seq-status-tag ' + (synced ? 'is-synced' : 'is-blocked') + '">' + esc(st || 'UNKNOWN') + '</span>' +
        '</button>'
      );
    }).join('');
    dd.innerHTML = head + '<div class="combo-dd-scroll">' + itemsHtml + '</div>';
    dd.hidden = false;
  }

  function closeServerDropdowns() {
    if ($('pkgTaskDropdown')) $('pkgTaskDropdown').hidden = true;
    if ($('pkgSeqDropdown')) $('pkgSeqDropdown').hidden = true;
  }

  function loadSequencesForPackage(pkgId, pkgLabel, opts) {
    opts = opts || {};
    var token = ++pkgSeqFetchToken;
    var cached = !opts.force ? seqCacheByPkg[pkgId] : null;

    function handleLoaded(payload) {
      if (token !== pkgSeqFetchToken) return;
      pkgSeqLoading = false;
      pkgSeqError = '';
      currentPkgSequences = Array.isArray(payload.sequences) ? payload.sequences : [];
      if (payload.package_name && selectedTaskObj && selectedTaskObj.package_id === pkgId && selectedTaskObj.task === pkgId) {
        selectedTaskObj.task = payload.package_name;
        if ($('pkgTaskInput')) $('pkgTaskInput').value = payload.package_name;
      }

      var autoSeq = String(opts.autoSelectSeq || '').trim();
      if (autoSeq) {
        var lowAuto = autoSeq.toLowerCase();
        var exact = currentPkgSequences.filter(function (s) {
          return String(s.sequence_name || '').toLowerCase() === lowAuto;
        })[0];
        if (exact && String(exact.status || '').toUpperCase() === 'SYNCED') {
          selectedSeqMap[exact.sequence_id] = exact;
          renderSelectedSeqChips();
          setPkgLoaderHint('Matched "' + exact.sequence_name + '" in ' + (selectedTaskObj ? selectedTaskObj.task : pkgLabel) + ' — click Apply.', 'ok');
          if ($('pkgSeqDropdown')) $('pkgSeqDropdown').hidden = true;
          return;
        }
        if (exact) {
          setPkgLoaderHint('Sequence "' + exact.sequence_name + '" is ' + (exact.status || 'not SYNCED') + '.', 'warn');
        } else {
          setPkgLoaderHint('Loaded ' + currentPkgSequences.length + ' sequences — pick from list for "' + autoSeq + '".', 'idle');
        }
        renderSelectedSeqChips();
        renderSeqDropdown();
        return;
      }

      setPkgLoaderHint(
        opts.preserveSelection && getSelectedSequencesInOrder().length
          ? ('Selected "' + getSelectedSequencesInOrder()[0].sequence_name + '" in ' + (selectedTaskObj ? selectedTaskObj.task : pkgLabel) + ' — click Apply (or click Sequence to add more).')
          : ('Loaded ' + currentPkgSequences.length + ' sequence(s) for ' + (selectedTaskObj ? selectedTaskObj.task : pkgLabel) + '.'),
        'ok'
      );
      renderSelectedSeqChips();
      if (opts.openSeqDropdown !== false) {
        if ($('pkgSeqInput')) $('pkgSeqInput').focus();
        renderSeqDropdown();
      }
    }

    if (cached) {
      handleLoaded(cached);
      return;
    }

    pkgSeqLoading = true;
    pkgSeqError = '';
    if (!opts.preserveSelection) {
      setPkgLoaderHint('Loading sequences from Bridge for ' + (pkgLabel || pkgId) + '…', 'loading');
    }
    renderSelectedSeqChips();
    if (opts.openSeqDropdown !== false) renderSeqDropdown();

    fetch('/api/package_sequences?pkg_id=' + encodeURIComponent(pkgId))
      .then(function (resp) {
        return resp.json().then(function (body) {
          if (!resp.ok) throw new Error((body && body.error) || ('HTTP ' + resp.status));
          return body;
        });
      })
      .then(function (body) {
        seqCacheByPkg[pkgId] = body;
        handleLoaded(body);
      })
      .catch(function (err) {
        if (token !== pkgSeqFetchToken) return;
        pkgSeqLoading = false;
        pkgSeqError = (err && err.message) ? err.message : 'Failed to fetch sequences from Bridge.';
        setPkgLoaderHint(pkgSeqError, 'error');
        renderSelectedSeqChips();
        renderSeqDropdown();
      });
  }

  function selectTask(taskObj, opts) {
    opts = opts || {};
    if (!taskObj || !taskObj.package_id) return;
    selectedTaskObj = {
      task: String(taskObj.task || taskObj.package_id),
      package_id: String(taskObj.package_id).toLowerCase(),
      vendor: String(taskObj.vendor || ''),
    };
    if ($('pkgTaskInput')) $('pkgTaskInput').value = selectedTaskObj.task;
    if ($('pkgTaskClearBtn')) $('pkgTaskClearBtn').hidden = false;
    if ($('pkgTaskDropdown')) $('pkgTaskDropdown').hidden = true;

    selectedSeqMap = Object.create(null);
    if (opts.preselectedSeq && opts.preselectedSeq.sequence_id) {
      selectedSeqMap[opts.preselectedSeq.sequence_id] = opts.preselectedSeq;
    }
    currentPkgSequences = [];
    pkgSeqError = '';
    if ($('pkgSeqInput')) {
      $('pkgSeqInput').disabled = false;
      $('pkgSeqInput').value = opts.preselectedSeq
        ? String(opts.preselectedSeq.sequence_name || '')
        : (opts.autoSelectSeq ? String(opts.autoSelectSeq) : '');
      $('pkgSeqInput').placeholder = 'Search sequence in ' + selectedTaskObj.task + ' (empty = list all)...';
    }
    if ($('pkgSeqRefreshBtn')) $('pkgSeqRefreshBtn').disabled = false;
    if ($('pkgSeqDropdown') && opts.openSeqDropdown === false) {
      $('pkgSeqDropdown').hidden = true;
    }
    renderSelectedSeqChips();
    if (opts.preselectedSeq) {
      setPkgLoaderHint('Selected "' + opts.preselectedSeq.sequence_name + '" in ' + selectedTaskObj.task + ' — click Apply.', 'ok');
    }
    loadSequencesForPackage(selectedTaskObj.package_id, selectedTaskObj.task, opts);
  }

  function clearTaskSelection() {
    selectedTaskObj = null;
    selectedSeqMap = Object.create(null);
    currentPkgSequences = [];
    pkgSeqLoading = false;
    pkgSeqError = '';
    pkgSeqFetchToken++;
    if ($('pkgTaskInput')) $('pkgTaskInput').value = '';
    if ($('pkgTaskClearBtn')) $('pkgTaskClearBtn').hidden = true;
    if ($('pkgSeqInput')) {
      $('pkgSeqInput').value = '';
      $('pkgSeqInput').disabled = false;
      $('pkgSeqInput').placeholder = 'Search / paste Sequence (reverse lookup)...';
    }
    if ($('pkgSeqRefreshBtn')) $('pkgSeqRefreshBtn').disabled = true;
    closeServerDropdowns();
    renderSelectedSeqChips();
    setPkgLoaderHint('', '');
  }

  function tryParseTaskSequenceInput(rawText, opts) {
    opts = opts || {};
    var trimmed = String(rawText || '').trim();
    if (!trimmed) return false;
    var tokens = trimmed.split(/[\s,;\t\r\n]+/).filter(Boolean);
    if (!tokens.length) return false;
    var match = findTaskMatch(tokens[0]);
    if (!match) return false;
    if (tokens.length >= 2 || opts.allowSingle) {
      selectTask(match, {
        autoSelectSeq: tokens[1] || '',
        openSeqDropdown: !tokens[1],
      });
      return true;
    }
    return false;
  }

  function applySelectedServerSequences() {
    if (!selectedTaskObj || running) return;
    var chosen = getSelectedSequencesInOrder();
    if (!chosen.length) return;
    var descriptors = chosen.map(function (s) {
      return {
        name: s.sequence_name,
        source: 'package',
        data: {
          payload: {
            sequenceId: s.sequence_id,
            sequenceName: s.sequence_name,
            packageId: selectedTaskObj.package_id,
            packageName: selectedTaskObj.task || selectedTaskObj.package_id,
          },
        },
      };
    });
    selectedSeqMap = Object.create(null);
    if ($('pkgSeqInput')) $('pkgSeqInput').value = '';
    closeServerDropdowns();
    renderSelectedSeqChips();
    setPkgLoaderHint('Checking ' + descriptors.length + ' sequence(s) from ' + selectedTaskObj.task + '…', 'loading');
    enqueueLoadedItems(descriptors);
  }

  function wireServerLoaderAndStorage() {
    var tabStorage = $('tabStorage');
    var storageThemeToggle = $('storageThemeToggle');
    if (tabStorage) tabStorage.addEventListener('click', function () { switchTab('storage'); });
    if (storageThemeToggle) storageThemeToggle.addEventListener('click', toggleModernTheme);

    var dsBadge = $('dsActiveBadge');
    if (dsBadge) dsBadge.addEventListener('click', function () { switchTab('storage'); });

    function wireCsvDropZone(dropEl, inputEl) {
      if (!dropEl || !inputEl) return;
      dropEl.addEventListener('click', function () {
        inputEl.value = '';
        inputEl.click();
      });
      dropEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          inputEl.value = '';
          inputEl.click();
        }
      });
      dropEl.addEventListener('dragover', function (e) {
        e.preventDefault();
        dropEl.classList.add('drag-over');
      });
      dropEl.addEventListener('dragleave', function (e) {
        if (!dropEl.contains(e.relatedTarget)) dropEl.classList.remove('drag-over');
      });
      dropEl.addEventListener('drop', function (e) {
        e.preventDefault();
        dropEl.classList.remove('drag-over');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          uploadDataStorageFile(e.dataTransfer.files[0]);
        }
      });
      inputEl.addEventListener('change', function () {
        if (inputEl.files && inputEl.files[0]) uploadDataStorageFile(inputEl.files[0]);
      });
    }

    wireCsvDropZone($('modernCsvDropZone'), $('dsQuickFileInput'));
    wireCsvDropZone($('dsDropZone'), $('dsFileInput'));

    var dsSearch = $('dsSearchInput');
    if (dsSearch) {
      dsSearch.addEventListener('input', function () {
        dsSearchQuery = dsSearch.value || '';
        renderStorageTab();
      });
    }

    var dsSyncBtn = $('dsSyncIndexBtn');
    if (dsSyncBtn) {
      dsSyncBtn.addEventListener('click', function () {
        triggerSequenceIndexSync(true);
      });
    }

    var addToggleBtn = $('dsAddTaskToggleBtn');
    var addForm = $('dsAddTaskForm');
    var saveNewBtn = $('dsSaveNewTaskBtn');
    var cancelNewBtn = $('dsCancelNewTaskBtn');
    if (addToggleBtn && addForm) {
      addToggleBtn.addEventListener('click', function () {
        if (!dsPreviewEntry) return;
        addForm.hidden = !addForm.hidden;
        if (!addForm.hidden && $('dsNewTaskInput')) {
          $('dsNewTaskInput').focus();
        }
      });
    }
    if (saveNewBtn) saveNewBtn.addEventListener('click', submitAddTask);
    if (cancelNewBtn && addForm) {
      cancelNewBtn.addEventListener('click', function () {
        addForm.hidden = true;
      });
    }
    ['dsNewTaskInput', 'dsNewVendorInput', 'dsNewPkgInput'].forEach(function (fid) {
      var el = $(fid);
      if (!el) return;
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitAddTask();
        } else if (e.key === 'Escape' && addForm) {
          addForm.hidden = true;
        }
      });
    });

    var logScopeToggle = $('dsLogScopeToggle');
    if (logScopeToggle) {
      logScopeToggle.addEventListener('change', function () {
        dsLogCurrentOnly = Boolean(logScopeToggle.checked);
        renderStorageLogs();
      });
    }

    var histBody = $('dsHistoryBody');
    if (histBody) {
      histBody.addEventListener('click', function (e) {
        var useBtn = e.target.closest && e.target.closest('[data-ds-use]');
        if (useBtn) { activateDataStorageEntry(useBtn.getAttribute('data-ds-use')); return; }
        var viewBtn = e.target.closest && e.target.closest('[data-ds-view]');
        if (viewBtn) { previewDataStorageEntry(viewBtn.getAttribute('data-ds-view')); return; }
        var delBtn = e.target.closest && e.target.closest('[data-ds-del]');
        if (delBtn) { deleteDataStorageEntry(delBtn.getAttribute('data-ds-del')); }
      });
    }

    var taskBody = $('dsTaskTableBody');
    if (taskBody) {
      taskBody.addEventListener('click', function (e) {
        var copyBtn = e.target.closest && e.target.closest('.inline-copy-btn');
        if (copyBtn) {
          var val = copyBtn.getAttribute('data-copy-val') || '';
          copyTextToClipboard(val).then(function (ok) {
            if (!ok) return;
            copyBtn.innerHTML = UI_SVG_CHECK;
            copyBtn.classList.add('is-copied');
            setTimeout(function () {
              copyBtn.innerHTML = UI_SVG_COPY;
              copyBtn.classList.remove('is-copied');
            }, 1000);
          });
          return;
        }
        var saveEditBtn = e.target.closest && e.target.closest('[data-ds-save-edit]');
        if (saveEditBtn) {
          submitInlineEditTask(saveEditBtn.closest('tr'), saveEditBtn.getAttribute('data-ds-save-edit'));
          return;
        }
        var cancelEditBtn = e.target.closest && e.target.closest('[data-ds-cancel-edit]');
        if (cancelEditBtn) {
          dsEditingTask = null;
          renderStorageTab();
          return;
        }
        var editBtn = e.target.closest && e.target.closest('[data-ds-edit-task]');
        if (editBtn) {
          dsEditingTask = editBtn.getAttribute('data-ds-edit-task') || '';
          renderStorageTab();
          var firstInput = taskBody.querySelector('.is-ds-editing [data-edit-field="task"]');
          if (firstInput) firstInput.focus();
          return;
        }
        var delTaskBtn = e.target.closest && e.target.closest('[data-ds-del-task]');
        if (delTaskBtn) {
          confirmDeleteTask(delTaskBtn.getAttribute('data-ds-del-task'), delTaskBtn.getAttribute('data-ds-del-pkg') || '');
          return;
        }
        var loadBtn = e.target.closest && e.target.closest('[data-ds-load-task]');
        if (loadBtn) {
          switchTab('modern');
          selectTask({
            task: loadBtn.getAttribute('data-ds-load-task'),
            package_id: loadBtn.getAttribute('data-ds-load-pkg'),
            vendor: loadBtn.getAttribute('data-ds-load-vendor') || '',
          });
        }
      });
      taskBody.addEventListener('keydown', function (e) {
        var row = e.target.closest && e.target.closest('tr.is-ds-editing');
        if (!row) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          submitInlineEditTask(row, row.getAttribute('data-orig-task'));
        } else if (e.key === 'Escape') {
          e.preventDefault();
          dsEditingTask = null;
          renderStorageTab();
        }
      });
    }

    var taskCombo = $('taskCombo');
    var seqCombo = $('seqCombo');
    var taskInput = $('pkgTaskInput');
    var taskDd = $('pkgTaskDropdown');
    var taskClearBtn = $('pkgTaskClearBtn');
    var seqInput = $('pkgSeqInput');
    var seqDd = $('pkgSeqDropdown');
    var seqRefreshBtn = $('pkgSeqRefreshBtn');
    var chipsEl = $('pkgSelectedChips');
    var applyBtn = $('pkgApplyBtn');

    if (taskCombo) taskCombo.addEventListener('click', function (e) { e.stopPropagation(); });
    if (seqCombo) seqCombo.addEventListener('click', function (e) { e.stopPropagation(); });

    if (taskInput) {
      taskInput.addEventListener('focus', function () {
        if (seqDd) seqDd.hidden = true;
        renderTaskDropdown();
      });
      taskInput.addEventListener('input', function () {
        var val = String(taskInput.value || '');
        if (taskClearBtn) taskClearBtn.hidden = !val.trim();
        if (selectedTaskObj && val.trim().toLowerCase() !== selectedTaskObj.task.toLowerCase()) {
          selectedTaskObj = null;
          selectedSeqMap = Object.create(null);
          currentPkgSequences = [];
          if (seqInput) {
            seqInput.value = '';
            seqInput.disabled = false;
            seqInput.placeholder = 'Search / paste Sequence (reverse lookup)...';
          }
          if (seqRefreshBtn) seqRefreshBtn.disabled = true;
          renderSelectedSeqChips();
        }
        renderTaskDropdown();
      });
      taskInput.addEventListener('paste', function (e) {
        var pasted = (e.clipboardData && e.clipboardData.getData('text')) || '';
        if (pasted && tryParseTaskSequenceInput(pasted, { allowSingle: false })) {
          e.preventDefault();
        }
      });
      taskInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (tryParseTaskSequenceInput(taskInput.value, { allowSingle: true })) return;
          var firstBtn = taskDd && taskDd.querySelector('[data-pick-task], [data-pick-uuid]');
          if (firstBtn) firstBtn.click();
        } else if (e.key === 'Escape') {
          closeServerDropdowns();
        }
      });
    }

    if (taskClearBtn) {
      taskClearBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        clearTaskSelection();
        if (taskInput) taskInput.focus();
      });
    }

    if (taskDd) {
      taskDd.addEventListener('click', function (e) {
        var pickBtn = e.target.closest && e.target.closest('[data-pick-task]');
        if (pickBtn) {
          selectTask({
            task: pickBtn.getAttribute('data-pick-task'),
            package_id: pickBtn.getAttribute('data-pick-pkg'),
            vendor: pickBtn.getAttribute('data-pick-vendor') || '',
          });
          return;
        }
        var uuidBtn = e.target.closest && e.target.closest('[data-pick-uuid]');
        if (uuidBtn) {
          var uid = uuidBtn.getAttribute('data-pick-uuid');
          selectTask({ task: uid, package_id: uid, vendor: '' });
          return;
        }
        var jumpBtn = e.target.closest && e.target.closest('[data-jump-rev-seq]');
        if (jumpBtn) {
          var jq = jumpBtn.getAttribute('data-jump-rev-seq') || '';
          clearTaskSelection();
          if (seqInput) {
            seqInput.value = jq;
            seqInput.focus();
          }
          runReverseSequenceSearch(jq);
        }
      });
    }

    if (seqInput) {
      seqInput.addEventListener('focus', function () {
        if (taskDd) taskDd.hidden = true;
        if (selectedTaskObj) {
          renderSeqDropdown();
        } else {
          var curQ = String(seqInput.value || '').trim();
          if (curQ) runReverseSequenceSearch(curQ);
          else renderReverseSeqDropdown();
        }
      });
      seqInput.addEventListener('input', function () {
        if (selectedTaskObj) {
          renderSeqDropdown();
          return;
        }
        if (reverseSearchTimer) clearTimeout(reverseSearchTimer);
        var val = String(seqInput.value || '');
        reverseSearchTimer = setTimeout(function () {
          reverseSearchTimer = null;
          if (!selectedTaskObj) runReverseSequenceSearch(val);
        }, 180);
      });
      seqInput.addEventListener('paste', function (e) {
        if (selectedTaskObj) return;
        var pasted = (e.clipboardData && e.clipboardData.getData('text')) || '';
        if (pasted && pasted.trim()) {
          e.preventDefault();
          seqInput.value = pasted.trim();
          if (reverseSearchTimer) { clearTimeout(reverseSearchTimer); reverseSearchTimer = null; }
          runReverseSequenceSearch(seqInput.value);
        }
      });
      seqInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (!selectedTaskObj) {
            var syncedRev = reverseSearchMatches.filter(function (m) {
              return String(m.status || '').toUpperCase() === 'SYNCED';
            });
            if (syncedRev.length === 1) {
              pickReverseMatch(syncedRev[0]);
            } else if (String(seqInput.value || '').trim()) {
              runReverseSequenceSearch(seqInput.value);
            }
            return;
          }
          var visible = getFilteredSequencesForDropdown().filter(function (s) {
            return String(s.status || '').toUpperCase() === 'SYNCED';
          });
          if (visible.length === 1) {
            var only = visible[0];
            if (selectedSeqMap[only.sequence_id]) {
              applySelectedServerSequences();
            } else {
              selectedSeqMap[only.sequence_id] = only;
              renderSelectedSeqChips();
              renderSeqDropdown();
            }
          } else if (getSelectedSequencesInOrder().length > 0 && !seqInput.value.trim()) {
            applySelectedServerSequences();
          }
        } else if (e.key === 'Escape') {
          closeServerDropdowns();
        }
      });
    }

    if (seqRefreshBtn) {
      seqRefreshBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (!selectedTaskObj) return;
        loadSequencesForPackage(selectedTaskObj.package_id, selectedTaskObj.task, { force: true });
      });
    }

    if (seqDd) {
      seqDd.addEventListener('click', function (e) {
        var syncBtn = e.target.closest && e.target.closest('[data-rev-sync]');
        if (syncBtn) {
          triggerSequenceIndexSync(false);
          return;
        }
        var revBtn = e.target.closest && e.target.closest('[data-rev-pkg]');
        if (revBtn) {
          pickReverseMatch({
            task: revBtn.getAttribute('data-rev-task'),
            package_id: revBtn.getAttribute('data-rev-pkg'),
            vendor: revBtn.getAttribute('data-rev-vendor') || '',
            sequence_id: revBtn.getAttribute('data-rev-seq-id'),
            sequence_name: revBtn.getAttribute('data-rev-seq-name'),
            status: revBtn.getAttribute('data-rev-status') || '',
          });
          return;
        }
        var actBtn = e.target.closest && e.target.closest('[data-seq-act]');
        if (actBtn) {
          var act = actBtn.getAttribute('data-seq-act');
          if (act === 'select-visible') {
            var vis = getFilteredSequencesForDropdown();
            for (var i = 0; i < vis.length; i++) {
              if (String(vis[i].status || '').toUpperCase() === 'SYNCED') {
                selectedSeqMap[vis[i].sequence_id] = vis[i];
              }
            }
          } else if (act === 'clear') {
            selectedSeqMap = Object.create(null);
          }
          renderSelectedSeqChips();
          renderSeqDropdown();
          return;
        }
        var itemBtn = e.target.closest && e.target.closest('[data-toggle-seq-id]');
        if (itemBtn) {
          var sid = itemBtn.getAttribute('data-toggle-seq-id');
          if (selectedSeqMap[sid]) {
            delete selectedSeqMap[sid];
          } else {
            for (var k = 0; k < currentPkgSequences.length; k++) {
              if (currentPkgSequences[k].sequence_id === sid) {
                selectedSeqMap[sid] = currentPkgSequences[k];
                break;
              }
            }
          }
          renderSelectedSeqChips();
          renderSeqDropdown();
        }
      });
    }

    if (chipsEl) {
      chipsEl.addEventListener('click', function (e) {
        var rm = e.target.closest && e.target.closest('[data-rm-seq-id]');
        if (!rm) return;
        var sid = rm.getAttribute('data-rm-seq-id');
        delete selectedSeqMap[sid];
        renderSelectedSeqChips();
        if (seqDd && !seqDd.hidden) renderSeqDropdown();
      });
    }

    if (applyBtn) {
      applyBtn.addEventListener('click', applySelectedServerSequences);
    }

    document.addEventListener('click', function () {
      closeServerDropdowns();
    });
  }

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

  function refreshAdoTabsState() {
    return sendAdoBridgeRequest('list_ado_tabs', {}, 5000)
      .then(function (res) {
        if (res && res.ok) {
          adoBridgeConnected = true;
          if (res.version) adoBridgeVersion = res.version;
          adoTabsState = Array.isArray(res.tabs) ? res.tabs : [];
          updateAdoBridgeUi();
          if (lastData) renderMetaPanel();
        }
        return res;
      })
      .catch(function () {
        return null;
      });
  }

  function resolvePackageIdForSequence(seqName, pkgIdHint, pkgNameHint) {
    var uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (pkgIdHint && uuidRe.test(String(pkgIdHint).trim())) {
      return String(pkgIdHint).trim().toLowerCase();
    }
    var seqMeta = sequenceList.filter(function (s) { return s && s.sequence_name === seqName; })[0];
    if (seqMeta && seqMeta.package_id && uuidRe.test(String(seqMeta.package_id).trim())) {
      return String(seqMeta.package_id).trim().toLowerCase();
    }
    var raw = findRawFileForSequence(seqName);
    if (raw && raw.data) {
      var pl = (raw.data.payload && typeof raw.data.payload === 'object') ? raw.data.payload : raw.data;
      if (pl && pl.packageId && uuidRe.test(String(pl.packageId).trim())) {
        return String(pl.packageId).trim().toLowerCase();
      }
    }
    var nameCandidate = pkgNameHint || (seqMeta && seqMeta.package_name) || '';
    if (nameCandidate) {
      var matched = findTaskMatch(nameCandidate);
      if (matched && matched.package_id && uuidRe.test(matched.package_id)) {
        return matched.package_id.toLowerCase();
      }
    }
    if (selectedTaskObj && selectedTaskObj.package_id && uuidRe.test(selectedTaskObj.package_id)) {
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

  function openCustomModal(buildFn) {
    var oldModal = document.querySelector('.modal-backdrop');
    if (oldModal && oldModal.parentNode) oldModal.parentNode.removeChild(oldModal);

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
    document.addEventListener('keydown', onKeyDown);
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) close();
    });

    buildFn(backdrop, close);
    document.body.appendChild(backdrop);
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
        refreshAdoTabsState().then(function () {
          renderMetaPanel();
        });
      });
  }

  function openSequenceInAdo(seqName, pkgIdHint, pkgNameHint) {
    if (!seqName) return;
    if (!adoBridgeConnected) {
      refreshAdoTabsState().then(function (res) {
        if (res && res.ok) {
          openSequenceInAdo(seqName, pkgIdHint, pkgNameHint);
        } else {
          showAdoInstallHelpModal();
        }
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

    sendAdoBridgeRequest('list_ado_tabs', {}, 6000)
      .then(function (res) {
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
        showModernError('ADO Bridge error: ' + ((err && err.message) || 'Could not list Vivaldi tabs.'));
      });
  }

  function initAdoBridge() {
    window.addEventListener('message', function (event) {
      if (event.source !== window) return;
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

  // -------------------------------------------------------------------
  // Initialization
  // -------------------------------------------------------------------
  function init() {
    switchTab(activeTab);

    var tabModern = $('tabModern');
    var tabOld = $('tabOld');
    var themeToggle = $('themeToggle');
    var oldHeaderBackBtn = $('oldHeaderBackBtn');
    if (tabModern) tabModern.addEventListener('click', function () { switchTab('modern'); });
    if (tabOld) tabOld.addEventListener('click', function () { switchTab('old'); });
    if (themeToggle) themeToggle.addEventListener('click', toggleModernTheme);
    if (oldHeaderBackBtn) oldHeaderBackBtn.addEventListener('click', function () { switchTab('modern'); });

    wireMetaDropTarget($('metaPanel'), $('fileInput'));
    wireDropZone($('oldDropZone'), $('oldFileInput'));
    wireServerLoaderAndStorage();
    fetchDataStorage();
    initAdoBridge();

    if ($('runBtn')) $('runBtn').addEventListener('click', runAllChecks);
    if ($('stopBtn')) {
      $('stopBtn').addEventListener('click', function () {
        stopActiveCheck();
      });
    }
    if ($('resetBtn')) {
      $('resetBtn').addEventListener('click', function () {
        if (running) return;
        if (!loadedRawFiles.length && !lastData) {
          clearAllFiles();
          return;
        }
        showActionWarningModal({
          title: '⚠️ Warning: Reset All Loaded Files & State',
          descHtml: 'Are you sure you want to reset everything back to the initial empty state?',
          warnHtml:
            '<ul>' +
              '<li>All loaded <code>.json</code> files (<strong>' + loadedRawFiles.length + '</strong>), validation tables, per-table filters, and Done/Undo history will be cleared (saved <strong>Filter Frame Process</strong> per sequence is preserved).</li>' +
              '<li>You will need to drop or select <code>.json</code> files again to run a new check.</li>' +
            '</ul>',
          confirmText: 'Yes, Reset Everything',
          confirmClass: 'danger',
          onConfirm: clearAllFiles,
        });
      });
    }
    if ($('oldRunBtn')) $('oldRunBtn').addEventListener('click', runAllChecks);
    if ($('clearBtn')) $('clearBtn').addEventListener('click', clearAllFiles);
    if ($('oldClearBtn')) $('oldClearBtn').addEventListener('click', clearAllFiles);
    if ($('csvBtn')) $('csvBtn').addEventListener('click', exportAllModernCsv);

    window.addEventListener('pagehide', flushPendingModernStateSave);
    window.addEventListener('beforeunload', flushPendingModernStateSave);

    loadRawFilesFromStorage();
    renderDropZones();
    renderMetaPanel();
    if (loadedRawFiles.length > 0) {
      runAllChecks();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
