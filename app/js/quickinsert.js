/* ============================================================
 * quickinsert.js — `@` 快速插入菜单
 *
 * 在一行的行首（前面只有空白）敲 `@`，弹出一份「插入什么」的清单：
 * 标题、列表、引用、代码块、表格、公式、分割线、脚注、提示块……
 * 继续敲字母筛选，↑↓ 选择，Enter/Tab 插入，Esc 关掉。
 * 交互与 emoji.js 的 `:smile` 补全同一套，样式复用 .emoji-pop。
 *
 * 判定刻意保守，免得吃掉正常的 `@`：
 *   - 只在行首触发（`a@b.com`、行中间的 `@user` 都不弹）
 *   - 围栏代码块里不弹
 *   - 查询里敲了空格、或者没有任何匹配项，菜单自己关掉，`@` 原样留下
 * ============================================================ */
var _T = (typeof ScripleafI18n !== 'undefined') ? ScripleafI18n.t : function (s) { return s; };
(function (root, factory) {
  var api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QuickInsert = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var enabled = true;
  var pop = null, open = false, items = [], idx = 0;
  var ta = null, start = 0;

  /* 条目：k 关键字（小写，空格分隔，含英文名）、label 显示名、ch 左侧小图标、
   * text 要插入的文本，其中 ‸ 标记插入后光标落点（没有就落在末尾）。 */
  var ITEMS = [
    { id: 'h1', ch: 'H1', label: '一级标题', k: 'h1 heading title 标题 一级', text: '# ‸' },
    { id: 'h2', ch: 'H2', label: '二级标题', k: 'h2 heading 标题 二级', text: '## ‸' },
    { id: 'h3', ch: 'H3', label: '三级标题', k: 'h3 heading 标题 三级', text: '### ‸' },
    { id: 'h4', ch: 'H4', label: '四级标题', k: 'h4 heading 标题 四级', text: '#### ‸' },
    { id: 'h5', ch: 'H5', label: '五级标题', k: 'h5 heading 标题 五级', text: '##### ‸' },
    { id: 'h6', ch: 'H6', label: '六级标题', k: 'h6 heading 标题 六级', text: '###### ‸' },
    { id: 'ul', ch: '•', label: '无序列表', k: 'ul list bullet unordered 列表 无序', text: '- ‸' },
    { id: 'ol', ch: '1.', label: '有序列表', k: 'ol list ordered number 列表 有序', text: '1. ‸' },
    { id: 'todo', ch: '☐', label: '任务列表', k: 'todo task checkbox check 任务 待办', text: '- [ ] ‸' },
    { id: 'quote', ch: '❝', label: '引用', k: 'quote blockquote 引用', text: '> ‸' },
    { id: 'callout', ch: '!', label: '提示块', k: 'callout alert note tip warning 提示 警告', text: '> [!NOTE]\n> ‸' },
    { id: 'code', ch: '</>', label: '代码块', k: 'code fence codeblock 代码', text: '```\n‸\n```' },
    { id: 'table', ch: '▦', label: '表格', k: 'table 表格', text: '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| ‸ |  |  |' },
    { id: 'math', ch: '∑', label: '公式块', k: 'math formula equation latex katex 公式 数学', text: '$$\n‸\n$$' },
    { id: 'chem', ch: '⚗', label: '化学式块', k: 'chem chemistry mhchem ce 化学', text: '$$\n\\ce{‸}\n$$' },
    { id: 'mermaid', ch: '◇', label: '流程图 (Mermaid)', k: 'mermaid diagram flowchart chart graph 图表 流程图', text: '```mermaid\ngraph TD\n  A[开始] --> B[‸]\n```' },
    { id: 'hr', ch: '—', label: '分割线', k: 'hr rule divider line separator 分割线 分隔', text: '---\n‸' },
    { id: 'footnote', ch: '†', label: '脚注', k: 'footnote note 脚注', text: '[^‸]: ' },
    { id: 'toc', ch: '☰', label: '目录', k: 'toc contents outline 目录', text: '[TOC]\n‸' },
    { id: 'yaml', ch: '⋯', label: 'YAML 头信息', k: 'yaml front matter frontmatter meta 头信息', text: '---\n‸\n---' },
    { id: 'image', ch: '▣', label: '图片', k: 'image img picture photo 图片', text: '![‸]()' }
  ];

  /* ---------------------------------------------------------- 纯函数 */

  // 光标前的文本里找 `@查询`；只认行首。返回 { start, query } 或 null
  function triggerAt(text, pos) {
    var before = String(text == null ? '' : text).slice(0, pos);
    var m = /(^|\n)([ \t]{0,3})@([^\s@]{0,20})$/.exec(before);
    if (!m) return null;
    var qlen = m[3].length;
    return { start: pos - qlen - 1, query: m[3] };
  }

  // 围栏代码块里不弹：从头逐行数围栏
  function inFence(text, pos) {
    var t = String(text == null ? '' : text);
    var lines = t.slice(0, pos).split('\n');
    lines.pop();
    var fence = null;
    for (var i = 0; i < lines.length; i++) {
      var fm = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i]);
      if (!fm) continue;
      var ch = fm[1].charAt(0);
      if (fence === null) fence = ch; else if (ch === fence) fence = null;
    }
    return fence !== null;
  }

  // 按查询筛选（匹配显示名、英文关键字；空查询给全部）。前缀命中排前面
  function filter(q, list, tr) {
    q = String(q == null ? '' : q).toLowerCase();
    tr = tr || function (s) { return s; };
    list = list || ITEMS;
    if (!q) return list.slice();
    var out = [];
    list.forEach(function (it, order) {
      var label = String(tr(it.label)).toLowerCase();
      var words = (it.k + ' ' + label).split(/\s+/);
      var rank = -1;
      for (var i = 0; i < words.length; i++) {
        if (words[i] === q) { rank = 0; break; }
        if (words[i].indexOf(q) === 0) rank = rank < 0 || rank > 1 ? 1 : rank;
      }
      if (rank < 0 && (label.indexOf(q) >= 0 || it.k.indexOf(q) >= 0)) rank = 2;
      if (rank >= 0) out.push({ it: it, rank: rank, order: order });
    });
    out.sort(function (a, b) { return a.rank - b.rank || a.order - b.order; });
    return out.map(function (o) { return o.it; });
  }

  // 把条目文本套进原文：替换 [start, end) 并算出光标位置
  function apply(value, start, end, item) {
    var text = String(item.text);
    var mark = text.indexOf('‸');
    var body = mark < 0 ? text : text.slice(0, mark) + text.slice(mark + 1);
    var head = value.slice(0, start) + body;
    return {
      value: head + value.slice(end),
      caret: mark < 0 ? head.length : start + mark
    };
  }

  /* ---------------------------------------------------------- 视图 */
  function doc() { return root.document; }

  function box() {
    if (pop) return pop;
    pop = doc().createElement('div');
    pop.className = 'emoji-pop qi-pop';
    pop.setAttribute('role', 'listbox');
    doc().body.appendChild(pop);
    return pop;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function place() {
    var r = ta.getBoundingClientRect();
    var cs = root.getComputedStyle(ta);
    var lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 15) * 1.6;
    var pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    var line = (ta.value.slice(0, pos).match(/\n/g) || []).length;
    var top = r.top + line * lh - (ta.scrollTop || 0) + lh + 4;
    if (top + 264 > root.innerHeight) top = Math.max(8, r.top + line * lh - (ta.scrollTop || 0) - 268);
    return { top: top, left: r.left + 6, width: Math.min(Math.max(r.width, 220), 300) };
  }

  function render() {
    var p = box();
    if (idx >= items.length) idx = Math.max(0, items.length - 1);
    p.innerHTML = items.map(function (it, i) {
      return '<button type="button" class="emoji-item' + (i === idx ? ' on' : '') + '" data-i="' + i + '">' +
        '<span class="emoji-ch qi-ch">' + esc(it.ch) + '</span>' +
        '<span class="qi-name">' + esc(_T(it.label)) + '</span></button>';
    }).join('');
    var pos = place();
    p.style.top = Math.round(pos.top) + 'px';
    p.style.left = Math.round(pos.left) + 'px';
    p.style.width = Math.round(pos.width) + 'px';
    p.classList.add('on');
    var cur = p.querySelector('.emoji-item.on');
    if (cur && cur.scrollIntoView) { try { cur.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
    open = true;
  }

  function close() {
    open = false; items = []; ta = null;
    if (pop) pop.classList.remove('on');
  }

  function choose(i) {
    var it = items[i];
    if (!it || !ta) return;
    var end = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    var r = apply(ta.value, start, end, it);
    var t = ta;
    // 排版状态下的 contenteditable 会吞掉行尾的普通空格（「## 」后面敲字没反应），
    // 手敲时浏览器给的是 NBSP —— 光标紧贴行尾的那个空格也换成 NBSP
    if (t.__live && r.caret > 0 && r.value.charAt(r.caret - 1) === ' ' &&
        (r.caret === r.value.length || r.value.charAt(r.caret) === '\n')) {
      r.value = r.value.slice(0, r.caret - 1) + '\u00a0' + r.value.slice(r.caret);
    }
    ta.value = r.value;
    try { ta.setSelectionRange(r.caret, r.caret); } catch (e) {}
    ta.dispatchEvent(new root.Event('input', { bubbles: true }));
    close();
    try { t.focus(); t.setSelectionRange(r.caret, r.caret); } catch (e) {}
    // 插入多行内容后，块常常会换成另一种元素（段落 → 代码块 / 表格的 textarea），
    // 编辑器会把光标恢复到旧位置；等它重绘完，再把光标放到模板里标记的地方
    var fix = function () {
      var cur = doc().activeElement;
      if (!cur || String(cur.value).replace(/\u00a0/g, ' ') !== r.value.replace(/\u00a0/g, ' ')) return;
      try { cur.setSelectionRange(r.caret, r.caret); } catch (e) {}
    };
    if (root.requestAnimationFrame) root.requestAnimationFrame(function () { fix(); root.setTimeout(fix, 0); });
    else root.setTimeout(fix, 0);
  }

  function onInput(e) {
    if (!enabled) return;
    var t = e.target;
    // 块内编辑可能是 textarea，也可能是排版状态下的 contenteditable（带 __live 的 value 垫片）
    if (!t || (t.tagName !== 'TEXTAREA' && !t.__live)) return close();
    if (!t.classList.contains('src') && t.id !== 'split-src') return;
    // 别和别的补全抢
    if (root.EmojiPick && root.EmojiPick.isOpen && root.EmojiPick.isOpen()) return close();
    if (root.WikiPick && root.WikiPick.isOpen && root.WikiPick.isOpen()) return close();
    var pos = t.selectionStart;
    if (pos == null) return close();
    var tr = triggerAt(t.value, pos);
    if (!tr || inFence(t.value, pos)) return close();
    var hits = filter(tr.query, ITEMS, _T);
    if (!hits.length) return close();
    ta = t; start = tr.start; idx = 0; items = hits;
    render();
  }

  if (root.document && root.document.addEventListener) boot();

  function boot() {
    // 冒泡阶段：排版状态下块的 value 垫片要等编辑器自己的 input 处理完才是最新的，
    // 捕获阶段读到的会慢一个字符
    doc().addEventListener('input', onInput, false);
    doc().addEventListener('keydown', function (e) {
      if (!open) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!items.length) return;
        e.preventDefault(); e.stopPropagation();
        idx = (idx + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
        render();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        if (!items.length) return;
        e.preventDefault(); e.stopPropagation();
        choose(idx);
      }
    }, true);
    doc().addEventListener('mousedown', function (e) {
      if (!open) return;
      var it = e.target.closest && e.target.closest('.qi-pop .emoji-item');
      if (it) { e.preventDefault(); e.stopPropagation(); choose(+it.getAttribute('data-i')); return; }
      if (pop && pop.contains(e.target)) return;
      close();
    }, true);
  }

  return {
    ITEMS: ITEMS,
    triggerAt: triggerAt,
    inFence: inFence,
    filter: filter,
    apply: apply,
    isOpen: function () { return open; },
    setEnabled: function (on) { enabled = !!on; if (!enabled) close(); },
    choose: choose,
    close: close
  };
});
