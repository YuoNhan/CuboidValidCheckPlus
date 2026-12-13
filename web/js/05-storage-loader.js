'use strict';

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
        if (editLow && tName.toLowerCase() === editLow && !$('dsTaskTableBody').querySelector('tr.is-ds-editing')) {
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

function ensureIndexStatusPolling(backoffMs) {
  if (dsIndexPollTimer) return;
  dsIndexPollTimer = setTimeout(function () {
    dsIndexPollTimer = null;
    fetchJson('/api/datastorage/index_status')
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
      .catch(function () {
        var nextDelay = Math.min(8000, Math.round((backoffMs || 1500) * 1.5));
        ensureIndexStatusPolling(nextDelay);
      });
  }, backoffMs || 1500);
}

function triggerSequenceIndexSync(force) {
  fetchJson('/api/datastorage/sync_index', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ force: Boolean(force) }),
  })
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

function syncSelectedTaskFromActiveState() {
  if (!selectedTaskObj || !dsState || !Array.isArray(dsState.tasks)) return;
  var curName = String(selectedTaskObj.task || '').toLowerCase();
  var found = dsState.tasks.filter(function (t) {
    return t && String(t.task || '').toLowerCase() === curName;
  })[0];
  if (found) {
    if (String(found.package_id || '').toLowerCase() !== String(selectedTaskObj.package_id || '').toLowerCase()) {
      delete seqCacheByPkg[String(selectedTaskObj.package_id || '').toLowerCase()];
    }
    selectedTaskObj = found;
  } else {
    var byPkg = dsState.tasks.filter(function (t) {
      return t && String(t.package_id || '').toLowerCase() === String(selectedTaskObj.package_id || '').toLowerCase();
    })[0];
    if (byPkg) {
      selectedTaskObj = byPkg;
    }
  }
}

function applyDataStorageState(state, opts) {
  opts = opts || {};
  dsState = state && typeof state === 'object' ? state : { active_id: null, active_entry: null, entries: [], tasks: [] };
  if (Array.isArray(state && state.logs)) {
    dsLogs = state.logs;
  }
  syncSelectedTaskFromActiveState();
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
  syncSelectedTaskFromActiveState();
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
  return fetchJson('/api/datastorage')
    .then(function (data) {
      applyDataStorageState(data, { previewActive: true });
      return data;
    })
    .catch(function () {});
}

function uploadDataStorageFile(file) {
  if (!file) return;
  if (!/\.(csv|xlsx|tsv|txt)$/i.test(String(file.name || ''))) {
    var badMsg = 'Unsupported file type "' + (file.name || '') + '". Please drop a .csv or .xlsx mapping sheet.';
    setDsFeedback(badMsg, 'error');
    setPkgLoaderHint(badMsg, 'error');
    return;
  }
  var fd = new FormData();
  fd.append('file', file, file.name);
  setDsFeedback('Uploading and parsing "' + file.name + '"…', 'loading');
  setPkgLoaderHint('Uploading "' + file.name + '" to Data Storage…', 'loading');
  fetchJson('/api/datastorage/upload', { method: 'POST', body: fd })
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

function renderVendorBadge(vendor, prominent) {
  var up = String(vendor || '').trim().toUpperCase();
  if (!up) return '';
  var h = 0;
  for (var i = 0; i < up.length; i++) {
    h = (h * 31 + up.charCodeAt(i)) % 997;
  }
  var colorIdx = Math.abs(h) % 6;
  return (
    '<span class="ds-vendor-pill is-company-badge is-vc-' + colorIdx + (prominent ? ' is-prominent' : '') + '">' +
      esc(up) +
    '</span>'
  );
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
          renderVendorBadge(t.vendor, false) +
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
          renderVendorBadge(m.vendor, true) +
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
  var vendorBadgeHead = renderVendorBadge(selectedTaskObj && selectedTaskObj.vendor, true);
  var vendorBadgeRow = renderVendorBadge(selectedTaskObj && selectedTaskObj.vendor, true);
  var head =
    '<div class="combo-dd-head">' +
      '<span>' + (vendorBadgeHead ? (vendorBadgeHead + ' · ') : '') + filtered.length + ' / ' + currentPkgSequences.length + ' seq' +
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
        '<span class="combo-item-meta">' +
          vendorBadgeRow +
          '<span class="seq-status-tag ' + (synced ? 'is-synced' : 'is-blocked') + '">' + esc(st || 'UNKNOWN') + '</span>' +
        '</span>' +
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
  var taskLabel = selectedTaskObj.task || selectedTaskObj.package_id;
  var descriptors = chosen.map(function (s) {
    return {
      name: s.sequence_name,
      source: 'package',
      data: {
        payload: {
          sequenceId: s.sequence_id,
          sequenceName: s.sequence_name,
          packageId: selectedTaskObj.package_id,
          packageName: taskLabel,
        },
      },
    };
  });
  clearTaskSelection();
  setPkgLoaderHint('Checking ' + descriptors.length + ' sequence(s) from ' + taskLabel + '…', 'loading');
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
      if (dsEditingTask) dsEditingTask = null;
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
        if (val) attachCopyButtonFeedback(copyBtn, val, 1000);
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
        pkgSeqFetchToken += 1;
        pkgSeqLoading = false;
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
