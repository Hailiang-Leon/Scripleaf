/* ============================================================
 * editor.js — 块级 WYSIWYG 编辑引擎
 *
 * 模型：{ blocks: [{raw}], gaps: [String] }  gaps.length = blocks.length + 1
 *   raw  = 块自身的 Markdown 源码
 *   gaps = 块与块之间（含首尾）的原始间隔串，保证序列化无损
 *
 * 渲染：每个块套 <div class="blk {type}" data-i="n">。
 *   当光标进入某块时，该块内容替换为 <textarea class="src">，
 *   文字外框继承该块样式（标题仍是标题的视觉大小），失焦后回渲染态。
 *   行内文本片段带 data-s（块内相对偏移），用于「点击渲染内容 → 精确定位光标」。
 * ============================================================ */
var _T = (typeof ScripleafI18n !== 'undefined') ? ScripleafI18n.t : function (s) { return s; };
var Editor = (function () {
  'use strict';

  var ED = null;          // #editor
  var SCROLL = null;      // #editor-scroll
  var SRCAREA = null, SRCHL = null;     // 源码模式 textarea
  var SPLITAREA = null;   // 分栏模式的源码 textarea（由 split.js 注入）
  var hooks = {};
  var documentGeneration = 0;

  var st = {
    model: { blocks: [{ raw: '' }], gaps: ['', ''] },
    path: null,
    name: _T('未命名.md'),
    dirty: false,
    editing: -1,
    theme: 'github',
    focus: false,
    typewriter: false,
    sourceMode: false,
    splitMode: false,
    readonly: false,
    undo: [],
    redo: [],
    lastTyping: 0,
    savedAt: 0,
    spellcheck: false,
    autoPair: true,
    // 自动配对再细分三类（偏好「编辑器 → 输入」）；autoPair 是总闸
    pairs: { bracket: true, quote: true, md: true },
    smart: false,
    // 智能标点再分两类（偏好「编辑器 → 输入」）；smart 是总闸
    smartQuotes: true,
    smartDashes: true,
    // 从 Finder 拖入 .md / .txt：false = 插入链接（⌥ 打开），true = 打开（⌥ 插入链接）
    dropOpen: false,
    codeLineNo: false,
    livePreview: true
  };

  /* ------------------------------------------------ 工具 */
  function blockEl(i) {
    return ED.querySelector('.blk[data-i="' + i + '"]');
  }
  function srcArea() {
    // 行内实时预览态下这块是 contenteditable 的 div（也带 .src），
    // 两者共用同一套 .value / .selectionStart 的接口，见 liveSurface()
    return ED.querySelector('textarea.src, .src');
  }
  function getValue() {
    if (st.splitMode && SPLITAREA) return SPLITAREA.value;
    if (st.sourceMode && SRCAREA) return SRCAREA.value;
    if (phantomValid()) {     // 点空白补出来、还没写字的末尾空行：读正文（保存 / 存档 / 自动保存）时当它不存在
      return MD.serialize(Object.assign({}, st.model, {
        blocks: st.model.blocks.slice(0, phantom),
        gaps: st.model.gaps.slice(0, phantom).concat(st.model.gaps.slice(phantom + 1))
      }));
    }
    return MD.serialize(st.model);
  }

  function starts() {
    var pos = (st.model.gaps[0] || '').length, arr = [];
    for (var i = 0; i < st.model.blocks.length; i++) {
      arr.push(pos);
      pos += st.model.blocks[i].raw.length + (st.model.gaps[i + 1] || '').length;
    }
    return arr;
  }

  function locate(abs) {
    var s = starts();
    for (var i = s.length - 1; i >= 0; i--) {
      if (abs >= s[i]) return { i: i, off: Math.min(abs - s[i], st.model.blocks[i].raw.length) };
    }
    return { i: 0, off: 0 };
  }

  function fit(ta) {
    if (!ta || ta.__live) return;      // live 态是普通流布局，自己撑高
    ta.style.height = 'auto';
    ta.style.height = Math.max(ta.scrollHeight, 22) + 'px';
  }

  function guessCls(raw) {
    var first = String(raw).split('\n')[0];
    var hm = /^ {0,3}(#{1,6})\s/.exec(first);
    if (hm) return 'h' + hm[1].length;
    if (/^ {0,3}(`{3,}|~{3,})/.test(first)) return 'code';
    if (/^ {0,3}>/.test(first)) return 'quote';
    if (/^ {0,3}([-*+]|\d{1,9}[.)])\s/.test(first)) return 'list';
    if (/^ {0,3}\$\$/.test(first)) return 'mathblock';
    if (/^ {0,3}(-{3,}|\*{3,}|_{3,})[ \t]*$/.test(first)) return 'hr';
    if (/^ {0,3}[|<]/.test(first)) return '';
    if (!String(raw).trim()) return 'para blank';
    return 'para';
  }

  function retag(el, raw) {
    if (!el) return;
    var cls = guessCls(raw);
    el.className = 'blk' + (cls ? ' ' + cls : '') +
      (el.classList.contains('editing') ? ' editing' : '') +
      (el.classList.contains('live') ? ' live src' : '') +
      (el.classList.contains('near') ? ' near' : '');
  }

  /* ------------------------------------------------ 渲染 */
  function withEditableBlock(model) {
    if (model.blocks.length) return model;
    // 解析器把纯空白存进间隔。把它放进可编辑的块，保留空格和换行。
    return Object.assign({}, model, { blocks: [{ raw: MD.serialize(model) }], gaps: ['', ''] });
  }

  function blockHTML(i) {
    var raw = st.model.blocks[i].raw;
    var p = MD.parse(raw, st.model.defs);
    if (!p.blocks.length) return '<div class="blk para blank" data-i="' + i + '"><br></div>';
    if (p.blocks.length === 1) {
      var r = MD.renderBlock(p.blocks[0]);
      return '<div class="blk ' + r.cls + '" data-i="' + i + '">' + r.html + '</div>';
    }
    var inner = p.blocks.map(function (b) {
      var rr = MD.renderBlock(b);
      return '<div class="blk ' + rr.cls + '">' + rr.html + '</div>';
    }).join('');
    return '<div class="blk multi" data-i="' + i + '">' + inner + '</div>';
  }

  /* 空白文档的淡色引导（CSS 用 .empty-doc）：渲染时、以及每次改动后都要重新判断，
   * 否则在块里打字时它不会消失 */
  function syncEmptyDoc() {
    ED.classList.toggle('empty-doc', st.model.blocks.length === 1 && st.model.blocks[0].raw === '');
  }

  function render() {
    hideImgResize();
    st.model = withEditableBlock(st.model);
    var out = '';
    for (var i = 0; i < st.model.blocks.length; i++) out += blockHTML(i);
    ED.innerHTML = out;
    syncEmptyDoc();
    lastNear = '';          // 节点全换了，nav 缓存失效
    decorate();
    // 拼写波浪线：只在开关打开时干事，关着时 Spell.paint 直接返回 0
    try { if (window.Spell) Spell.paint(ED); } catch (e) {}
  }

  function decorate() {
    // 文档级装饰：标题锚点 / [TOC] / 脚注编号
    try { if (window.Doc) Doc.decorate(ED); } catch (e) {}
    // wiki 坏链标记（文件树为空时自动跳过）
    try { if (window.WikiPick) WikiPick.decorateLinks(ED); } catch (e) {}
    // 代码块：语言选择 + 复制
    Array.prototype.forEach.call(ED.querySelectorAll('.blk.code'), function (blk) {
      var hasIdx = blk.hasAttribute('data-i');
      var i = hasIdx ? +blk.getAttribute('data-i') : -1;
      var sel = blk.querySelector('.code-lang-sel');
      if (sel) {
        sel.disabled = !!st.readonly || !hasIdx;
        sel.addEventListener('mousedown', function (e) { e.stopPropagation(); });
        sel.addEventListener('click', function (e) { e.stopPropagation(); });
        if (hasIdx) sel.addEventListener('change', function () { setCodeLang(i, sel.value); });
      }
      var cp = blk.querySelector('.code-copy');
      if (cp) {
        cp.addEventListener('mousedown', function (e) { e.stopPropagation(); });
        cp.addEventListener('click', function (e) {
          e.stopPropagation();
          var code = blk.querySelector('pre code');
          var txt = code ? code.textContent : '';
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt);
          } else {
            var ta = document.createElement('textarea');
            ta.value = txt; document.body.appendChild(ta); ta.select();
            try { document.execCommand('copy'); } catch (err) {}
            document.body.removeChild(ta);
          }
          cp.textContent = _T('已复制');
          setTimeout(function () { cp.textContent = _T('复制'); }, 1200);
        });
      }
    });

    // 任务清单勾选
    Array.prototype.forEach.call(ED.querySelectorAll('input.task'), function (box) {
      box.disabled = false;
      box.addEventListener('mousedown', function (e) { e.stopPropagation(); });
      box.addEventListener('click', function (e) { if (st.readonly) e.preventDefault(); });
      box.addEventListener('change', function (e) {
        e.stopPropagation();
        toggleTask(box);
      });
    });
  }

  // 改代码块语言：只动第一行围栏，其余原文不变
  function setCodeLang(i, lang) {
    if (st.readonly) return;
    if (st.editing >= 0) exitEdit();
    var b = st.model.blocks[i];
    if (!b || b.type !== 'code') return;
    var lines = b.raw.split('\n');
    var m = /^(\s*(?:`{3,}|~{3,}))(.*)$/.exec(lines[0] || '');
    if (!m) return;
    snapshot();
    lines[0] = m[1] + (lang && lang !== 'text' ? lang : '');
    b.raw = lines.join('\n');
    b.lang = lang === 'text' ? '' : lang;
    render();
    bumpDirty();
  }

  function toggleTask(box) {
    if (st.readonly) { box.checked = !box.checked; return; }
    var el = box.closest('.blk[data-i]');
    if (!el) return;
    var i = +el.getAttribute('data-i');
    var idx = Array.prototype.indexOf.call(el.querySelectorAll('input.task'), box);
    if (idx < 0) return;
    var isQuote = el.classList.contains('quote');
    var checked = box.checked;
    if (st.editing >= 0) exitEdit();
    var raw = st.model.blocks[i] ? st.model.blocks[i].raw : '';
    var parts = raw.split('\n');
    var line = -1, seen = -1, fence = null;
    var stripQuote = function (s) { return isQuote ? s.replace(/^(?: {0,3}>[ \t]?)+/, '') : s; };
    for (var k = 0; k < parts.length; k++) {
      var ln = stripQuote(parts[k]);
      if (fence) {
        if (new RegExp('^ {0,3}' + fence.ch + '{' + fence.len + ',}[ \\t]*$').test(ln)) fence = null;
        continue;
      }
      var fm = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(ln);
      if (fm && !(fm[1].charAt(0) === '`' && fm[2].indexOf('`') >= 0)) {
        fence = { ch: fm[1].charAt(0), len: fm[1].length };
        continue;
      }
      var tm = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\](.*)$/.exec(ln);
      if (tm && (/^[ \t]/.test(tm[1]) || (k + 1 < parts.length && /\S/.test(stripQuote(parts[k + 1]))))) {
        seen++;
        if (seen === idx) { line = k; break; }
      }
    }
    if (line < 0) return;
    snapshot();
    var markerRe = isQuote
      ? /^((?: {0,3}>[ \t]?)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[[ xX]\]/
      : /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[[ xX]\]/;
    parts[line] = parts[line].replace(markerRe, function (all, pre) {
      return pre + (checked ? '[x]' : '[ ]');
    });
    st.model.blocks[i].raw = parts.join('\n');
    render();
    bumpDirty();
  }

  /* ------------------------------------------------ 编辑态 */
  function flushCellInput() {
    var cellIp = ED && ED.querySelector('.tbl-cell-input');
    if (cellIp) cellIp.blur();
  }

  function enterEdit(i, offset) {
    if (st.sourceMode || st.readonly) return;
    hideImgResize();
    var el = blockEl(i);
    if (!el) return;
    flushCellInput();
    if (st.editing === i) {
      var ex = srcArea();
      if (ex) {
        var o = offset == null ? ex.value.length : Math.max(0, Math.min(offset, ex.value.length));
        ex.focus();
        ex.setSelectionRange(o, o);
        if (st.typewriter) centerCaret();
        refreshFocus();
      }
      return;
    }
    if (st.editing >= 0) exitEdit();
    st.lastTyping = 0;

    var raw = st.model.blocks[i].raw;
    st.editing = i;

    // 行内标记能藏的块走 live（渲染态直接可编辑），其余仍是源码 textarea
    if (liveOK(i, el)) { enterLive(i, el, offset); return; }

    var numberedCode = el.classList.contains('has-lines') && el.classList.contains('code')
      ? el.querySelector('.code-body pre') : null;
    var codeInset = numberedCode ? numberedCode.offsetLeft + parseFloat(getComputedStyle(numberedCode).paddingLeft) : null;
    el.className = 'blk ' + (guessCls(raw) || '') + ' editing';
    if (codeInset != null) el.style.setProperty('--code-edit-inset', codeInset + 'px');
    el.innerHTML = '';
    // 光标行高亮条垫在 textarea 底下（textarea 背景透明，能透出来）
    if (window.Caret) el.appendChild(Caret.makeLine());
    var ta = document.createElement('textarea');
    ta.className = 'src';
    ta.value = raw;
    ta.spellcheck = !!st.spellcheck;
    ta.rows = 1;
    ta.setAttribute('wrap', 'soft');
    el.appendChild(ta);
    fit(ta);
    ta.focus();
    var off = offset == null ? raw.length : Math.max(0, Math.min(offset, raw.length));
    ta.setSelectionRange(off, off);

    ta.addEventListener('input', onInput);
    ta.addEventListener('keydown', onKeyDown);
    ta.addEventListener('keyup', onCaretMove);
    ta.addEventListener('click', onCaretMove);
    ta.addEventListener('select', onCaretMove);
    if (st.typewriter) centerCaret();
    refreshFocus();

    // 空块占位提示
    var ph = document.getElementById('block-hint');
    if (ph) ph.style.display = 'none';
  }

  function exitEdit() {
    flushCellInput();
    var i = st.editing;
    if (i < 0) return;
    var el = blockEl(i);
    if (el && el.__composing) el.blur();
    st.editing = -1;
    el = blockEl(i);
    refreshFocus();
    if (!el) return;
    // 点空白处自动补出来的末尾空行：没写东西就走开时撤掉，不给文件白添换行
    var ph = phantom;
    phantom = -1;
    if (ph === i && i > 0 && i === st.model.blocks.length - 1 && st.model.blocks[i].raw === '') {
      st.model.blocks.splice(i, 1);
      st.model.gaps.splice(i, 1);
      el.parentNode.removeChild(el);
      return;
    }
    var tmp = document.createElement('div');
    tmp.innerHTML = blockHTML(i);
    var node = tmp.firstChild;
    if (node) {
      el.parentNode.replaceChild(node, el);
      // 只重画这一块：整篇重画在长文档里会白扫一遍所有文本节点
      try { if (window.Spell) Spell.paint(node); } catch (e) {}
    }
  }

  /* ------------------------------------------------ 行内实时预览（live）
   *
   * 做法：把「渲染好的这个块」直接变成 contenteditable，标记不在 DOM 里；
   * 光标进到某一段标记区间时，再把开闭标记作为文本插回那一段的首尾。
   *
   * 为什么不是「textarea 里把标记删掉」：textarea 是纯文本控件，删掉 ** 之后
   * 那两个字也不会变成粗体 —— 只是少了两颗星，信息更少，不如不删。要真的
   * 看见粗体，输入面就得是渲染态，这是唯一的路。
   *
   * 原文始终是唯一真源：DOM 里改了什么，按「文本前后差异」翻译回 raw，
   * 再按 raw 决定要不要重画。接口对齐 textarea（.value / .selectionStart /
   * .setSelectionRange），所以上面那一整套按键、自动配对、撤销逻辑不用动。
   */

  var LIVE_BAD = 'pre, img, .math-inline, .fn-ref, .wiki-link, .raw-html, .emoji,' +
                 ' input, .mermaid-slot, .toc-item';

  function escHTML(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function liveOK(i, el) {
    if (!st.livePreview || !el || !window.Live) return false;
    var raw = st.model.blocks[i] ? st.model.blocks[i].raw : '';
    if (!Live.canLive(raw)) return false;
    if (el.querySelector(LIVE_BAD)) return false;
    return true;
  }

  /* 前缀要不要露出来：只有标题的前缀会藏，且光标落在行首（正文最前面）时才露。
   * 光标在正文里时藏起来 —— 这时看到的就是渲染态，`## ` 不占视觉位置；
   * 一按左键 / 点行首就现形，删掉它标题就变回正文（保持同一手感）。 */
  function wantPrefix(raw, caret) {
    if (dragPending || (drag && !drag.active)) return false;
    if (!window.Live) return false;
    if (Live.prefixKind(raw) !== 'heading') return false;
    var pre = Live.prefix(raw);
    return pre > 0 && caret != null && caret <= pre;
  }

  /* 块内渲染：标题的 `## ` 一律不进 DOM（要露的时候由 syncReveal 以标记节点的
   * 形式插回去），列表 `- ` / 引用 `> ` 的前缀带缩进语义，照原样作为正文渲染。
   * 前缀那截也套 data-s，文本节点的原文偏移才算得对。 */
  function paintLive(el, raw, active) {
    var pre = window.Live ? Live.prefix(raw) : 0;
    var hid = window.Live && Live.prefixKind(raw) === 'heading' ? pre : 0;
    var head = raw.slice(hid, pre);
    var body = raw.slice(pre);
    var out = '';
    if (head) out += '<span data-s="' + hid + '">' + escHTML(head) + '</span>';
    var rendered = MD.editInline(body, pre, active);
    if (body) out += rendered.html;
    else if (!head) out += '<br>';
    el.innerHTML = out;
    el.__atoms = rendered.atoms;
    el.__activeAtom = active;
    el.__mkSig = '';
    appendCaretLine(el);
  }

  /* DOM 里的文本节点 → {node, disp（显示偏移）, len, rs（原文偏移）, mk}
   * rs 由 data-s 锚点算：文本片段本身带 data-s，插进去的标记文本挂在
   * 标记元素上、按「该元素内第几个字符」自然落在正确的原文位置。
   *
   * disp 只累加非标记节点 —— 标记是「临时露出来的」，它不占显示坐标，
   * 否则同一段文字在有标记/没标记两种状态下会算出两套偏移。 */
  function textMap(el) {
    var out = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null), n;
    var disp = 0, last = 0;
    while ((n = w.nextNode())) {
      var len = n.nodeValue.length;
      if (!len) continue;
      var p = n.parentNode;
      var mk = !!(p && p.getAttribute && p.getAttribute('data-mk'));
      var rs = spanOffsetIn(el, n, 0);
      if (rs == null || rs < 0) rs = last;      // 没有 data-s 的野节点：接在上一个后面
      if (rs < last) rs = last;
      out.push({ node: n, disp: disp, len: len, rs: rs, mk: mk });
      if (!mk) disp += len;
      last = rs + len;
    }
    return out;
  }

  /* 显示偏移 → 原文偏移。
   * 边界上是有歧义的：「一段」和「粗体」之间那一点，对应原文的 2（** 之前）
   * 还是 4（** 之后）？看调用方要干什么：
   *   bias='start' 插入点 / 选区起点 → 算到后一个片段的开头（字打在这里）
   *   bias='end'   选区终点 → 算到前一个片段的末尾（删到这儿为止） */
  function rawAtDisplay(el, disp, rawLen, bias, map) {
    map = map || textMap(el);
    if (!map.length) return disp <= 0 ? 0 : rawLen;
    for (var i = 0; i < map.length; i++) {
      var m = map[i];
      if (m.mk) continue;
      if (disp < m.disp + m.len) return Math.min(m.rs + Math.max(0, disp - m.disp), rawLen);
      if (disp === m.disp + m.len) {
        if (bias === 'end') return Math.min(m.rs + m.len, rawLen);
        var nx = null;
        for (var j = i + 1; j < map.length; j++) if (!map[j].mk) { nx = map[j]; break; }
        return Math.min(nx ? nx.rs : m.rs + m.len, rawLen);
      }
    }
    return rawLen;
  }

  function domOfRaw(el, off, rawLen) {
    var map = textMap(el);
    if (!map.length) return { node: el, off: 0 };
    // 正好落在露出来的标记里：把光标留在标记里，否则删不掉那两颗星
    for (var k = 0; k < map.length; k++) {
      var mk = map[k];
      if (mk.mk && off > mk.rs && off < mk.rs + mk.len) return { node: mk.node, off: off - mk.rs };
    }
    var best = null;
    for (var i = 0; i < map.length; i++) if (!map[i].mk && map[i].rs <= off) best = map[i];
    if (!best) {
      for (var j = 0; j < map.length; j++) if (!map[j].mk) { best = map[j]; break; }
    }
    if (!best) best = map[0];
    var inner = off - best.rs;
    return { node: best.node, off: Math.max(0, Math.min(inner, best.len)) };
  }

  /* DOM 里的文本节点 → {node, disp（显示偏移）, len, rs（原文偏移）, mk} */
  function liveContentEnd(el) {
    var n = el.childNodes.length;
    if (n > 0 && el.lastChild && el.lastChild.classList && el.lastChild.classList.contains('caret-line')) n--;
    return n;
  }

  /* DOM 位置（节点 + 偏移）→ 原文偏移 */
  function rawAtPoint(el, node, off, rawLen) {
    if (node === el && (off === 0 || off >= liveContentEnd(el))) return off === 0 ? 0 : rawLen;
    if (node.nodeType === 3) {
      var map = textMap(el);
      for (var i = 0; i < map.length; i++) {
        if (map[i].node === node) return Math.min(map[i].rs + off, rawLen);
      }
      // 文本节点换了但不在表里（正在组字时常见）：按位置就近取
    }
    var host = node.nodeType === 1 ? node : node.parentNode;
    if (!host || !el.contains(host)) return rawLen;
    var boundary = host.childNodes[off];
    var map2 = textMap(el);
    if (boundary) {
      var next = map2.find(function (m) { return boundary.contains(m.node); });
      if (next) return next.rs;
    }
    var prev = host.childNodes[off - 1];
    if (prev) {
      var last = map2.slice().reverse().find(function (m) { return prev.contains(m.node); });
      if (last) return Math.min(last.rs + last.len, rawLen);
    }
    return rawLen;
  }

  function liveCaret(el) {
    var i = +el.getAttribute('data-i');
    var raw = st.model.blocks[i] ? st.model.blocks[i].raw : '';
    var a0 = el.__caret == null ? raw.length : el.__caret;
    var b0 = el.__caretEnd == null ? a0 : el.__caretEnd;
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return { start: a0, end: b0 };
    var r = sel.getRangeAt(0);
    // 焦点跑到查找框/别的块上时选区会收起来 —— 记住上一次的区间，
    // 选区在失焦后仍然算数（textarea 就是这个行为，别让上层逻辑察觉差异）
    if (!el.contains(r.startContainer) && r.startContainer !== el) return { start: a0, end: b0 };
    var placed = el.__placed;
    if (placed && placed.startContainer === r.startContainer && placed.endContainer === r.endContainer &&
        placed.startOffset === r.startOffset && placed.endOffset === r.endOffset) return { start: a0, end: b0 };
    var a = rawAtPoint(el, r.startContainer, r.startOffset, raw.length);
    var b = rawAtPoint(el, r.endContainer, r.endOffset, raw.length);
    if (a > b) { var t = a; a = b; b = t; }
    el.__caret = a;
    el.__caretEnd = b;
    return { start: a, end: b };
  }

  function setLiveCaret(el, s, e) {
    var i = +el.getAttribute('data-i');
    var raw = st.model.blocks[i] ? st.model.blocks[i].raw : '';
    var a = Math.max(0, Math.min(s == null ? raw.length : s, raw.length));
    var b = Math.max(a, Math.min(e == null ? a : e, raw.length));
    var pa = domOfRaw(el, a, raw.length);
    var pb = b === a ? pa : domOfRaw(el, b, raw.length);
    var sel = window.getSelection();
    if (!sel) return;
    try {
      var r = document.createRange();
      if (a === 0 && b === raw.length && a !== b && el.querySelector('[data-mk]')) {
        r.setStart(el, 0);
        r.setEnd(el, liveContentEnd(el));
      } else {
        r.setStart(pa.node, pa.node.nodeType === 3 ? Math.min(pa.off, pa.node.nodeValue.length) : 0);
        r.setEnd(pb.node, pb.node.nodeType === 3 ? Math.min(pb.off, pb.node.nodeValue.length) : 0);
      }
      sel.removeAllRanges();
      sel.addRange(r);
      el.__placed = { startContainer: r.startContainer, startOffset: r.startOffset,
        endContainer: r.endContainer, endOffset: r.endOffset };
    } catch (err) { /* 节点刚被换掉之类，下一次同步会纠正 */ }
    el.__caret = a;
    el.__caretEnd = b;
  }

  /* 把标记插回/拆下，让 DOM 与「光标在哪」一致 */
  function spliceMarkers(el, raw, tok) {
    var host = null;
    var list = el.querySelectorAll(tok.tag + '[data-s="' + tok.start + '"]');
    for (var i = 0; i < list.length; i++) {
      if (el.contains(list[i])) { host = list[i]; break; }
    }
    if (!host) return false;
    var open = raw.slice(tok.start, tok.innerStart);
    var close = raw.slice(tok.innerEnd, tok.end);
    function mk(t) {
      var s = document.createElement('span');
      s.setAttribute('data-mk', '1');
      s.setAttribute('contenteditable', 'false');
      s.className = 'live-mk';
      s.textContent = t;
      return s;
    }
    if (open) host.insertBefore(mk(open), host.firstChild);
    if (close) host.appendChild(mk(close));
    return true;
  }

  function clearMarkers(el) {
    var old = el.querySelectorAll('[data-mk]');
    for (var i = old.length - 1; i >= 0; i--) {
      if (old[i].parentNode) old[i].parentNode.removeChild(old[i]);
    }
  }

  /* 把标题前缀（`## `）作为一段标记插到块首。和行内标记同一套：data-mk=1，
   * 不占显示坐标（textMap 里 disp 只累加非标记节点），原文偏移由排在它后面
   * 的正文 data-s 顶着 —— 它自己没锚点，落在表里就是 [0, pre) 这段。 */
  function splicePrefix(el, raw) {
    var pre = Live.prefix(raw);
    if (pre <= 0 || !el.firstChild) return false;
    var s = document.createElement('span');
    s.setAttribute('data-mk', '1');
    s.setAttribute('contenteditable', 'false');
    s.className = 'live-mk live-mk-pre';
    s.textContent = raw.slice(0, pre);
    el.insertBefore(s, el.firstChild);
    return true;
  }

  /* 光标紧贴一段露出来的标记时，浏览器会整块吃掉那个 contenteditable=false
   * 的 span，而原文一个字没变 —— 界面和原文就脱节了。这种边界上的退格 /
   * 前删改成直接在原文上删，并且一次删掉整串连续的标记：退格一次去掉一对
   * `**`、或整个 `## `，不用逐字符按三下。 */
  function mkDelete(el, s, en, dir) {
    if (s !== en) return null;
    var i = +el.getAttribute('data-i');
    var raw = st.model.blocks[i] ? st.model.blocks[i].raw : '';
    // 标题前缀藏着的时候 DOM 里根本没有那段 span，但光标同样退不进原文，
    // 所以按「前缀长度」补一条同样的规则
    var pre = Live.prefix(raw);
    if (wantPrefix(raw, s) && dir === 'back' && s > 0) {
      return { raw: raw.slice(pre), caret: 0 };
    }
    var map = textMap(el), a = s, b = s, hit = false;
    for (var k = 0; k < map.length; k++) {
      var m = map[k];
      if (!m.mk) continue;
      var lo = m.rs, hi = m.rs + m.len;
      if (dir === 'back' && s > lo && s <= hi) { a = Math.min(a, lo); hit = true; }
      if (dir === 'fwd' && s >= lo && s < hi) { b = Math.max(b, hi); hit = true; }
    }
    if (!hit) return null;
    var next = raw.slice(0, a) + raw.slice(b);
    return { raw: next, caret: a };
  }

  function syncReveal(el, i) {
    if (!el || !el.__live || el.__composing || !window.Live) return;
    var raw = st.model.blocks[i] ? st.model.blocks[i].raw : '';
    var c = liveCaret(el);
    var atom = el.__atoms.find(function (t) { return c.start > t.start && c.end < t.end; });
    var active = atom ? atom.start : null;
    var repainted = active !== el.__activeAtom;
    if (repainted) paintLive(el, raw, active);
    var toks = (dragPending || (drag && !drag.active)) ? [] : Live.reveal(raw, c.start).filter(function (t) {
      return !el.__atoms.some(function (a) { return t.start >= a.start && t.end <= a.end; });
    });
    var pre = wantPrefix(raw, c.start);
    var sig = pre ? 'P' : '';
    for (var k = 0; k < toks.length; k++) sig += toks[k].start + ':' + toks[k].end + ',';
    if (!repainted && sig === el.__mkSig) return;
    clearMarkers(el);
    if (pre) splicePrefix(el, raw);
    for (var j = 0; j < toks.length; j++) spliceMarkers(el, raw, toks[j]);
    el.__mkSig = sig;
    setLiveCaret(el, c.start, c.end);
    el.__lastText = null;              // 显示串变了，下一次差分重新取基准
    el.__lastText = collapsedText(el);
    el.__map = textMap(el);            // 标记进出的只是节点，偏移表跟着换
  }

  /* DOM 里除标记之外的正文（用来判断「结构要不要重画」） */
  function collapsedText(el) {
    var out = '', w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null), n;
    while ((n = w.nextNode())) {
      var p = n.parentNode;
      if (p && p.getAttribute && p.getAttribute('data-mk')) continue;
      out += n.nodeValue;
    }
    return out;
  }

  /* 给 Caret.measure 用的两个量（惰性函数，谁调都是新鲜值）：
   * 折叠后的显示文本 + 光标在显示层的偏移。有它们，打字机居中与专注模式
   * 的高亮条就能沿用同一套镜像量法，不用为 live 再写一套几何。 */
  function liveCollapsed(el) { return collapsedText(el); }
  function liveDisplayPos(el) {
    var i = +el.getAttribute('data-i');
    var b = st.model.blocks[i];
    var raw = b ? b.raw : '';
    return rawAtDisplay(el, liveCaret(el).start, raw.length, 'start');
  }

  function appendCaretLine(el) {
    if (!window.Caret) return null;
    var old = el.querySelector('.caret-line');
    if (old) old.parentNode.removeChild(old);
    var line = Caret.makeLine();
    line.setAttribute('contenteditable', 'false');
    el.appendChild(line);
    return line;
  }

  /* 按 raw 重画这个块（标记只在对的位置出现），光标按原文偏移还原 */
  function resyncLive(el, i, caret) {
    if (!el || !el.__live) return;
    var raw = st.model.blocks[i] ? st.model.blocks[i].raw : '';
    var c = caret == null ? liveCaret(el).start : caret;
    paintLive(el, raw, null);
    setLiveCaret(el, c);
    syncReveal(el, i);
    el.__lastText = collapsedText(el);
    el.__map = textMap(el);
        fit(el);
  }

  /* 编辑中形状变了（插进换行、`[`、`$` 之类）就不再适合 live：
   * 当场换回源码 textarea，别让渲染态去硬扛多行原文/原子。 */
  function demoteLive(el, i, caret) {
    if (!el || !el.__live) return false;
    var c = caret == null ? liveCaret(el).start : caret;
    var tmp = document.createElement('div');
    tmp.innerHTML = blockHTML(i);
    var node = tmp.firstChild;
    if (!node || !el.parentNode) return false;
    el.parentNode.replaceChild(node, el);
    st.editing = -1;
    enterEdit(i, c);
    return true;
  }

  /* DOM 里改了什么 → 翻成原文层的编辑。
   *
   * 两个必须点：
   *  1. 差异要用**上一次同步时**的映射表算。编辑已经把 DOM 的文本改掉了，
   *     而 data-s 还是上一版渲染写下的绝对偏移，拿改后的 DOM 重算映射，
   *     位置会整体错一段（删中间的词，结果删掉末尾的词）。
   *  2. 落完立刻重画：重画会把所有 data-s 重写成与 raw 一致的新值。 */
  function liveTranslate(el, i, recordUndo) {
    var raw = st.model.blocks[i] ? st.model.blocks[i].raw : '';
    var now = collapsedText(el);
    var prev = el.__lastText;
    var map = el.__map || textMap(el);
    el.__lastText = now;
    if (prev == null || !window.Live) return;
    var range = el.__inputRange;
    el.__inputRange = null;
    var d = Live.diff(prev, now);
    if (!d) return;
    var s = rawAtDisplay(el, d.a, raw.length, 'start', map);
    var e2 = d.removed ? rawAtDisplay(el, d.a + d.removed, raw.length, 'end', map) : s;
    var inserted = d.ins;
    if (range) {
      var before = prev.slice(0, range.displayStart), after = prev.slice(range.displayEnd);
      if (now.length >= before.length + after.length && now.startsWith(before) && now.endsWith(after)) {
        s = range.start;
        e2 = range.end;
        inserted = now.slice(before.length, now.length - after.length);
      }
    }
    var r = Live.applyEdit(raw, s, e2, inserted, el.__atoms);
    if (r.raw === raw) { el.__lastText = now; return; }
    if (recordUndo || (range && range.start !== range.end)) snapshot(range && range.start);
    st.model.blocks[i].raw = r.raw;
    retag(el, r.raw);
    bumpDirty();
    if (window.Live && !Live.canLive(r.raw)) { demoteLive(el, i, r.caret); return; }
    resyncLive(el, i, r.caret);
  }

  function captureLiveInput(el, target) {
    var raw = el.value;
    var selection = window.getSelection();
    var range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
    var matchesSelection = target && range && target.startContainer === range.startContainer &&
      target.endContainer === range.endContainer && target.startOffset === range.startOffset && target.endOffset === range.endOffset;
    var c = target && !matchesSelection && el.contains(target.startContainer) && el.contains(target.endContainer)
      ? { start: rawAtPoint(el, target.startContainer, target.startOffset, raw.length),
          end: rawAtPoint(el, target.endContainer, target.endOffset, raw.length) }
      : liveCaret(el);
    var map = el.__map;
    function displayed(offset) {
      return map.reduce(function (count, m) {
        return count + (m.mk ? 0 : Math.max(0, Math.min(offset - m.rs, m.len)));
      }, 0);
    }
    var displayStart = displayed(c.start), displayEnd = displayed(c.end);
    if (c.start !== c.end) el.__atoms.forEach(function (t) {
      if (t.start === el.__activeAtom) return;
      if (c.start <= t.innerStart && c.end >= t.innerEnd) {
        c.start = Math.min(t.start, c.start);
        c.end = Math.max(t.end, c.end);
      }
    });
    el.__inputRange = { start: c.start, end: c.end, displayStart: displayStart, displayEnd: displayEnd };
  }

  /* 元素上装一套与 textarea 同名的接口，上面的逻辑就完全不用分叉 */
  var selBound = false;
  function liveSurface(el, i) {
    el.__live = true;
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('spellcheck', st.spellcheck ? 'true' : 'false');
    el.classList.add('live', 'src');

    function rawNow() {
      var b = st.model.blocks[+el.getAttribute('data-i')];
      return b ? b.raw : '';
    }

    Object.defineProperty(el, 'value', {
      configurable: true,
      get: rawNow,
      set: function (v) {
        var idx = +el.getAttribute('data-i');
        if (!st.model.blocks[idx]) return;
        var nv = String(v == null ? '' : v);
        if (nv === st.model.blocks[idx].raw) return;
        // 与 textarea 的赋值语义对齐：赋值前的状态先进撤销栈
        if (Date.now() - (st.lastSnap || 0) > 5) snapshot();
        st.model.blocks[idx].raw = nv;
        el.__programmatic = true;
        el.__setting = true;
        if (window.Live && !Live.canLive(nv)) {
          el.__setting = false;
          demoteLive(el, idx, null);
          return;
        }
        resyncLive(el, idx, null);
        el.__setting = false;
        retag(el, nv);
      }
    });
    Object.defineProperty(el, 'selectionStart', {
      configurable: true,
      get: function () { return liveCaret(el).start; },
      set: function (v) { setLiveCaret(el, v); }
    });
    Object.defineProperty(el, 'selectionEnd', {
      configurable: true,
      get: function () { return liveCaret(el).end; },
      set: function (v) { setLiveCaret(el, liveCaret(el).start, v); }
    });
    el.setSelectionRange = function (s, e) { setLiveCaret(el, s, e); };
    el.__liveCollapsed = function () { return collapsedText(el); };
    el.__liveDisplayPos = function () { return liveDisplayPos(el); };
    el.focus = function () { HTMLElement.prototype.focus.call(el); };

    el.addEventListener('input', onInput);
    el.addEventListener('beforeinput', function (event) {
      if (el.__composing || event.isComposing) return;
      var target = event.getTargetRanges && event.getTargetRanges()[0];
      captureLiveInput(el, target);
    });
    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('keyup', onCaretMove);
    el.addEventListener('click', onCaretMove);
    el.addEventListener('select', onCaretMove);
    el.addEventListener('compositionstart', function () {
      captureLiveInput(el);
      el.__composing = true;
    });
    el.addEventListener('compositionend', function () {
      el.__composing = false;
      var idx = +el.getAttribute('data-i');
      if (st.editing === idx && blockEl(idx) === el) {
        liveTranslate(el, idx, true);
        st.lastTyping = 0;
      }
    });
    if (!selBound) {
      selBound = true;
      document.addEventListener('selectionchange', onLiveSelChange);
    }
    return el;
  }

  function onLiveSelChange() {
    if (drag || st.editing < 0) return;
    var el = blockEl(st.editing);
    if (!el || !el.__live || el.__composing) return;
    syncReveal(el, st.editing);
    if (st.focus || st.typewriter) refreshFocus();
  }

  function enterLive(i, el, offset) {
    var raw = st.model.blocks[i].raw;
    el.className = 'blk ' + (guessCls(raw) || '') + ' editing live src';
    if (!el.__live) liveSurface(el, i);
    paintLive(el, raw, null);
    el.__lastText = collapsedText(el);
    el.focus();
    setLiveCaret(el, offset == null ? raw.length : offset);
    syncReveal(el, i);
    el.__map = textMap(el);
    el.__lastText = collapsedText(el);
        if (st.typewriter) centerCaret();
    refreshFocus();
    var ph = document.getElementById('block-hint');
    if (ph) ph.style.display = 'none';
  }

  /* 光标移动后：打字机重新居中，专注模式刷新近邻与高亮条。
   * 两个开关都关着时直接返回，别在每次按键上做无用的量测。 */
  var caretMoveFrame = 0;
  function onCaretMove() {
    if (st.editing < 0) return;
    if (!st.focus && !st.typewriter) return;
    if (st.typewriter && !caretMoveFrame) {
      // WebKit may reveal the new selection after the key event. Measure the
      // new scroll position in the next frame, before centering the caret.
      caretMoveFrame = requestAnimationFrame(function () {
        caretMoveFrame = 0;
        if (st.typewriter && st.editing >= 0) centerCaret();
      });
    }
    refreshFocus();
  }

  function centerBlock(el) {
    var r = el.getBoundingClientRect(), sr = SCROLL.getBoundingClientRect();
    var target = SCROLL.scrollTop + (r.top - sr.top) - (sr.height / 2 - r.height / 2);
    SCROLL.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  }

  /* 打字机：按「光标行」居中，不是按整块。
   * 多行块里整块居中会让光标一路往下漂（块首在中间，块尾跑到屏幕底下），
   * 所以位置算到光标那一行；软换行交给 Caret.measure 的镜像去量。 */
  function caretLineLayer() {
    var el = st.editing >= 0 ? blockEl(st.editing) : null;
    return el ? el.querySelector('.caret-line') : null;
  }

  function centerCaret() {
    var ta = srcArea();
    if (!ta) return;
    if (window.Caret) Caret.center(ta, SCROLL);
    else centerBlock(blockEl(st.editing));
  }

  /* live 态的真实光标矩形：选区的屏幕矩形（选区浮标、表情浮层要用屏幕坐标） */
  function liveRect(el) {
    var sel = window.getSelection();
    if (sel && sel.rangeCount) {
      var rr = sel.getRangeAt(0);
      if (el.contains(rr.startContainer) || rr.startContainer === el) {
        var rect = rr.getBoundingClientRect();
        if (rect && (rect.height || rect.width)) return rect;
      }
    }
    return el.getBoundingClientRect();
  }

  /* 专注模式的近邻块标记 + 光标行高亮条，两件都在「光标动了」时刷一次 */
  var lastNear = '';
  function refreshFocus() {
    if (!ED) return;
    // 两个开关都关时不做量测；顺手把缓存清掉，等下次打开重新算一遍
    if (!st.focus && !st.typewriter) { lastNear = ''; return; }
    var total = st.model.blocks.length;
    var near = window.Caret ? Caret.nearOf(st.editing, total) : [];
    var key = near.join(',');
    if (key !== lastNear) {
      lastNear = key;
      var list = ED.querySelectorAll('.blk[data-i]');
      for (var i = 0; i < list.length; i++) {
        list[i].classList.toggle('near', near.indexOf(+list[i].getAttribute('data-i')) >= 0);
      }
    }
    var layer = caretLineLayer();
    var ta = srcArea();
    if (layer && ta && window.Caret) Caret.markLine(layer, ta);
  }

  /* ------------------------------------------------ 撤销栈 */
  function snapshot(caret) {
    var ta = srcArea();
    var abs = 0;
    if (st.editing >= 0) {
      var s = starts();
      abs = (s[st.editing] || 0) + (caret == null ? (ta ? ta.selectionStart : 0) : caret);
    }
    st.undo.push(historyEntry(abs, st.editing < 0));
    if (st.undo.length > 300) st.undo.shift();
    st.redo.length = 0;
    st.lastSnap = Date.now();
  }

  function historyEntry(abs, noEdit) {
    return { src: getValue(), abs: abs, tail: hasEmptyTail(), noEdit: !!noEdit };
  }

  function hasEmptyTail() {
    return !st.sourceMode && !st.splitMode && st.model.blocks.length > 1 &&
      st.model.blocks[st.model.blocks.length - 1].raw === '';
  }

  function addEmptyTail() {
    st.model.blocks.push({ raw: '' });
    st.model.gaps.push('');
  }

  function restore(snap) {
    st.lastTyping = 0;
    // 分栏 / 源码模式下真源是 textarea，撤销要写回它，否则界面不跟着变
    if (st.splitMode && SPLITAREA) {
      SPLITAREA.value = snap.src;
      setSplitSource(snap.src);
      if (window.Split) Split.refresh();
      var ps = Math.max(0, Math.min(snap.abs || 0, snap.src.length));
      SPLITAREA.setSelectionRange(ps, ps);
      return;
    }
    if (st.sourceMode && SRCAREA) {
      SRCAREA.value = snap.src;
      st.model = MD.parse(snap.src);
      st.model = withEditableBlock(st.model);
      st.dirty = true;
      var px = Math.max(0, Math.min(snap.abs || 0, snap.src.length));
      SRCAREA.setSelectionRange(px, px);
      hooks.onChange && hooks.onChange(st);
      scheduleAutosave();
      return;
    }
    st.model = MD.parse(snap.src);
    if (st.model.blocks.length && snap.tail) addEmptyTail();
    st.editing = -1;
    render();
    if (!snap.noEdit) {
      var loc = locate(snap.abs);
      enterEdit(loc.i, loc.off);
    }
    hooks.onChange && hooks.onChange(st);
  }

  function undo() {
    if (st.readonly || !st.undo.length) return;
    var ta = srcArea();
    var abs = 0;
    if (st.editing >= 0) abs = (starts()[st.editing] || 0) + (ta ? ta.selectionStart : 0);
    st.redo.push(historyEntry(abs, st.editing < 0));
    restore(st.undo.pop());
  }

  function redo() {
    if (st.readonly || !st.redo.length) return;
    var ta = srcArea();
    var abs = 0;
    if (st.editing >= 0) abs = (starts()[st.editing] || 0) + (ta ? ta.selectionStart : 0);
    st.undo.push(historyEntry(abs, st.editing < 0));
    restore(st.redo.pop());
  }

  /* ------------------------------------------------ 输入处理 */
  function bumpDirty() {
    st.dirty = true;
    phantom = -1;          // 写了东西，补出来的空行就是真的了
    syncEmptyDoc();
    hooks.onChange && hooks.onChange(st);
    scheduleAutosave();
  }

  var autosaveTimer = null;
  var AUTOSAVE_MS = 700;      // 偏好「通用 → 保存延迟」
  function cancelAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
  function scheduleAutosave() {
    cancelAutosave();
    autosaveTimer = setTimeout(function () {
      autosaveTimer = null;
      if (hooks.onAutosave) hooks.onAutosave(st, getValue());
    }, AUTOSAVE_MS);
  }

  /* ------------------------------------------------ 自动配对 / 智能标点
   * 只在块内 textarea 生效；代码片段（`…` / ``` 围栏）里一律不转换。
   */
  var PAIRS = {
    '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`', '$': '$',
    '*': '*', '_': '_', '~': '~', '=': '='
  };
  var SYMMETRIC = /["'`$*_~=]/;
  var PAIR_KIND = { '(': 'bracket', '[': 'bracket', '{': 'bracket', '"': 'quote', "'": 'quote' };

  function inCodeSpan(v, pos) {
    var lineStart = v.lastIndexOf('\n', pos - 1) + 1;
    var lineEnd = v.indexOf('\n', pos); if (lineEnd < 0) lineEnd = v.length;
    var before = v.slice(lineStart, pos);
    if (/^\s*(```|~~~)/.test(v.slice(lineStart))) return true;      // 围栏块
    return (before.match(/`/g) || []).length % 2 === 1;             // 行内代码
  }

  // 输入右括号时，如果光标后面正好是自动补上的那个右括号就越过去，而不是再插一个
  // （只在这一行还有没配上的左括号时越过，避免吞掉真想多打的括号）
  var CLOSERS = { ')': '(', ']': '[', '}': '{' };

  function tryPair(e, ta, i, v, s, en) {
    var key = e.key;
    if (CLOSERS[key]) {
      if (st.pairs && st.pairs.bracket === false) return false;
      if (s !== en || v[s] !== key || inCodeSpan(v, s)) return false;
      var before = v.slice(v.lastIndexOf('\n', s - 1) + 1, s);
      if (before.split(CLOSERS[key]).length > before.split(key).length) {
        e.preventDefault();
        ta.setSelectionRange(s + 1, s + 1);
        return true;
      }
      return false;
    }
    if (!PAIRS[key]) return false;
    if (st.pairs && st.pairs[PAIR_KIND[key] || 'md'] === false) return false;
    if (inCodeSpan(v, s)) return false;

    if (s !== en) {                       // 有选区：两侧包起来
      e.preventDefault();
      var sel = v.slice(s, en);
      var wrapped = key + sel + PAIRS[key];
      setValueAndCaret(ta, i, v.slice(0, s) + wrapped + v.slice(en), s + wrapped.length);
      return true;
    }
    var next = v[s] || '', prev = s > 0 ? v[s - 1] : '';
    // 再打一次同一个符号 → 跳过闭合字符
    if (SYMMETRIC.test(key) && next === key) {
      e.preventDefault();
      ta.setSelectionRange(s + 1, s + 1);
      return true;
    }
    // 星号/下划线/波浪线只在词边界补齐，避免把 a_b 拆成 a__b__
    if (SYMMETRIC.test(key)) {
      var atStart = !prev || /[\s([{*_~`$>"'—–]/.test(prev);
      var atEnd = !next || /[\s)\]}>.,;:!?，。；：！？、]/.test(next);
      if (!(atStart && atEnd)) return false;
    }
    e.preventDefault();
    var ins = key + PAIRS[key];
    setValueAndCaret(ta, i, v.slice(0, s) + ins + v.slice(en), s + 1);
    return true;
  }

  function trySmart(e, ta, i, v, s, en) {
    var key = e.key;
    if (s !== en) return false;
    if (inCodeSpan(v, s)) return false;
    var prev = s > 0 ? v[s - 1] : '';
    var openCtx = !prev || /[\s([{“‘"'—–\-*>]/.test(prev);

    if (key === '"' && st.smartQuotes !== false) {
      e.preventDefault();
      var q = openCtx ? '“”' : '”';
      setValueAndCaret(ta, i, v.slice(0, s) + q + v.slice(en), s + (openCtx ? 1 : 1));
      return true;
    }
    if (key === "'" && st.smartQuotes !== false) {
      // 词内撇号（don't）不配对，直接给右单引号
      e.preventDefault();
      var q2 = openCtx ? '‘’' : '’';
      setValueAndCaret(ta, i, v.slice(0, s) + q2 + v.slice(en), s + 1);
      return true;
    }
    if (st.smartDashes !== false && key === '-' && prev === '-') {
      e.preventDefault();
      var p2 = s > 1 ? v[s - 2] : '';
      if (p2 === '-') {          // 第三个 - → 破折号
        setValueAndCaret(ta, i, v.slice(0, s - 2) + '—' + v.slice(en), s - 1);
      } else {                   // 第二个 - → en dash
        setValueAndCaret(ta, i, v.slice(0, s - 1) + '–' + v.slice(en), s);
      }
      return true;
    }
    if (st.smartDashes !== false && key === '.' && prev === '.' && s > 1 && v[s - 2] === '.') {
      e.preventDefault();
      setValueAndCaret(ta, i, v.slice(0, s - 2) + '…' + v.slice(en), s - 1);
      return true;
    }
    return false;
  }

  function onInput(e) {
    var ta = this, i = st.editing;
    if (i < 0) return;
    var now = Date.now();
    if (ta.__live) {
      if (ta.__composing || (e && e.isComposing)) return;
      // contenteditable：DOM 变了，按差异翻回原文；组字过程中先不动。
      // 程序化赋值（.value = …）已经在 setter 里快照过，这里别再补一刀，
      // 否则一次改动压两条一样的撤销记录。
      var programmatic = ta.__programmatic;
      var recordUndo = !programmatic && now - st.lastTyping > 800;
      ta.__programmatic = false;
      st.lastTyping = now;
      if (!ta.__setting) liveTranslate(ta, i, recordUndo);
      if (programmatic) bumpDirty();
      if (st.typewriter) centerCaret();
      if (st.focus || st.typewriter) refreshFocus();
      return;
    }
    if (now - st.lastTyping > 800) snapshot();
    st.lastTyping = now;
    st.model.blocks[i].raw = ta.value;
    fit(ta);
    retag(blockEl(i), ta.value);
    if (st.typewriter) centerCaret();
    if (st.focus || st.typewriter) refreshFocus();
    bumpDirty();
  }

  function setValueAndCaret(ta, i, nv, s, e) {
    snapshot();
    ta.value = nv;
    st.model.blocks[i].raw = nv;
    ta.setSelectionRange(s, e == null ? s : e);
    fit(ta);
    retag(blockEl(i), nv);
    bumpDirty();
  }

  function mergeWithPrev(i) {
    if (i <= 0) return false;
    var prev = st.model.blocks[i - 1];
    var caret = prev.raw.length;
    prev.raw = prev.raw + st.model.blocks[i].raw;
    st.editing = -1;
    st.model.blocks.splice(i, 1);
    st.model.gaps.splice(i, 1);
    render();
    enterEdit(i - 1, caret);
    bumpDirty();
    return true;
  }

  function mergeWithNext(i) {
    if (i >= st.model.blocks.length - 1) return false;
    st.model.blocks[i].raw = st.model.blocks[i].raw + st.model.blocks[i + 1].raw;
    st.model.blocks.splice(i + 1, 1);
    st.model.gaps.splice(i + 1, 1);
    st.editing = -1;
    render();
    enterEdit(i, st.model.blocks[i].raw.length);
    bumpDirty();
    return true;
  }

  function splitBlock(i, head, tail) {
    snapshot();
    st.model.blocks[i].raw = head;
    st.model.blocks.splice(i + 1, 0, { raw: tail });
    st.model.gaps.splice(i + 1, 0, '\n\n');
    st.editing = -1;
    render();
    enterEdit(i + 1, 0);
    bumpDirty();
  }

  function moveTo(i, off) {
    if (i < 0 || i >= st.model.blocks.length) return;
    enterEdit(i, off);
  }

  /* ------------------------------------------------ 选区 / 插入 / 替换 */
  // 用镜像 div 把 textarea 里的字符位置换算成屏幕坐标（选区的屏幕位置）
  // 关键：必须逐点测出光标/选区端点的真实 x，只拿 textarea 的框会横跨整栏。
  var MIRROR_PROPS = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight',
    'letterSpacing', 'wordSpacing', 'textIndent', 'textTransform', 'textRendering',
    'wordBreak', 'overflowWrap', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom',
    'paddingLeft'];

  function openMirror(ta) {
    var box = ta.getBoundingClientRect();
    var cs = window.getComputedStyle(ta);
    var mirror = document.createElement('div');
    for (var i = 0; i < MIRROR_PROPS.length; i++) {
      var p = MIRROR_PROPS[i];
      mirror.style[p] = cs[p];
    }
    mirror.style.position = 'fixed';
    mirror.style.left = box.left + 'px';
    mirror.style.top = box.top + 'px';
    mirror.style.margin = '0';
    mirror.style.border = '0';
    mirror.style.width = ta.clientWidth + 'px';
    mirror.style.boxSizing = 'border-box';
    mirror.style.height = 'auto';
    mirror.style.visibility = 'hidden';
    mirror.style.overflow = 'hidden';
    mirror.style.whiteSpace = ta.getAttribute('wrap') === 'off' ? 'pre' : 'pre-wrap';
    document.body.appendChild(mirror);
    return { mirror: mirror, box: box, cs: cs, value: String(ta.value || ''), scrollTop: ta.scrollTop || 0 };
  }

  // 返回该字符位置在屏幕上的 x / y（y 为该行文字顶端），同一镜像可多次测量
  function measureInMirror(m, pos) {
    var mirror = m.mirror;
    var marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.textContent = m.value.slice(0, pos);
    mirror.appendChild(marker);
    var mr = mirror.getBoundingClientRect();
    var kr = marker.getBoundingClientRect();
    var cs = m.cs;
    var lh = parseFloat(cs.lineHeight);
    if (!isFinite(lh)) lh = (parseFloat(cs.fontSize) || 13) * 1.6;
    return {
      x: m.box.left + (parseFloat(cs.borderLeftWidth) || 0) + (kr.left - mr.left),
      y: m.box.top + (parseFloat(cs.borderTopWidth) || 0) + (kr.top - mr.top) - m.scrollTop,
      h: Math.max(lh, 16)
    };
  }

  function caretRectInTextarea(ta, pos) {
    if (!ta) return null;
    if (ta.__live) {
      var lr = liveRect(ta);
      return { left: lr.left, right: lr.left + Math.max(lr.width, 2), width: Math.max(lr.width, 2),
               top: lr.top, bottom: lr.bottom, height: lr.height, sameLine: true };
    }
    var m = openMirror(ta);
    var p = measureInMirror(m, pos == null ? ta.selectionStart : pos);
    document.body.removeChild(m.mirror);
    var w = Math.max(p.h * 0.5, 6);
    return {
      left: p.x - w / 2, right: p.x + w / 2, width: w,
      top: p.y, bottom: p.y + p.h, height: p.h,
      sameLine: true
    };
  }

  // textarea 里真实选区（起止两点）的屏幕矩形；跨行时退化为整栏宽
  function selectionRectInTextarea(ta) {
    if (!ta) return null;
    if (ta.__live) {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return null;
      var rr = sel.getRangeAt(0);
      if (!ta.contains(rr.startContainer) && rr.startContainer !== ta) return null;
      var rect = rr.getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) return null;
      return { left: rect.left, right: rect.right, width: rect.width,
               top: rect.top, bottom: rect.bottom, height: rect.height, sameLine: true };
    }
    var s = ta.selectionStart, e = ta.selectionEnd;
    if (s == null || e == null || s === e) return null;
    var m = openMirror(ta);
    var a = measureInMirror(m, s);
    var b = measureInMirror(m, e);
    document.body.removeChild(m.mirror);

    var cs = m.cs, box = m.box;
    var cL = box.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0);
    var cR = box.left + box.width - (parseFloat(cs.borderRightWidth) || 0) - (parseFloat(cs.paddingRight) || 0);
    var same = Math.abs(a.y - b.y) < a.h * 0.5;
    var left, right, bottom;
    if (same) {
      left = Math.min(a.x, b.x);
      right = Math.max(a.x, b.x);
      // 行尾的空格/标点常常量不到宽度，给个下限免得浮标压在选区上
      if (right - left < 2) right = left + 2;
      bottom = a.y + a.h;
    } else {
      left = cL;
      right = cR;
      bottom = b.y + b.h;
    }
    return {
      left: left, right: right, width: right - left,
      top: a.y, bottom: bottom, height: bottom - a.y,
      sameLine: same
    };
  }

  // 根据屏幕坐标估算 textarea（含自动换行）里的字符偏移，供首次按下即拖选使用
  function textareaOffsetAt(ta, x, y) {
    if (!ta) return 0;
    var m = openMirror(ta);
    try {
      var n = m.value.length;
      if (!n) return 0;
      var first = measureInMirror(m, 0), last = measureInMirror(m, n);
      if (y < first.y) return 0;
      if (y >= last.y + last.h) return n;
      var lo = 0, hi = n;
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        var pm = measureInMirror(m, mid);
        if (pm.y + pm.h <= y) lo = mid + 1;
        else hi = mid;
      }
      var rowA = lo;
      var rowY = measureInMirror(m, rowA).y;
      lo = rowA; hi = n;
      while (lo < hi) {
        var mid2 = (lo + hi + 1) >> 1;
        if (measureInMirror(m, mid2).y <= rowY + 1) lo = mid2;
        else hi = mid2 - 1;
      }
      var rowB = lo;
      lo = rowA; hi = rowB;
      while (lo < hi) {
        var mid3 = (lo + hi) >> 1;
        if (measureInMirror(m, mid3).x < x) lo = mid3 + 1;
        else hi = mid3;
      }
      if (lo > rowA) {
        var pxA = measureInMirror(m, lo - 1).x;
        var pxB = measureInMirror(m, lo).x;
        if (Math.abs(pxA - x) <= Math.abs(pxB - x)) return lo - 1;
      }
      return lo;
    } finally {
      document.body.removeChild(m.mirror);
    }
  }

  // 任意 .blk 元素内：DOM 位置 → data-s 偏移
  // data-s 属于当前块，分栏预览用解析模型补上块的全文起点。
  function spanOffsetIn(blkEl, node, off, edge, acrossBlocks) {
    if (!blkEl) return null;
    if (node === blkEl && (off === 0 || off >= blkEl.childNodes.length)) {
      // 整块选中（三击 / selectNodeContents）：取块内首个 / 末个 data-s 的边界
      return dataSElementOffset(blkEl, off !== 0);
    }
    return domRawOffset(blkEl, node, off, Infinity, edge, acrossBlocks);
  }

  // 分栏右侧预览（#split-prev-inner）里的 DOM 选区 → 文档级字符偏移
  // 取上次绘制预览时的模型，避免左栏正在防抖的更新改变选区对应的源码。
  function splitPreviewSelection(sel, includeBlockMarkers) {
    if (!st.splitMode) return null;
    var pv = document.getElementById('split-prev-inner');
    if (!pv) return null;
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    var range = sel.getRangeAt(0);
    if (!pv.contains(range.startContainer) || !pv.contains(range.endContainer)) return null;
    var model = Split.previewModel();
    if (!model) return null;

    function blockOf(node) {
      return (node.nodeType === 1 ? node : node.parentNode).closest('.blk[data-i]');
    }

    var anchorBlock = blockOf(range.startContainer);
    var acrossBlocks = includeBlockMarkers && anchorBlock !== blockOf(range.endContainer);
    function position(node, offset, edge) {
      var atEnd = edge === 'end';
      var blk = blockOf(node);
      if (node === pv) {
        if (offset === 0) return 0;
        if (offset === pv.childNodes.length) return model.source.length;
        blk = pv.childNodes[atEnd ? offset - 1 : offset];
        var boundary = model.blocks[+blk.getAttribute('data-i')];
        return boundary ? boundary.start + (atEnd ? boundary.raw.length : 0) : null;
      }
      if (!blk) return null;
      var block = model.blocks[+blk.getAttribute('data-i')];
      if (!block) return null;
      if (includeBlockMarkers && atBlockEdge(blk, node, offset, atEnd)) {
        return block.start + (atEnd ? block.raw.length : 0);
      }
      var local = spanOffsetIn(blk, node, offset, edge, acrossBlocks);
      return local == null ? null : block.start + Math.min(local, block.raw.length);
    }

    var anchor = range.startContainer;
    var start = position(anchor, range.startOffset, 'start');
    var end = position(range.endContainer, range.endOffset, 'end');
    return {
      mode: 'split-preview',
      text: sel.toString(),
      block: anchorBlock ? Number(anchorBlock.getAttribute('data-i')) : -1,
      docStart: start, docEnd: end,
      source: model.source,
      rect: range.getBoundingClientRect()
    };
  }

  // 统一「当前选中了什么」：分栏预览选中、排版态选中、块内编辑态选中、源码态选中、分栏源码选中
  function selectionContext() {
    var sel = window.getSelection();

    // 分栏模式：先在右侧预览里找真实 DOM 选区（textarea 失焦时 window 选区会收起，
    // 所以这里不会跟下面 textarea 分支互相干扰）
    if (st.splitMode) {
      var prv = splitPreviewSelection(sel);
      if (prv) return prv;
    }

    if (st.splitMode && SPLITAREA) {
      var sp = SPLITAREA;
      if (sp.selectionStart === sp.selectionEnd) return null;
      var rectS = selectionRectInTextarea(sp);
      if (!rectS) return null;
      return {
        mode: 'split',
        text: sp.value.slice(sp.selectionStart, sp.selectionEnd),
        block: -1,
        rect: rectS
      };
    }

    if (st.sourceMode) {
      var ta = SRCAREA;
      if (!ta || ta.selectionStart === ta.selectionEnd) return null;
      var rectX = selectionRectInTextarea(ta) || (function () {
        var r0 = ta.getBoundingClientRect();
        return { left: r0.left, right: r0.right, top: r0.top + 8, bottom: r0.top + 40, width: r0.width, height: 32 };
      })();
      return {
        mode: 'source',
        text: ta.value.slice(ta.selectionStart, ta.selectionEnd),
        block: -1,
        rect: rectX
      };
    }

    // 块正在以 textarea 编辑
    var et = srcArea();
    if (st.editing >= 0 && et && et.selectionStart !== et.selectionEnd) {
      var r1 = et.getBoundingClientRect();
      var rectE = selectionRectInTextarea(et);
      return {
        mode: 'edit',
        text: et.value.slice(et.selectionStart, et.selectionEnd),
        block: st.editing,
        rect: rectE || { left: r1.left, right: r1.right, top: r1.top, bottom: r1.top + Math.min(r1.height, 60), width: r1.width, height: Math.min(r1.height, 60) }
      };
    }

    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    var text = sel.toString();
    var range = sel.getRangeAt(0);
    if (!text.trim() && !range.cloneContents().querySelector('img')) return null;
    var n = range.startContainer;
    var el = n.nodeType === 1 ? n : n.parentNode;
    var blk = el && el.closest ? el.closest('.blk[data-i]') : null;
    if (!blk || !ED.contains(blk)) return null;
    var bi = parseInt(blk.getAttribute('data-i'), 10);
    var rect = range.getBoundingClientRect();
    var rr = selectionRawRange(bi);
    return {
      mode: 'rendered',
      text: text,
      block: bi,
      rStart: rr ? rr.start : null,
      rEnd: rr ? rr.end : null,
      rect: rect
    };
  }

  function skDelta(span, inner, inverse) {
    var attr = span && span.getAttribute && span.getAttribute('data-sk');
    if (!attr) return 0;
    var list = attr.split(','), d = 0;
    for (var k = 0; k < list.length; k++) {
      var p = parseInt(list[k], 10);
      if (isNaN(p)) continue;
      if (inverse ? inner > p + d : p < inner) d++;
    }
    return d;
  }

  function dataSElementOffset(root, atEnd) {
    if (!root || root.nodeType !== 1) return null;
    var selector = '[data-s], code[data-code-lines]';
    var span = root.matches && root.matches(selector) ? root : (function () {
      var list = root.querySelectorAll(selector);
      return list[atEnd ? list.length - 1 : 0];
    })();
    if (!span) return null;
    if (span.hasAttribute('data-code-lines')) {
      var offsets = span.getAttribute('data-code-lines').split(',');
      if (!atEnd) return Number(offsets[0]);
      var text = span.textContent;
      return Number(offsets[offsets.length - 1]) + text.length - text.lastIndexOf('\n') - 1;
    }
    var base = parseInt(span.getAttribute('data-s'), 10) || 0;
    if (atEnd && span.hasAttribute('data-e')) return Number(span.getAttribute('data-e'));
    if (atEnd && span.hasAttribute('data-range-end')) return Number(span.getAttribute('data-range-end'));
    var len = span.textContent ? span.textContent.length : 0;
    return atEnd ? base + len + skDelta(span, len, false) : base;
  }

  // Text before a DOM point, including text in syntax-highlight or math descendants.
  function textBefore(root, node, off) {
    var range = document.createRange();
    range.selectNodeContents(root);
    range.setEnd(node, off);
    return range.toString();
  }

  // Cross-block operations include complete nested Markdown wrappers.
  function enclosingRangeWrapper(host, block) {
    var wrapper = null;
    while (host && host !== block) {
      if (host.hasAttribute('data-range-end')) wrapper = host;
      host = host.parentElement;
    }
    return wrapper;
  }

  function domRawOffset(el, node, off, rawLen, edge, acrossBlocks) {
    var host = node.nodeType === 3 ? node.parentNode : node;
    if (!host || !el.contains(host)) return null;
    var wrapper = acrossBlocks ? enclosingRangeWrapper(host, el) : null;
    if (wrapper) {
      var after = edge === 'end' ? !atBlockEdge(wrapper, node, off, false) : atBlockEdge(wrapper, node, off, true);
      return Math.min(Number(wrapper.getAttribute(after ? 'data-range-end' : 'data-s')), rawLen);
    }
    var code = host.closest && host.closest('code[data-code-lines]');
    if (code && el.contains(code)) {
      var lines = textBefore(code, node, off).split('\n');
      var offsets = code.getAttribute('data-code-lines').split(',');
      var line = lines.length - 1;
      return Math.max(0, Math.min(Number(offsets[line]) + lines[line].length, rawLen));
    }
    var span = host.closest ? host.closest('[data-s]') : null;
    if (!span || !el.contains(span)) {
      if (host.closest && host.closest('.fn-num')) return 0;
      if (node.nodeType === 1) {
        if (off > 0) {
          var prevOff = dataSElementOffset(node.childNodes[off - 1], true);
          if (prevOff != null) return Math.max(0, Math.min(prevOff, rawLen));
        }
        for (var k = off; k < node.childNodes.length; k++) {
          var nextOff = dataSElementOffset(node.childNodes[k], false);
          if (nextOff != null) return Math.max(0, Math.min(nextOff, rawLen));
        }
      }
      return null;
    }
    var base = parseInt(span.getAttribute('data-s'), 10) || 0;
    if (span.hasAttribute('data-e')) {
      var end = Number(span.getAttribute('data-e'));
      var before = textBefore(span, node, off);
      var chars = before.length;
      var length = (span.textContent || '').length;
      if (!edge && span.hasAttribute('data-code-start')) {
        var beforeLines = before.split('\n');
        var starts = span.getAttribute('data-code-start').split(',');
        var lineIndex = beforeLines.length - 1;
        return Math.min(Number(starts[lineIndex]) + beforeLines[lineIndex].length, rawLen);
      }
      if (!chars) return base;
      if (chars >= length) return Math.min(end, rawLen);
      // A range that includes part of a rendered atom includes its whole Markdown token.
      if (edge === 'start' || (!edge && chars < length / 2)) return base;
      return Math.min(end, rawLen);
    }
    var inner = 0;
    if (node.nodeType === 3 && span.contains(node)) {
      var w = document.createTreeWalker(span, NodeFilter.SHOW_TEXT, null), cur;
      while ((cur = w.nextNode())) {
        if (cur === node) break;
        inner += cur.nodeValue.length;
      }
      inner += off;
    } else if (node.nodeType === 1 && span.contains(node)) {
      inner = off > 0 && span === node ? (span.textContent ? span.textContent.length : 0) : 0;
    } else {
      inner = off;
    }
    inner += skDelta(span, inner, false);
    return Math.max(0, Math.min(base + inner, rawLen));
  }

  // 渲染态选区 → 块内 raw 偏移（与 caretFromPoint 同一套 data-s 映射）
  function rawOffsetInBlock(node, off, i, edge, acrossBlocks) {
    var el = blockEl(i);
    if (!el) return null;
    var rawLen = st.model.blocks[i] ? st.model.blocks[i].raw.length : 0;
    if (node === el) {
      if (off === 0) return 0;
      if (off >= el.childNodes.length) return rawLen;
    }
    return domRawOffset(el, node, off, rawLen, edge, acrossBlocks);
  }

  function selectionRawRange(i) {
    var sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    var r = sel.getRangeAt(0);
    var a = rawOffsetInBlock(r.startContainer, r.startOffset, i, 'start');
    var b = rawOffsetInBlock(r.endContainer, r.endOffset, i, 'end');
    if (a == null || b == null) return null;
    if (a > b) { var t = a; a = b; b = t; }
    return { start: a, end: b };
  }

  // 在指定块之后插入一个新块
  function insertBlockAfter(i, raw) {
    if (st.readonly) return false;
    var n = Math.max(-1, Math.min(i == null ? -1 : i, st.model.blocks.length - 1));
    snapshot();
    st.editing = -1;
    st.model.blocks.splice(n + 1, 0, { raw: raw });
    st.model.gaps.splice(n + 1, 0, '\n\n');
    render();
    bumpDirty();
    var el = blockEl(n + 1);
    if (el) el.scrollIntoView({ block: 'nearest' });
    return true;
  }

  // 批量改写所有块：fn(raw, i) 返回新 raw（null / 原值表示不动）。
  // 只渲染一次，撤销栈里也只留一步 —— 图片路径批量重写走这里。
  function mapRaw(fn) {
    if (st.readonly || !fn) return 0;
    var n = 0, next = [];
    for (var i = 0; i < st.model.blocks.length; i++) {
      var raw = st.model.blocks[i].raw;
      var nv = fn(raw, i);
      next.push(nv == null ? raw : nv);
      if (nv != null && nv !== raw) n++;
    }
    if (!n) return 0;
    snapshot();
    st.editing = -1;
    for (var k = 0; k < next.length; k++) st.model.blocks[k].raw = next[k];
    render();
    bumpDirty();
    return n;
  }

  // 在文末插入若干段（图片批量插入用）；正在编辑块内则插到光标处
  function insertBlocks(lines) {
    if (st.readonly || !lines || !lines.length) return false;
    if (st.editing >= 0) {
      insertAtCaret(lines.join(' '));
      return true;
    }
    snapshot();
    st.editing = -1;
    var n = st.model.blocks.length - 1;
    for (var k = 0; k < lines.length; k++) {
      st.model.blocks.splice(n + 1 + k, 0, { raw: lines[k] });
      st.model.gaps.splice(n + 1 + k, 0, '\n\n');
    }
    render();
    bumpDirty();
    var el = blockEl(st.model.blocks.length - 1);
    if (el) el.scrollIntoView({ block: 'nearest' });
    return true;
  }

  // 块内唯一匹配才替换，避免误伤重复文本
  function canReplaceInBlock(i, needle) {
    var b = st.model.blocks[i];
    if (!b || !needle) return false;
    var a = b.raw.indexOf(needle);
    return a >= 0 && b.raw.indexOf(needle, a + 1) < 0;
  }

  function replaceInBlock(i, needle, repl) {
    if (st.readonly || !canReplaceInBlock(i, needle)) return false;
    var raw = st.model.blocks[i].raw;
    var a = raw.indexOf(needle);
    snapshot();
    st.editing = -1;
    st.model.blocks[i].raw = raw.slice(0, a) + repl + raw.slice(a + needle.length);
    render();
    bumpDirty();
    return true;
  }

  // 源码模式：替换当前 textarea 选区
  function replaceSourceSelection(repl) {
    if (st.readonly || !st.sourceMode || !SRCAREA) return false;
    var ta = SRCAREA, s = ta.selectionStart, e = ta.selectionEnd;
    if (s === e) return false;
    ta.value = ta.value.slice(0, s) + repl + ta.value.slice(e);
    ta.setSelectionRange(s, s + repl.length);
    st.dirty = true;
    hooks.onChange && hooks.onChange(st);
    scheduleAutosave();
    return true;
  }

  // 块编辑态（textarea.src）：替换当前选区
  function replaceEditSelection(repl) {
    if (st.readonly) return false;
    var ta = srcArea(), i = st.editing;
    if (!ta || i < 0) return false;
    var s = ta.selectionStart, e = ta.selectionEnd;
    if (s === e) return false;
    setValueAndCaret(ta, i, ta.value.slice(0, s) + repl + ta.value.slice(e), s + repl.length);
    return true;
  }

  // 渲染态：按 raw 偏移精确替换
  function replaceRawRange(i, start, end, repl, keepDom) {
    if (st.readonly) return false;
    var b = st.model.blocks[i];
    if (!b || start == null || end == null || start < 0 || end > b.raw.length || start > end) return false;
    snapshot();
    b.raw = b.raw.slice(0, start) + repl + b.raw.slice(end);
    if (!keepDom) {
      st.editing = -1;
      render();
    }
    bumpDirty();
    return true;
  }

  /* 上面的渲染态版本会把块踢出编辑态。Code Tools 那一类命令希望在
   * 正在输入的时候也能用，所以要保留编辑态并重设光标。 */
  function replaceRawRangeKeepEdit(i, start, end, repl) {
    if (st.readonly) return false;
    var ta = st.editing === i ? srcArea() : null;
    if (!ta) return replaceRawRange(i, start, end, repl);
    var cur = ta.value || '';
    if (start < 0 || end > cur.length || start > end) return false;
    snapshot();
    var nv = cur.slice(0, start) + repl + cur.slice(end);
    setValueAndCaret(ta, i, nv, Math.min(start + repl.length, nv.length));
    bumpDirty();
    return true;
  }

  // 删除整块（表格的「删除整张表格」等结构操作走这里，比留一个空块干净）
  function deleteBlock(i) {
    if (st.readonly || i < 0 || i >= st.model.blocks.length) return false;
    snapshot();
    st.editing = -1;
    var gaps = st.model.gaps;
    if (gaps && gaps.length > i + 1) gaps.splice(i + 1, 1);
    st.model.blocks.splice(i, 1);
    if (!st.model.blocks.length) {
      st.model.blocks.push({ type: 'para', raw: '', start: 0 });
      if (!st.model.gaps || !st.model.gaps.length) st.model.gaps = ['', ''];
    }
    render();
    bumpDirty();
    return true;
  }

  // 源码模式：在选区之后另起一段插入
  function insertSourceAfterSelection(repl) {
    if (st.readonly || !st.sourceMode || !SRCAREA) return false;
    var ta = SRCAREA, e = ta.selectionEnd;
    var prefix = ta.value.slice(0, e);
    var need = prefix.slice(-2) === '\n\n' ? '' : (prefix.slice(-1) === '\n' ? '\n' : '\n\n');
    var ins = need + repl;
    ta.value = prefix + ins + ta.value.slice(e);
    ta.setSelectionRange(e + ins.length, e + ins.length);
    st.dirty = true;
    hooks.onChange && hooks.onChange(st);
    scheduleAutosave();
    return true;
  }

  function onKeyDown(e) {
    var ta = this, i = st.editing;
    if (i < 0 || ta.__composing || e.isComposing || e.keyCode === 229) return;
    var v = ta.value, s = ta.selectionStart, en = ta.selectionEnd;
    var meta = (typeof Platform !== 'undefined' ? Platform.isCmd(e) : !!(e.metaKey || e.ctrlKey));
    var cur = st.model.blocks[i] ? st.model.blocks[i].raw : '';

    // ---- 打字增强（自动配对 / 智能标点）
    if (!meta && !e.altKey && e.key.length === 1) {
      if (st.smart && trySmart(e, ta, i, v, s, en)) return;
      if (st.autoPair && tryPair(e, ta, i, v, s, en)) return;
    }

    // ---- 撤销 / 重做
    if (meta && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if (meta && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }

    // ---- 行内格式 / 标题级别（⌘B ⌘I ⌘K ⌘1…⌘6 ⌘= ⌘- …）统一在 commands.js 的 Typora 键位表里，
    //      这里不拦，事件冒泡到 document 由 Commands.handleKey 处理（源码 / 分栏模式同一套）。

    // ---- Enter
    if (e.key === 'Enter' && !e.shiftKey && !meta) {
      e.preventDefault();
      var ls = v.lastIndexOf('\n', s - 1) + 1;
      var le = v.indexOf('\n', s); if (le < 0) le = v.length;
      var line = v.slice(ls, le);
      // 引用块续行：> 之后回车继续 >，空引用行回车退出
      var qm = /^([ \t]*)>[ \t]?(.*)$/.exec(line);
      if (qm) {
        if (!qm[2].trim()) {
          var nvq = v.slice(0, ls) + v.slice(le);
          setValueAndCaret(ta, i, nvq, ls);
          return;
        }
        var insq = '\n' + qm[1] + '> ';
        var nvq2 = v.slice(0, s) + insq + v.slice(en);
        setValueAndCaret(ta, i, nvq2, s + insq.length);
        return;
      }
      var lm = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/.exec(line);
      if (lm) {
        var body = line.slice(lm[0].length);
        if (!body.trim()) {
          // 空列表项 → 退出列表
          var nv0 = v.slice(0, ls) + v.slice(le);
          setValueAndCaret(ta, i, nv0, ls);
          return;
        }
        var marker = lm[2];
        if (/\d/.test(marker)) marker = (parseInt(marker, 10) + 1) + marker.slice(-1);
        var ins = '\n' + lm[1] + marker + lm[3] + (lm[4] ? '[ ] ' : '');
        var nv1 = v.slice(0, s) + ins + v.slice(en);
        setValueAndCaret(ta, i, nv1, s + ins.length);
        return;
      }
      splitBlock(i, v.slice(0, s), v.slice(en));
      return;
    }
    // ---- Shift+Enter 软换行
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      var nv2 = v.slice(0, s) + '\n' + v.slice(en);
      setValueAndCaret(ta, i, nv2, s + 1);
      return;
    }

    // ---- live 全选替换 / 边界删除：当选区覆盖整块含不可编辑标记（如 # 前缀），
    // 或光标紧贴露出来的标记时，直接在原文上删除/替换，避免留下残余标记。
    if (ta.__live && !ta.__composing) {
      if (s === 0 && en === v.length && en > 0) {
        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault();
          setValueAndCaret(ta, i, '', 0);
          return;
        }
        if (!meta && !e.altKey && e.key.length === 1) {
          e.preventDefault();
          setValueAndCaret(ta, i, e.key, 1);
          return;
        }
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        var mdel = mkDelete(ta, s, en, e.key === 'Backspace' ? 'back' : 'fwd');
        if (mdel) {
          e.preventDefault();
          setValueAndCaret(ta, i, mdel.raw, mdel.caret);
          return;
        }
      }
    }

    // ---- Backspace
    if (e.key === 'Backspace' && s === 0 && en === 0) {
      if (i === 0) return;
      e.preventDefault();
      // 点空白补出来的空行里按退格：只是回到上一块末尾，文档没有任何改动，不标「已编辑」
      if (i === phantom && !v && phantomValid()) {
        exitEdit();
        enterEdit(i - 1, null);
        return;
      }
      snapshot();
      mergeWithPrev(i);
      return;
    }
    // ---- Delete 向后合并
    if (e.key === 'Delete' && s === v.length && i < st.model.blocks.length - 1) {
      e.preventDefault();
      snapshot();
      mergeWithNext(i);
      return;
    }

    // ---- 跨块移动（跳过不显示的链接定义行）
    function visPrev(k) {
      for (k = k - 1; k >= 0; k--) if (st.model.blocks[k].type !== 'linkdef') return k;
      return -1;
    }
    function visNext(k) {
      for (k = k + 1; k < st.model.blocks.length; k++) if (st.model.blocks[k].type !== 'linkdef') return k;
      return -1;
    }
    if (e.key === 'ArrowUp' && s === 0 && en === 0) {
      var pu = visPrev(i);
      if (pu < 0) return;
      e.preventDefault();
      moveTo(pu, st.model.blocks[pu].raw.length);
      return;
    }
    if (e.key === 'ArrowDown' && s === v.length) {
      var nd = visNext(i);
      if (nd < 0) return;
      e.preventDefault();
      moveTo(nd, 0);
      return;
    }
    if (e.key === 'ArrowLeft' && s === 0 && en === 0) {
      var pl = visPrev(i);
      if (pl < 0) return;
      e.preventDefault();
      moveTo(pl, st.model.blocks[pl].raw.length);
      return;
    }
    if (e.key === 'ArrowRight' && s === v.length) {
      var nr = visNext(i);
      if (nr < 0) return;
      e.preventDefault();
      moveTo(nr, 0);
      return;
    }

    // ---- Tab 缩进
    if (e.key === 'Tab') {
      // 代码块内部：Tab / Shift+Tab 是「整块选区缩进」，不该跳出块
      if (tabInCode(ta, i, v, s, en, e.shiftKey)) return;
      var lsTab = v.lastIndexOf('\n', s - 1) + 1;
      var lineTab = v.slice(lsTab, v.indexOf('\n', lsTab) < 0 ? v.length : v.indexOf('\n', lsTab));
      if (/^[ \t]*([-*+]|\d{1,9}[.)])\s/.test(lineTab)) {
        e.preventDefault();
        var nvT;
        if (e.shiftKey) {
          var strip = lineTab.match(/^ {1,2}/);
          var n = strip ? strip[0].length : 0;
          nvT = v.slice(0, lsTab) + v.slice(lsTab + n);
          setValueAndCaret(ta, i, nvT, Math.max(lsTab, s - n));
        } else {
          nvT = v.slice(0, lsTab) + '  ' + v.slice(lsTab);
          setValueAndCaret(ta, i, nvT, s + 2);
        }
      }
      return;
    }

    // ---- Escape 结束编辑
    if (e.key === 'Escape') { e.preventDefault(); exitEdit(); return; }
  }

  /* 代码块里的 Tab：选区跨几行就缩进几行（Shift+Tab 反缩进）。
   * 只在选定行原本有缩进时才真的吃掉这次按键，
   * Tab 依然能用来跳离代码块。返回 true 表示已处理。 */
  function tabInCode(ta, i, v, s, en, back) {
    var b = st.model.blocks[i];
    if (!b || b.type !== 'code' || !window.Code) return false;
    var rg = Code.bodyRange(v);
    if (!rg) return false;
    var bStart = Math.max(rg.start, Math.min(s, en));
    var bEnd = Math.min(rg.end, Math.max(s, en));
    if (bEnd < bStart) { bStart = rg.start; bEnd = rg.start; }
    // 光标落在围栏行上（在正文之前）时先把它带进正文
    if (bStart < rg.start) bStart = rg.start;
    var body = v.slice(rg.start, rg.end);
    var next = Code.shift(body, bStart - rg.start, bEnd - rg.start, back ? -1 : 1);
    if (next === body) return false;
    var lead = v.slice(0, rg.start);
    var nv = lead + next + v.slice(rg.end);
    var unit = Code.UNIT.length;
    var moved = back ? -unit : unit;
    // 只有原选区完全落在正文里时才平移光标；否则怼到正文头
    var ns = s >= rg.start ? Math.max(rg.start, s + moved) : rg.start;
    var ne = (en !== s && en >= rg.start) ? Math.max(rg.start, en + moved) : ns;
    setValueAndCaret(ta, i, nv, Math.min(ns, nv.length), Math.min(ne, nv.length));
    return true;
  }

  function wrapSel(before, after, placeholder) {
    var ta = srcArea(), i = st.editing;
    if (!ta || i < 0) return;
    var v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    var sel = v.slice(s, e) || placeholder;
    var nv = v.slice(0, s) + before + sel + after + v.slice(e);
    var cs = s + before.length, ce = cs + sel.length;
    if (!v.slice(s, e)) { setValueAndCaret(ta, i, nv, cs, ce); }
    else setValueAndCaret(ta, i, nv, ce, ce);
    ta.focus();
  }

  function setHeading(level) {
    var ta = srcArea(), i = st.editing;
    if (!ta || i < 0) return;
    var v = ta.value;
    var s = ta.selectionStart;
    var ls = v.lastIndexOf('\n', s - 1) + 1;
    var le = v.indexOf('\n', s); if (le < 0) le = v.length;
    var line = v.slice(ls, le);
    var stripped = line.replace(/^ {0,3}#{1,6}\s+/, '');
    var head = level ? '#'.repeat(level) + ' ' : '';
    var nv = v.slice(0, ls) + head + stripped + v.slice(le);
    var delta = head.length - (line.length - stripped.length);
    setValueAndCaret(ta, i, nv, Math.max(ls, s + delta));
  }

  /* ------------------------------------------------ 粘贴 / 拖放图片 */
  function onPaste(e) {
    if (st.readonly) { e.preventDefault(); return; }
    var dt = e.clipboardData;
    if (!dt) return;
    var target = e.target, area = activeTextarea();
    if (!(target === ED || target === SCROLL || target === document.body ||
      (area && area.contains(target)))) return;
    if (area && area.__composing) return;
    var apply = clipboardTarget();
    if (!apply) return;
    var html = dt.getData ? dt.getData('text/html') : '';
    var plain = dt.getData ? dt.getData('text/plain') : '';
    var tsv = dt.getData ? dt.getData('text/tab-separated-values') : '';
    var image = Array.from(dt.items || []).find(function (item) {
      return item.type && item.type.startsWith('image/') && item.kind !== 'string';
    });
    var imageFile = image && image.getAsFile();
    var imageTarget = imageFile ? captureAttachmentTarget(true) : null;
    var rich = window.Importer && Importer.fromClipboard(html, tsv, plain);
    function insertText(result) {
      if (result) return apply(result.markdown, result.block);
      if (plain) return apply(plain);
      return false;
    }
    var office = /\bmso-|class=['"]?Mso/i.test(html);
    var nativeFallback = e.isTrusted && window.Bridge && Bridge.available && Bridge.readClipboard && !tsv &&
      (office || (!html && !(rich && rich.block) && !imageFile));
    if (nativeFallback) {
      e.preventDefault();
      Bridge.readClipboard().then(function (data) {
        var native = Importer.fromClipboard(data.html, data.tsv, plain || data.text);
        if (native && (native.block || !imageFile)) { insertText(native); return; }
        if (imageFile) { pasteImage(); return; }
        if (!insertText(rich) && !plain && data.text) apply(data.text);
      }).catch(function () { if (imageFile) pasteImage(); else insertText(rich); });
    } else if (rich && (rich.block || !imageFile)) {
      e.preventDefault();
      insertText(rich);
    } else if (imageFile) {
      e.preventDefault();
      pasteImage();
    } else if (plain) {
      e.preventDefault();
      insertText(null);
    }

    function pasteImage() {
      var reader = new FileReader();
      reader.onload = function () {
        prepareImage(reader.result, undefined, imageTarget).then(function (line) {
          insertPreparedImages([line], imageTarget);
        });
      };
      reader.readAsDataURL(imageFile);
    }
  }

  function clipboardTarget() {
    if (st.readonly) return null;
    var focus = document.activeElement;
    var area = activeTextarea();
    if (focus && focus !== document.body && focus !== ED && focus !== SCROLL &&
      (!area || !area.contains(focus))) return null;
    var cs = crossSelection();
    var initial = cs ? (function () {
      var s = starts();
      return { kind: 'cross', text: currentText().text, start: s[cs.a.i] + cs.a.off, end: s[cs.b.i] + cs.b.off };
    })() : docSelection();
    var generation = documentGeneration;
    function isCurrent() {
      if (st.readonly || documentGeneration !== generation) return false;
      if (initial.kind === 'cross') {
        var nc = crossSelection();
        return !!nc && nc.a.i === cs.a.i && nc.a.off === cs.a.off &&
          nc.b.i === cs.b.i && nc.b.off === cs.b.off &&
          (document.activeElement === focus || document.activeElement === document.body);
      }
      var now = docSelection();
      return now.kind === initial.kind && now.text === initial.text &&
        now.start === initial.start && now.end === initial.end &&
        (document.activeElement === focus || document.activeElement === document.body);
    }
    function insert(text, block) {
      if (st.readonly || !text || !isCurrent()) return false;
      var start = initial.start < 0 ? initial.text.length : initial.start;
      var end = initial.end < 0 ? start : initial.end;
      var before = initial.text.slice(0, start), after = initial.text.slice(end);
      // A heading, list or table gets its own block when pasted into a sentence.
      var tail = false, caret = start + text.length;
      if (block) {
        var leading = before.trim() ? blockGap(/\s*$/.exec(before)[0]) : '';
        var whitespace = /^\s*/.exec(after)[0];
        tail = !after.trim() && initial.kind === 'render';
        var trailing = after || tail ? blockGap(whitespace) : '';
        text = leading + text + trailing;
        caret = start + text.length + whitespace.length;
      }
      if (initial.kind !== 'render' && initial.kind !== 'cross' && area) {
        if (area.readOnly) return false;
        area.focus();
        // WebKit records this as one native undo operation in both textareas.
        if (document.execCommand('insertText', false, text)) return true;
      }
      if (initial.kind === 'cross' && window.getSelection) window.getSelection().removeAllRanges();
      st.lastTyping = 0;
      if (initial.kind === 'render' && tail) {
        snapshot();
        applyText(before + text + after, true);
        revealOffset(caret, 0);
      } else {
        applyDoc(before + text + after, caret, caret);
      }
      return true;
    }
    insert.isCurrent = isCurrent;
    return insert;
  }

  function blockGap(whitespace) {
    return '\n\n'.slice(Math.min(2, (whitespace.match(/\n/g) || []).length));
  }

  /* 粘贴 / 拖入的图片。落盘目录不在这里定：交给 ui 层的 onSaveImage
   * （它按 typora-copy-images-to 与 typora-root-url 算目标目录，再把绝对路径
   * 换回文档里的相对引用），没有 ui 层时退回 Bridge 的默认 assets/。 */
  function captureAttachmentTarget(image) {
    var path = st.path || '';
    return {
      generation: documentGeneration,
      path: path,
      document: hooks.attachmentTarget ? hooks.attachmentTarget(path, image ? getValue() : null) : null
    };
  }

  function prepareImage(dataUrl, name, target) {
    if (!dataUrl) return Promise.resolve(null);
    var alt = name ? String(name).replace(/\.[^.]+$/, '').replace(/[[\]]/g, '') : 'image';
    function markdown(url) {
      if (/[\s()<>]/.test(url)) url = '<' + url + '>';
      return '![' + alt + '](' + url + ')';
    }
    var job;
    if (hooks.onSaveImage) job = hooks.onSaveImage(dataUrl, target.document);
    else if (window.Bridge && window.Bridge.saveImage) job = window.Bridge.saveImage(dataUrl, target.path);
    else job = dataUrl;
    return Promise.resolve(job).then(function (r) {
      // null signals that the original tab is gone or has moved.
      return r === null ? null : markdown((r && r.path) || (typeof r === 'string' ? r : '') || dataUrl);
    }, function () { return markdown(dataUrl); });
  }

  function insertPreparedImages(lines, target) {
    lines = lines.filter(Boolean);
    if (!lines.length) return;
    if (documentGeneration === target.generation && (st.path || '') === target.path) {
      if (lines.length === 1) insertMarkdown(lines[0]);
      else if (st.sourceMode || st.splitMode) insertMarkdown(lines.join('\n\n'));
      else insertBlocks(lines);
    } else if (target.document && hooks.onInsertImage) hooks.onInsertImage(target.document, lines);
  }

  function insertAtCaret(text) {
    if (st.readonly) return;
    var ta = srcArea(), i = st.editing;
    if (!ta || i < 0) return;
    var v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    var nv = v.slice(0, s) + text + v.slice(e);
    setValueAndCaret(ta, i, nv, s + text.length);
    ta.focus();
  }

  /* 插入一段 Markdown（拖入文件时用）：编辑态插到光标处，否则在末尾另起一段；
   * 源码 / 分栏模式下那块 textarea 就是唯一数据源，直接写进去再派发 input。 */
  function insertMarkdown(text) {
    if (st.readonly || !text) return false;
    if (st.sourceMode && SRCAREA) return insertIntoPlain(SRCAREA, text);
    if (st.splitMode && SPLITAREA) return insertIntoPlain(SPLITAREA, text);
    if (st.editing >= 0) { insertAtCaret(text); return true; }
    return insertBlockAfter(st.model.blocks.length - 1, text);
  }

  function insertIntoPlain(ta, text) {
    var s = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    var e = ta.selectionEnd == null ? s : ta.selectionEnd;
    ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
    ta.setSelectionRange(s + text.length, s + text.length);
    try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (err) {}
    ta.focus();
    return true;
  }

  function codeBodyOffset(raw) {
    if (window.Code && Code.bodyRange) {
      var rg = Code.bodyRange(raw);
      if (rg) return rg.start;
    }
    var nl = String(raw || '').indexOf('\n');
    return nl >= 0 ? nl + 1 : 0;
  }

  /* ------------------------------------------------ 点击定位 */
  function caretFromPoint(x, y, i) {
    var raw = st.model.blocks[i].raw;
    var node = null, off = 0;
    if (document.caretPositionFromPoint) {
      var p = document.caretPositionFromPoint(x, y);
      if (p) { node = p.offsetNode; off = p.offset; }
    } else if (document.caretRangeFromPoint) {
      var r = document.caretRangeFromPoint(x, y);
      if (r) { node = r.startContainer; off = r.startOffset; }
    }
    if (!node) return raw.length;
    var el = blockEl(i);
    var got = domRawOffset(el, node, off, raw.length);
    if (got != null) return got;
    if (el.classList.contains('code')) return codeBodyOffset(raw);
    var block = st.model.blocks[i];
    return block.inline === '' && block.inlineOffset != null ? block.inlineOffset - block.start : 0;
  }

  // 整篇文档只有一个空块（刚新建的空白页）
  function isBlankDoc() {
    var bl = st.model && st.model.blocks;
    return !!bl && bl.length === 1 && !String(bl[0].raw || '').trim();
  }


  /* ------------------------------------------------ 鼠标拖选跨块
   *
   * 块级编辑里，每次只有一个块是 textarea / contenteditable，原生拖选出不了这个块。
   * 做法：按下后只要指针拖进了别的块，就把正在编辑的块还原成排版态，
   * 然后用原生 Selection 从「按下点」连到「指针所在点」，整片排版态文字都能被选中。
   * 选区还在时：⌘C / ⌘X 拿到的是 Markdown 源码（块之间保留原来的空行），
   * Backspace / Delete / 直接打字会把选中的整段（含中间的块）换掉，方向键收起选区。 */
  var drag = null;
  var dragPending = false;

  function topBlocks() { return Array.prototype.slice.call(ED.querySelectorAll('.blk[data-i]')); }

  function blkOf(node) {
    var el = node && (node.nodeType === 1 ? node : node.parentNode);
    var b = el && el.closest ? el.closest('.blk[data-i]') : null;
    return b && ED.contains(b) ? b : null;
  }

  function selectableRoot(el) {
    if (!el) return el;
    if (el.classList && el.classList.contains('code')) {
      return el.querySelector('pre code') || el.querySelector('pre') || el;
    }
    return el;
  }

  function isUiChromeNode(n) {
    var p = n && (n.nodeType === 1 ? n : n.parentNode);
    return !!(p && p.closest && p.closest('.code-bar, .code-gutter'));
  }

  function blockStartPoint(el) {
    var root = selectableRoot(el);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n;
    while ((n = w.nextNode())) {
      if (!isUiChromeNode(n)) return { node: n, off: 0 };
    }
    return { node: root || el, off: 0 };
  }

  function blockEndPoint(el) {
    var root = selectableRoot(el);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n, last = null;
    while ((n = w.nextNode())) {
      if (!isUiChromeNode(n)) last = n;
    }
    return last ? { node: last, off: last.nodeValue.length } : { node: root || el, off: (root || el).childNodes.length };
  }

  // 屏幕坐标 → 排版态里的 DOM 位置；落在块与块之间的空隙 / 文档外时取最近的块头或块尾
  function pointAt(x, y) {
    var node = null, off = 0;
    if (document.caretRangeFromPoint) {
      var r = document.caretRangeFromPoint(x, y);
      if (r) { node = r.startContainer; off = r.startOffset; }
    } else if (document.caretPositionFromPoint) {
      var p = document.caretPositionFromPoint(x, y);
      if (p) { node = p.offsetNode; off = p.offset; }
    }
    var hitBlk = node && blkOf(node);
    if (hitBlk) {
      if (isUiChromeNode(node)) return blockStartPoint(hitBlk);
      return { node: node, off: off };
    }
    var list = topBlocks();
    if (!list.length) return null;
    var best = null, bd = Infinity;
    list.forEach(function (b) {
      var rc = b.getBoundingClientRect();
      var d = y < rc.top ? rc.top - y : (y > rc.bottom ? y - rc.bottom : 0);
      if (d < bd) { bd = d; best = b; }
    });
    var rb = best.getBoundingClientRect();
    return y < rb.top + rb.height / 2 ? blockStartPoint(best) : blockEndPoint(best);
  }

  // 块内 raw 偏移 → 排版态 DOM 位置（rawOffsetInBlock 的逆运算，同一套 data-s 映射）
  function domPointForRaw(i, off, anchorEdge) {
    var el = blockEl(i);
    if (!el) return null;
    var codes = el.querySelectorAll('code[data-code-lines]');
    for (var c = 0; c < codes.length; c++) {
      var code = codes[c];
      var offsets = code.getAttribute('data-code-lines').split(',').map(Number);
      var lines = code.textContent.split('\n');
      var lastLine = lines.length - 1;
      if (!el.classList.contains('code') &&
          (off < offsets[0] || off > offsets[lastLine] + lines[lastLine].length)) continue;
      var line = lastLine;
      while (line > 0 && offsets[line] > off) line--;
      var want = Math.max(0, Math.min(off - offsets[line], lines[line].length));
      for (var j = 0; j < line; j++) want += lines[j].length + 1;
      var wc = document.createTreeWalker(code, NodeFilter.SHOW_TEXT, null), nc, lastC = null;
      while ((nc = wc.nextNode())) {
        lastC = nc;
        if (want <= nc.nodeValue.length) return { node: nc, off: want };
        want -= nc.nodeValue.length;
      }
      return lastC ? { node: lastC, off: lastC.nodeValue.length } : { node: code, off: 0 };
    }
    var spans = el.querySelectorAll('[data-s]'), best = null, bs = -1;
    for (var k = 0; k < spans.length; k++) {
      var sv = parseInt(spans[k].getAttribute('data-s'), 10);
      if (!isNaN(sv) && sv <= off && sv >= bs) { best = spans[k]; bs = sv; }
    }
    if (!best) return off <= 0 ? blockStartPoint(el) : blockEndPoint(el);
    var wrapper = anchorEdge && enclosingRangeWrapper(best, el);
    if (wrapper) {
      var start = Number(wrapper.getAttribute('data-s'));
      var finish = Number(wrapper.getAttribute('data-range-end'));
      if (off >= start && off <= finish) {
        return off === finish || (off > start && anchorEdge === 'end')
          ? blockEndPoint(wrapper) : blockStartPoint(wrapper);
      }
    }
    var inner = Math.max(0, off - bs);
    if (best.hasAttribute('data-e')) {
      var end = Number(best.getAttribute('data-e'));
      var after = off >= end || (off > bs && anchorEdge === 'end');
      if (best.tagName === 'IMG') {
        var parent = best.parentNode;
        var index = Array.prototype.indexOf.call(parent.childNodes, best);
        return { node: parent, off: index + (after ? 1 : 0) };
      }
      inner = after ? (best.textContent || '').length : 0;
    }
    inner -= skDelta(best, inner, true);
    var w = document.createTreeWalker(best, NodeFilter.SHOW_TEXT, null), n, last = null;
    while ((n = w.nextNode())) {
      last = n;
      if (inner <= n.nodeValue.length) return { node: n, off: inner };
      inner -= n.nodeValue.length;
    }
    return last ? { node: last, off: last.nodeValue.length } : { node: best, off: 0 };
  }

  function startDrag(e, i, raw) {
    if (e.button !== 0 || e.shiftKey) return;
    endDrag();
    drag = { i: i, raw: raw, active: false, x: e.clientX, y: e.clientY, timer: 0, anchor: null, textareaTrack: raw != null };
    // 块里是 contenteditable（行内实时预览）：按下时 mousedown 被我们拦了，原生拖选没启动，
    // 这里记下按下点，块内拖动时自己连选区
    var host = activeTextarea();
    if (host && host.__live) {
      var sel = window.getSelection && window.getSelection();
      if (raw != null && sel && sel.rangeCount) {
        var rSel = sel.getRangeAt(0);
        if (host.contains(rSel.startContainer) || rSel.startContainer === host) {
          drag.anchor = { node: rSel.startContainer, off: rSel.startOffset, host: host };
        }
      }
      if (!drag.anchor && document.caretRangeFromPoint) {
        var r0 = document.caretRangeFromPoint(e.clientX, e.clientY);
        if (r0 && host.contains(r0.startContainer)) drag.anchor = { node: r0.startContainer, off: r0.startOffset, host: host };
      }
    }
    bindDragListeners();
  }

  function bindDragListeners() {
    document.addEventListener('mousemove', onDragMove, true);
    document.addEventListener('mouseup', endDrag, true);
    document.addEventListener('dragstart', noDragStart, true);
  }

  // 表格不拆成 textarea，跨格内部选择交给原生 Selection，拖出表块才接入跨块选区
  function beginTableCrossDrag(e, i) {
    if (e.button !== 0 || e.shiftKey) return;
    endDrag();
    drag = { i: i, raw: caretFromPoint(e.clientX, e.clientY, i), active: false,
      x: e.clientX, y: e.clientY, timer: 0, anchor: null, textareaTrack: false, passive: true };
    bindDragListeners();
  }

  // 我们自己在连选区：别让浏览器把刚选中的字当成「拖动文字」的起点，那会吞掉后面的 mousemove
  function noDragStart(e) { if (drag) e.preventDefault(); }

  function endDrag() {
    if (!drag) return;
    clearInterval(drag.timer);
    drag = null;
    ED.classList.remove('range-drag');
    document.removeEventListener('mousemove', onDragMove, true);
    document.removeEventListener('mouseup', endDrag, true);
    document.removeEventListener('dragstart', noDragStart, true);
    if (st.editing >= 0) {
      var curEl = blockEl(st.editing);
      if (curEl && curEl.__live) {
        var lc = liveCaret(curEl);
        if (lc.start === lc.end) syncReveal(curEl, st.editing);
      }
    }
  }

  function onDragMove(e) {
    if (!drag) return;
    if (!(e.buttons & 1)) { endDrag(); return; }
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.active && drag.raw == null) {
      // 在已经编辑的块里按下：原生已把光标放在按下点，趁我们还没动选区，把它读成起点
      var ta0 = activeTextarea();
      if (ta0) drag.raw = ta0.selectionDirection === 'backward' ? ta0.selectionEnd : ta0.selectionStart;
    }
    if (!drag.active) {
      var under = document.elementFromPoint(e.clientX, e.clientY);
      var b = blkOf(under);
      var same = b && +b.getAttribute('data-i') === drag.i;
      if (same) {
        var hTa = activeTextarea();
        if (drag.textareaTrack && hTa && !hTa.__live && drag.raw != null) {
          var curOff = textareaOffsetAt(hTa, e.clientX, e.clientY);
          hTa.setSelectionRange(Math.min(drag.raw, curOff), Math.max(drag.raw, curOff), curOff < drag.raw ? 'backward' : 'forward');
          e.preventDefault();
          return;
        }
        var an0 = drag.anchor, h = an0 && an0.host;
        if (h && h.isConnected && document.caretRangeFromPoint) {
          var r1 = document.caretRangeFromPoint(e.clientX, e.clientY);
          if (r1 && h.contains(r1.startContainer)) {
            try { window.getSelection().setBaseAndExtent(an0.node, an0.off, r1.startContainer, r1.startOffset); } catch (err) {}
            e.preventDefault();
          }
        }
        return;
      }
      if (!b && !ED.contains(under) && !(SCROLL && SCROLL.contains(under))) return;
      // 要出块了：先记下起点的 raw 偏移，再把这个块还原成排版态
      var raw = drag.raw;
      if (raw == null) {
        var ta = activeTextarea();
        raw = ta ? (ta.selectionDirection === 'backward' ? ta.selectionEnd : ta.selectionStart) : 0;
      }
      drag.raw = raw;
      if (st.editing >= 0) exitEdit();
      drag.active = true;
      ED.classList.add('range-drag');
      drag.timer = setInterval(autoScrollDrag, 40);
    }
    e.preventDefault();
    extendDrag();
  }

  function extendDrag() {
    if (!drag || !drag.active) return;
    var fo = pointAt(drag.x, drag.y);
    if (!fo) return;
    var focusBlock = blkOf(fo.node);
    var edge = focusBlock && Number(focusBlock.getAttribute('data-i')) < drag.i ? 'end' : 'start';
    var an = domPointForRaw(drag.i, drag.raw, edge);
    if (!an) return;
    var sel = window.getSelection();
    try { sel.setBaseAndExtent(an.node, an.off, fo.node, fo.off); } catch (err) {}
  }

  // 拖到编辑区上 / 下沿外面时自动滚动（鼠标不动也要继续滚，所以用定时器）
  function autoScrollDrag() {
    if (!drag || !drag.active || !SCROLL) return;
    var rc = SCROLL.getBoundingClientRect(), dy = 0;
    if (drag.y < rc.top + 28) dy = -Math.min(40, (rc.top + 28 - drag.y) / 2 + 6);
    else if (drag.y > rc.bottom - 28) dy = Math.min(40, (drag.y - rc.bottom + 28) / 2 + 6);
    if (dy) { SCROLL.scrollTop += dy; extendDrag(); }
  }

  function atBlockEdge(blk, node, off, atEnd) {
    if (!blk || !node) return false;
    var root = selectableRoot(blk);
    if (node === blk) return atEnd ? off >= blk.childNodes.length : off === 0;
    if (node === root) return atEnd ? off >= root.childNodes.length : off === 0;
    if (!root || !root.contains(node)) return false;
    var tr = document.createRange();
    try {
      tr.selectNodeContents(root);
      if (atEnd) tr.setStart(node, off);
      else tr.setEnd(node, off);
      if (tr.toString()) return false;
      var frag = tr.cloneContents();
      return !(frag.querySelector && frag.querySelector('img, hr'));
    } catch (e) { return false; }
  }

  // 当前原生选区若横跨多个块，返回 { a:{i,off}, b:{i,off} }（a 在前）
  function crossSelection() {
    if (st.sourceMode || st.splitMode || activeTextarea()) return null;
    var sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    var r = sel.getRangeAt(0);
    var ba = blkOf(r.startContainer), bb = blkOf(r.endContainer);
    if (!ba || !bb) return null;
    var ia = +ba.getAttribute('data-i'), ib = +bb.getAttribute('data-i');
    if (ia === ib) return null;
    var oa = atBlockEdge(ba, r.startContainer, r.startOffset, false) ? 0 : rawOffsetInBlock(r.startContainer, r.startOffset, ia, 'start', true);
    var ob = atBlockEdge(bb, r.endContainer, r.endOffset, true) ? st.model.blocks[ib].raw.length : rawOffsetInBlock(r.endContainer, r.endOffset, ib, 'end', true);
    var la = st.model.blocks[ia].raw.length;
    return { a: { i: ia, off: oa == null ? 0 : oa }, b: { i: ib, off: ob == null ? st.model.blocks[ib].raw.length : ob }, _la: la };
  }

  function crossMarkdown(c) {
    var bl = st.model.blocks, out = bl[c.a.i].raw.slice(c.a.off);
    for (var k = c.a.i + 1; k < c.b.i; k++) out += (st.model.gaps[k] || '\n\n') + bl[k].raw;
    return out + (st.model.gaps[c.b.i] || '\n\n') + bl[c.b.i].raw.slice(0, c.b.off);
  }

  function deleteCross(c) {
    if (st.readonly) return;
    snapshot();
    st.model = MD.deleteCrossSelection(st.model, c.a, c.b);
    st.editing = -1;
    render();
    bumpDirty();
    window.getSelection().removeAllRanges();
    enterEdit(c.a.i, c.a.off);
  }

  function onCrossKey(e) {
    var c = crossSelection();
    if (!c || e.isComposing || e.keyCode === 229) return;
    var meta = (typeof Platform !== 'undefined' ? Platform.isCmd(e) : !!(e.metaKey || e.ctrlKey));
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      if (meta || e.shiftKey) return;
      e.preventDefault(); e.stopPropagation();
      window.getSelection().removeAllRanges();
      if (!st.readonly) {
        var back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
        enterEdit(back ? c.a.i : c.b.i, back ? c.a.off : c.b.off);
      }
      return;
    }
    if (st.readonly) return;
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault(); e.stopPropagation(); deleteCross(c); return;
    }
    if (e.key === 'Enter' && !meta && !e.altKey) {
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) {
        deleteCross(c);
        insertAtCaret('\n');
      } else {
        snapshot();
        var bl = st.model.blocks;
        var head = bl[c.a.i].raw.slice(0, c.a.off);
        var tail = bl[c.b.i].raw.slice(c.b.off);
        var n = c.b.i - c.a.i;
        bl[c.a.i].raw = head;
        bl.splice(c.a.i + 1, n, { raw: tail });
        st.model.gaps.splice(c.a.i + 1, n, '\n\n');
        st.editing = -1;
        render();
        bumpDirty();
        window.getSelection().removeAllRanges();
        enterEdit(c.a.i + 1, 0);
      }
      return;
    }
    if (!meta && !e.altKey && e.key.length === 1) {
      e.preventDefault(); e.stopPropagation();
      deleteCross(c);
      try {
        if (!document.execCommand('insertText', false, e.key)) insertAtCaret(e.key);
      } catch (err) { insertAtCaret(e.key); }
    }
  }

  function onCrossCopy(e) {
    if (!e.clipboardData) return;
    var c = crossSelection();
    if (!c) {
      var ta = activeTextarea();
      if (ta && ta.__live && ta.selectionStart === 0 && ta.selectionEnd === ta.value.length && ta.selectionEnd > 0) {
        if (e.type === 'cut' && st.readonly) { e.preventDefault(); return; }
        e.preventDefault();
        e.clipboardData.setData('text/plain', ta.value);
        if (e.type === 'cut') setValueAndCaret(ta, st.editing, '', 0);
      }
      return;
    }
    if (e.type === 'cut' && st.readonly) { e.preventDefault(); return; }
    e.preventDefault();
    e.clipboardData.setData('text/plain', crossMarkdown(c));
    try {
      var box = document.createElement('div');
      box.appendChild(window.getSelection().getRangeAt(0).cloneContents());
      e.clipboardData.setData('text/html', box.innerHTML);
    } catch (err) {}
    if (e.type === 'cut') deleteCross(c);
  }

  /* 点内容下面的空白（或块左右两侧的空白）：像 Typora 一样把光标放进去，方便接着写。
   * 末尾那一块有内容 → 在它后面补一个空行并停在那里；末尾已是空行 → 直接进去。
   * 补出来的空行（phantom）要是没写东西就走开，exitEdit 会把它撤掉，也不算「已编辑」。 */
  var phantom = -1;

  function phantomValid() {
    var bl = st.model && st.model.blocks;
    return phantom > 0 && !!bl && phantom === bl.length - 1 && bl[phantom].raw === '';
  }

  function clickBlank(e) {
    if (st.readonly) return false;
    var bl = st.model.blocks, n = bl.length;
    if (!n) return false;
    var lastEl = blockEl(n - 1);
    if (!lastEl) return false;
    var y = e.clientY;
    if (y > lastEl.getBoundingClientRect().bottom) {
      e.preventDefault();
      if (!String(bl[n - 1].raw || '').trim()) {
        if (st.editing !== n - 1) enterEdit(n - 1, null);
        else { var ta = activeTextarea(); if (ta) ta.focus(); }
        return true;
      }
      if (st.editing >= 0) exitEdit();
      bl.push({ raw: '' });
      st.model.gaps.splice(n, 0, '\n\n');
      ED.insertAdjacentHTML('beforeend', blockHTML(n));
      phantom = n;
      enterEdit(n, 0);
      var made = blockEl(n);
      if (made && made.scrollIntoView) made.scrollIntoView({ block: 'nearest' });
      return true;
    }
    for (var i = 0; i < n; i++) {
      var el = blockEl(i);
      if (!el) continue;
      var r = el.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) {
        e.preventDefault();
        enterEdit(i, e.clientX < r.left ? 0 : null);
        return true;
      }
    }
    return false;
  }

  function onMouseDown(e) {
    if (st.sourceMode) return;
    var t = e.target;
    if (t.closest && t.closest('input.task')) {
      if (st.readonly) e.preventDefault();
      return;
    }
    // 链接（含 #锚点、目录项）与脚注角标：交给 click，不进块编辑态
    if (t.closest && t.closest('a, .fn-ref')) return;
    if (st.readonly) return;
    var el = t.closest ? t.closest('.blk[data-i]') : null;
    // 表格单元格由 table.js 在 click 时原位编辑；mousedown 不能拆掉 <table>，同时允许格间/跨块拖选
    if (t.closest && t.closest('td, th') && el && ED.contains(el)) {
      if (e.button === 0 && crossSelection() && window.getSelection) window.getSelection().removeAllRanges();
      var cellBlk = +el.getAttribute('data-i');
      if (st.editing >= 0 && st.editing !== cellBlk) exitEdit();
      beginTableCrossDrag(e, cellBlk);
      return;
    }
    if (!el || !ED.contains(el)) {
      if (isBlankDoc()) { e.preventDefault(); if (st.editing !== 0) enterEdit(0, 0); return; }   // 空白文档：光标留在空块里
      if (st.editing >= 0) exitEdit();
      return;
    }
    var i = +el.getAttribute('data-i');
    if (isNaN(i)) return;
    if (crossSelection()) window.getSelection().removeAllRanges();   // 点一下：收掉上次拖出来的跨块选区
    if (st.editing === i) { el.__placed = null; startDrag(e, i, null); return; }
    e.preventDefault();
    var off = caretFromPoint(e.clientX, e.clientY, i);
    dragPending = true;
    try { enterEdit(i, off); } finally { dragPending = false; }
    startDrag(e, i, off);
  }

  function onClick(e) {
    var t = e.target;
    // A pointer click can follow a native text selection on a link or footnote.
    if (e.detail !== 0 && t.closest && t.closest('a, .fn-ref')) {
      var selection = window.getSelection();
      if (selection && !selection.isCollapsed) {
        e.preventDefault();
        return;
      }
    }
    // wiki 链接：目标文件的解析要问文件系统，交给 UI 层
    var wl = t.closest ? t.closest('.wiki-link') : null;
    if (wl) {
      e.preventDefault();
      var target = wl.getAttribute('data-wiki') || '';
      if (hooks && hooks.onWiki) hooks.onWiki(target);
      return;
    }
    // 脚注角标：跳到对应定义
    var fref = t.closest ? t.closest('.fn-ref') : null;
    if (fref) {
      e.preventDefault();
      var fid = fref.getAttribute('data-fn');
      var fdef = Doc.findAnchor(ED, 'fn-def-' + fid);
      if (fdef) { Doc.scrollTo(SCROLL, fdef, { center: true }); return; }
      return;
    }
    var a = t.closest ? t.closest('a') : (t.tagName === 'A' ? t : null);
    if (a && !a.classList.contains('wiki-link')) {
      var href = a.getAttribute('href') || '';
      if (href.charAt(0) === '#') {
        e.preventDefault();
        Doc.scrollTo(SCROLL, Doc.findAnchor(ED, href.slice(1)), { center: true });
        return;
      }
      e.preventDefault();
      // 相对 .md 链接在应用内打开（交给 UI 层解析路径）
      if (/\.(md|markdown|mdown|txt)(#.*)?$/i.test(href) && !/^[a-z]+:/i.test(href) && hooks.onOpenLink) {
        hooks.onOpenLink(href);
        return;
      }
      if (window.Bridge && window.Bridge.openUrl) window.Bridge.openUrl(href, true);
      return;
    }
    if (t.tagName === 'IMG') {
      if (st.readonly) return;
      var el = t.closest('.blk[data-i]');
      if (el && st.editing !== +el.getAttribute('data-i')) {
        enterEdit(+el.getAttribute('data-i'), null);
      }
    }
  }

  /* ------------------------------------------------ 源码模式 */
  function toggleSource(force) {
    var want = force == null ? !st.sourceMode : !!force;
    if (want === st.sourceMode) return st.sourceMode;
    if (want) {
      hideImgResize();
      exitEdit();
      var full = getValue();                // 分栏/块编辑态也能取到当前全文
      if (st.splitMode) setSplitMode(false);
      st.sourceMode = true;
      SRCAREA.readOnly = !!st.readonly;
      SRCAREA.value = full;
      // 赋值会把光标丢到文末，焦点一落就把视图滚到最后一行 —— 进来要停在开头
      SRCAREA.scrollTop = 0;
      SRCAREA.scrollLeft = 0;
      try { SRCAREA.setSelectionRange(0, 0); } catch (e) {}
      ED.style.display = 'none';
      SRCAREA.style.display = 'block';
      if (window.SrcMode) SrcMode.show(full);
      SRCAREA.focus();
      document.body.classList.add('source-mode');
    } else {
      st.sourceMode = false;
      if (window.SrcMode) SrcMode.hide();
      var changed = !st.readonly && SRCAREA.value !== MD.serialize(st.model);
      if (changed) st.model = MD.parse(SRCAREA.value);
      SRCAREA.style.display = 'none';
      ED.style.display = '';
      document.body.classList.remove('source-mode');
      render();
      if (changed) {
        st.dirty = true;
        scheduleAutosave();
      }
    }
    hooks.onChange && hooks.onChange(st);
    return st.sourceMode;
  }

  /* ------------------------------------------------ 分栏：源码 + 实时预览
   * 分栏模式下，左侧 textarea 是唯一数据源（和源码模式同理）：
   * getValue() 直接返回它的内容，模型在每次输入后被重解析，
   * 供大纲 / 字数 / 导出使用。preview 由 split.js 负责渲染。
   */
  function attachSplit(area) {
    SPLITAREA = area;
    if (SPLITAREA) SPLITAREA.readOnly = !!st.readonly;
  }
  var splitParse = null;

  function parseSplit(text) {
    var settings = MD.renderSettingsKey();
    if (!splitParse || splitParse.model.source !== text ||
        splitParse.settings !== settings || splitParse.generation !== documentGeneration) {
      splitParse = { model: MD.parse(text), settings: settings, generation: documentGeneration };
    }
    st.model = splitParse.model;
    return splitParse;
  }

  function setSplitMode(on) {
    var want = !!on;
    if (want === st.splitMode) return st.splitMode;
    if (want) {
      hideImgResize();
      if (st.sourceMode) toggleSource(false);
      exitEdit();
      st.splitMode = true;
      if (SPLITAREA) SPLITAREA.readOnly = !!st.readonly;
    } else {
      var txt = SPLITAREA ? SPLITAREA.value : null;
      if (txt != null && txt !== MD.serialize(st.model)) {
        st.model = MD.parse(txt);
        st.dirty = true;
      }
      st.splitMode = false;
      splitParse = null;
      render();
    }
    hooks.onChange && hooks.onChange(st);
    return st.splitMode;
  }

  // 分栏里敲字后同步模型（由 split.js 的防抖回调驱动）
  function setSplitSource(text, markDirty) {
    parseSplit(String(text == null ? '' : text));
    if (markDirty !== false) st.dirty = true;
    hooks.onChange && hooks.onChange(st);
    if (st.dirty) scheduleAutosave();
  }

  // 导出 PDF / 图片前提交左侧源码或整篇源码，包括仍在等待合并的输入。
  function syncSplitModel() {
    if (st.splitMode && SPLITAREA) setSplitSource(SPLITAREA.value);
  }

  function syncSourceModel() {
    if (st.sourceMode && SRCAREA) {
      st.model = MD.parse(SRCAREA.value);
    }
  }

  function buildHtmlSnapshot(src) {
    var tmp = document.createElement('div');
    tmp.innerHTML = MD.renderDocument(src);
    // 离屏也要跑一遍装饰，否则导出的 [TOC] 是空壳、脚注没有编号
    try { if (window.Doc) Doc.decorate(tmp); } catch (e) {}
    return tmp;
  }

  function renderHtmlSnapshot(src) {
    return buildHtmlSnapshot(src).innerHTML;
  }

  function replaceSplitSelection(repl) {
    if (st.readonly || !st.splitMode || !SPLITAREA) return false;
    var ta = SPLITAREA, s = ta.selectionStart, e = ta.selectionEnd;
    if (s === e) return false;
    ta.value = ta.value.slice(0, s) + repl + ta.value.slice(e);
    ta.setSelectionRange(s, s + repl.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function insertSplitAfterSelection(repl) {
    if (st.readonly || !st.splitMode || !SPLITAREA) return false;
    var ta = SPLITAREA, e = ta.selectionEnd;
    var prefix = ta.value.slice(0, e);
    var need = prefix.slice(-2) === '\n\n' ? '' : (prefix.slice(-1) === '\n' ? '\n' : '\n\n');
    var ins = need + repl;
    ta.value = prefix + ins + ta.value.slice(e);
    ta.setSelectionRange(e + ins.length, e + ins.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  // 分栏预览选区 → 按文档级偏移直接改写左侧源码
  // expect 传入选区原文，内容对不上就放弃，避免模型与源码错位时改错地方
  function replaceSplitDocRange(start, end, repl, expect) {
    if (st.readonly || !st.splitMode || !SPLITAREA) return false;
    var ta = SPLITAREA, v = ta.value;
    if (start == null || end == null || start < 0 || end > v.length || start > end) return false;
    if (expect != null && v.slice(start, end).trim() !== String(expect).trim()) return false;
    ta.setSelectionRange(start, end);
    ta.value = v.slice(0, start) + repl + v.slice(end);
    ta.setSelectionRange(start + repl.length, start + repl.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function insertSplitDocAfter(pos, repl) {
    if (st.readonly || !st.splitMode || !SPLITAREA) return false;
    var ta = SPLITAREA, v = ta.value;
    if (pos == null || pos < 0 || pos > v.length) return false;
    var prefix = v.slice(0, pos);
    var need = prefix.slice(-2) === '\n\n' ? '' : (prefix.slice(-1) === '\n' ? '\n' : '\n\n');
    var ins = need + repl;
    ta.value = prefix + ins + v.slice(pos);
    ta.setSelectionRange(pos + ins.length, pos + ins.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  /* ------------------------------------------------ 查找 / 替换 */
  function currentText() {
    if (st.splitMode && SPLITAREA) return { text: SPLITAREA.value, kind: 'split' };
    if (st.sourceMode && SRCAREA) return { text: SRCAREA.value, kind: 'source' };
    return { text: MD.serialize(st.model), kind: 'render' };
  }

  function search(query, opt) {
    var cur = currentText();
    var hits = MD.findAll(cur.text, query, opt);
    return hits == null ? null : { kind: cur.kind, matches: hits };
  }

  // 把 textarea 里的某个字符位置滚进视野；center=true 时放到可视区约 1/3 处（大纲跳转用）
  function scrollTextareaTo(ta, pos, center) {
    var r = caretRectInTextarea(ta, pos);
    if (!r) return;
    var box = ta.getBoundingClientRect();
    if (center) {
      ta.scrollTop = Math.max(0, r.top - box.top + ta.scrollTop - ta.clientHeight / 3);
      return;
    }
    var lh = r.height || 18;
    if (r.top < box.top + 4) ta.scrollTop -= (box.top + 4 - r.top) + lh;
    else if (r.bottom > box.bottom - 4) ta.scrollTop += (r.bottom - (box.bottom - 4)) + lh;
  }

  // 让 [start, start+len) 这段可见并处于选中状态
  function revealOffset(start, len) {
    len = len == null ? 0 : len;
    var cur = currentText();
    if (cur.kind === 'split' || cur.kind === 'source') {
      var ta = cur.kind === 'split' ? SPLITAREA : SRCAREA;
      if (!ta) return false;
      var s = Math.max(0, Math.min(start, ta.value.length));
      ta.focus();
      ta.setSelectionRange(s, Math.min(s + len, ta.value.length));
      scrollTextareaTo(ta, s);
      return true;
    }
    var loc = locate(start);
    if (st.readonly) {
      var roEl = blockEl(loc.i);
      if (roEl) {
        if (roEl.scrollIntoView) roEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
        roEl.classList.remove('jump-flash');
        void roEl.offsetWidth;
        roEl.classList.add('jump-flash');
        setTimeout(function () { roEl.classList.remove('jump-flash'); }, 900);
      }
      return !!roEl;
    }
    enterEdit(loc.i, loc.off);
    var at = srcArea();
    if (at) {
      var e = Math.min(loc.off + len, at.value.length);
      at.setSelectionRange(loc.off, e);
      scrollTextareaTo(at, loc.off);
    }
    var el = blockEl(loc.i);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return true;
  }

  // 整篇替换：分栏/源码直接写回 textarea，渲染态重建模型
  function applyText(nt, tail) {
    if (st.readonly) return;
    var cur = currentText();
    if (cur.kind === 'split' || cur.kind === 'source') {
      var ta = cur.kind === 'split' ? SPLITAREA : SRCAREA;
      if (!ta) return;
      ta.value = nt;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    st.model = MD.parse(nt);
    if (st.model.blocks.length && tail) addEmptyTail();
    st.editing = -1;
    render();
    bumpDirty();
  }

  // 替换一处，返回替换后光标的全文偏移
  function replaceAt(start, end, rep) {
    if (st.readonly) return start || 0;
    var cur = currentText();
    var s = Math.max(0, Math.min(start, cur.text.length));
    var e = Math.max(s, Math.min(end, cur.text.length));
    rep = rep == null ? '' : String(rep);
    snapshot();
    applyText(cur.text.slice(0, s) + rep + cur.text.slice(e));
    return s + rep.length;
  }

  function replaceAllMatches(query, rep, opt) {
    if (st.readonly) return 0;
    var cur = currentText();
    var r = MD.replaceAll(cur.text, query, rep, opt);
    if (!r.count) return 0;
    snapshot();
    applyText(r.text);
    return r.count;
  }

  /* ------------------------------------------------ 命令层（commands.js）用的两套接口
   *
   * docSelection()：整篇原文 + 选区在全文里的绝对偏移。三种模式统一：
   *   源码 / 分栏直接是那块 textarea；渲染态 = 块起点 + 块内偏移；没在编辑任何块时 start = -1。
   *   渲染态还带上当前块的全文范围（blockStart / blockEnd），块级插入用。
   * applyDoc(text, s, e)：整篇换成 text（一步撤销），再把 [s, e) 选中并滚进视野。
   * editLocal(fn)：只改当前编辑面（块 / 源码 / 分栏 textarea），fn(v, s, e) → {v, s, e}。
   */
  function docSelection() {
    var cur = currentText();
    if (cur.kind === 'split' || cur.kind === 'source') {
      var ta = cur.kind === 'split' ? SPLITAREA : SRCAREA;
      return { text: cur.text, start: ta.selectionStart, end: ta.selectionEnd, kind: cur.kind };
    }
    var out = { text: cur.text, start: -1, end: -1, kind: 'render', block: -1 };
    if (st.editing >= 0) {
      var a = srcArea();
      var base = starts()[st.editing];
      if (a && base != null) {
        out.start = base + (a.selectionStart || 0);
        out.end = base + (a.selectionEnd || 0);
        out.block = st.editing;
        out.blockStart = base;
        out.blockEnd = base + st.model.blocks[st.editing].raw.length;
      }
    }
    return out;
  }

  function applyDoc(nt, s, e) {
    if (st.readonly) return;
    var cur = currentText();
    if (nt === cur.text) { if (s != null) revealOffset(s, Math.max(0, (e == null ? s : e) - s)); return; }
    snapshot();
    applyText(nt);
    if (s != null) revealOffset(s, Math.max(0, (e == null ? s : e) - s));
  }

  function editLocal(fn) {
    if (st.readonly) return false;
    var ta = activeTextarea();
    if (!ta) return false;
    var r = fn(ta.value, ta.selectionStart, ta.selectionEnd);
    if (!r) return true;
    if (ta === SRCAREA || ta === SPLITAREA) {
      ta.value = r.v;
      ta.setSelectionRange(r.s, r.e == null ? r.s : r.e);
      try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (err) {}
    } else {
      setValueAndCaret(ta, st.editing, r.v, r.s, r.e);
    }
    ta.focus();
    return true;
  }

  // 跳到全文开头 / 结尾（⌘↑ / ⌘↓）
  function jumpTo(where) {
    var cur = currentText();
    var pos = where === 'end' ? cur.text.length : 0;
    if (cur.kind === 'render') {
      var n = where === 'end' ? st.model.blocks.length - 1 : 0;
      enterEdit(n, where === 'end' ? st.model.blocks[n].raw.length : 0);
      var el = blockEl(n);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: where === 'end' ? 'end' : 'start' });
      if (SCROLL) SCROLL.scrollTop = where === 'end' ? SCROLL.scrollHeight : 0;
      return true;
    }
    return revealOffset(pos, 0);
  }

  /* ------------------------------------------------ 选区操作（复制为 MD / 选词 / 选行） */
  function activeTextarea() {
    if (st.splitMode && SPLITAREA) return SPLITAREA;
    if (st.sourceMode && SRCAREA) return SRCAREA;
    var et = srcArea();
    return (st.editing >= 0 && et) ? et : null;
  }

  function selectionRaw() {
    var preview = splitPreviewSelection(window.getSelection(), true);
    if (preview) {
      if (preview.docStart != null && preview.docEnd != null) {
        return preview.source.slice(preview.docStart, preview.docEnd);
      }
      return preview.text;
    }
    var ta = activeTextarea();
    if (ta && ta.selectionStart !== ta.selectionEnd) {
      return ta.value.slice(ta.selectionStart, ta.selectionEnd);
    }
    var cs = crossSelection();
    if (cs) return crossMarkdown(cs);
    try {
      var ctx = selectionContext();
      if (ctx) {
        if (ctx.mode === 'rendered' && ctx.block >= 0 && st.model.blocks[ctx.block]) {
          var raw = st.model.blocks[ctx.block].raw;
          var sel = window.getSelection();
          var r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
          var blk = blockEl(ctx.block);
          if (r && blk && atBlockEdge(blk, r.startContainer, r.startOffset, false) && atBlockEdge(blk, r.endContainer, r.endOffset, true)) {
            return raw;
          }
          if (ctx.rStart != null && ctx.rEnd != null) return raw.slice(ctx.rStart, ctx.rEnd);
        }
        if (ctx.text) return ctx.text;
      }
    } catch (e) {}
    return '';
  }

  function selectAll() {
    if (st.splitMode && SPLITAREA) {
      var pv = document.getElementById('split-prev-inner');
      var sel = window.getSelection();
      var inPrev = !!(pv && sel && sel.rangeCount && pv.contains(sel.getRangeAt(0).startContainer) && document.activeElement !== SPLITAREA);
      if (inPrev) {
        var sp = blockStartPoint(pv), ep = blockEndPoint(pv);
        try { sel.setBaseAndExtent(sp.node, sp.off, ep.node, ep.off); }
        catch (e0) {
          var rg0 = document.createRange(); rg0.setStart(sp.node, sp.off); rg0.setEnd(ep.node, ep.off);
          sel.removeAllRanges(); sel.addRange(rg0);
        }
        return true;
      }
      SPLITAREA.focus();
      SPLITAREA.setSelectionRange(0, SPLITAREA.value.length);
      return true;
    }
    if (st.sourceMode && SRCAREA) {
      SRCAREA.focus();
      SRCAREA.setSelectionRange(0, SRCAREA.value.length);
      return true;
    }
    var bl = st.model && st.model.blocks;
    if (!bl || !bl.length) return false;
    if (bl.length === 1 && !st.readonly) {
      enterEdit(0, 0);
      var ta = activeTextarea();
      if (ta) {
        ta.focus();
        ta.setSelectionRange(0, ta.value.length);
        return true;
      }
    }
    if (st.editing >= 0) exitEdit();
    var first = blockEl(0), last = blockEl(bl.length - 1);
    if (!first || !last || !window.getSelection) return false;
    var p0 = blockStartPoint(first), p1 = blockEndPoint(last);
    var s = window.getSelection();
    try { s.setBaseAndExtent(p0.node, p0.off, p1.node, p1.off); }
    catch (e) {
      var rg = document.createRange();
      rg.setStart(p0.node, p0.off); rg.setEnd(p1.node, p1.off);
      s.removeAllRanges(); s.addRange(rg);
    }
    return true;
  }

  function selectWordAtCaret() {
    var ta = activeTextarea();
    if (!ta) return false;
    var v = ta.value, s = ta.selectionStart;
    var isWord = function (ch) { return /[A-Za-z0-9_\u4e00-\u9fff\u3040-\u30ff]/.test(ch); };
    var a = s, b = s;
    while (a > 0 && isWord(v[a - 1])) a--;
    while (b < v.length && isWord(v[b])) b++;
    if (a === b) return false;
    ta.setSelectionRange(a, b);
    return true;
  }

  function selectLineAtCaret() {
    var ta = activeTextarea();
    if (!ta) return false;
    var v = ta.value, s = ta.selectionStart;
    var a = v.lastIndexOf('\n', s - 1) + 1;
    var b = v.indexOf('\n', s); if (b < 0) b = v.length;
    ta.setSelectionRange(a, b);
    return true;
  }

  /* ------------------------------------------------ 公开 API */
  function init(opts) {
    hooks = opts || {};
    ED = document.getElementById('editor');
    SCROLL = document.getElementById('editor-scroll');
    SRCAREA = document.getElementById('source-area');
    SRCHL = document.getElementById('source-hl');
    if (window.SrcMode) SrcMode.attach(SRCAREA, SRCHL);
    if (SRCAREA) SRCAREA.readOnly = !!st.readonly;

    ED.addEventListener('mousedown', onMouseDown);
    ED.addEventListener('click', onClick);
    ED.addEventListener('dragover', function (e) { e.preventDefault(); });
    ED.addEventListener('drop', onDrop);
    document.addEventListener('paste', onPaste);
    document.addEventListener('keydown', onCrossKey, true);
    document.addEventListener('copy', onCrossCopy);
    document.addEventListener('cut', onCrossCopy);
    initImgResize();
    SRCAREA.addEventListener('input', function () {
      st.dirty = true;
      hooks.onChange && hooks.onChange(st);
      scheduleAutosave();
    });
    SRCAREA.addEventListener('keydown', function (e) {
      if ((typeof Platform !== 'undefined' ? Platform.isCmd(e) : !!(e.metaKey || e.ctrlKey)) && e.key === '/') { e.preventDefault(); toggleSource(false); }
    });
    // 捕获阶段：enterEdit 会把块内节点整体换掉，等到冒泡到 document 时
    // e.target 已经脱离 DOM，ED.contains 会是 false —— 那样「点文字进编辑态」
    // 会被自己立刻踢出编辑态。必须趁目标还在树上时判断。
    document.addEventListener('mousedown', function (e) {
      // 空白文档（和 Typora 一样）：点编辑区的任何地方，光标都回到唯一那个空块里
      if (!st.readonly && isBlankDoc() && !st.sourceMode && !st.splitMode && SCROLL && SCROLL.contains(e.target) &&
          !(e.target.closest && e.target.closest('textarea, [contenteditable], a, button, input, .no-blur'))) {
        e.preventDefault();
        if (st.editing !== 0) enterEdit(0, 0);
        else { var bta = activeTextarea(); if (bta) bta.focus(); }
        return;
      }
      // 非空白文档：空白处单击落到对应位置/末尾，拖动超过 4px 则从最近块边起启动跨块拖选
      if (!st.readonly && e.button === 0 && !st.sourceMode && !st.splitMode && SCROLL && SCROLL.contains(e.target) &&
          !(e.target === SCROLL && e.offsetX >= SCROLL.clientWidth) &&
          !(e.target.closest && e.target.closest('.blk, textarea, [contenteditable], a, button, input, select, .no-blur'))) {
        e.preventDefault();
        e.stopPropagation();
        var bx = e.clientX, by = e.clientY, started = false;
        var onBlankMove = function (mv) {
          if (started) return;
          if (!(mv.buttons & 1)) { cleanBlank(); return; }
          if (Math.abs(mv.clientX - bx) + Math.abs(mv.clientY - by) <= 4) return;
          started = true;
          cleanBlank();
          if (crossSelection() && window.getSelection) window.getSelection().removeAllRanges();
          if (st.editing >= 0) exitEdit();
          var an0 = pointAt(bx, by);
          var bk = an0 && blkOf(an0.node);
          if (!bk) return;
          var bi = +bk.getAttribute('data-i');
          var raw0 = rawOffsetInBlock(an0.node, an0.off, bi);
          drag = {
            i: bi, raw: raw0 == null ? 0 : raw0, active: true,
            x: mv.clientX, y: mv.clientY, timer: setInterval(autoScrollDrag, 40),
            anchor: null, textareaTrack: false
          };
          ED.classList.add('range-drag');
          document.addEventListener('mousemove', onDragMove, true);
          document.addEventListener('mouseup', endDrag, true);
          document.addEventListener('dragstart', noDragStart, true);
          extendDrag();
        };
        var onBlankUp = function () {
          cleanBlank();
          if (!started) {
            if (crossSelection() && window.getSelection) window.getSelection().removeAllRanges();
            if (clickBlank(e)) { e.stopPropagation(); }
            else exitEdit();
          }
        };
        var cleanBlank = function () {
          document.removeEventListener('mousemove', onBlankMove, true);
          document.removeEventListener('mouseup', onBlankUp, true);
        };
        document.addEventListener('mousemove', onBlankMove, true);
        document.addEventListener('mouseup', onBlankUp, true);
        return;
      }
      if (st.editing < 0 && !(ED && ED.querySelector('.tbl-cell-input'))) return;
      if (ED.contains(e.target) || SRCAREA.contains(e.target)) return;
      if (e.target.closest && e.target.closest('.no-blur')) return;
      exitEdit();
    }, true);
    document.addEventListener('selectionchange', function () {
      if (st.typewriter && st.editing >= 0) { /* 交给 input 处理，避免滚动抖动 */ }
    });
    setTheme(st.theme);
  }

  /* ------------------------------------------------ 图片视觉缩放手柄 */
  var imgBox = null, imgGrip = null, imgTip = null;
  var imgActive = null, imgDrag = null, imgHideTimer = null;

  function imgZoom() {
    var z = 1;
    try {
      z = parseFloat((ED && ED.style && ED.style.zoom) || (typeof getComputedStyle === 'function' ? getComputedStyle(ED).zoom : '1')) || 1;
    } catch (e) {}
    return z > 0 ? z : 1;
  }

  function ensureImgBox() {
    if (imgBox || !SCROLL) return imgBox;
    imgBox = document.createElement('div');
    imgBox.id = 'img-resize-box';
    imgBox.className = 'img-resize-box no-blur';
    imgBox.setAttribute('contenteditable', 'false');
    imgBox.setAttribute('aria-hidden', 'true');
    imgBox.innerHTML =
      '<div class="img-resize-actions no-blur">' +
        '<button type="button" class="img-preset-btn" data-p="0.5">50%</button>' +
        '<button type="button" class="img-preset-btn" data-p="1">100%</button>' +
        '<button type="button" class="img-preset-btn" data-p="0">' + _T('原图') + '</button>' +
      '</div>' +
      '<div class="img-resize-grip" title="' + _T('拖动调整宽度，双击恢复原尺寸') + '"></div><span class="img-resize-tip"></span>';
    imgGrip = imgBox.querySelector('.img-resize-grip');
    imgTip = imgBox.querySelector('.img-resize-tip');
    SCROLL.appendChild(imgBox);

    imgBox.addEventListener('mouseenter', function () { clearTimeout(imgHideTimer); });
    imgBox.addEventListener('mouseleave', function () { scheduleHideImgResize(); });
    imgBox.addEventListener('mousedown', function (e) {
      var btn = e.target.closest && e.target.closest('.img-preset-btn');
      if (!btn) return;
      e.preventDefault(); e.stopPropagation();
    });
    imgBox.addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('.img-preset-btn');
      if (!btn) return;
      e.preventDefault(); e.stopPropagation();
      var info = findImgRef(imgActive);
      if (!info) return;
      var p = parseFloat(btn.getAttribute('data-p'));
      if (!p) { commitImgWidth(info, 0); return; }
      var cw = ED.clientWidth || 720;
      try {
        var cs = getComputedStyle(ED);
        var pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
        if (cw > pad + 100) cw = cw - pad;
      } catch (err) {}
      commitImgWidth(info, Math.max(40, Math.round(cw * p)));
    });
    imgGrip.addEventListener('mousedown', startImgDrag);
    imgGrip.addEventListener('dblclick', function (e) {
      e.preventDefault(); e.stopPropagation();
      var info = findImgRef(imgActive);
      if (info) commitImgWidth(info, 0);
    });
    return imgBox;
  }

  function findImgRef(img) {
    if (!img || !ED || !ED.contains(img) || !window.ImgMan || !ImgMan.refs) return null;
    if (!img.hasAttribute('data-s')) return null;
    var blk = img.closest && img.closest('.blk[data-i]');
    if (!blk || !ED.contains(blk) || blk.classList.contains('editing')) return null;
    var blkIdx = +blk.getAttribute('data-i');
    var b = st.model.blocks[blkIdx];
    if (!b) return null;
    var refs = ImgMan.refs(b.raw);
    if (!refs.length) return null;
    var ds = +img.getAttribute('data-s');
    for (var d = 0; d < refs.length; d++) {
      if (refs[d].start === ds) return { blkIdx: blkIdx, refIdx: d, ref: refs[d] };
    }
    var imgs = Array.prototype.filter.call(blk.querySelectorAll('img'), function (el) {
      return el.hasAttribute('data-s');
    });
    var k = imgs.indexOf(img);
    var rawSrc = img.getAttribute('src') || '';
    if (k >= 0 && refs[k] && (refs.length === imgs.length || refs[k].href === rawSrc)) {
      return { blkIdx: blkIdx, refIdx: k, ref: refs[k] };
    }
    for (var j = 0; j < refs.length; j++) {
      if (refs[j].href === rawSrc) return { blkIdx: blkIdx, refIdx: j, ref: refs[j] };
    }
    return null;
  }

  function commitImgWidth(info, widthPx) {
    if (!info || st.readonly || !window.ImgMan || !ImgMan.refText) return false;
    if (st.editing >= 0) exitEdit();
    var b = st.model.blocks[info.blkIdx];
    var r = info.ref;
    if (!b || !r) return false;
    var raw = b.raw;
    if (raw.slice(r.start, r.end) !== r.raw) return false;
    var w = widthPx > 0 ? Math.max(40, Math.round(widthPx)) : 0;
    var repl = ImgMan.refText({ alt: r.alt, title: r.title, w: w, h: 0 }, r.href);
    var nv = raw.slice(0, r.start) + repl + raw.slice(r.end);
    if (nv === raw) return false;
    snapshot();
    b.raw = nv;
    render();
    bumpDirty();
    var nb = blockEl(info.blkIdx);
    var ni = nb ? nb.querySelectorAll('img')[info.refIdx] : null;
    if (ni) showImgResize(ni);
    return true;
  }

  function positionImgBox(img) {
    if (!imgBox || !SCROLL || !img) return;
    var sr = SCROLL.getBoundingClientRect();
    var ir = img.getBoundingClientRect();
    if (!ir.width || !ir.height) return;
    imgBox.style.left = Math.round(ir.left - sr.left + SCROLL.scrollLeft) + 'px';
    imgBox.style.top = Math.round(ir.top - sr.top + SCROLL.scrollTop) + 'px';
    imgBox.style.width = Math.round(ir.width) + 'px';
    imgBox.style.height = Math.round(ir.height) + 'px';
  }

  function refreshImgResizeBox() {
    if (imgActive && imgBox && imgBox.classList.contains('show')) {
      if (ED && ED.contains(imgActive)) positionImgBox(imgActive);
      else hideImgResize();
    }
  }

  function showImgResize(img) {
    if (st.readonly || st.sourceMode || st.splitMode || !SCROLL) return;
    if (!findImgRef(img)) return;
    clearTimeout(imgHideTimer);
    ensureImgBox();
    imgActive = img;
    positionImgBox(img);
    imgBox.classList.add('show');
  }

  function hideImgResize() {
    if (imgDrag) return;
    clearTimeout(imgHideTimer);
    imgActive = null;
    if (imgBox) imgBox.classList.remove('show');
  }

  function scheduleHideImgResize() {
    if (imgDrag) return;
    clearTimeout(imgHideTimer);
    imgHideTimer = setTimeout(function () { hideImgResize(); }, 180);
  }

  function startImgDrag(e) {
    if (e.button !== 0 || st.readonly) return;
    e.preventDefault();
    e.stopPropagation();
    var img = imgActive;
    var info = findImgRef(img);
    if (!info) return;
    var z = imgZoom();
    var ir = img.getBoundingClientRect();
    var edRect = ED.getBoundingClientRect();
    var maxW = Math.max(200, Math.round((edRect.width ? edRect.width / z : 0) || ED.clientWidth || 830));
    var startW = Math.max(40, Math.round((ir.width / z) || 120));
    imgDrag = { img: img, info: info, zoom: z, startX: e.clientX, startW: startW, curW: startW, maxW: maxW };
    document.body.classList.add('img-resizing');
    if (imgTip) imgTip.textContent = startW + 'px';

    function onMove(ev) {
      if (!imgDrag) return;
      var w = Math.max(40, Math.min(imgDrag.maxW, Math.round(imgDrag.startW + (ev.clientX - imgDrag.startX) / imgDrag.zoom)));
      imgDrag.curW = w;
      imgDrag.img.style.width = w + 'px';
      imgDrag.img.style.height = 'auto';
      if (imgTip) imgTip.textContent = w + 'px';
      positionImgBox(imgDrag.img);
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mouseup', onUp, true);
      document.body.classList.remove('img-resizing');
      var drag = imgDrag;
      imgDrag = null;
      if (drag && Math.abs(drag.curW - drag.startW) >= 2) {
        commitImgWidth(drag.info, drag.curW);
      }
    }
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('mouseup', onUp, true);
  }

  function initImgResize() {
    if (!ED || !SCROLL) return;
    ED.addEventListener('mouseover', function (e) {
      var t = e.target;
      if (t && t.tagName === 'IMG') showImgResize(t);
    });
    ED.addEventListener('mouseout', function (e) {
      if (e.target !== imgActive) return;
      if (e.relatedTarget && imgBox && imgBox.contains(e.relatedTarget)) return;
      scheduleHideImgResize();
    });
    SCROLL.addEventListener('scroll', refreshImgResizeBox);
    window.addEventListener('resize', refreshImgResizeBox);
  }

  function setReadOnly(on) {
    var want = !!on;
    if (st.readonly === want) return st.readonly;
    if (want) exitEdit();
    if (want) hideImgResize();
    st.readonly = want;
    if (SRCAREA) SRCAREA.readOnly = want;
    if (SPLITAREA) SPLITAREA.readOnly = want;
    if (ED) {
      ED.classList.toggle('readonly', want);
      Array.prototype.forEach.call(ED.querySelectorAll('.code-lang-sel'), function (s) { s.disabled = want; });
    }
    hooks.onChange && hooks.onChange(st);
    return st.readonly;
  }

  function onDrop(e) {
    e.preventDefault();
    var dt = e.dataTransfer;
    if (!dt) return;
    var files = dt.files || [];
    var D = (typeof window !== 'undefined' && window.Dropfile) || null;
    var isImg = D ? D.isImage : function (f) { return !!(f && f.type && f.type.indexOf('image') === 0); };

    // 多张图一起拖进来：全部插入，按拖入顺序
    var imgs = [];
    for (var k = 0; k < files.length; k++) if (isImg(files[k])) imgs.push(files[k]);
    if (!st.readonly && imgs.length) {
      var imageTarget = captureAttachmentTarget(true);
      var images = imgs.map(function (file) {
        return new Promise(function (resolve) {
          var reader = new FileReader();
          reader.onload = function () { resolve(prepareImage(reader.result, file.name, imageTarget)); };
          reader.onerror = reader.onabort = function () { resolve(null); };
          reader.readAsDataURL(file);
        });
      });
      Promise.all(images).then(function (lines) { insertPreparedImages(lines, imageTarget); });
    }

    // 非图片：插入链接。⌥ 拖入 = 直接打开（保留老习惯）。
    var others = [];
    for (var j = 0; j < files.length; j++) if (!isImg(files[j])) others.push(files[j]);
    if (!others.length) return;

    var paths = D ? D.pathsFrom(dt) : {};
    var attachmentTarget = captureAttachmentTarget(false).document;
    others.forEach(function (f) {
      var path = paths[f.name] || '';
      var texty = /\.(md|markdown|mdown|txt)$/i.test(f.name || '');
      if ((st.dropOpen ? !e.altKey : e.altKey) && texty) {
        if (path && window.Bridge && window.Bridge.available && hooks.onOpenPath) {
          hooks.onOpenPath(path);
          return;
        }
        var fr = new FileReader();
        fr.onload = function () { hooks.onOpenFile && hooks.onOpenFile({ name: f.name, content: fr.result }); };
        fr.readAsText(f);
        return;
      }
      if (st.readonly) return;
      var send = function (text) {
        hooks.onDropFile && hooks.onDropFile({ name: f.name, path: path, text: text, size: f.size }, attachmentTarget);
      };
      if (texty) {
        var fr2 = new FileReader();
        fr2.onload = function () { send(String(fr2.result)); };
        fr2.readAsText(f);
      } else send(null);
    });
  }

  /* 拖入文件的路径解析在 dropfile.js（纯函数，单独可测）。
   * 老版本这里是内联的 droppedPaths()，已迁走。 */

  function load(text, path, name) {
    phantom = -1;
    cancelAutosave();
    documentGeneration++;
    st.lastTyping = 0;
    var src = text == null ? '' : text;
    if (st.splitMode) parseSplit(src);
    else {
      st.model = MD.parse(src);
      st.model = withEditableBlock(st.model);
    }
    st.path = path || null;
    st.name = name || (path ? path.split('/').pop() : _T('未命名.md'));
    st.dirty = false;
    st.editing = -1;
    st.undo.length = 0;
    st.redo.length = 0;
    if (st.splitMode && SPLITAREA) SPLITAREA.value = src;
    else if (st.sourceMode) SRCAREA.value = src;
    else render();
    hooks.onChange && hooks.onChange(st);
    hooks.onLoad && hooks.onLoad(st);
  }

  /* ------------------------------------------------ 标签页要的「存档 / 抖包袱」
   * snapshotDoc 拍一张「离开这个文档时的样子」：正文、路径、脏标记、撤销栈、
   * 滚动位置、光标在哪一块。restoreDoc 原样装回去 —— 不碰撤销栈、不置脏。
   *
   * 只存正文不存 model：序列化是无损的，解析一遍就能拿到同一棵树，
   * 而 model 里带着一堆字符串，24 个标签全留着太占内存。
   */
  function snapshotDoc() {
    // 离开这个文档前先把未提交的表格单元格写回模型、把没写字的补行撤掉，别冻进存档
    if (!st.sourceMode && !st.splitMode) flushCellInput();
    if (phantomValid() && st.editing === phantom) exitEdit();
    phantom = -1;
    var i = st.editing, off = 0;
    if (i >= 0) {
      var ta = srcArea();
      off = ta ? ta.selectionStart : 0;
    }
    var scroller = st.splitMode ? SPLITAREA : (st.sourceMode ? SRCAREA : SCROLL);
    return {
      content: getValue(),
      path: st.path,
      name: st.name,
      dirty: st.dirty,
      undo: st.undo.slice(),
      redo: st.redo.slice(),
      scroll: scroller ? scroller.scrollTop : 0,
      editBlock: i,
      editOff: off,
      tail: hasEmptyTail(),
      sourceMode: st.sourceMode,
      splitMode: st.splitMode
    };
  }

  function restoreDoc(snap) {
    phantom = -1;
    documentGeneration++;
    st.lastTyping = 0;
    if (!snap) return;
    cancelAutosave();
    var content = snap.content == null ? '' : String(snap.content);
    st.path = snap.path || null;
    st.name = snap.name || (st.path ? st.path.split('/').pop() : _T('未命名.md'));
    st.dirty = !!snap.dirty;
    st.editing = -1;
    st.undo = (snap.undo || []).slice();
    st.redo = (snap.redo || []).slice();

    if (st.splitMode) parseSplit(content);
    else {
      st.model = MD.parse(content);
      if (st.model.blocks.length && snap.tail && !st.sourceMode) addEmptyTail();
      st.model = withEditableBlock(st.model);
    }

    if (st.splitMode && SPLITAREA) {
      SPLITAREA.value = content;
      SPLITAREA.setSelectionRange(0, 0);
      try { if (window.Split) Split.refresh(); } catch (e) {}
      SPLITAREA.scrollTop = snap.scroll || 0;
    } else if (st.sourceMode && SRCAREA) {
      SRCAREA.value = content;
      try { SRCAREA.setSelectionRange(0, 0); } catch (e) {}
      if (window.SrcMode) SrcMode.show(content);
      SRCAREA.scrollTop = snap.scroll || 0;
    } else {
      render();
      // 回到离开时那一块、那个位置；块号越界（内容被外部改过）就老老实实不进去
      if (snap.editBlock >= 0 && snap.editBlock < st.model.blocks.length) {
        enterEdit(snap.editBlock, snap.editOff);
      }
      // scroll-behavior: smooth 会让「切标签」变成一段滚动动画，这里临时关掉
      if (SCROLL) {
        var prevB = SCROLL.style.scrollBehavior;
        SCROLL.style.scrollBehavior = 'auto';
        SCROLL.scrollTop = snap.scroll || 0;
        SCROLL.style.scrollBehavior = prevB || '';
      }
    }
    hooks.onChange && hooks.onChange(st);
    hooks.onLoad && hooks.onLoad(st);
  }

  // 切换标签前把待写的自动保存立刻落盘，别让它带着新文档的内容写到旧路径上
  function flushAutosave() {
    if (!autosaveTimer) return;
    cancelAutosave();
    if (st.dirty && hooks.onAutosave) hooks.onAutosave(st, getValue());
  }

  function setTheme(name) {
    st.theme = name;
    document.documentElement.setAttribute('data-theme', name);
  }

  /* 用当前文本重新解析（严格模式切换时调用）。
   * 序列化是无损的，所以从 getValue() 拿到的就是原始源码；
   * 撤销/重做栈与路径、脏标记都原样保留——切换解析档位不是一次编辑。 */
  function reparse() {
    var src = getValue();
    if (st.splitMode) {
      parseSplit(src);
      if (window.Split) Split.refresh();
    } else {
      st.model = MD.parse(src);
      st.editing = -1;
      render();
    }
    hooks.onChange && hooks.onChange(st);
  }

  return {
    init: init,
    load: load,
    snapshotDoc: snapshotDoc,
    restoreDoc: restoreDoc,
    flushAutosave: flushAutosave,
    cancelAutosave: cancelAutosave,
    getValue: getValue,
    getState: function () { return st; },
    getName: function () { return st.name; },
    getPath: function () { return st.path; },
    isDirty: function () { return st.dirty; },
    markDirty: function () { st.dirty = true; hooks.onChange && hooks.onChange(st); },
    markSaved: function (path, name) {
      st.dirty = false;
      if (path) st.path = path;
      if (name) st.name = name;
      hooks.onChange && hooks.onChange(st);
    },
    render: render,
    reparse: reparse,
    newDoc: function () { load('', null, _T('未命名.md')); },
    enterEdit: enterEdit,
    exitEdit: exitEdit,
    toggleSource: toggleSource,
    isSourceMode: function () { return st.sourceMode; },
    setReadOnly: setReadOnly,
    isReadOnly: function () { return !!st.readonly; },
    resizeImage: function (blkIdx, imgIdx, widthPx) {
      var b = st.model.blocks[blkIdx];
      if (!b || !window.ImgMan || !ImgMan.refs) return false;
      var refs = ImgMan.refs(b.raw);
      var r = refs[imgIdx || 0];
      if (!r) return false;
      return commitImgWidth({ blkIdx: blkIdx, refIdx: imgIdx || 0, ref: r }, widthPx);
    },
    undo: undo,
    redo: redo,
    setTheme: setTheme,
    setAutosaveDelay: function (ms) {
      ms = +ms;
      if (ms >= 200 && ms <= 60000) AUTOSAVE_MS = Math.round(ms);
    },
    setTyping: function (o) {
      o = o || {};
      if (o.autoPair != null) st.autoPair = !!o.autoPair;
      if (o.pairs) {
        ['bracket', 'quote', 'md'].forEach(function (k) {
          if (o.pairs[k] != null) st.pairs[k] = !!o.pairs[k];
        });
      }
      if (o.smart != null) st.smart = !!o.smart;
      if (o.smartQuotes != null) st.smartQuotes = !!o.smartQuotes;
      if (o.smartDashes != null) st.smartDashes = !!o.smartDashes;
      if (o.dropOpen != null) st.dropOpen = !!o.dropOpen;
      if (o.codeLineNo != null) {
        var gutterChanged = st.codeLineNo !== !!o.codeLineNo;
        st.codeLineNo = !!o.codeLineNo;
        MD.setCodeLineNo(st.codeLineNo);
        if (!st.splitMode) render();
        else if (gutterChanged && window.Split) Split.refresh();
      }
    },
    setSpellcheck: function (on) {
      st.spellcheck = !!on;
      if (SRCAREA) SRCAREA.spellcheck = !!on;
      if (SPLITAREA) SPLITAREA.spellcheck = !!on;
      var ta = srcArea();
      if (ta) ta.spellcheck = !!on;
    },
    setLivePreview: function (on) {
      st.livePreview = !!on;
      if (!st.livePreview && st.editing >= 0) {
        // 关掉开关时把当前块退回源码 textarea
        var i = st.editing, off = srcArea() ? srcArea().selectionStart : null;
        exitEdit();
        enterEdit(i, off);
      }
    },
    isLivePreview: function () { return !!st.livePreview; },
    getOutline: function () {
      if (st.sourceMode && SRCAREA && st.model.source !== SRCAREA.value) syncSourceModel();
      return MD.outline(st.model.blocks);
    },
    countWords: function () { return MD.countWords(getValue()); },
    focusBlock: function (i) {
      if (st.splitMode) {
        if (window.Split && Split.focusBlock) Split.focusBlock(i);
        return;
      }
      if (st.sourceMode && SRCAREA) {
        if (st.model.source !== SRCAREA.value) syncSourceModel();
        var s = starts();
        var pos = Math.max(0, Math.min(s[i] || 0, SRCAREA.value.length));
        SRCAREA.focus();
        SRCAREA.setSelectionRange(pos, pos);
        scrollTextareaTo(SRCAREA, pos, true);
        try { SRCAREA.dispatchEvent(new Event('scroll')); } catch (e) {}
        return;
      }
      exitEdit();
      var el = blockEl(i);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
    activeOutlineIndex: function (items) {
      if (!st.sourceMode || !SRCAREA || !items || !items.length) return -1;
      if (st.model.source !== SRCAREA.value) syncSourceModel();
      var s = starts();
      var mid = SRCAREA.getBoundingClientRect().top + 90;
      var m = openMirror(SRCAREA);
      var best = 0, lo = 0, hi = items.length;
      try {
        while (lo < hi) {
          var k = (lo + hi) >>> 1;
          var pos = s[items[k].index] || 0;
          var p = measureInMirror(m, pos);
          if (p && p.y <= mid) { best = k; lo = k + 1; }
          else hi = k;
        }
      } finally {
        if (m.mirror && m.mirror.parentNode) m.mirror.parentNode.removeChild(m.mirror);
      }
      return best;
    },
    setFocus: function (on) {
      st.focus = !!on;
      document.body.classList.toggle('focus-mode', st.focus);
      refreshFocus();
    },
    setTypewriter: function (on) {
      st.typewriter = !!on;
      document.body.classList.toggle('typewriter-mode', st.typewriter);
      if (st.typewriter && st.editing >= 0) centerCaret();
      refreshFocus();
    },
    isFocus: function () { return st.focus; },
    isTypewriter: function () { return st.typewriter; },
    /* 光标行在视口里的位置（测试与状态栏用） */
    caretRow: function () {
      var ta = srcArea();
      if (!ta || !window.Caret) return null;
      return Caret.measure(ta);
    },
    exportHTML: function () {
      // 分栏、源码模式或块处于未提交编辑态时，#editor 里是停更内容或 <textarea>，直接用当前原文现渲染
      if (st.splitMode && SPLITAREA) return renderHtmlSnapshot(SPLITAREA.value);
      if (st.sourceMode && SRCAREA) return renderHtmlSnapshot(SRCAREA.value);
      if (st.editing >= 0) return renderHtmlSnapshot(getValue());
      return document.getElementById('editor').innerHTML;
    },
    exportHTMLWith: function (cb) {
      var opt = arguments[1];
      var src = null;
      if (st.splitMode && SPLITAREA) src = SPLITAREA.value;
      else if (st.sourceMode && SRCAREA) src = SRCAREA.value;
      else if (st.editing >= 0) src = getValue();
      var wantDark = (opt && opt.dark != null) ? !!opt.dark : null;
      var curDark = false;
      try {
        var bg = getComputedStyle(document.body).backgroundColor || '';
        var cm = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(bg);
        if (cm) curDark = (0.2126 * +cm[1] + 0.7152 * +cm[2] + 0.0722 * +cm[3]) < 128;
      } catch (e) {}
      var needOffscreen = src != null || (wantDark !== null && wantDark !== curDark);
      if (!needOffscreen) {
        var host = document.getElementById('editor');
        if (window.Diagram && Diagram.needsWait && Diagram.needsWait(host)) {
          return Diagram.renderWait(host).then(function () { return cb(host.innerHTML); });
        }
        return cb(host.innerHTML);
      }
      var mdSrc = src != null ? src : getValue();
      var tmp = document.createElement('div');
      tmp.className = 'editor';
      tmp.style.cssText = 'position:fixed;left:-99999px;top:0;width:' + ((ED && ED.clientWidth) || 820) + 'px;visibility:hidden;pointer-events:none;';
      tmp.innerHTML = MD.renderDocument(mdSrc);
      try { if (window.Doc) Doc.decorate(tmp, { skipDiagrams: true }); } catch (e) {}
      var dOpt = wantDark != null ? { dark: wantDark } : undefined;
      try { if (window.Flow) Flow.renderAll(tmp, dOpt); } catch (e) {}
      document.body.appendChild(tmp);
      function finish() {
        var out = tmp.innerHTML;
        if (tmp.parentNode) tmp.parentNode.removeChild(tmp);
        return cb(out);
      }
      if (window.Diagram && Diagram.needsWait && Diagram.needsWait(tmp, dOpt)) {
        return Diagram.renderWait(tmp, dOpt).then(finish, finish);
      }
      try { if (window.Diagram) Diagram.renderAll(tmp, dOpt); } catch (e) {}
      return finish();
    },
    repositionImgBox: refreshImgResizeBox,
    insertAtCaret: insertAtCaret,
    insertMarkdown: insertMarkdown,
    clipboardTarget: clipboardTarget,
    insertBlocks: insertBlocks,
    mapRaw: mapRaw,
    getRaw: function (i) {
      var b = st.model.blocks[i];
      return b ? b.raw : '';
    },
    blockCount: function () { return st.model.blocks.length; },
    selectionContext: selectionContext,
    insertBlockAfter: insertBlockAfter,
    canReplaceInBlock: canReplaceInBlock,
    replaceInBlock: replaceInBlock,
    replaceSourceSelection: replaceSourceSelection,
    replaceEditSelection: replaceEditSelection,
    replaceRawRange: replaceRawRange,
    replaceRawRangeKeepEdit: replaceRawRangeKeepEdit,
    deleteBlock: deleteBlock,
    insertSourceAfterSelection: insertSourceAfterSelection,
    attachSplit: attachSplit,
    setSplitMode: setSplitMode,
    setSplitSource: setSplitSource,
    splitPreviewModel: function () { return parseSplit(SPLITAREA.value); },
    documentGeneration: function () { return documentGeneration; },
    syncSplitModel: syncSplitModel,
    syncSourceModel: syncSourceModel,
    isSplitMode: function () { return st.splitMode; },
    replaceSplitSelection: replaceSplitSelection,
    insertSplitAfterSelection: insertSplitAfterSelection,
    replaceSplitDocRange: replaceSplitDocRange,
    insertSplitDocAfter: insertSplitDocAfter,
    selectionRaw: selectionRaw,
    selectAll: selectAll,
    selectWordAtCaret: selectWordAtCaret,
    selectLineAtCaret: selectLineAtCaret,
    activeTextarea: activeTextarea,
    docSelection: docSelection,
    applyDoc: applyDoc,
    editLocal: editLocal,
    jumpTo: jumpTo,
    search: search,
    revealOffset: revealOffset,
    replaceAt: replaceAt,
    replaceAllMatches: replaceAllMatches,
    getText: function () { return currentText().text; },
    caretRectInTextarea: caretRectInTextarea,
    selectionRectInTextarea: selectionRectInTextarea
  };
})();
