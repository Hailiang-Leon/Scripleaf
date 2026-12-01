/* ============================================================
 * split.js — 分栏模式：左边源码，右边实时预览
 *
 * 数据流：左侧 textarea 是唯一真源（Editor.getSplitValue()），
 *   输入 → 合并短时间内的修改 → 编辑器和预览复用同一次解析
 *                             → 更新有变化的块与行号
 * 交互：
 *   - 滚动任一侧，另一侧按滚动比例跟随（可关掉）
 *   - 点右侧某一块 → 光标跳到左侧对应位置
 *   - 中缝可拖动改比例，比例与开关记忆在 localStorage
 * ============================================================ */
var _T = (typeof ScripleafI18n !== 'undefined') ? ScripleafI18n.t : function (s) { return s; };
var Split = (function () {
  'use strict';

  var VIEW, LEFT, TA, PREV, PREVIN, GUTTER, GUTTERIN, CODE, POS, WRAPBTN, SYNCBOX, DIVIDER;
  var on = false;
  var blocks = [];
  var previewModel = null;
  var renderKey = '';
  var renderTimer = null, posTick = null;
  var inputGeneration = null;
  var lockUntil = 0;
  var ratio = 0.5;
  var wrap = true;

  function $(id) { return document.getElementById(id); }
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function load(k, d) {
    try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; }
  }

  /* ------------------------------------------------ 渲染 */
  var DECORATED = '.blk.h1, .blk.h2, .blk.h3, .blk.h4, .blk.h5, .blk.h6, .fn-def, .fn-ref, [data-toc], ' +
    'code.language-mermaid, code.language-flow, code.language-flowchart';

  function sameBlock(a, b) {
    return a.type === b.type && a.raw === b.raw;
  }

  function updatePreview(parsed) {
    var next = parsed.model.blocks;
    var key = JSON.stringify([parsed.generation, parsed.settings, document.baseURI, parsed.model.defs]);
    var first = 0, oldEnd = blocks.length, newEnd = next.length;
    if (key === renderKey) {
      while (first < oldEnd && first < newEnd && sameBlock(blocks[first], next[first])) first++;
      while (oldEnd > first && newEnd > first && sameBlock(blocks[oldEnd - 1], next[newEnd - 1])) {
        oldEnd--;
        newEnd--;
      }
    }
    blocks = next;
    previewModel = parsed.model;
    if (!next.length) {
      if (key !== renderKey || oldEnd || !PREVIN.firstChild) {
        PREVIN.innerHTML = _T('<div class="split-empty">这里会实时显示排版结果 —— 在左侧开始写吧。</div>');
      }
      renderKey = key;
      return;
    }
    renderKey = key;
    if (first === oldEnd && first === newEnd) return;
    if (PREVIN.firstElementChild && PREVIN.firstElementChild.classList.contains('split-empty')) {
      PREVIN.replaceChildren();
    }

    // 先定位不变的后缀。偏移取自新模型，因此前方插字也能保留后缀 DOM。
    var anchor = PREVIN.children[oldEnd] || null;
    var decorate = false;
    for (var i = oldEnd - 1; i >= first; i--) {
      var removed = PREVIN.children[i];
      if (removed.matches(DECORATED) || removed.querySelector(DECORATED)) decorate = true;
      removed.remove();
    }
    var fragment = document.createDocumentFragment();
    for (var j = first; j < newEnd; j++) {
      var rendered = MD.renderBlock(next[j], true);
      var node = document.createElement('div');
      node.className = 'blk ' + rendered.cls;
      node.setAttribute('data-i', j);
      node.innerHTML = rendered.html;
      fragment.appendChild(node);
    }
    if (fragment.querySelector(DECORATED)) decorate = true;
    fragment.querySelectorAll('input.task').forEach(function (box) { box.disabled = true; });
    try {
      if (window.WikiPick && fragment.querySelector('.wiki-link')) WikiPick.decorateLinks(fragment);
    } catch (e) {}
    PREVIN.insertBefore(fragment, anchor);
    if (oldEnd !== newEnd) {
      for (var k = newEnd, kept = anchor; kept; k++, kept = kept.nextElementSibling) {
        kept.setAttribute('data-i', k);
      }
    }
    if (decorate) {
      try { if (window.Doc) Doc.decorate(PREVIN); } catch (e) {}
    }
  }

  function refresh(scrollKeep) {
    if (!on || !TA) return;
    updatePreview(Editor.splitPreviewModel());
    drawGutter();
    updatePos();
    if (scrollKeep) syncFromTextarea();
  }

  function drawGutter() {
    var n = (TA.value.match(/\n/g) || []).length + 1;
    if (GUTTERIN.getAttribute('data-n') === String(n)) return;
    var arr = new Array(n);
    for (var i = 0; i < n; i++) arr[i] = i + 1;
    GUTTERIN.textContent = arr.join('\n');
    GUTTERIN.setAttribute('data-n', String(n));
  }

  function lineColOf(text, pos) {
    var head = text.slice(0, pos);
    var line = (head.match(/\n/g) || []).length + 1;
    var col = pos - (head.lastIndexOf('\n') + 1) + 1;
    return { line: line, col: col };
  }

  function updatePos() {
    if (!on || !POS) return;
    var lc = lineColOf(TA.value, TA.selectionEnd);
    POS.textContent = _T('行 ') + lc.line + _T(' · 列 ') + lc.col;
  }

  /* ------------------------------------------------ 滚动同步 */
  function movingRatio(el) {
    var max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return 0;
    return el.scrollTop / max;
  }

  function applyRatio(el, r) {
    var max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return;
    el.scrollTop = Math.round(r * max);
  }

  function syncFromTextarea() {
    if (!SYNCBOX.checked) return;
    if (lockUntil > Date.now()) return;
    lockUntil = Date.now() + 70;
    applyRatio(PREV, movingRatio(TA));
    GUTTERIN.style.transform = 'translateY(' + (-TA.scrollTop) + 'px)';
  }

  function syncFromPreview() {
    if (lockUntil > Date.now()) return;
    lockUntil = Date.now() + 70;
    applyRatio(TA, movingRatio(PREV));
  }

  /* ------------------------------------------------ 预览点击 → 跳到源码 */
  function jumpToSource(i) {
    var b = blocks[i];
    if (!b) return;
    var pos = b.start || 0;
    TA.focus();
    TA.setSelectionRange(pos, pos);
    var r = Editor.caretRectInTextarea(TA, pos);
    if (r) {
      var box = TA.getBoundingClientRect();
      var offset = r.top - box.top + TA.scrollTop;
      TA.scrollTop = Math.max(0, offset - TA.clientHeight / 3);
    }
    updatePos();
    var el = PREVIN.querySelector('.blk[data-i="' + i + '"]');
    if (el) {
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }
  }

  function focusBlock(i) {
    if (!on) return false;
    lockUntil = Date.now() + 140;
    var el = PREVIN ? PREVIN.querySelector('.blk[data-i="' + i + '"]') : null;
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    jumpToSource(i);
    return true;
  }

  /* ------------------------------------------------ 进入 / 退出 */
  function enter() {
    if (on) return true;
    var text = Editor.getValue();        // 必须在切模式前取（取的是当前真实全文）
    Editor.setSplitMode(true);
    on = true;
    VIEW.hidden = false;
    document.body.classList.add('split-mode');
    setWrap(wrap, true);
    applyRatioToDom(ratio);
    TA.value = text;
    TA.scrollTop = 0;
    PREV.scrollTop = 0;
    refresh();
    setTimeout(function () {
      TA.focus();
      TA.setSelectionRange(0, 0);
      // 布局稳定后再同步一次（行高/宽度此时才准）
      syncFromTextarea();
    }, 0);
    store('scripleaf.split', '1');
    return true;
  }

  function exit() {
    if (!on) return false;
    if (renderTimer && inputGeneration === Editor.documentGeneration()) {
      Editor.setSplitSource(TA.value, Editor.isDirty());
    }
    on = false;
    clearTimeout(renderTimer);
    renderTimer = null;
    // 单栏编辑会就地修改这些块，再进分栏时重新对齐预览。
    renderKey = '';
    Editor.setSplitMode(false);
    VIEW.hidden = true;
    document.body.classList.remove('split-mode');
    store('scripleaf.split', '0');
    return false;
  }

  function toggle(force) {
    var want = force == null ? !on : !!force;
    return want ? enter() : exit();
  }

  /* ------------------------------------------------ 换行 / 行号 / 比例 */
  function setWrap(w, silent) {
    wrap = !!w;
    TA.setAttribute('wrap', wrap ? 'soft' : 'off');
    CODE.classList.toggle('wrap', wrap);
    WRAPBTN.classList.toggle('on', wrap);
    if (!silent) {
      store('scripleaf.splitWrap', wrap ? '1' : '0');
      if (wrap) {
        GUTTERIN.style.transform = 'translateY(0)';
      } else {
        GUTTERIN.style.transform = 'translateY(' + (-TA.scrollTop) + 'px)';
      }
    }
  }

  function applyRatioToDom(r) {
    ratio = Math.min(0.78, Math.max(0.22, r));
    LEFT.style.flex = '0 0 ' + (ratio * 100).toFixed(2) + '%';
  }

  function initDivider() {
    var dragging = false;
    DIVIDER.addEventListener('mousedown', function (e) {
      e.preventDefault();
      dragging = true;
      DIVIDER.classList.add('dragging');
      document.body.classList.add('split-resizing');
    });
    document.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      var box = VIEW.getBoundingClientRect();
      applyRatioToDom((e.clientX - box.left) / box.width);
    });
    document.addEventListener('mouseup', function () {
      if (!dragging) return;
      dragging = false;
      DIVIDER.classList.remove('dragging');
      document.body.classList.remove('split-resizing');
      store('scripleaf.splitRatio', String(ratio));
      syncFromTextarea();
    });
  }

  /* ------------------------------------------------ 初始化 */
  function init() {
    VIEW = $('split-view');
    LEFT = $('split-left');
    TA = $('split-src');
    PREV = $('split-prev');
    PREVIN = $('split-prev-inner');
    GUTTER = $('split-gutter');
    GUTTERIN = $('split-gutter-inner');
    CODE = $('split-code');
    POS = $('split-pos');
    WRAPBTN = $('split-wrap');
    SYNCBOX = $('split-sync');
    DIVIDER = $('split-divider');
    if (!VIEW) return;

    Editor.attachSplit(TA);
    ratio = parseFloat(load('scripleaf.splitRatio', '0.5'));
    if (!isFinite(ratio) || ratio <= 0 || ratio >= 1) ratio = 0.5;
    wrap = load('scripleaf.splitWrap', '1') !== '0';

    var schedule = function () {
      var generation = Editor.documentGeneration();
      if (!Editor.isDirty()) Editor.markDirty();
      if (renderTimer && inputGeneration === generation) return;
      clearTimeout(renderTimer);
      inputGeneration = generation;
      renderTimer = setTimeout(function () {
        renderTimer = null;
        if (!on || generation !== Editor.documentGeneration()) return;
        Editor.setSplitSource(TA.value, Editor.isDirty());
        refresh();
      }, TA.value.length >= 100000 ? 40 : 24);
    };

    TA.addEventListener('input', schedule);
    TA.addEventListener('scroll', function () {
      GUTTERIN.style.transform = 'translateY(' + (-TA.scrollTop) + 'px)';
      syncFromTextarea();
    });
    PREV.addEventListener('scroll', syncFromPreview);

    ['keyup', 'click', 'select', 'focus'].forEach(function (ev) {
      TA.addEventListener(ev, function () {
        if (posTick) return;
        posTick = requestAnimationFrame(function () { posTick = null; updatePos(); });
      });
    });

    PREVIN.addEventListener('click', function (e) {
      var t = e.target;
      var sel = window.getSelection();
      if (e.detail !== 0 && sel && !sel.isCollapsed && t.closest && t.closest('a, .fn-ref')) {
        e.preventDefault();
        return;
      }
      // 脚注角标 → 滚到定义
      var fref = t.closest ? t.closest('.fn-ref') : null;
      if (fref) {
        e.preventDefault();
        var fdef = PREVIN.querySelector('[id="fn-def-' + (fref.getAttribute('data-fn') || '').replace(/["\\]/g, '\\$&') + '"]');
        if (fdef) Doc.scrollTo(PREV, fdef, { center: true });
        return;
      }
      var wl = t.closest ? t.closest('.wiki-link') : null;
      if (wl) {
        e.preventDefault();
        if (window.ScripleafCmd && ScripleafCmd.openWiki) ScripleafCmd.openWiki(wl.getAttribute('data-wiki') || '');
        return;
      }
      var a = t.closest ? t.closest('a') : (t.tagName === 'A' ? t : null);
      if (a && !a.classList.contains('wiki-link')) {
        var href = a.getAttribute('href') || '';
        if (href.charAt(0) === '#') {
          // 目录 / 内部锚点：在预览容器内部滚动，别让 WebView 去导航
          e.preventDefault();
          var target = Doc.findAnchor(PREVIN, href.slice(1));
          if (target) Doc.scrollTo(PREV, target, { center: true });
          return;
        }
        if (/\.(md|markdown|mdown|txt)(#.*)?$/i.test(href) && !/^[a-z]+:/i.test(href) &&
            window.ScripleafCmd && ScripleafCmd.openRelLink) {
          e.preventDefault();
          ScripleafCmd.openRelLink(href);
          return;
        }
        if (window.Bridge && window.Bridge.openUrl) {
          e.preventDefault();
          window.Bridge.openUrl(href, true);
          return;
        }
      }
      // 拖选预览里的文字时不要抢光标：click 会把焦点交给左侧 textarea，
      // 从而收掉 DOM 选区，导致「选中 → 翻译」永远弹不出来
      if (sel && !sel.isCollapsed && String(sel).trim() &&
          sel.anchorNode && PREVIN.contains(sel.anchorNode)) return;
      var el = t.closest ? t.closest('.blk[data-i]') : null;
      if (!el || !PREVIN.contains(el)) return;
      jumpToSource(+el.getAttribute('data-i'));
    });

    WRAPBTN.addEventListener('click', function () {
      setWrap(!wrap);
      refresh();
    });
    SYNCBOX.addEventListener('change', function () {
      store('scripleaf.splitSync', SYNCBOX.checked ? '1' : '0');
      if (SYNCBOX.checked) syncFromTextarea();
    });
    SYNCBOX.checked = load('scripleaf.splitSync', '1') !== '0';

    // 分栏里也支持 ⌘B / ⌘I / ⌘K / ⌘1-6 这类行内格式：作用在 textarea 选区上
    TA.addEventListener('keydown', onKeyDown);

    initDivider();
    window.addEventListener('resize', function () { if (on) syncFromTextarea(); });
  }

  /* ------------------------------------------------ 快捷键 */
  function wrapSelection(before, after, placeholder) {
    var v = TA.value, s = TA.selectionStart, e = TA.selectionEnd;
    var sel = v.slice(s, e) || placeholder;
    TA.value = v.slice(0, s) + before + sel + after + v.slice(e);
    TA.setSelectionRange(s + before.length, s + before.length + sel.length);
    TA.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function onKeyDown(e) {
    var meta = (typeof Platform !== 'undefined' ? Platform.isCmd(e) : !!(e.metaKey || e.ctrlKey));
    var v = TA.value, s = TA.selectionStart, en = TA.selectionEnd;
    if (!meta) {
      // Tab 在列表里缩进
      if (e.key === 'Tab') {
        var ls = v.lastIndexOf('\n', s - 1) + 1;
        var le = v.indexOf('\n', s) < 0 ? v.length : v.indexOf('\n', s);
        var line = v.slice(ls, le);
        if (/^[ \t]*([-*+]|\d{1,9}[.)])\s/.test(line)) {
          e.preventDefault();
          if (e.shiftKey) {
            var strip = line.match(/^ {1,2}/);
            var n = strip ? strip[0].length : 0;
            TA.value = v.slice(0, ls) + v.slice(ls + n);
            TA.setSelectionRange(Math.max(ls, s - n), Math.max(ls, s - n));
          } else {
            TA.value = v.slice(0, ls) + '  ' + v.slice(ls);
            TA.setSelectionRange(s + 2, s + 2);
          }
          TA.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        // 列表续行（源码态里由编辑器自己处理，这里只处理列表自动续号）
        var ls2 = v.lastIndexOf('\n', s - 1) + 1;
        var le2 = v.indexOf('\n', s) < 0 ? v.length : v.indexOf('\n', s);
        var line2 = v.slice(ls2, le2);
        var lm = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/.exec(line2);
        if (lm && s === le2) {
          var body = line2.slice(lm[0].length);
          if (!body.trim()) {
            e.preventDefault();
            TA.value = v.slice(0, ls2) + v.slice(le2);
            TA.setSelectionRange(ls2, ls2);
            TA.dispatchEvent(new Event('input', { bubbles: true }));
            return;
          }
          e.preventDefault();
          var marker = lm[2];
          if (/\d/.test(marker)) marker = (parseInt(marker, 10) + 1) + marker.slice(-1);
          var ins = '\n' + lm[1] + marker + lm[3];
          TA.value = v.slice(0, s) + ins + v.slice(en);
          TA.setSelectionRange(s + ins.length, s + ins.length);
          TA.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      return;
    }

    // ⌘ 组合键（加粗、标题、链接…）交给 commands.js 的 Typora 键位表，事件冒泡到 document 处理
  }

  return {
    init: init,
    toggle: toggle,
    enter: enter,
    exit: exit,
    isOn: function () { return on; },
    refresh: refresh,
    refreshLinks: function () { if (on && window.WikiPick) WikiPick.decorateLinks(PREVIN); },
    previewModel: function () { return previewModel; },
    focusBlock: focusBlock,
    // 供 ui.js 在刷新状态时同步按钮
    syncButton: function (btn) { if (btn) btn.classList.toggle('on', on); }
  };
})();
