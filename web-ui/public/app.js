// NodeModulesCleaner web UI. Plain browser script, no dependencies.
// All data from the server is inserted with textContent, never innerHTML:
// project names and paths come from package.json files on disk.
(function () {
  'use strict';

  var results = [];
  var $ = function (id) {
    return document.getElementById(id);
  };

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB', 'TB'];
    var i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return Math.round((bytes / Math.pow(1024, i)) * 100) / 100 + ' ' + units[i];
  }

  function show(id, visible) {
    $(id).classList.toggle('hidden', !visible);
  }

  function showError(message) {
    $('errorText').textContent = message;
    show('error', true);
    show('success', false);
  }

  function showSuccess(message) {
    $('successText').textContent = message;
    show('success', true);
    show('error', false);
  }

  window.hideError = function () {
    show('error', false);
  };
  window.hideSuccess = function () {
    show('success', false);
  };

  function setLoading(text) {
    $('loadingText').textContent = text || '';
    show('loading', Boolean(text));
    $('scanBtn').disabled = Boolean(text);
    $('analyzeBtn').disabled = Boolean(text) || results.length === 0;
    updateCleanButton(Boolean(text));
  }

  function selectedPaths() {
    var boxes = document.querySelectorAll('#resultsBody input[type="checkbox"]');
    var paths = [];
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].checked) paths.push(results[Number(boxes[i].dataset.index)].path);
    }
    return paths;
  }

  function updateCleanButton(busy) {
    $('cleanBtn').disabled = Boolean(busy) || selectedPaths().length === 0;
  }

  function cell(row, text) {
    var td = document.createElement('td');
    td.textContent = text;
    row.appendChild(td);
    return td;
  }

  function render() {
    var body = $('resultsBody');
    while (body.firstChild) body.removeChild(body.firstChild);

    var totalSize = 0;
    var totalPackages = 0;
    results.forEach(function (r, index) {
      totalSize += r.size;
      totalPackages += r.packageCount;
      var row = document.createElement('tr');
      var check = document.createElement('input');
      check.type = 'checkbox';
      check.dataset.index = String(index);
      check.addEventListener('change', function () {
        updateCleanButton(false);
      });
      var first = document.createElement('td');
      first.appendChild(check);
      row.appendChild(first);
      cell(row, r.projectName || '(unnamed)');
      cell(row, r.sizeFormatted);
      cell(row, String(r.packageCount));
      cell(row, new Date(r.lastModified).toLocaleDateString());
      cell(row, r.path);
      body.appendChild(row);
    });

    $('totalSize').textContent = formatBytes(totalSize);
    $('totalProjects').textContent = String(results.length);
    $('totalPackages').textContent = String(totalPackages);
    show('results', true);
    show('emptyState', results.length === 0);
    $('selectAll').checked = false;
    $('selectAllTable').checked = false;
    $('analyzeBtn').disabled = results.length === 0;
    updateCleanButton(false);
  }

  function request(url, options) {
    return fetch(url, options).then(function (response) {
      return response.json().then(function (data) {
        if (!response.ok || data.success === false) {
          var message =
            (data &&
              (data.error ||
                (data.result && data.result.errors && data.result.errors.join('; ')))) ||
            response.statusText;
          var error = new Error(message);
          error.data = data;
          throw error;
        }
        return data;
      });
    });
  }

  function postJson(url, body) {
    return request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function scan() {
    var target = $('scanPath').value || '.';
    setLoading('Scanning directories...');
    request('/api/scan?path=' + encodeURIComponent(target))
      .then(function (data) {
        results = data.results;
        render();
        hideError();
      })
      .catch(function (error) {
        showError('Scan failed: ' + error.message);
      })
      .then(function () {
        setLoading('');
      });
  }

  function analyze() {
    setLoading('Analyzing...');
    postJson('/api/analyze', { path: $('scanPath').value || '.' })
      .then(function (data) {
        var stats = data.analysis.statistics;
        var duplicates = data.analysis.duplicates;
        var message =
          stats.totalNodeModules +
          ' node_modules, ' +
          formatBytes(stats.totalSize) +
          ', ' +
          stats.totalPackages +
          ' packages';
        if (duplicates) {
          message +=
            '; ' +
            duplicates.totalDuplicates +
            ' duplicated packages (' +
            formatBytes(duplicates.potentialSavings) +
            ' potential savings)';
        }
        showSuccess(message);
      })
      .catch(function (error) {
        showError('Analysis failed: ' + error.message);
      })
      .then(function () {
        setLoading('');
      });
  }

  function clean() {
    var targets = selectedPaths();
    if (targets.length === 0) return;
    var dryRun = $('dryRun').checked;
    if (
      !dryRun &&
      !window.confirm(
        'Delete ' +
          targets.length +
          ' node_modules director' +
          (targets.length === 1 ? 'y' : 'ies') +
          '?'
      )
    ) {
      return;
    }
    setLoading(dryRun ? 'Checking...' : 'Deleting...');
    postJson('/api/clean', { targets: targets, dryRun: dryRun, backup: $('backup').checked })
      .then(function (data) {
        var r = data.result;
        if (dryRun) {
          showSuccess(
            'Dry run: ' +
              r.wouldClean.length +
              ' director' +
              (r.wouldClean.length === 1 ? 'y' : 'ies') +
              ' would be deleted.'
          );
          return;
        }
        results = results.filter(function (item) {
          return r.cleaned.indexOf(item.path) === -1;
        });
        render();
        showSuccess(
          'Deleted ' +
            r.deletedCount +
            ' director' +
            (r.deletedCount === 1 ? 'y' : 'ies') +
            ', freed ' +
            formatBytes(r.totalSizeFreed) +
            '.'
        );
      })
      .catch(function (error) {
        showError('Clean failed: ' + error.message);
      })
      .then(function () {
        setLoading('');
      });
  }

  function setAll(checked) {
    var boxes = document.querySelectorAll('#resultsBody input[type="checkbox"]');
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = checked;
    $('selectAll').checked = checked;
    $('selectAllTable').checked = checked;
    updateCleanButton(false);
  }

  function connect() {
    var status = $('connectionStatus');
    var events = new EventSource('/api/events');
    events.addEventListener('connected', function () {
      status.lastChild.textContent = ' Connected';
    });
    events.addEventListener('error', function () {
      status.lastChild.textContent = ' Reconnecting...';
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('scanBtn').addEventListener('click', scan);
    $('analyzeBtn').addEventListener('click', analyze);
    $('cleanBtn').addEventListener('click', clean);
    $('selectAll').addEventListener('change', function (e) {
      setAll(e.target.checked);
    });
    $('selectAllTable').addEventListener('change', function (e) {
      setAll(e.target.checked);
    });
    $('scanPath').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') scan();
    });
    request('/api/health')
      .then(function (data) {
        $('appVersion').textContent =
          'NodeModulesCleaner v' + data.version + ' - Zero Dependencies';
      })
      .catch(function () {});
    connect();
  });
})();
