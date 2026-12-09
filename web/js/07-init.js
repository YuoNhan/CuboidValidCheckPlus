'use strict';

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
  var resultsEl = $('resultsContainer');
  if (resultsEl) {
    resultsEl.addEventListener('click', function (e) {
      var btn = e && e.target && e.target.closest ? e.target.closest('.tid-jump-btn') : null;
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      handleTrackingIdJumpClick(btn);
    });
  }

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
