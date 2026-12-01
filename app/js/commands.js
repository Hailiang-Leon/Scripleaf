/* ============================================================
 * commands.js — 菜单命令 + 快捷键（与 Typora 的 macOS 默认键位一致）
 *
 * 三层：
 *   1. CmdText：纯文本变换，(v, s, e, …) → { v, s, e }，不碰 DOM，Node 测试直接 require。
 *   2. COMMANDS：命令表。块级命令（标题、列表、代码块…）在「整篇原文 + 绝对选区」上做，
 *      经 Editor.docSelection / applyDoc，渲染 / 源码 / 分栏三种模式同一套逻辑；
 *      行内命令（加粗、下划线…）只改当前编辑面，经 Editor.editLocal。
 *   3. KEYMAP：快捷键 → 命令 id。ui.js 的全局 keydown 先交给 Commands.handleKey()。
 *
 * 原生菜单（main.swift）每一项都调 ScripleafCmd.run('<id>')，和快捷键走同一个入口。
 * ============================================================ */
var _T = (typeof ScripleafI18n !== 'undefined') ? ScripleafI18n.t : function (s) { return s; };

var CmdText = (function () {
  'use strict';

  var HEAD = /^ {0,3}#{1,6}(?:[ \t]+|$)/;
  var QUOTE = /^ {0,3}>[ \t]?/;
  var LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(\[[ xX]\][ \t]+)?/;

  // 选区覆盖的整行范围 [a, b)：选区以换行结尾时不算下一行
  function lineSpan(v, s, e) {
    var a = v.lastIndexOf('\n', s - 1) + 1;
    var ee = (e > s && v.charAt(e - 1) === '\n') ? e - 1 : e;
    var b = v.indexOf('\n', ee);
    if (b < 0) b = v.length;
    return { a: a, b: b };
  }

  /* 逐行改写。fn(line, k, lines) → 新行。
   * 只有光标时，光标按「它所在那一行的长度变化」平移（改动都在行首）；
   * 有选区时，选中改写后的整段。 */
  function mapLines(v, s, e, fn) {
    var sp = lineSpan(v, s, e);
    var lines = v.slice(sp.a, sp.b).split('\n');
    var out = lines.map(function (ln, k) { return fn(ln, k, lines); });
    var mid = out.join('\n');
    var nv = v.slice(0, sp.a) + mid + v.slice(sp.b);
    if (s === e && lines.length === 1) {
      var c = Math.max(sp.a, s + (out[0].length - lines[0].length));
      return { v: nv, s: c, e: c };
    }
    return { v: nv, s: sp.a, e: sp.a + mid.length };
  }

  function headingLevel(line) {
    var m = /^ {0,3}(#{1,6})(?:[ \t]+|$)/.exec(line);
    return m ? m[1].length : 0;
  }

  // ⌘1…⌘6 / ⌘0：设成第 level 级标题（0 = 正文段落）
  function heading(v, s, e, level) {
    return mapLines(v, s, e, function (ln) {
      var body = ln.replace(HEAD, '');
      return level ? '#'.repeat(level) + ' ' + body : body;
    });
  }

  // ⌘= 提升（正文 → H6 → … → H1），⌘- 降低（H1 → … → H6 → 正文）
  function headingStep(v, s, e, dir) {
    return mapLines(v, s, e, function (ln) {
      var lv = headingLevel(ln), next;
      if (dir > 0) next = lv === 0 ? 6 : Math.max(1, lv - 1);
      else next = lv === 0 ? 0 : (lv >= 6 ? 0 : lv + 1);
      var body = ln.replace(HEAD, '');
      return next ? '#'.repeat(next) + ' ' + body : body;
    });
  }

  function toggleQuote(v, s, e) {
    var sp = lineSpan(v, s, e);
    var lines = v.slice(sp.a, sp.b).split('\n');
    var all = lines.every(function (ln) { return !ln.trim() || QUOTE.test(ln); });
    return mapLines(v, s, e, function (ln) {
      if (all) return ln.replace(QUOTE, '');
      return ln.trim() ? '> ' + ln : '>';
    });
  }

  function listKind(ln) {
    var m = LIST.exec(ln);
    if (!m) return '';
    if (m[3]) return 'task';
    return /\d/.test(m[2]) ? 'ol' : 'ul';
  }

  // 新建列表时用的符号（偏好「Markdown → 新建列表」）。只管新建，不改写已有列表。
  var MARK = { bullet: '-', delim: '.' };
  function setMarkers(o) {
    o = o || {};
    if (o.bullet === '-' || o.bullet === '*' || o.bullet === '+') MARK.bullet = o.bullet;
    if (o.delim === '.' || o.delim === ')') MARK.delim = o.delim;
  }
  function marker(kind) {
    if (kind === 'ol') return '1' + MARK.delim + ' ';
    if (kind === 'task') return MARK.bullet + ' [ ] ';
    return MARK.bullet + ' ';
  }

  // 有序 / 无序 / 任务列表：已经全是这种列表就取消，否则统一换成这种
  function setList(v, s, e, kind) {
    var sp = lineSpan(v, s, e);
    var lines = v.slice(sp.a, sp.b).split('\n');
    var filled = lines.filter(function (ln) { return ln.trim(); });
    var off = filled.length > 0 && filled.every(function (ln) { return listKind(ln) === kind; });
    var counters = {};
    return mapLines(v, s, e, function (ln) {
      if (!ln.trim() && lines.length > 1) return ln;
      var m = LIST.exec(ln);
      var indent = m ? m[1] : (/^[ \t]*/.exec(ln)[0]);
      var body = m ? ln.slice(m[0].length) : ln.slice(indent.length).replace(QUOTE, '');
      if (off) return indent + body;
      if (kind === 'ul') return indent + MARK.bullet + ' ' + body;
      if (kind === 'task') return indent + MARK.bullet + ' [ ] ' + body;
      counters[indent] = (counters[indent] || 0) + 1;
      return indent + counters[indent] + MARK.delim + ' ' + body;
    });
  }

  // 列表缩进 / 反缩进：按本行列表标记的宽度（"- " 两格，"1. " 三格）；非列表行不动
  function indentList(v, s, e, dir) {
    return mapLines(v, s, e, function (ln) {
      var m = LIST.exec(ln);
      if (!m) return ln;
      var w = (m[2] + ' ').length;
      if (dir > 0) return ' '.repeat(w) + ln;
      var lead = /^[ \t]*/.exec(ln)[0];
      var cut = Math.min(lead.length, w);
      if (lead.charAt(0) === '\t') cut = 1;
      return ln.slice(cut);
    });
  }

  // 任务状态：勾选 ↔ 取消
  function toggleTaskDone(v, s, e) {
    return mapLines(v, s, e, function (ln) {
      return ln.replace(/^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\]/, function (all, pre, mark) {
        return pre + (mark === ' ' ? '[x]' : '[ ]');
      });
    });
  }

  /* 行内标记：选区已被这对标记包着（在外侧或在选区两端）就去掉，否则包上。
   * 没选东西时插入「标记 + 占位词 + 标记」并选中占位词。 */
  function toggleWrap(v, s, e, before, after, placeholder) {
    var sel = v.slice(s, e);
    if (sel && v.slice(s - before.length, s) === before && v.slice(e, e + after.length) === after &&
        !(before === '*' && v.charAt(s - 2) === '*' && v.slice(s - 3, s) !== '***')) {
      var nv0 = v.slice(0, s - before.length) + sel + v.slice(e + after.length);
      return { v: nv0, s: s - before.length, e: e - before.length };
    }
    if (sel.length >= before.length + after.length && sel.indexOf(before) === 0 &&
        sel.slice(sel.length - after.length) === after &&
        !(before === '*' && sel.indexOf('**') === 0 && sel.indexOf('***') !== 0)) {
      var inner = sel.slice(before.length, sel.length - after.length);
      return { v: v.slice(0, s) + inner + v.slice(e), s: s, e: s + inner.length };
    }
    var body = sel || placeholder || '';
    var nv = v.slice(0, s) + before + body + after + v.slice(e);
    var cs = s + before.length;
    return sel ? { v: nv, s: cs, e: cs + body.length } : { v: nv, s: cs, e: cs + body.length };
  }

  // 行内代码：选区里本身有反引号时用双反引号包，避免提前闭合
  function toggleCode(v, s, e, placeholder) {
    var sel = v.slice(s, e);
    if (sel.indexOf('`') >= 0 && !(sel.charAt(0) === '`' && sel.charAt(sel.length - 1) === '`')) {
      return toggleWrap(v, s, e, '`` ', ' ``', placeholder);
    }
    return toggleWrap(v, s, e, '`', '`', placeholder);
  }

  // ⌘K：[选区](https://)，并选中 URL 方便直接粘贴
  function link(v, s, e, placeholder) {
    var sel = v.slice(s, e);
    var m = /^\[([^\]]*)\]\(([^)]*)\)$/.exec(sel);
    if (m) {   // 已是链接 → 还原成文字
      return { v: v.slice(0, s) + m[1] + v.slice(e), s: s, e: s + m[1].length };
    }
    var text = sel || placeholder;
    var url = /^(https?:\/\/|www\.)\S+$/.test(sel) ? sel : 'https://';
    if (url === sel) text = sel;
    var ins = '[' + text + '](' + url + ')';
    var us = s + text.length + 3;
    return { v: v.slice(0, s) + ins + v.slice(e), s: us, e: us + url.length };
  }

  // 清除格式：去掉选区（没选就是整行）里的行内标记，保留文字；图片不动
  function clearFormat(v, s, e) {
    var a = s, b = e;
    if (a === b) { var sp = lineSpan(v, s, e); a = sp.a; b = sp.b; }
    var t = v.slice(a, b);
    var imgs = [];
    t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, function (m) { imgs.push(m); return '\u0000' + (imgs.length - 1) + '\u0000'; });
    var prev;
    do {
      prev = t;
      t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/<!--([\s\S]*?)-->/g, '$1')
        .replace(/<\/?(?:u|mark|span|b|i|em|strong|sup|sub|kbd|s|del|ins|font|small|big)\b[^>]*>/gi, '')
        .replace(/(\*\*|__|~~|==)(?=\S)([\s\S]*?\S)\1/g, '$2')
        .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, '$1$2')
        .replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?![_\w])/g, '$1$2')
        .replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, function (m0, f, body) { return body.trim() ? body.replace(/^ (.*) $/, '$1') : m0; })
        .replace(/(^|[^~])~(?=\S)([^~]*?\S)~(?!~)/g, '$1$2')
        .replace(/(^|[^^])\^(?=\S)([^^\s]*?)\^/g, '$1$2');
    } while (t !== prev);
    t = t.replace(/\u0000(\d+)\u0000/g, function (m, k) { return imgs[+k]; });
    return { v: v.slice(0, a) + t + v.slice(b), s: a, e: a + t.length };
  }

  /* 块级插入：在当前块之后另起一块（当前行是空行就直接用这一行）。
   * ctx = { blockStart, blockEnd }（渲染态给出当前块范围；源码态按空行切段）。
   * caret：插入后的光标在 block 文本里的偏移（[a, b] 表示选区）。 */
  function paragraphSpan(v, s) {
    var a = v.lastIndexOf('\n\n', s - 1);
    a = a < 0 ? 0 : a + 2;
    var b = v.indexOf('\n\n', s);
    if (b < 0) b = v.length;
    return { a: a, b: b };
  }

  function insertBlock(v, s, e, block, caret, ctx) {
    caret = caret == null ? block.length : caret;
    var c0 = caret instanceof Array ? caret[0] : caret;
    var c1 = caret instanceof Array ? caret[1] : caret;
    if (s < 0) {   // 没在编辑：接到文末
      var sepEnd = !v.trim() ? '' : (/\n\n$/.test(v) ? '' : (/\n$/.test(v) ? '\n' : '\n\n'));
      var base = (v.trim() ? v : '') + sepEnd;
      return { v: base + block + '\n', s: base.length + c0, e: base.length + c1 };
    }
    var sp = lineSpan(v, s, s);
    var line = v.slice(sp.a, sp.b);
    if (!line.trim() && s === e) {
      var before = v.slice(0, sp.a), after = v.slice(sp.b);
      var pre = !before || /\n\n$/.test(before) ? '' : '\n';
      var post = !after ? '\n' : (/^\n\n/.test(after) ? '' : '\n');
      var nv = before + pre + block + post + after;
      var at = before.length + pre.length;
      return { v: nv, s: at + c0, e: at + c1 };
    }
    var end = (ctx && ctx.blockEnd != null && s >= ctx.blockStart && s <= ctx.blockEnd)
      ? ctx.blockEnd : paragraphSpan(v, s).b;
    var head = v.slice(0, end), tail = v.slice(end);
    var gap = /\n\n$/.test(head) ? '' : (/\n$/.test(head) ? '\n' : '\n\n');
    var tailSep = !tail ? '\n' : (/^\n\n/.test(tail) ? '' : (/^\n/.test(tail) ? '\n' : '\n\n'));
    var at2 = head.length + gap.length;
    return { v: head + gap + block + tailSep + tail, s: at2 + c0, e: at2 + c1 };
  }

  // 有选区时用围栏把选中的整行包起来；否则插入空代码块 / 公式块
  function fence(v, s, e, open, close, ctx) {
    if (s >= 0 && s !== e) {
      var sp = lineSpan(v, s, e);
      var body = v.slice(sp.a, sp.b);
      var block = open + '\n' + body + '\n' + close;
      var before = v.slice(0, sp.a), after = v.slice(sp.b);
      var pre = !before || /\n\n$/.test(before) ? '' : (/\n$/.test(before) ? '\n' : '\n\n');
      var post = !after || /^\n\n/.test(after) ? '' : (/^\n/.test(after) ? '\n' : '\n\n');
      var at = before.length + pre.length + open.length + 1;
      return { v: before + pre + block + post + after, s: at, e: at + body.length };
    }
    return insertBlock(v, s, e, open + '\n\n' + close, open.length + 1, ctx);
  }

  // YAML front matter：已有就把光标放进去，没有就在文首加
  function frontMatter(v) {
    if (/^---[ \t]*\n/.test(v)) return { v: v, s: v.indexOf('\n') + 1, e: v.indexOf('\n') + 1 };
    var block = '---\n\n---\n' + (v && !/^\n/.test(v) ? '\n' : '');
    return { v: block + v, s: 4, e: 4 };
  }

  // 脚注：光标处插 [^n]，文末加定义 [^n]: 并把光标放到定义里
  function footnote(v, s, e) {
    var n = 0;
    v.replace(/\[\^(\d+)\]/g, function (m, k) { n = Math.max(n, +k); return m; });
    n += 1;
    var ref = '[^' + n + ']';
    var at = s < 0 ? v.length : e;
    var nv = v.slice(0, at) + ref + v.slice(at);
    var tailSep = /\n\n$/.test(nv) ? '' : (/\n$/.test(nv) ? '\n' : '\n\n');
    var def = '[^' + n + ']: ';
    nv = nv + tailSep + def;
    return { v: nv, s: nv.length, e: nv.length };
  }

  // 在当前段之前 / 之后插一个空段落
  function insertParagraph(v, s, e, where, ctx) {
    if (s < 0) return insertBlock(v, -1, -1, '', 0);
    void e;
    var span = (ctx && ctx.blockEnd != null) ? { a: ctx.blockStart, b: ctx.blockEnd } : paragraphSpan(v, s);
    if (where === 'before') {
      var head = v.slice(0, span.a);
      var lead = !head ? '' : (/\n\n$/.test(head) ? '' : '\n');
      var nv = head + lead + '\n\n' + v.slice(span.a);
      var at = head.length + lead.length;
      return { v: nv, s: at, e: at };
    }
    var head2 = v.slice(0, span.b), tail = v.slice(span.b);
    var nv2 = head2 + '\n\n' + (tail ? '\n' + tail.replace(/^\n+/, '\n') : '');
    var at2 = head2.length + 2;
    return { v: nv2, s: at2, e: at2 };
  }

  // ⌘E 选中样式范围：光标所在的最小一对行内标记；找不到就选词
  var SCOPES = [/\*\*[^*\n]+?\*\*/g, /__[^_\n]+?__/g, /~~[^~\n]+?~~/g, /==[^=\n]+?==/g,
    /`[^`\n]+`/g, /(?:^|[^*])(\*[^*\n]+\*)(?!\*)/g, /\[[^\]\n]*\]\([^)\n]*\)/g,
    /<u>[\s\S]*?<\/u>/g, /<!--[\s\S]*?-->/g, /\$[^$\n]+\$/g];
  function styledScope(v, s, e) {
    var sp = lineSpan(v, s, s);
    var line = v.slice(sp.a, sp.b), cs = s - sp.a, ce = e - sp.a;
    var best = null;
    SCOPES.forEach(function (re) {
      re.lastIndex = 0;
      var m;
      while ((m = re.exec(line))) {
        var txt = m[1] || m[0];
        var st0 = m.index + m[0].length - txt.length;
        var en0 = st0 + txt.length;
        if (st0 <= cs && en0 >= ce && !(st0 === cs && en0 === ce) && (!best || txt.length < best.e - best.s)) {
          best = { s: st0, e: en0 };
        }
        if (m[0].length === 0) re.lastIndex++;
      }
    });
    if (best) return { v: v, s: sp.a + best.s, e: sp.a + best.e };
    return wordAt(v, s);
  }

  function isWordCh(ch) { return /[A-Za-z0-9_À-ɏ一-鿿぀-ヿ가-힯]/.test(ch); }
  function wordAt(v, s) {
    var a = s, b = s;
    while (a > 0 && isWordCh(v.charAt(a - 1))) a--;
    while (b < v.length && isWordCh(v.charAt(b))) b++;
    return { v: v, s: a, e: b };
  }

  // ⌘⇧D 删除光标所在的词（没有词时删一个字符）
  function deleteWord(v, s, e) {
    if (s !== e) return { v: v.slice(0, s) + v.slice(e), s: s, e: s };
    var w = wordAt(v, s);
    if (w.s === w.e) {
      if (s >= v.length) return null;
      return { v: v.slice(0, s) + v.slice(s + 1), s: s, e: s };
    }
    var b = w.e;
    if (v.charAt(b) === ' ') b++;
    return { v: v.slice(0, w.s) + v.slice(b), s: w.s, e: w.s };
  }

  function deleteLine(v, s, e) {
    var sp = lineSpan(v, s, e);
    var a = sp.a, b = sp.b;
    if (b < v.length) b++; else if (a > 0) a--;
    return { v: v.slice(0, a) + v.slice(b), s: Math.min(a, v.length - (b - a)), e: Math.min(a, v.length - (b - a)) };
  }

  /* ---------- 表格源码（实时预览里点进表格后就是这段源码）---------- */
  var TBL_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
  // 光标所在的表格：返回各行的 [起点, 终点)、分隔行下标、光标行下标；不在表格里返回 null
  function tableAt(v, s) {
    var lines = [], a = 0;
    v.split('\n').forEach(function (t) { lines.push({ a: a, b: a + t.length, t: t }); a += t.length + 1; });
    var k = 0;
    while (k < lines.length - 1 && s > lines[k].b) k++;
    if (lines[k].t.indexOf('|') < 0) return null;
    var top = k, bot = k;
    while (top > 0 && lines[top - 1].t.indexOf('|') >= 0) top--;
    while (bot < lines.length - 1 && lines[bot + 1].t.indexOf('|') >= 0) bot++;
    var sep = -1;
    for (var i = top; i <= bot; i++) if (TBL_SEP.test(lines[i].t)) { sep = i; break; }
    if (sep !== top + 1) return null;
    return { lines: lines, top: top, sep: sep, bot: bot, k: k };
  }
  // ⌘E 在表格里：选中光标所在单元格的内容（两侧竖线之间，去掉首尾空格）
  function tableCell(v, s) {
    var t = tableAt(v, s);
    if (!t || t.k === t.sep) return null;
    var L = t.lines[t.k], line = L.t, off = s - L.a;
    var a = line.lastIndexOf('|', off - 1), b = line.indexOf('|', off);
    a = a < 0 ? 0 : a + 1;
    if (b < 0) b = line.length;
    while (a < b && /\s/.test(line[a])) a++;
    while (b > a && /\s/.test(line[b - 1])) b--;
    return { a: L.a + a, b: L.a + b };
  }
  // ⌘⇧⌫ 在表格里：删掉光标所在的数据行（表头和分隔行不删）
  function tableDeleteRow(v, s) {
    var t = tableAt(v, s);
    if (!t || t.k <= t.sep) return null;
    var L = t.lines[t.k];
    var a = L.a, b = L.b < v.length ? L.b + 1 : L.b;
    if (b === L.b && a > 0) a--;                       // 最后一行：连同前面的换行一起去掉
    var nv = v.slice(0, a) + v.slice(b);
    var next = t.k < t.bot ? a : t.lines[t.k - 1].a;    // 光标落到下一行（没有就上一行）开头
    if (next > nv.length) next = nv.length;
    return { v: nv, s: next, e: next };
  }

  // ⌥↑ / ⌥↓ 在表格里：把光标所在的数据行和相邻行互换（表头和分隔行不动）
  //   返回 null = 光标在表头 / 分隔行；{ edge: true } = 已经到头；否则是新文本与光标
  function tableMoveRow(v, s, dir) {
    var t = tableAt(v, s);
    if (!t || t.k <= t.sep) return null;
    var j = t.k + dir;
    if (j <= t.sep || j > t.bot) return { edge: true };
    var A = t.lines[Math.min(t.k, j)], B = t.lines[Math.max(t.k, j)];
    var cur = t.lines[t.k];
    var swapped = B.t + '\n' + A.t;
    var nv = v.slice(0, A.a) + swapped + v.slice(B.b);
    // 光标跟着那一行走：原来在上面那行 → 现在在下面，反过来亦然
    var base = (t.k < j) ? A.a + B.t.length + 1 : A.a;
    var ns = base + (s - cur.a);
    return { v: nv, s: ns, e: ns };
  }

  // ⌥↑ / ⌥↓：把光标所在的整块（段落 / 标题 / 列表 / 代码块 / 表格…）和相邻块互换；
  // 块之间的空行原地不动。parse 默认取 MD.parse（Node 测试里传进来）。
  function moveBlock(v, s, e, dir, parse) {
    parse = parse || (typeof MD !== 'undefined' && MD.parse);
    if (!parse || s < 0) return null;
    var model = parse(v), bl = model.blocks, gaps = model.gaps || [];
    var i = -1, k;
    for (k = 0; k < bl.length; k++) { if (bl[k].start <= s) i = k; else break; }
    if (i < 0) return null;
    var j = i + dir;
    if (j < 0 || j >= bl.length) return { edge: true };
    var order = bl.map(function (b) { return b.raw; });
    var tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    var out = gaps[0] || '', moved = -1;
    for (k = 0; k < order.length; k++) {
      if (k === j) moved = out.length;
      out += order[k] + (gaps[k + 1] || '');
    }
    var off = Math.min(s - bl[i].start, bl[i].raw.length);
    var len = Math.max(0, Math.min((e == null ? s : e) - s, bl[i].raw.length - off));
    return { v: out, s: moved + off, e: moved + off + len };
  }

  return {
    tableMoveRow: tableMoveRow,
    moveBlock: moveBlock,
    tableAt: tableAt,
    tableCell: tableCell,
    tableDeleteRow: tableDeleteRow,
    lineSpan: lineSpan,
    mapLines: mapLines,
    heading: heading,
    headingLevel: headingLevel,
    headingStep: headingStep,
    toggleQuote: toggleQuote,
    setList: setList,
    setMarkers: setMarkers,
    marker: marker,
    listKind: listKind,
    indentList: indentList,
    toggleTaskDone: toggleTaskDone,
    toggleWrap: toggleWrap,
    toggleCode: toggleCode,
    link: link,
    clearFormat: clearFormat,
    paragraphSpan: paragraphSpan,
    insertBlock: insertBlock,
    fence: fence,
    frontMatter: frontMatter,
    footnote: footnote,
    insertParagraph: insertParagraph,
    styledScope: styledScope,
    wordAt: wordAt,
    deleteWord: deleteWord,
    deleteLine: deleteLine
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CmdText;

var Commands = (function () {
  'use strict';
  if (typeof document === 'undefined') return null;

  function Ed() { return window.Editor; }
  function toast(msg) { if (window.ScripleafUI && ScripleafUI.toast) ScripleafUI.toast(msg); }

  /* ---------- 应用一次变换 ---------- */

  // 块级：整篇原文上做
  function doc(fn) {
    var ed = Ed();
    if (!ed || !ed.docSelection) return false;
    var d = ed.docSelection();
    var r = fn(d.text, d.start, d.end, d);
    if (!r) return true;
    ed.applyDoc(r.v, r.s, r.e);
    return true;
  }

  // 行级：在编辑面上就地做（不重建整篇，光标不跳）；没在编辑时退到整篇
  function lines(fn) {
    var ed = Ed();
    if (!ed) return false;
    if (ed.activeTextarea && ed.activeTextarea()) {
      var before = ed.activeTextarea().value;
      ed.editLocal(fn);
      // 块里一改出空行（比如一段变两段），渲染态下需要重新切块
      var ta = ed.activeTextarea();
      if (ta && !ed.isSourceMode() && !ed.isSplitMode() && ta.value !== before && /\n[ \t]*\n/.test(ta.value)) {
        var d = ed.docSelection();
        ed.applyDoc(d.text, d.start, d.end);
      }
      return true;
    }
    return false;
  }

  // 行内：只改当前编辑面；没在编辑任何地方就提示
  function inline(fn) {
    var ed = Ed();
    if (!ed || !ed.activeTextarea || !ed.activeTextarea()) {
      toast(_T('先把光标放进正文'));
      return false;
    }
    ed.editLocal(fn);
    return true;
  }

  /* ---------- 剪贴板 ---------- */
  function copyText(txt, okMsg) {
    var done = function () { if (okMsg) toast(okMsg); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done).catch(function () { legacyCopy(txt); done(); });
    } else { legacyCopy(txt); done(); }
  }
  function legacyCopy(txt) {
    var ta = document.createElement('textarea');
    ta.value = txt;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }
  function selectedMarkdown() {
    var ed = Ed();
    var md = '';
    try { md = ed.selectionRaw(); } catch (e) {}
    return md;
  }

  /* ---------- 表格 / 代码块的「当前对象」：最近一次点过的单元格、代码块 ---------- */
  var lastCell = null, lastCode = -1;
  document.addEventListener('mousedown', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var cell = t.closest('#editor td, #editor th');
    if (cell) {
      var blk = cell.closest('.blk[data-i]');
      lastCell = blk ? {
        i: parseInt(blk.getAttribute('data-i'), 10),
        r: parseInt(cell.getAttribute('data-r'), 10),
        c: parseInt(cell.getAttribute('data-c'), 10)
      } : null;
    }
    var cb = t.closest('#editor .blk[data-i]');
    if (cb && /^\s{0,3}(```|~~~)/.test((Ed() && Ed().getRaw(+cb.getAttribute('data-i'))) || '')) {
      lastCode = +cb.getAttribute('data-i');
    }
  }, true);

  function currentCell() {
    // 正在编辑的单元格优先（用 Tab 在格子间移动时没有 mousedown）
    var ae = document.activeElement, td = ae && ae.closest && ae.closest('#editor td, #editor th');
    var blk = td && td.closest('.blk[data-i]');
    if (blk) lastCell = {
      i: parseInt(blk.getAttribute('data-i'), 10),
      r: parseInt(td.getAttribute('data-r'), 10),
      c: parseInt(td.getAttribute('data-c'), 10)
    };
    if (!lastCell || !window.Table) { toast(_T('先点一下表格里的单元格')); return null; }
    var raw = Ed().getRaw(lastCell.i) || '';
    if (raw.indexOf('|') < 0) { toast(_T('先点一下表格里的单元格')); return null; }
    return lastCell;
  }
  function moveAt(dir) {
    var ed = Ed();
    if (!ed) return;
    // 菜单把 ⌥↑ / ⌥↓ 抢先接走了，代码块里「移动当前行」得在这里接回去
    var noop = function () {};
    if (window.Code && Code.handleKey && Code.handleKey({
      key: dir < 0 ? 'ArrowUp' : 'ArrowDown', altKey: true, metaKey: false, ctrlKey: false, shiftKey: false,
      preventDefault: noop, stopPropagation: noop
    })) return;
    var ta = ed.activeTextarea && ed.activeTextarea();
    if (ta && T.tableAt(ta.value, ta.selectionStart)) {
      var r = T.tableMoveRow(ta.value, ta.selectionStart, dir);
      if (!r) { toast(_T('表头不能移动')); return; }
      if (r.edge) { toast(dir < 0 ? _T('已经在第一行') : _T('已经在最后一行')); return; }
      ed.editLocal(function () { return r; });
      return;
    }
    var edge = false;
    doc(function (v, s, e) {
      if (s < 0) return null;
      var m = T.moveBlock(v, s, e, dir);
      if (!m) return null;
      if (m.edge) { edge = true; return null; }
      return m;
    });
    if (edge) toast(dir < 0 ? _T('已经是第一块') : _T('已经是最后一块'));
  }

  function tableOp(fn) {
    var c = currentCell();
    if (!c) return;
    fn(c);
  }
  function moveTableRow(c, d) {
    var m = Table.modelOf(c.i);
    if (!m || c.r < 0) return;
    if (Table.moveRow(m, c.r, c.r + d)) { Table.apply(c.i, m); lastCell.r = Math.max(0, Math.min(m.rows.length - 1, c.r + d)); }
  }
  function moveTableCol(c, d) {
    var m = Table.modelOf(c.i);
    if (!m) return;
    if (Table.moveCol(m, c.c, c.c + d)) { Table.apply(c.i, m); lastCell.c = Math.max(0, Math.min(m.head.length - 1, c.c + d)); }
  }

  function codeCtx() {
    var ed = Ed();
    var st = ed.getState();
    var i = -1;
    if (st.editing >= 0 && /^\s{0,3}(```|~~~)/.test(ed.getRaw(st.editing) || '')) i = st.editing;
    else if (lastCode >= 0 && /^\s{0,3}(```|~~~)/.test(ed.getRaw(lastCode) || '')) i = lastCode;
    if (i < 0 || !window.Code) { toast(_T('先点一下代码块')); return null; }
    var raw = ed.getRaw(i);
    var rg = Code.bodyRange(raw);
    if (!rg) return null;
    return { i: i, raw: raw, body: raw.slice(rg.start, rg.end), lang: rg.sp.lang, line: 0 };
  }

  /* ---------- 命令表 ---------- */
  var T = CmdText;
  var UI = function () { return window.ScripleafCmd || {}; };

  var COMMANDS = {
    // 段落
    'heading-0': function () { return lines(function (v, s, e) { return T.heading(v, s, e, 0); }); },
    'heading-up': function () { return lines(function (v, s, e) { return T.headingStep(v, s, e, 1); }); },
    'heading-down': function () { return lines(function (v, s, e) { return T.headingStep(v, s, e, -1); }); },
    'table': function () {
      if (!window.Table) return;
      var st = Ed().getState();
      Table.insertTableDialog(st && st.editing >= 0 ? st.editing : Ed().blockCount() - 1);
    },
    'math-block': function () { return doc(function (v, s, e, d) { return T.fence(v, s, e, '$$', '$$', d); }); },
    'code-fence': function () {
      // 偏好里的默认语言：新建的围栏直接带上（已有的代码块不动）
      var lang = UI().defaultCodeLang ? UI().defaultCodeLang() : '';
      return doc(function (v, s, e, d) { return T.fence(v, s, e, '```' + lang, '```', d); });
    },
    'quote': function () { return lines(T.toggleQuote) || doc(function (v, s, e, d) { return T.insertBlock(v, s, e, '> ', 2, d); }); },
    'ol': function () { return lines(function (v, s, e) { return T.setList(v, s, e, 'ol'); }) || doc(function (v, s, e, d) { return T.insertBlock(v, s, e, T.marker('ol'), 3, d); }); },
    'ul': function () { return lines(function (v, s, e) { return T.setList(v, s, e, 'ul'); }) || doc(function (v, s, e, d) { return T.insertBlock(v, s, e, T.marker('ul'), 2, d); }); },
    'task': function () { return lines(function (v, s, e) { return T.setList(v, s, e, 'task'); }) || doc(function (v, s, e, d) { return T.insertBlock(v, s, e, T.marker('task'), 6, d); }); },
    'task-toggle': function () { return lines(T.toggleTaskDone); },
    'indent': function () { return lines(function (v, s, e) { return T.indentList(v, s, e, 1); }); },
    'outdent': function () { return lines(function (v, s, e) { return T.indentList(v, s, e, -1); }); },
    'para-before': function () { return doc(function (v, s, e, d) { return T.insertParagraph(v, s, e, 'before', d.blockEnd != null ? d : null); }); },
    'para-after': function () { return doc(function (v, s, e, d) { return T.insertParagraph(v, s, e, 'after', d.blockEnd != null ? d : null); }); },
    'link-ref': function () { return doc(function (v, s, e, d) { return T.insertBlock(v, s, e, '[ref]: https://', [1, 4], d); }); },
    'footnote': function () { return doc(function (v, s, e) { return T.footnote(v, s, e); }); },
    'hr': function () { return doc(function (v, s, e, d) { return T.insertBlock(v, s, e, '---', 3, d); }); },
    'toc': function () { return doc(function (v, s, e, d) { return T.insertBlock(v, s, e, '[TOC]', 5, d); }); },
    'front-matter': function () { return doc(function (v) { return T.frontMatter(v); }); },
    'alert-note': function () { return alert('NOTE'); },
    'alert-tip': function () { return alert('TIP'); },
    'alert-important': function () { return alert('IMPORTANT'); },
    'alert-warning': function () { return alert('WARNING'); },
    'alert-caution': function () { return alert('CAUTION'); },

    // 格式
    'strong': function () { return inline(function (v, s, e) { return T.toggleWrap(v, s, e, '**', '**', _T('粗体')); }); },
    'emphasis': function () { return inline(function (v, s, e) { return T.toggleWrap(v, s, e, '*', '*', _T('斜体')); }); },
    'underline': function () { return inline(function (v, s, e) { return T.toggleWrap(v, s, e, '<u>', '</u>', _T('下划线')); }); },
    'code': function () { return inline(function (v, s, e) { return T.toggleCode(v, s, e, _T('代码')); }); },
    'strike': function () { return inline(function (v, s, e) { return T.toggleWrap(v, s, e, '~~', '~~', _T('删除线')); }); },
    'highlight': function () { return inline(function (v, s, e) { return T.toggleWrap(v, s, e, '==', '==', _T('高亮')); }); },
    'comment': function () { return inline(function (v, s, e) { return T.toggleWrap(v, s, e, '<!-- ', ' -->', _T('注释')); }); },
    'link': function () { return inline(function (v, s, e) { return T.link(v, s, e, _T('链接文字')); }); },
    'image': function () { if (UI().insertImage) UI().insertImage(); },
    'clear-format': function () { return inline(T.clearFormat); },

    // 编辑
    'copy-md': function () {
      var md = selectedMarkdown();
      if (!md) { toast(_T('先选中一段内容')); return; }
      copyText(md, _T('已复制为 Markdown'));
    },
    'copy-plain': function () {
      var md = selectedMarkdown();
      if (!md) { toast(_T('先选中一段内容')); return; }
      var txt = (window.MD && MD.htmlText) ? MD.htmlText(MD.renderDocument(md)).replace(/\n{3,}/g, '\n\n').trim() : md;
      copyText(txt, _T('已复制为纯文本'));
    },
    'copy-html': function () {
      var md = selectedMarkdown();
      if (!md) { toast(_T('先选中一段内容')); return; }
      copyText(window.MD ? MD.renderDocument(md) : md, _T('已复制 HTML 代码'));
    },
    'select-all': function () {
      if (UI().selectAll) UI().selectAll();
      else if (Ed().selectAll) Ed().selectAll();
    },
    'select-block': function () {
      var ed = Ed(), ta = ed.activeTextarea && ed.activeTextarea();
      if (!ta) return;
      if (ed.isSourceMode() || ed.isSplitMode()) {
        var p = T.paragraphSpan(ta.value, ta.selectionStart);
        ta.setSelectionRange(p.a, p.b);
      } else ta.setSelectionRange(0, ta.value.length);
    },
    'select-line': function () { if (Ed().selectLineAtCaret) Ed().selectLineAtCaret(); },
    'select-scope': function () {
      // 表格里：⌘E = 选中当前单元格（Typora 的「选中单元格」）
      var ae = document.activeElement;
      if (ae && ae.classList && ae.classList.contains('tbl-cell-input') && ae.select) { ae.select(); return; }
      var ta = Ed().activeTextarea && Ed().activeTextarea();
      if (!ta) return;
      var cell = T.tableCell(ta.value, ta.selectionStart);
      if (cell) { ta.setSelectionRange(cell.a, cell.b); return; }
      var r = T.styledScope(ta.value, ta.selectionStart, ta.selectionEnd);
      if (r) ta.setSelectionRange(r.s, r.e);
    },
    'select-word': function () { if (Ed().selectWordAtCaret) Ed().selectWordAtCaret(); },
    'jump-top': function () { Ed().jumpTo('start'); },
    'jump-bottom': function () { Ed().jumpTo('end'); },
    'jump-selection': function () {
      var d = Ed().docSelection();
      if (d.start >= 0) Ed().revealOffset(d.start, d.end - d.start);
    },
    'delete-word': function () { return inline(T.deleteWord); },
    'delete-line': function () { return lines(T.deleteLine); },
    'delete-block': function () {
      var st = Ed().getState();
      if (st.editing >= 0 && !Ed().isSourceMode() && !Ed().isSplitMode()) Ed().deleteBlock(st.editing);
      else doc(function (v, s) {
        if (s < 0) return null;
        var p = T.paragraphSpan(v, s);
        var b = p.b < v.length ? p.b + 2 : p.b;
        return { v: v.slice(0, p.a) + v.slice(b), s: p.a, e: p.a };
      });
    },

    // ⌥↑ / ⌥↓：代码块里移动当前行；表格里移动当前数据行；其余整块上下换位
    'move-up': function () { moveAt(-1); },
    'move-down': function () { moveAt(1); },

    // 表格（作用于最近点过的单元格）
    'table-row-above': function () { tableOp(function (c) { Table.insertRow(c.i, c.r, false); }); },
    'table-row-below': function () { tableOp(function (c) { Table.insertRow(c.i, c.r, true); }); },
    'table-col-before': function () { tableOp(function (c) { Table.insertCol(c.i, c.c, false); }); },
    'table-col-after': function () { tableOp(function (c) { Table.insertCol(c.i, c.c, true); }); },
    'table-row-up': function () { tableOp(function (c) { moveTableRow(c, -1); }); },
    'table-row-down': function () { tableOp(function (c) { moveTableRow(c, 1); }); },
    'table-col-left': function () { tableOp(function (c) { moveTableCol(c, -1); }); },
    'table-col-right': function () { tableOp(function (c) { moveTableCol(c, 1); }); },
    'table-delete-row': function () {
      // 表格处于源码状态（实时预览点进去 / 源码模式 / 分栏）：按光标所在行删
      var ta = Ed().activeTextarea && Ed().activeTextarea();
      if (ta && T.tableAt(ta.value, ta.selectionStart)) { Ed().editLocal(T.tableDeleteRow); return; }
      tableOp(function (c) { Table.deleteRow(c.i, c.r); });
    },
    'table-delete-col': function () { tableOp(function (c) { Table.deleteCol(c.i, c.c); }); },
    'table-copy': function () { tableOp(function (c) { copyText(Ed().getRaw(c.i), _T('已复制表格')); }); },
    'table-prettify': function () {
      tableOp(function (c) {
        var m = Table.modelOf(c.i);
        if (m && !Table.apply(c.i, m)) toast(_T('表格源码已经是整齐的'));
      });
    },
    'table-delete': function () { tableOp(function (c) { Table.deleteTable(c.i); lastCell = null; }); },

    // 代码工具（作用于正在编辑或最近点过的代码块）
    'code-copy': function () { var c = codeCtx(); if (c) Code.runCmd(c, 'copy'); },
    'code-reindent': function () { var c = codeCtx(); if (c) Code.runCmd(c, 'reindent'); },

    // 视图
    'sidebar': function () { if (UI().toggleSidebar) UI().toggleSidebar(); },
    'panel-outline': function () { if (UI().showPanel) UI().showPanel('outline'); },
    'panel-links': function () { if (UI().showPanel) UI().showPanel('links'); },
    'panel-files': function () { if (UI().showPanel) UI().showPanel('files'); },
    'panel-search': function () { if (window.Workbench) Workbench.openSearch(); },
    'source': function () { if (UI().toggleSource) UI().toggleSource(); },
    'split': function () { if (UI().toggleSplit) UI().toggleSplit(); },
    'focus': function () { if (UI().toggleFocus) UI().toggleFocus(); },
    'typewriter': function () { if (UI().toggleTypewriter) UI().toggleTypewriter(); },
    'readonly': function () { if (UI().toggleReadOnly) UI().toggleReadOnly(); },
    'strict': function () { if (UI().toggleStrict) UI().toggleStrict(); },
    'zoom-in': function () { if (UI().zoom) UI().zoom(10); },
    'zoom-out': function () { if (UI().zoom) UI().zoom(-10); },
    'zoom-reset': function () { if (UI().zoom) UI().zoom(0); },
    'next-doc': function () { if (UI().nextTab) UI().nextTab(); },

    // 文件 / 查找（ui.js 里已有实现，这里只做菜单入口）
    'new-window': function () { if (UI().newWindow) UI().newWindow(); },
    'open-quickly': function () { if (window.Workbench) Workbench.openQuick(); },
    'print': function () { if (UI().print) UI().print(); },
    'paste-plain': function () { if (UI().pastePlain) UI().pastePlain(); },
    'find': function () { if (UI().find) UI().find(); },
    'find-next': function () { if (UI().findStep) UI().findStep(1); },
    'find-prev': function () { if (UI().findStep) UI().findStep(-1); },
    'replace': function () { if (UI().findReplace) UI().findReplace(); },

    // 主题（与 Typora 同名的六个内置主题）
    'theme-github': function () { theme('github'); },
    'theme-night': function () { theme('night'); },
    'theme-newsprint': function () { theme('newsprint'); },
    'theme-pixyll': function () { theme('pixyll'); },
    'theme-whitey': function () { theme('whitey'); },
    'theme-gothic': function () { theme('gothic'); }
  };

  function theme(id) { if (UI().setTheme) UI().setTheme(id); }

  /* 原生菜单里走 selector 的文件类命令（新建、保存、导出……）：自定义快捷键要能用同一个 run(id)
   * 触发，这里把它们接到 ScripleafCmd 上。菜单本身仍调原来的 selector，行为不变。 */
  [['new', 'newDoc'], ['new-tab', 'newTab'], ['open', 'open'], ['reopen-closed', 'reopenClosed'],
   ['save', 'save'], ['save-as', 'saveAs'], ['close-tab', 'closeTab'], ['import', 'importFile'],
   ['export-pdf', 'exportPDF'], ['export-html', 'exportHTML'], ['export-docx', 'exportDocx'],
   ['insert-image', 'insertImage']].forEach(function (p) {
    if (COMMANDS[p[0]]) return;
    COMMANDS[p[0]] = function () { var f = UI()[p[1]]; if (typeof f === 'function') f(); };
  });
  if (!COMMANDS['export-odt']) {
    COMMANDS['export-odt'] = function () { var f = UI().exportDoc; if (typeof f === 'function') f('odt'); };
  }

  for (var lv = 1; lv <= 6; lv++) {
    (function (n) {
      COMMANDS['heading-' + n] = function () { return lines(function (v, s, e) { return T.heading(v, s, e, n); }); };
    })(lv);
  }

  function alert(kind) {
    return doc(function (v, s, e, d) {
      var block = '> [!' + kind + ']\n> ';
      return T.insertBlock(v, s, e, block, block.length, d);
    });
  }

  var READONLY_ALLOW = {
    'new': 1, 'new-tab': 1, 'new-window': 1, 'open': 1, 'open-quickly': 1, 'reopen-closed': 1,
    'save': 1, 'save-as': 1, 'export-pdf': 1, 'export-html': 1, 'export-docx': 1, 'export-odt': 1,
    'print': 1, 'close-tab': 1, 'copy-plain': 1, 'copy-md': 1, 'copy-html': 1,
    'select-all': 1, 'select-block': 1, 'select-line': 1, 'select-scope': 1, 'select-word': 1,
    'jump-top': 1, 'jump-selection': 1, 'jump-bottom': 1,
    'find': 1, 'find-next': 1, 'find-prev': 1, 'code-copy': 1, 'table-copy': 1,
    'sidebar': 1, 'panel-outline': 1, 'panel-links': 1, 'panel-files': 1, 'panel-search': 1,
    'source': 1, 'split': 1, 'focus': 1, 'typewriter': 1, 'readonly': 1, 'strict': 1,
    'zoom-reset': 1, 'zoom-in': 1, 'zoom-out': 1, 'next-doc': 1
  };

  function run(id) {
    var fn = COMMANDS[id];
    if (!fn) return false;
    var ed = Ed();
    if (ed && ed.isReadOnly && ed.isReadOnly() && !READONLY_ALLOW[id] && String(id).indexOf('theme-') !== 0) {
      toast(_T('当前为只读模式，无法编辑'));
      return true;
    }
    try { fn(); } catch (err) { if (window.console) console.error('command ' + id, err); }
    return true;
  }

  /* ---------- 快捷键（Typora macOS 默认）----------
   * 键：c = ⌘，a = ⌥，s = ⇧，t = ⌃；后面跟 e.code（物理键位，不受输入法/布局影响）。
   * 只列和编辑内容相关、需要在前端处理的；文件、导出、查找等仍在 ui.js。 */
  var KEYMAP = {
    'c+Digit0': 'heading-0', 'c+Digit1': 'heading-1', 'c+Digit2': 'heading-2', 'c+Digit3': 'heading-3',
    'c+Digit4': 'heading-4', 'c+Digit5': 'heading-5', 'c+Digit6': 'heading-6',
    'c+Equal': 'heading-up', 'c+Minus': 'heading-down',
    'ca+KeyT': 'table', 'ca+KeyC': 'code-fence', 'ca+KeyB': 'math-block', 'ca+KeyQ': 'quote',
    'ca+KeyO': 'ol', 'ca+KeyU': 'ul', 'ca+KeyX': 'task', 'ca+Minus': 'hr',
    'c+BracketLeft': 'indent', 'c+BracketRight': 'outdent',
    'c+KeyB': 'strong', 'c+KeyI': 'emphasis', 'c+KeyU': 'underline',
    'cs+Backquote': 'code', 'st+Backquote': 'strike', 'cs+KeyH': 'highlight',
    't+Minus': 'comment', 'c+KeyK': 'link', 'c+Backslash': 'clear-format',
    'cs+KeyC': 'copy-md',
    'c+KeyE': 'select-scope', 'cs+KeyD': 'delete-word', 'c+KeyJ': 'jump-selection',
    'c+ArrowUp': 'jump-top', 'c+ArrowDown': 'jump-bottom',
    'a+ArrowUp': 'move-up', 'a+ArrowDown': 'move-down',
    'cs+KeyL': 'sidebar', 'ct+Digit1': 'panel-outline', 'ct+Digit2': 'panel-links',
    'ct+Digit3': 'panel-files', 'ca+Slash': 'split',
    'F8': 'focus', 'F9': 'typewriter', 'ca+KeyR': 'readonly',
    'ct+Equal': 'zoom-in', 'ct+Minus': 'zoom-out', 'ct+Digit0': 'zoom-reset',
    'c+Backquote': 'next-doc'
  };

  // e.code 是物理键位（不受 ⌥ 产生的特殊字符、输入法影响）；合成事件没有 code 时按 e.key 推出来
  var KEY_CODE = { '=': 'Equal', '+': 'Equal', '-': 'Minus', '_': 'Minus', '[': 'BracketLeft', '{': 'BracketLeft',
    ']': 'BracketRight', '}': 'BracketRight', '\\': 'Backslash', '|': 'Backslash', '/': 'Slash', '?': 'Slash',
    '`': 'Backquote', '~': 'Backquote', ',': 'Comma', '.': 'Period' };
  function codeOf(e) {
    if (e.code) return e.code;
    var k = e.key || '';
    if (/^[a-z]$/i.test(k)) return 'Key' + k.toUpperCase();
    if (/^[0-9]$/.test(k)) return 'Digit' + k;
    return KEY_CODE[k] || k;
  }
  function comboOf(e) {
    var m = '';
    if (e.metaKey) m += 'c';
    if (e.altKey) m += 'a';
    if (e.shiftKey) m += 's';
    if (e.ctrlKey) m += 't';
    return (m ? m + '+' : '') + codeOf(e);
  }

  // 不处理的场景：输入框（查找栏、对话框、偏好面板）里的按键交还给它们
  function inForeignField(e) {
    var t = e.target;
    if (!t || !t.closest) return false;
    if (/^(INPUT|SELECT)$/.test(t.tagName)) return true;   // 表格单元格输入框、查找栏、对话框
    if (t.closest('#editor, #source-area, #split-src')) return false;
    if (t === document.body || t === document.documentElement) return false;
    return /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable;
  }

  // ⌘↑ / ⌘↓ 在源码、分栏、多行块里原生就是跳到开头 / 结尾；只在渲染态接管
  var RENDER_ONLY = { 'jump-top': 1, 'jump-bottom': 1 };

  function renderOnlyNow(id) {
    var ed = Ed();
    return !!(RENDER_ONLY[id] && ed && (ed.isSourceMode() || ed.isSplitMode()));
  }

  function handleKey(e) {
    if (e.defaultPrevented || e.isComposing) return false;
    var id = KEYMAP[comboOf(e)];
    if (!id) return false;
    return handleId(id, e, false);
  }

  /* 按键已经确定对应命令 id（默认表或用户自定义的快捷键）时的统一出口。
   * appScope：文件 / 查找这类命令在输入框里也执行（和 ui.js 原来的处理一致） */
  function handleId(id, e, appScope) {
    if (!COMMANDS[id]) return false;
    if (!appScope && inForeignField(e)) return false;
    if (renderOnlyNow(id)) return false;
    e.preventDefault();
    run(id);
    return true;
  }

  return {
    run: run,
    handleKey: handleKey,
    handleId: handleId,
    inForeignField: inForeignField,
    renderOnlyNow: renderOnlyNow,
    has: function (id) { return !!COMMANDS[id]; },
    ids: function () { return Object.keys(COMMANDS); },
    keymap: KEYMAP,
    comboOf: comboOf
  };
})();
