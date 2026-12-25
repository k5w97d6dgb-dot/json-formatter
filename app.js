/* JSON 포맷터·검증기 — 화면(DOM) 코드.
   calc.js(JsonCore)의 순수 스캐너·포맷터 로직을 불러 씁니다.
   서버 전송·외부 라이브러리·쿠키·브라우저 저장소 없음.

   안전 원칙: 입력에서 나온 키·값은 오직 textContent 로만 화면에 넣는다.
   HTML 마크업을 문자열로 직접 주입하는 DOM API 는 쓰지 않는다. */
(function () {
  'use strict';

  var C = window.JsonCore;
  var $ = function (id) { return document.getElementById(id); };

  var MAX_TREE_NODES = 6000;

  var state = {
    indent: '2',
    view: 'text',
    outputMode: 'format',
    input: '',
    lastScan: null,
    lastOutput: ''
  };
  var el = {};
  var toastTimer = null;
  var treeCounter = 0;
  var treeOmitted = 0;

  function make(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function fmtNum(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function spaces(n) {
    var s = '';
    for (var i = 0; i < n; i++) s += ' ';
    return s;
  }

  function showToast(msg, isErr) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.toggle('err', !!isErr);
    el.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.hidden = true; }, 3400);
  }

  /* ── 진단 결과 ───────────────────────────────────────────────────── */

  function clearChildren(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function setBadge(text, cls) {
    if (!el.statusBadge) return;
    el.statusBadge.textContent = text;
    el.statusBadge.className = 'status-badge ' + cls;
  }

  function addStat(text) {
    if (!el.statsList) return;
    el.statsList.appendChild(make('li', 'stat-chip', text));
  }

  function snippetOf(err) {
    var shown = String(err.excerpt != null ? err.excerpt : (err.lineText || '')).replace(/\t/g, ' ');
    var caret = Math.max(1, err.caret || 1);
    var gutter = String(err.line) + ' | ';
    return gutter + shown + '\n' + spaces(gutter.length + caret - 1) + '^';
  }

  function warningTypeLabel(type) {
    if (type === 'duplicate-key') return '중복 키';
    if (type === 'unsafe-integer') return '큰 정수';
    if (type === 'precision-float') return '긴 소수';
    return '경고';
  }

  function warningTypeClass(type) {
    if (type === 'duplicate-key') return 'w-dup';
    if (type === 'unsafe-integer') return 'w-int';
    return 'w-float';
  }

  function buildWarningItem(w) {
    var li = make('li', 'warning-item');
    li.appendChild(make('span', 'warning-type ' + warningTypeClass(w.type), warningTypeLabel(w.type)));

    var body = make('div', 'warning-body');
    body.appendChild(make('p', 'warning-text', w.message));
    var meta = make('p', 'warning-meta');
    meta.appendChild(document.createTextNode('경로 '));
    meta.appendChild(make('code', 'warning-path', w.path || '$'));
    meta.appendChild(document.createTextNode(' · 줄 ' + w.line + ', 열 ' + w.column));
    if (w.type === 'duplicate-key' && w.firstLine != null) {
      meta.appendChild(document.createTextNode(' · 첫 번째 줄 ' + w.firstLine + ', 열 ' + w.firstColumn));
    }
    if (w.type === 'unsafe-integer' && w.raw) {
      meta.appendChild(document.createTextNode(' · 원본 토큰 '));
      meta.appendChild(make('code', 'warning-raw', w.raw));
      if (w.suggestion) meta.appendChild(document.createTextNode(' · 문자열 예: ' + w.suggestion));
    }
    if (w.type === 'precision-float' && w.raw) {
      meta.appendChild(document.createTextNode(' · 원본 토큰 '));
      meta.appendChild(make('code', 'warning-raw', w.raw));
    }
    body.appendChild(meta);
    li.appendChild(body);
    return li;
  }

  function renderStats(res) {
    if (!el.statsList) return;
    clearChildren(el.statsList);
    var s = res.stats;
    if (!s) return;
    addStat('문자 ' + fmtNum(s.chars) + '자');
    addStat('UTF-8 ' + fmtNum(s.bytes) + ' B');
    addStat('줄 ' + fmtNum(s.lines) + '줄');
    if (res.ok) {
      addStat('키 ' + fmtNum(s.keys) + '개');
      addStat('깊이 ' + fmtNum(s.maxDepth));
      addStat('객체 ' + fmtNum(s.objects) + ' · 배열 ' + fmtNum(s.arrays));
      addStat('문자열 ' + fmtNum(s.strings) + ' · 숫자 ' + fmtNum(s.numbers) + ' · true/false ' + fmtNum(s.booleans) + ' · null ' + fmtNum(s.nulls));
    }
  }

  function renderDiagnostics(res) {
    var isEmpty = !res.ok && res.error && res.error.code === 'EMPTY_INPUT';
    renderStats(res);

    if (isEmpty) {
      setBadge('입력 대기', 'is-idle');
      if (el.errorBox) el.errorBox.hidden = true;
      if (el.warningsBox) el.warningsBox.hidden = true;
      if (el.diagHelp) el.diagHelp.textContent = 'JSON을 입력하면 문법 검사 결과와 통계가 여기에 표시됩니다.';
      return;
    }

    if (res.ok) {
      var wc = res.warnings.length;
      setBadge(wc > 0 ? '유효한 JSON · 경고 ' + wc + '건' : '유효한 JSON', wc > 0 ? 'is-warn' : 'is-ok');
      if (el.errorBox) el.errorBox.hidden = true;
      if (wc > 0) {
        if (el.warningsBox) el.warningsBox.hidden = false;
        if (el.warningsTitle) el.warningsTitle.textContent = '경고 ' + wc + '건 — 문법은 올바르지만 아래 항목을 확인하세요.';
        if (el.warningList) {
          clearChildren(el.warningList);
          for (var i = 0; i < res.warnings.length; i++) el.warningList.appendChild(buildWarningItem(res.warnings[i]));
        }
      } else if (el.warningsBox) {
        el.warningsBox.hidden = true;
      }
      if (el.diagHelp) {
        el.diagHelp.textContent = wc > 0
          ? '문법 오류는 없습니다. 경고는 JSON 문법을 막지 않지만 값이 의도와 달라질 수 있는 부분입니다.'
          : '문법 오류가 없고 경고도 없습니다. 정렬하거나 압축해 결과를 복사·저장할 수 있습니다.';
      }
      return;
    }

    /* 문법 오류 */
    var err = res.error;
    setBadge('문법 오류', 'is-err');
    if (el.errorBox) el.errorBox.hidden = false;
    if (el.errorTitle) el.errorTitle.textContent = '줄 ' + err.line + ', 열 ' + err.column + ' — ' + (err.label || '문법 오류');
    if (el.errorDetail) el.errorDetail.textContent = err.message;
    if (el.errorSnippet) el.errorSnippet.textContent = snippetOf(err);

    if (res.warnings.length > 0) {
      if (el.warningsBox) el.warningsBox.hidden = false;
      if (el.warningsTitle) el.warningsTitle.textContent = '오류가 나기 전까지 발견된 경고 ' + res.warnings.length + '건';
      if (el.warningList) {
        clearChildren(el.warningList);
        for (var j = 0; j < res.warnings.length; j++) el.warningList.appendChild(buildWarningItem(res.warnings[j]));
      }
    } else if (el.warningsBox) {
      el.warningsBox.hidden = true;
    }
    if (el.diagHelp) el.diagHelp.textContent = '오류 위치의 줄·열은 자체 스캐너가 계산한 값입니다. 위 코드 조각의 캐럿(^) 위치를 고치면 됩니다.';
  }

  /* ── 결과(정렬·압축) ─────────────────────────────────────────────── */

  function renderOutput(res) {
    var isEmpty = !res.ok && res.error && res.error.code === 'EMPTY_INPUT';
    if (!res.ok) {
      state.lastOutput = '';
      if (el.outputText) {
        el.outputText.textContent = isEmpty
          ? 'JSON을 입력하면 여기에 정리된 결과가 표시됩니다.'
          : '문법 오류를 고치면 여기에 정리된 JSON이 표시됩니다.';
        el.outputText.classList.add('is-empty');
      }
      if (el.resultMeta) {
        el.resultMeta.textContent = isEmpty ? '입력을 기다리는 중입니다.' : ('문법 오류 — 줄 ' + res.error.line + ', 열 ' + res.error.column);
      }
      if (el.copyBtn) el.copyBtn.disabled = true;
      if (el.downloadBtn) el.downloadBtn.disabled = true;
      if (state.view === 'tree') renderTree(res);
      return;
    }

    var out = state.outputMode === 'minify' ? C.minify(state.input) : C.format(state.input, state.indent);
    if (!out.ok) {
      state.lastOutput = '';
      if (el.copyBtn) el.copyBtn.disabled = true;
      if (el.downloadBtn) el.downloadBtn.disabled = true;
      return;
    }
    state.lastOutput = out.output;
    if (el.outputText) {
      el.outputText.textContent = out.output;
      el.outputText.classList.remove('is-empty');
    }
    if (el.resultMeta) {
      var outChars = C.codePointLength(out.output);
      if (state.outputMode === 'minify') {
        var inChars = res.stats.chars;
        var pct = inChars > 0 ? Math.round((1 - outChars / inChars) * 100) : 0;
        var pctText = pct >= 0 ? '-' + pct + '%' : '+' + Math.abs(pct) + '%';
        el.resultMeta.textContent = '압축(minify) · ' + fmtNum(outChars) + '자 (원본 ' + fmtNum(inChars) + '자 대비 ' + pctText + ')';
      } else {
        el.resultMeta.textContent = C.normalizeIndent(state.indent).label + ' · ' + fmtNum(outChars) + '자 · ' + fmtNum(out.output.split('\n').length) + '줄';
      }
    }
    if (el.copyBtn) el.copyBtn.disabled = false;
    if (el.downloadBtn) el.downloadBtn.disabled = false;
    if (state.view === 'tree') renderTree(res);
  }

  /* ── 트리 보기 (textContent만 사용) ──────────────────────────────── */

  function treeLeaf(node, keyText, isRoot) {
    var row = make('div', 'tree-leaf');
    row.appendChild(make('span', 'tree-key', keyText + (isRoot ? '' : ':')));
    if (node.type === 'string') {
      var full = JSON.stringify(node.value);
      var shown = full.length > 160 ? full.slice(0, 150) + '…' : full;
      var v = make('span', 'tree-value tree-string', shown);
      if (full.length > 160) v.title = full.slice(0, 600);
      row.appendChild(v);
    } else if (node.type === 'number') {
      row.appendChild(make('span', 'tree-value tree-number', node.raw));
      if (node.unsafeInt) row.appendChild(make('span', 'tree-flag tree-flag-warn', '큰 정수'));
      else if (node.precisionFloat) row.appendChild(make('span', 'tree-flag tree-flag-warn', '정밀도 주의'));
    } else if (node.type === 'boolean') {
      row.appendChild(make('span', 'tree-value tree-boolean', node.value ? 'true' : 'false'));
    } else {
      row.appendChild(make('span', 'tree-value tree-null', 'null'));
    }
    return row;
  }

  function treeBranch(node, keyText, depth, isRoot) {
    var details = make('details', 'tree-branch');
    if (isRoot || depth <= 1) details.open = true;
    var summary = make('summary', 'tree-summary');
    summary.appendChild(make('span', 'tree-key', keyText + (isRoot ? '' : ':')));
    var kind = node.type === 'object'
      ? '{ } 객체 · 키 ' + fmtNum(node.entries.length) + '개'
      : '[ ] 배열 · ' + fmtNum(node.items.length) + '개';
    summary.appendChild(make('span', 'tree-kind', kind));
    details.appendChild(summary);

    var children = make('div', 'tree-children');
    if (node.type === 'object') {
      for (var i = 0; i < node.entries.length; i++) {
        var item = treeItem(node.entries[i].value, JSON.stringify(node.entries[i].key), depth + 1);
        if (item) children.appendChild(item);
      }
    } else {
      for (var j = 0; j < node.items.length; j++) {
        var arrItem = treeItem(node.items[j], '[' + j + ']', depth + 1);
        if (arrItem) children.appendChild(arrItem);
      }
    }
    details.appendChild(children);
    return details;
  }

  function treeItem(node, keyText, depth) {
    if (treeCounter >= MAX_TREE_NODES) {
      treeOmitted++;
      return null;
    }
    treeCounter++;
    if (node.type === 'object' || node.type === 'array') return treeBranch(node, keyText, depth, false);
    return treeLeaf(node, keyText, false);
  }

  function renderTree(res) {
    if (!el.treeView) return;
    clearChildren(el.treeView);
    treeCounter = 0;
    treeOmitted = 0;
    if (!res || !res.ok) {
      if (el.treeNote) el.treeNote.textContent = '유효한 JSON을 입력하면 트리가 표시됩니다.';
      el.treeView.appendChild(make('p', 'tree-empty', '표시할 트리가 없습니다.'));
      return;
    }
    treeCounter = 1; /* 최상위 */
    var root = (res.tree.type === 'object' || res.tree.type === 'array')
      ? treeBranch(res.tree, '최상위', 0, true)
      : treeLeaf(res.tree, '최상위', true);
    el.treeView.appendChild(root);
    if (el.treeNote) {
      el.treeNote.textContent = treeOmitted > 0
        ? '노드가 많아 ' + fmtNum(treeCounter) + '개만 표시하고 항목 ' + fmtNum(treeOmitted) + '개는 생략했습니다.'
        : '노드 ' + fmtNum(treeCounter) + '개';
    }
  }

  function setView(view) {
    state.view = view;
    var isText = view === 'text';
    if (el.tabText) {
      el.tabText.classList.toggle('is-active', isText);
      el.tabText.setAttribute('aria-selected', isText ? 'true' : 'false');
    }
    if (el.tabTree) {
      el.tabTree.classList.toggle('is-active', !isText);
      el.tabTree.setAttribute('aria-selected', isText ? 'false' : 'true');
    }
    if (el.panelText) el.panelText.hidden = !isText;
    if (el.panelTree) el.panelTree.hidden = isText;
    if (!isText) renderTree(state.lastScan);
  }

  function setIndent(indent) {
    state.indent = indent;
    if (!el.indentGroup) return;
    var btns = el.indentGroup.querySelectorAll('button[data-indent]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-indent') === indent;
      btns[i].classList.toggle('is-active', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function render() {
    if (!C) return;
    var res = C.scan(state.input);
    state.lastScan = res;
    renderDiagnostics(res);
    renderOutput(res);
  }

  /* ── 복사·저장 ───────────────────────────────────────────────────── */

  function copyByFallback(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function doCopy() {
    if (!state.lastOutput) return;
    var text = state.lastOutput;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast(fmtNum(text.length) + '자를 복사했습니다.');
      }, function () {
        if (copyByFallback(text)) showToast(fmtNum(text.length) + '자를 복사했습니다.');
        else showToast('복사에 실패했습니다. 결과 창을 직접 선택해 복사해 주세요.', true);
      });
    } else if (copyByFallback(text)) {
      showToast(fmtNum(text.length) + '자를 복사했습니다.');
    } else {
      showToast('복사에 실패했습니다. 결과 창을 직접 선택해 복사해 주세요.', true);
    }
  }

  function downloadName() {
    if (state.outputMode === 'minify') return 'json-formatter-min.json';
    return 'json-formatter-' + state.indent + (state.indent === 'tab' ? '' : 'spaces') + '.json';
  }

  function doDownload() {
    if (!state.lastOutput) return;
    var blob = new Blob([state.lastOutput], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = downloadName();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast(downloadName() + ' 파일로 내려받았습니다.');
  }

  /* ── 버튼 동작 ───────────────────────────────────────────────────── */

  function loadSample(text, message) {
    state.input = text;
    state.outputMode = 'format';
    if (el.jsonInput) el.jsonInput.value = text;
    render();
    setView('text');
    showToast(message);
  }

  function clearInput() {
    state.input = '';
    state.outputMode = 'format';
    if (el.jsonInput) el.jsonInput.value = '';
    render();
    if (el.jsonInput) el.jsonInput.focus();
    showToast('입력을 지웠습니다.');
  }

  function onFormat() {
    state.outputMode = 'format';
    setView('text');
    render();
    var res = state.lastScan;
    if (res && res.ok) {
      showToast(C.normalizeIndent(state.indent).label + '로 정렬했습니다.');
    } else if (res && res.error && res.error.code !== 'EMPTY_INPUT') {
      showToast('문법 오류가 있어 정렬하지 못했습니다. 줄 ' + res.error.line + ', 열 ' + res.error.column + '을 확인하세요.', true);
    } else {
      showToast('JSON을 먼저 입력해 주세요.', true);
    }
  }

  function onMinify() {
    state.outputMode = 'minify';
    setView('text');
    render();
    var res = state.lastScan;
    if (res && res.ok) {
      showToast('공백을 모두 뺀 압축(minify) 결과를 만들었습니다.');
    } else if (res && res.error && res.error.code !== 'EMPTY_INPUT') {
      showToast('문법 오류가 있어 압축하지 못했습니다. 줄 ' + res.error.line + ', 열 ' + res.error.column + '을 확인하세요.', true);
    } else {
      showToast('JSON을 먼저 입력해 주세요.', true);
    }
  }

  function onValidate() {
    render();
    var res = state.lastScan;
    if (!res) return;
    if (!res.ok && res.error && res.error.code === 'EMPTY_INPUT') {
      showToast('JSON을 먼저 입력해 주세요.', true);
      return;
    }
    if (res.ok) {
      if (res.warnings.length > 0) showToast('유효한 JSON입니다. 경고 ' + res.warnings.length + '건을 확인하세요.');
      else showToast('유효한 JSON입니다. 문법 오류가 없습니다.');
    } else {
      showToast('문법 오류: 줄 ' + res.error.line + ', 열 ' + res.error.column + ' — ' + res.error.label, true);
    }
    if (el.diagnostics && el.diagnostics.scrollIntoView) {
      try { el.diagnostics.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* 무시 */ }
    }
  }

  /* ── 초기화 ──────────────────────────────────────────────────────── */

  function init() {
    el.jsonInput = $('jsonInput');
    el.sampleCleanBtn = $('sampleCleanBtn');
    el.sampleWarnBtn = $('sampleWarnBtn');
    el.clearBtn = $('clearBtn');
    el.indentGroup = $('indentGroup');
    el.formatBtn = $('formatBtn');
    el.minifyBtn = $('minifyBtn');
    el.validateBtn = $('validateBtn');
    el.diagnostics = $('diagnostics');
    el.statusBadge = $('statusBadge');
    el.statsList = $('statsList');
    el.errorBox = $('errorBox');
    el.errorTitle = $('errorTitle');
    el.errorDetail = $('errorDetail');
    el.errorSnippet = $('errorSnippet');
    el.warningsBox = $('warningsBox');
    el.warningsTitle = $('warningsTitle');
    el.warningList = $('warningList');
    el.diagHelp = $('diagHelp');
    el.outputSection = $('outputSection');
    el.resultMeta = $('resultMeta');
    el.tabText = $('tabText');
    el.tabTree = $('tabTree');
    el.panelText = $('panelText');
    el.panelTree = $('panelTree');
    el.outputText = $('outputText');
    el.expandAllBtn = $('expandAllBtn');
    el.collapseAllBtn = $('collapseAllBtn');
    el.treeNote = $('treeNote');
    el.treeView = $('treeView');
    el.copyBtn = $('copyBtn');
    el.downloadBtn = $('downloadBtn');
    el.themeToggle = $('themeToggle');
    el.toast = $('toast');
    el.year = $('year');

    if (el.jsonInput) {
      el.jsonInput.addEventListener('input', function () {
        state.input = el.jsonInput.value;
        render();
      });
    }
    if (el.sampleCleanBtn) {
      el.sampleCleanBtn.addEventListener('click', function () {
        loadSample(C.SAMPLES.clean, '예시 JSON을 불러와 2칸 들여쓰기로 정렬했습니다.');
      });
    }
    if (el.sampleWarnBtn) {
      el.sampleWarnBtn.addEventListener('click', function () {
        loadSample(C.SAMPLES.warnings, '중복 키·큰 정수·긴 소수가 든 경고 예시를 불러왔습니다. 진단 결과를 확인하세요.');
      });
    }
    if (el.clearBtn) el.clearBtn.addEventListener('click', clearInput);
    if (el.indentGroup) {
      var indentBtns = el.indentGroup.querySelectorAll('button[data-indent]');
      for (var i = 0; i < indentBtns.length; i++) {
        (function (btn) {
          btn.addEventListener('click', function () {
            setIndent(btn.getAttribute('data-indent'));
            if (state.outputMode === 'format') render();
            showToast(C.normalizeIndent(state.indent).label + '로 바꿨습니다.');
          });
        })(indentBtns[i]);
      }
    }
    if (el.formatBtn) el.formatBtn.addEventListener('click', onFormat);
    if (el.minifyBtn) el.minifyBtn.addEventListener('click', onMinify);
    if (el.validateBtn) el.validateBtn.addEventListener('click', onValidate);
    if (el.copyBtn) el.copyBtn.addEventListener('click', doCopy);
    if (el.downloadBtn) el.downloadBtn.addEventListener('click', doDownload);
    if (el.tabText) el.tabText.addEventListener('click', function () { setView('text'); });
    if (el.tabTree) el.tabTree.addEventListener('click', function () { setView('tree'); });
    if (el.expandAllBtn) {
      el.expandAllBtn.addEventListener('click', function () {
        if (!el.treeView) return;
        var nodes = el.treeView.querySelectorAll('details');
        for (var k = 0; k < nodes.length; k++) nodes[k].open = true;
      });
    }
    if (el.collapseAllBtn) {
      el.collapseAllBtn.addEventListener('click', function () {
        if (!el.treeView) return;
        var nodes = el.treeView.querySelectorAll('details');
        for (var k = 0; k < nodes.length; k++) nodes[k].open = false;
      });
    }
    if (el.themeToggle) {
      el.themeToggle.addEventListener('click', function () {
        var root = document.documentElement;
        var dark = root.getAttribute('data-theme') === 'dark';
        if (!root.getAttribute('data-theme')) {
          dark = typeof window !== 'undefined' && window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches;
        }
        root.setAttribute('data-theme', dark ? 'light' : 'dark');
        el.themeToggle.setAttribute('aria-label', (dark ? '라이트' : '다크') + ' 테마로 전환');
      });
    }

    if (el.year) el.year.textContent = String(new Date().getFullYear());

    /* 첫 화면: 깨끗한 예시 JSON을 불러와 바로 정렬해 둔다. */
    if (C) {
      state.input = C.SAMPLES.clean;
      if (el.jsonInput) el.jsonInput.value = state.input;
      setIndent('2');
      render();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
