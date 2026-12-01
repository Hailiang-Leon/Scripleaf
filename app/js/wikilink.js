/* ============================================================
 * wikilink.js — wiki 链接的输入辅助与坏链标记
 *
 * 三件事：
 *   1. 在块里敲到 `[[` 时浮出笔记选单，↑↓ 选择、Enter/Tab 插入
 *   2. 渲染后把目标不存在的角标标成虚线（只打开了文件夹时才判断，
 *      否则相对路径本来就可能落在文件夹外）
 *   3. 不做改名跟踪：链接存的是笔记名，文件挪窝后靠「按名字在文件树里找」
 *      兜底（见 ui.js 的 findByTree）
 * ============================================================ */
var _T = (typeof ScripleafI18n !== 'undefined') ? ScripleafI18n.t : function (s) { return s; };
var WikiPick = (function () {
  'use strict';

  var pop = null, open = false, items = [], idx = 0;
  var ta = null, start = 0, query = '', caret = 0;
  var headCache = {};
  var reqSeq = 0;

  function clearCache() {
    headCache = {};
  }

  function box() {
    if (pop) return pop;
    pop = document.createElement('div');
    pop.className = 'wl-pop';
    pop.setAttribute('role', 'listbox');
    document.body.appendChild(pop);
    return pop;
  }

  function notes() {
    var T = window.ScripleafCmd;
    if (!T || !T.listNotes) return [];
    try { return T.listNotes() || []; } catch (e) { return []; }
  }

  /* 插入用：相对路径去掉扩展名（子目录里的笔记才不撞名） */
  function titleOf(rec) {
    return String(rec.rel || rec.name || '').replace(/\.(md|markdown|mdown|txt)$/i, '');
  }

  /* 显示用：只要文件名，目录另外一列 */
  function baseOf(rec) {
    return String(rec.name || rec.rel || '').replace(/\.(md|markdown|mdown|txt)$/i, '');
  }

  function filterNotes(q) {
    var all = notes();
    if (!q) return all.slice(0, 8);
    var lo = q.toLowerCase();
    var head = [], mid = [];
    all.forEach(function (r) {
      var t = titleOf(r).toLowerCase();
      if (t.indexOf(lo) === 0) head.push(r);
      else if (t.indexOf(lo) > 0) mid.push(r);
    });
    return head.concat(mid).slice(0, 8);
  }

  function caretPos() {
    var r = ta.getBoundingClientRect();
    var cs = window.getComputedStyle(ta);
    var lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 15) * 1.6;
    var pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    var line = (ta.value.slice(0, pos).match(/\n/g) || []).length;
    var vh = window.innerHeight;
    var top = r.top + line * lh - (ta.scrollTop || 0) + lh + 4;
    if (top + 200 > vh) top = Math.max(8, r.top + line * lh - (ta.scrollTop || 0) - 204);
    return { top: top, left: r.left + 6, width: Math.min(Math.max(r.width, 180), 360) };
  }

  function currentHeadings(q) {
    var T = window.ScripleafCmd;
    var list = (T && T.noteHeadings) ? T.noteHeadings('') : (window.Editor && Editor.getOutline ? Editor.getOutline() : []);
    if (!Array.isArray(list)) list = [];
    return filterHeadings('', list, q);
  }

  function filterHeadings(notePrefix, heads, hq) {
    var lo = String(hq || '').trim().toLowerCase();
    var out = [], mid = [], used = {};
    var slugFn = window.Doc && Doc.slugify ? Doc.slugify : function (s) { return String(s || '').trim().toLowerCase(); };
    (heads || []).forEach(function (h) {
      var text = String(h && h.text || '').trim();
      if (!text) return;
      var base = slugFn(text), occ = (used[base] || 0) + 1;
      used[base] = occ;
      var anchor = occ > 1 ? (base + '-' + (occ - 1)) : text;
      var tLo = text.toLowerCase();
      var item = {
        kind: 'heading',
        target: notePrefix ? (notePrefix + '#' + anchor) : ('#' + anchor),
        title: text,
        dir: 'H' + (h.level || 1) + (occ > 1 ? ' · #' + occ : '')
      };
      if (!lo || tLo.indexOf(lo) === 0) out.push(item);
      else if (tLo.indexOf(lo) > 0) mid.push(item);
    });
    return out.concat(mid).slice(0, 12);
  }

  function fetchNoteHeadings(notePart) {
    var key = String(notePart || '').trim().toLowerCase();
    if (!key) return Promise.resolve([]);
    if (Object.prototype.hasOwnProperty.call(headCache, key)) {
      return Promise.resolve(headCache[key]);
    }
    var T = window.ScripleafCmd;
    if (!T || !T.noteHeadings) return Promise.resolve([]);
    try {
      return Promise.resolve(T.noteHeadings(notePart)).then(function (list) {
        var arr = Array.isArray(list) ? list : [];
        headCache[key] = arr;
        return arr;
      }).catch(function () { return []; });
    } catch (e) {
      return Promise.resolve([]);
    }
  }

  function noteItems(q) {
    return filterNotes(q).map(function (r) {
      var rel = String(r.rel || '');
      var dir = rel.indexOf('/') >= 0 ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
      return { kind: 'note', target: titleOf(r), title: baseOf(r), dir: dir };
    });
  }

  function resolveItems(q) {
    var hash = q.indexOf('#');
    if (hash < 0) return { items: noteItems(q), pending: false, emptyMsg: '' };
    var notePart = q.slice(0, hash).trim();
    var hq = q.slice(hash + 1);
    if (!notePart) {
      var curHeads = currentHeadings(hq);
      return {
        items: curHeads,
        pending: false,
        emptyMsg: curHeads.length ? '' : _T('这篇文档没有匹配的标题')
      };
    }
    var key = notePart.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(headCache, key)) {
      var list = filterHeadings(notePart, headCache[key], hq);
      return {
        items: list,
        pending: false,
        emptyMsg: list.length ? '' : _T('这篇笔记没有匹配的标题')
      };
    }
    var seq = ++reqSeq;
    fetchNoteHeadings(notePart).then(function () {
      if (open && seq === reqSeq && query.indexOf('#') > 0 &&
          query.slice(0, query.indexOf('#')).trim().toLowerCase() === key) {
        render();
      }
    });
    return { items: [], pending: true, emptyMsg: _T('正在读取标题…') };
  }

  function render() {
    if (window.EmojiPick && EmojiPick.close) EmojiPick.close();
    if (window.QuickInsert && QuickInsert.close) QuickInsert.close();
    var p = box();
    var res = resolveItems(query);
    items = res.items;
    if (idx >= items.length) idx = Math.max(0, items.length - 1);

    var html = '';
    if (!items.length) {
      var empty = res.emptyMsg || (notes().length ? _T('没有匹配的笔记') : _T('打开文件夹后可以从这里选笔记'));
      html = '<div class="wl-empty">' + esc(empty) + '</div>';
    } else {
      items.forEach(function (it, i) {
        var subCls = it.kind === 'heading' ? 'wl-sub' : 'wl-dir';
        html += '<button type="button" class="wl-item' + (i === idx ? ' on' : '') + '" data-i="' + i + '">' +
          '<span class="wl-title">' + esc(it.title) + '</span>' +
          (it.dir ? '<span class="' + subCls + '">' + esc(it.dir) + '</span>' : '') + '</button>';
      });
    }
    p.innerHTML = html;

    var pos = caretPos();
    p.style.top = Math.round(pos.top) + 'px';
    p.style.left = Math.round(pos.left) + 'px';
    p.style.width = Math.round(pos.width) + 'px';
    p.classList.add('on');
    open = true;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function close() {
    open = false;
    items = [];
    ta = null;
    if (pop) pop.classList.remove('on');
  }

  function choose(i) {
    var rec = items[i];
    if (!rec || !ta) return;
    var target = rec.target != null ? rec.target : titleOf(rec);
    var ins = '[[' + target + ']]';
    var v = ta.value;
    var end = ta.selectionStart == null ? v.length : ta.selectionStart;
    // 自动配对已经补出 ]] 时吃掉后面的 ]]，避免写成 [[目标]]]]
    var afterIdx = v.slice(end, end + 2) === ']]' ? end + 2 : end;
    var head = v.slice(0, start) + ins;
    ta.value = head + v.slice(afterIdx);
    var caretAt = head.length;
    try { ta.setSelectionRange(caretAt, caretAt); } catch (e) {}
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    close();
    try { ta.focus(); } catch (e) {}
  }

  /* ---------- 输入触发 ---------- */
  function onInput(e) {
    var t = e.target;
    if (t && t.__live && !t.isConnected && window.Editor && Editor.activeTextarea) {
      var cur = Editor.activeTextarea();
      if (cur) t = cur;
    }
    if (!t || (t.tagName !== 'TEXTAREA' && !t.__live)) return;
    // 块内编辑与分栏源码都支持；整篇源码模式（#source-area）不介入
    if (!t.classList.contains('src') && t.id !== 'split-src') return;
    // 严格模式或关掉了 wiki 链接：[[ 不再是语法，选单也不弹
    var M = window.MD;
    if (M && M.extOn && !M.extOn('wiki')) return close();
    var pos = t.selectionStart;
    if (pos == null) return close();
    var before = t.value.slice(0, pos);
    var m = /(?:^|[^\\])\[\[([^\[\]\n|]*)$/.exec(before);
    if (!m) return close();
    ta = t;
    start = pos - m[1].length - 2;
    query = m[1];
    idx = 0;
    render();
  }

  // 用冒泡阶段监听：让编辑器的 liveTranslate 先把 DOM 差异落成 .value，再读候选不滞后
  document.addEventListener('input', onInput, false);

  document.addEventListener('keydown', function (e) {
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
      // 没匹配就别抢 Enter（回车还是要能正常拆块）
      if (!items.length) return;
      e.preventDefault(); e.stopPropagation();
      choose(idx);
    }
  }, true);

  document.addEventListener('mousedown', function (e) {
    if (!open) return;
    var it = e.target.closest && e.target.closest('.wl-item');
    if (it) {
      e.preventDefault(); e.stopPropagation();
      choose(+it.getAttribute('data-i'));
      return;
    }
    if (pop && pop.contains(e.target)) return;
    close();
  }, true);

  /* ---------- 坏链标记 ---------- */
  function decorateLinks(root) {
    if (!root || !root.querySelectorAll) return 0;
    var all = notes();
    var links = root.querySelectorAll('.wiki-link');
    if (!all.length) {
      // 没打开文件夹：判断不了，别乱标
      Array.prototype.forEach.call(links, function (a) { a.classList.remove('wiki-missing'); });
      return 0;
    }
    var names = {};
    all.forEach(function (r) {
      names[titleOf(r).toLowerCase()] = 1;
      names[String(r.rel || '').replace(/\.(md|markdown|mdown|txt)$/i, '').toLowerCase()] = 1;
    });
    var missing = 0;
    Array.prototype.forEach.call(links, function (a) {
      var t = String(a.getAttribute('data-wiki') || '');
      if (t.charAt(0) === '#') { a.classList.remove('wiki-missing'); return; }
      var filePart = t.indexOf('#') >= 0 ? t.slice(0, t.indexOf('#')).trim() : t;
      if (!filePart) { a.classList.remove('wiki-missing'); return; }
      var key = filePart.replace(/^\.\//, '').replace(/\.(md|markdown|mdown|txt)$/i, '').toLowerCase();
      var ok = !!names[key];
      if (!ok) {
        // 允许只写文件名后半段：[[子目录/笔记]] 对 [[笔记]]
        Object.keys(names).some(function (n) {
          if (n.length > key.length && n.slice(-key.length - 1) === '/' + key) { ok = true; return true; }
          return false;
        });
      }
      a.classList.toggle('wiki-missing', !ok);
      if (!ok) missing++;
    });
    return missing;
  }

  return {
    close: close,
    clearCache: clearCache,
    isOpen: function () { return open; },
    items: function () { return items.slice(); },
    choose: choose,
    decorateLinks: decorateLinks
  };
})();
