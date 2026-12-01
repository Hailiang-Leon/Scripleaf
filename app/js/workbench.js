/* ============================================================
 * workbench.js — 文件工作区：最近文件（Open Quickly 用）/ Open Quickly / 全局搜索 /
 *                文件树右键操作 / 目录变动监视 / 草稿恢复
 *
 * 全部能力都通过 ui.js 传进来的 adapter 落地，自身不直接改编辑器状态，
 * 这样 Node 单测里也能只测纯函数（fuzzy）。
 * ============================================================ */
var _T = (typeof ScripleafI18n !== 'undefined') ? ScripleafI18n.t : function (s) { return s; };
(function (root, factory) {
  var api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Workbench = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var A = null;                       // adapter（由 ui.js 注入）
  var watchTimer = null;
  var lastSig = '';
  var searchCache = {};               // path -> content
  var pal = { open: false, items: [], idx: 0 };
  var gs = { open: false, q: '', caseSensitive: false, wholeWord: false, regex: false, hits: [], busy: false };
  var RECENT_KEY = 'scripleaf.recent';
  var LEGACY_DRAFT_KEY = 'scripleaf.draft';
  var DRAFT_PREFIX = 'scripleaf.draft.';

  function d() { return root.document; }
  function $(id) { var doc = d(); return doc ? doc.getElementById(id) : null; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg, action) { if (A && A.toast) A.toast(msg, action); }

  /* ---------------------------------------------------------- 纯函数（可单测） */

  // 子序列模糊匹配：连续命中、词首命中加分
  function fuzzyScore(query, text) {
    var q = String(query || '').toLowerCase().replace(/\s+/g, '');
    var t = String(text || '').toLowerCase();
    if (!q) return 1;
    var qi = 0, score = 0, streak = 0, last = -2;
    for (var i = 0; i < t.length && qi < q.length; i++) {
      if (t[i] === q[qi]) {
        qi++;
        streak = (last === i - 1) ? streak + 1 : 1;
        score += 2 + streak * 2;
        if (i === 0 || /[\/\-_. ]/.test(t[i - 1])) score += 6;   // 词首
        last = i;
      }
    }
    if (qi < q.length) return 0;                                  // 没匹配全
    return score - Math.max(0, t.length - q.length) * 0.02;
  }



  /* ---------------------------------------------------------- 最近文件 */

  var RECENT_MAX = 30;

  /* 统一形状：老数据没有 pinned/pinTs，补默认值；顺带去重（同路径只留第一条）。 */
  function normRecent(arr) {
    if (!Array.isArray(arr)) return [];
    var seen = {}, out = [];
    arr.forEach(function (x) {
      if (!x || !x.path) return;
      var p = String(x.path);
      if (seen[p]) return;
      seen[p] = 1;
      out.push({
        path: p,
        name: String(x.name || p.split('/').pop() || p),
        ts: +x.ts || 0,
        pinned: !!x.pinned,
        pinTs: +x.pinTs || 0
      });
    });
    return out;
  }

  /* 固定项置顶（最近固定的在前），其余按打开时间倒序。 */
  function sortedRecent(arr) {
    return normRecent(arr).sort(function (a, b) {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.pinned) return (b.pinTs || b.ts) - (a.pinTs || a.ts);
      return b.ts - a.ts;
    });
  }

  /* 上限只吃「未固定」的：固定项无论多久都留着，但整体仍封顶 RECENT_MAX。 */
  function capRecent(arr) {
    var list = sortedRecent(arr);
    var pins = list.filter(function (x) { return x.pinned; }).slice(0, RECENT_MAX);
    var rest = list.filter(function (x) { return !x.pinned; })
      .slice(0, Math.max(0, RECENT_MAX - pins.length));
    return pins.concat(rest);
  }

  /* 打开/切到某个文件：刷新时间戳，保留原有的固定状态。 */
  function touchRecent(arr, path, name, now) {
    if (!path) return normRecent(arr);
    var list = normRecent(arr), hit = null;
    list = list.filter(function (x) {
      if (x.path === path) { hit = x; return false; }
      return true;
    });
    list.push({
      path: String(path),
      name: String(name || (hit && hit.name) || String(path).split('/').pop()),
      ts: now || Date.now(),
      pinned: !!(hit && hit.pinned),
      pinTs: (hit && hit.pinTs) || 0
    });
    return capRecent(list);
  }

  /* 切换固定。不在列表里的路径不会被凭空加进来。 */
  function togglePinned(arr, path, now) {
    var list = normRecent(arr).map(function (x) {
      if (x.path !== path) return x;
      return {
        path: x.path, name: x.name, ts: x.ts,
        pinned: !x.pinned, pinTs: x.pinned ? 0 : (now || Date.now())
      };
    });
    return sortedRecent(list);
  }

  function isPinned(arr, path) {
    return normRecent(arr).some(function (x) { return x.path === path && x.pinned; });
  }

  function readRecent() {
    try {
      var raw = root.localStorage.getItem(RECENT_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return sortedRecent(arr);
    } catch (e) { return []; }
  }

  function writeRecent(arr) {
    try {
      root.localStorage.setItem(RECENT_KEY, JSON.stringify(capRecent(arr)));
    } catch (e) {}
  }

  /* 偏好「文件 → 记录最近打开的文件」关掉时不再写入（已有记录保留，可在菜单里清除） */
  var RECORD = true;
  function setRecordRecent(on) { RECORD = on !== false; }

  /* 偏好「文件 → 文件树」：排序。原生侧给的是按名字排好的原始树（含 mtime），
   * 这里出一棵新树，不改入参。变空的文件夹一起去掉（和原生侧「只列含 Markdown 的文件夹」一致）。 */
  function arrangeTree(nodes, o) {
    o = o || {};
    var byTime = o.sort === 'mtime', desc = o.order === 'desc', dirsFirst = o.foldersFirst !== false;
    function cmp(a, b) {
      if (dirsFirst && (a.type === 'dir') !== (b.type === 'dir')) return a.type === 'dir' ? -1 : 1;
      var d = byTime ? (a.mtime || 0) - (b.mtime || 0)
        : String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' });
      if (!d) d = String(a.name) < String(b.name) ? -1 : (String(a.name) > String(b.name) ? 1 : 0);
      return desc ? -d : d;
    }
    function walk(list, prefix) {
      var out = [];
      (list || []).forEach(function (n) {
        var rel = prefix ? prefix + '/' + n.name : n.name;
        var copy = {};
        for (var k in n) if (k !== 'children') copy[k] = n[k];
        if (n.type === 'dir') {
          copy.children = walk(n.children, rel);
          if (!copy.children.length) return;
        }
        out.push(copy);
      });
      return out.sort(cmp);
    }
    return walk(nodes, '');
  }

  function addRecent(path, name) {
    if (!path || !RECORD) return;
    writeRecent(touchRecent(readRecent(), path, name));
  }





  function timeAgo(ts) {
    var s = Math.max(0, (Date.now() - (ts || 0)) / 1000);
    if (s < 60) return _T('刚刚');
    if (s < 3600) return Math.floor(s / 60) + _T(' 分钟前');
    if (s < 86400) return Math.floor(s / 3600) + _T(' 小时前');
    if (s < 86400 * 30) return Math.floor(s / 86400) + _T(' 天前');
    var dt = new Date(ts);
    return (dt.getMonth() + 1) + '/' + dt.getDate();
  }

  /* ---------------------------------------------------------- 通用浮层 */

  function openOverlay(id) {
    var el = $(id);
    if (!el) return;
    el.classList.add('show');
    el.setAttribute('aria-hidden', 'false');
  }

  function closeOverlay(id) {
    var el = $(id);
    if (!el) return;
    el.classList.remove('show');
    el.setAttribute('aria-hidden', 'true');
  }

  function anyOverlayOpen() {
    return pal.open || gs.open;
  }

  /* ---------------------------------------------------------- Open Quickly */

  function allNotes() {
    var notes = (A && A.notes && A.notes()) || [];
    var recent = readRecent();
    var seen = {}, out = [];
    recent.forEach(function (r) {
      if (seen[r.path]) return;
      seen[r.path] = 1;
      out.push({ name: r.name, path: r.path, rel: r.path, mtime: r.ts, recent: true });
    });
    notes.forEach(function (n) {
      if (seen[n.path]) return;
      seen[n.path] = 1;
      out.push(n);
    });
    return out;
  }

  function renderPalette() {
    var box = $('palette-list');
    if (!box) return;
    if (!pal.items.length) {
      box.innerHTML = _T('<div class="ovl-empty">没有匹配的文件') +
        (A && A.root() ? '' : _T('（先打开一个文件夹）')) + '</div>';
      return;
    }
    box.innerHTML = pal.items.map(function (n, k) {
      return '<button class="ovl-item' + (k === pal.idx ? ' active' : '') + '" data-k="' + k + '">' +
        '<span class="ovl-name">' + esc(n.name) + '</span>' +
        '<span class="ovl-sub">' + esc(n.rel || n.path) + '</span></button>';
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('.ovl-item'), function (el) {
      el.addEventListener('click', function () { palChoose(+el.getAttribute('data-k')); });
    });
    var act = box.querySelector('.ovl-item.active');
    if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
  }

  function palFilter() {
    var q = ($('palette-q') || {}).value || '';
    var list = allNotes().map(function (n) {
      var rel = n.rel || n.path;
      var best = Math.max(fuzzyScore(q, n.name), fuzzyScore(q, rel) - 4);
      return { n: n, s: best };
    }).filter(function (x) { return x.s > 0; })
      .sort(function (a, b) { return b.s - a.s; })
      .slice(0, 60)
      .map(function (x) { return x.n; });
    pal.items = list;
    pal.idx = 0;
    renderPalette();
  }

  function openQuick() {
    pal.open = true;
    openOverlay('palette');
    var q = $('palette-q');
    q.value = '';
    palFilter();
    q.focus();
  }

  function closeQuick() {
    pal.open = false;
    closeOverlay('palette');
  }

  function palChoose(k) {
    var n = pal.items[k];
    if (!n) return;
    closeQuick();
    if (A && A.open) A.open(n.path);
  }

  /* ---------------------------------------------------------- 全局搜索 */

  function gsOpt() {
    return { caseSensitive: gs.caseSensitive, wholeWord: gs.wholeWord, regex: gs.regex };
  }

  function readNote(path) {
    if (searchCache[path] != null) return Promise.resolve(searchCache[path]);
    if (root.Bridge && root.Bridge.available && root.Bridge.readText) {
      return root.Bridge.readText(path).then(function (r) {
        searchCache[path] = (r && r.content) || '';
        return searchCache[path];
      }).catch(function () { return ''; });
    }
    return Promise.resolve('');
  }

  function openSearch() {
    gs.open = true;
    openOverlay('gsearch');
    var q = $('gs-q');
    q.focus();
    q.select();
    runSearch();
  }

  function closeSearch() {
    gs.open = false;
    closeOverlay('gsearch');
  }

  function runSearch() {
    var q = ($('gs-q') || {}).value || '';
    gs.q = q;
    var box = $('gs-list');
    var cnt = $('gs-count');
    if (!q.trim()) {
      box.innerHTML = _T('<div class="ovl-empty">输入关键词，或在结果里回车跳转</div>');
      if (cnt) cnt.textContent = '';
      return;
    }
    var notes = (A && A.notes && A.notes()) || [];
    if (!notes.length) {
      box.innerHTML = _T('<div class="ovl-empty">先打开一个文件夹（⌘O）才能跨文件搜索</div>');
      if (cnt) cnt.textContent = '';
      return;
    }
    gs.busy = true;
    box.innerHTML = _T('<div class="ovl-empty">搜索中…</div>');
    var hits = [];
    var seq = notes.slice(0, 500);
    var i = 0;

    function step() {
      if (i >= seq.length || hits.length >= 300 || !gs.open) {
        gs.busy = false;
        gs.hits = hits;
        renderSearch();
        return;
      }
      var n = seq[i++];
      readNote(n.path).then(function (text) {
        if (text) {
          var re;
          try { re = MD().findAll(text, q, gsOpt()); } catch (e) { re = null; }
          if (re === null) {
            box.innerHTML = _T('<div class="ovl-empty">正则有误</div>');
            gs.busy = false;
            return;
          }
          re.slice(0, 20).forEach(function (m) {
            var ls = text.lastIndexOf('\n', m.start - 1) + 1;
            var le = text.indexOf('\n', m.end); if (le < 0) le = text.length;
            hits.push({
              path: n.path, name: n.name, start: m.start, end: m.end,
              line: text.slice(0, m.start).split('\n').length,
              text: text.slice(ls, le).trim().slice(0, 220)
            });
          });
        }
        step();
      });
    }
    step();
  }

  function renderSearch() {
    var box = $('gs-list');
    var cnt = $('gs-count');
    if (!box) return;
    if (!gs.hits.length) {
      box.innerHTML = _T('<div class="ovl-empty">没有匹配</div>');
      if (cnt) cnt.textContent = _T('0 处');
      return;
    }
    if (cnt) cnt.textContent = gs.hits.length + _T(' 处');
    var html = '', last = '';
    gs.hits.forEach(function (h, k) {
      if (h.path !== last) {
        last = h.path;
        html += '<div class="gs-file">' + esc(h.name) + '</div>';
      }
      html += '<button class="gs-hit" data-k="' + k + '">' +
        '<span class="gs-line">' + h.line + '</span>' +
        '<span class="gs-text">' + esc(h.text) + '</span></button>';
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('.gs-hit'), function (el) {
      el.addEventListener('click', function () { gsChoose(+el.getAttribute('data-k')); });
    });
    var first = box.querySelector('.gs-hit');
    if (first) first.classList.add('active');
  }

  function gsChoose(k) {
    var h = gs.hits[k];
    if (!h) return;
    closeSearch();
    if (A && A.open) {
      A.open(h.path, h.start, h.end - h.start);
    }
  }

  /* ---------------------------------------------------------- 文件树右键 */

  function bindTreeMenu() {
    var tree = $('tree');
    if (!tree) return;
    tree.addEventListener('contextmenu', function (e) {
      var item = e.target.closest && e.target.closest('[data-path]');
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      showCtx(item.getAttribute('data-path'), item.getAttribute('data-dir') === '1', e.clientX, e.clientY);
    });
  }

  function showMenu(items, x, y) {
    var menu = $('ctxmenu');
    if (!menu || !Array.isArray(items)) return;
    menu.innerHTML = items.map(function (it, k) {
      if (!it || it[0] === '—') return '<div class="ctx-sep"></div>';
      var cls = 'ctx-item' + (it[2] === 'danger' ? ' danger' : '');
      var dis = it[3] ? ' disabled' : '';
      return '<button class="' + cls + '" data-k="' + k + '"' + dis + '>' + esc(it[0]) + '</button>';
    }).join('');
    Array.prototype.forEach.call(menu.querySelectorAll('.ctx-item'), function (el) {
      el.addEventListener('click', function () {
        if (el.disabled) return;
        var it = items[+el.getAttribute('data-k')];
        hideCtx();
        if (it && it[1]) it[1]();
      });
    });
    menu.classList.add('show');
    menu.setAttribute('aria-hidden', 'false');
    var w = menu.offsetWidth || 180;
    var h = menu.offsetHeight || 160;
    menu.style.left = Math.max(4, Math.min(x, (root.innerWidth || 1200) - w - 10)) + 'px';
    menu.style.top = Math.max(4, Math.min(y, (root.innerHeight || 800) - h - 10)) + 'px';
  }

  function showCtx(path, isDir, x, y) {
    if (!$('ctxmenu')) return;
    var dir = isDir ? path : path.replace(/\/[^/]+$/, '');
    var items = [];
    if (isDir) {
      items.push([_T('新建 Markdown 文件'), function () { newEntry(dir, false); }]);
      items.push([_T('新建文件夹'), function () { newEntry(dir, true); }]);
      items.push(['—']);
    }
    items.push([_T('重命名…'), function () { renameEntry(path); }]);
    if (!isDir) items.push([_T('创建副本'), function () { dupEntry(path); }]);
    if (root.Bridge && root.Bridge.chooseFolder) {
      items.push([_T('移动到…'), function () { moveEntry(path); }]);
    }
    items.push([_T('在 Finder 中显示'), function () {
      if (root.Bridge && root.Bridge.available) root.Bridge.reveal(path);
    }]);
    items.push([_T('复制路径'), function () {
      if (root.Bridge && root.Bridge.available) root.Bridge.copy(path);
      else if (root.navigator && root.navigator.clipboard) root.navigator.clipboard.writeText(path);
      toast(_T('已复制路径'));
    }]);
    items.push(['—']);
    items.push([_T('移到废纸篓'), function () { trashEntry(path); }, 'danger']);
    showMenu(items, x, y);
  }

  function hideCtx() {
    var menu = $('ctxmenu');
    if (!menu) return;
    menu.classList.remove('show');
    menu.setAttribute('aria-hidden', 'true');
  }

  function promptText(title, value) {
    return new Promise(function (resolve) {
      var d0 = d();
      var mask = d0.createElement('div');
      mask.className = 'tbl-dlg-mask';
      mask.innerHTML = '<div class="tbl-dlg"><div class="tbl-dlg-title">' + esc(title) + '</div>' +
        '<input id="wb-prompt" class="wb-prompt" type="text" value="' + esc(value || '') + '">' +
        _T('<div class="tbl-dlg-actions"><button id="wb-cancel" class="tbl-dlg-btn">取消</button>') +
        _T('<button id="wb-ok" class="tbl-dlg-btn primary">确定</button></div></div>');
      d0.body.appendChild(mask);
      var ip = mask.querySelector('#wb-prompt');
      setTimeout(function () { ip.focus(); ip.select(); }, 0);
      function done(v) { if (mask.parentNode) mask.parentNode.removeChild(mask); resolve(v); }
      mask.querySelector('#wb-cancel').addEventListener('click', function () { done(null); });
      mask.querySelector('#wb-ok').addEventListener('click', function () { done(ip.value.trim() || null); });
      mask.addEventListener('mousedown', function (e) { if (e.target === mask) done(null); });
      mask.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); done(ip.value.trim() || null); }
        if (e.key === 'Escape') { e.preventDefault(); done(null); }
      });
    });
  }

  /* ------------------------------------------------ 文件操作撤销
   * 每个成功的文件操作都记一条 { label, run }，run 里带逆操作。
   * 设计约束：
   *   · 撤销也是文件操作，失败要把原因说清楚（废纸篓被清空、原位置被占用…）
   *   · 撤销正在编辑的文件的重命名时，要把编辑器也切回旧路径
   *   · 栈有上限（20），超出丢最旧的——与 closedStack 一致
   */
  var fsUndo = [];
  var FS_UNDO_MAX = 20;

  function pushUndo(entry) {
    if (!entry || typeof entry.run !== 'function') return;
    fsUndo.push(entry);
    if (fsUndo.length > FS_UNDO_MAX) fsUndo.shift();
  }

  function canUndoFileOp() { return fsUndo.length > 0; }

  function lastUndoLabel() { return fsUndo.length ? fsUndo[fsUndo.length - 1].label : ''; }

  function undoFileOp() {
    if (!fsUndo.length) { toast(_T('没有可撤销的文件操作')); return Promise.resolve(false); }
    var entry = fsUndo.pop();
    return Promise.resolve()
      .then(entry.run)
      .then(function () {
        refreshTree();
        toast(_T('已撤销：') + entry.label);
        return true;
      })
      .catch(function (e) {
        toast(_T('撤销失败：') + (e && e.message ? e.message : e));
        return false;
      });
  }

  // 操作成功后统一出口：刷树 + 带撤销按钮的提示
  function doneWithUndo(label, entry, msg) {
    pushUndo(entry);
    refreshTree();
    toast(msg || (_T('已') + label), { label: _T('撤销'), fn: undoFileOp });
  }

  /* 文件 / 文件夹在磁盘上改了路径：打开着它的标签（含文件夹里的文件）跟着换路径，
   * 否则下次保存会把旧路径又写回来。没有 A.retarget（旧适配器 / 测试桩）时退回 reopen。 */
  function followTabs(from, to) {
    if (!from || !to || from === to) return;
    if (A && A.retarget) { A.retarget(from, to); return; }
    if (A && A.current && A.current() === from) A.reopen(to);
  }

  /* 把文件移到别的文件夹（chooseFolder 选目录 → fsMoveTo） */
  function moveEntry(path) {
    if (!root.Bridge || !root.Bridge.available) { toast(_T('需要桌面版应用')); return; }
    if (!root.Bridge.chooseFolder) { toast(_T('当前版本不支持选择文件夹')); return; }
    var oldDir = path.replace(/\/[^/]+$/, '');
    root.Bridge.chooseFolder().then(function (dir) {
      if (!dir) return;
      if (dir === oldDir) { toast(_T('文件夹没变')); return; }
      root.Bridge.fsMoveTo(path, dir).then(function (r) {
        var to = (r && r.path) || (dir + '/' + path.split('/').pop());
        followTabs(path, to);
        doneWithUndo(_T('移动到 ') + dir.split('/').pop(), {
          label: _T('移动 ') + path.split('/').pop(),
          run: function () {
            return root.Bridge.fsMoveTo(to, oldDir).then(function (r2) {
              followTabs(to, (r2 && r2.path) || (oldDir + '/' + path.split('/').pop()));
            });
          }
        }, _T('已移动到 ') + dir.split('/').pop());
        syncRefsAfterMove(path, to);
      }).catch(function (e) { toast(_T('移动失败：') + (e.message || e)); });
    }).catch(function () {});
  }

  function newEntry(dir, isFolder) {
    if (!root.Bridge || !root.Bridge.available) { toast(_T('需要桌面版应用')); return; }
    promptText(isFolder ? _T('新建文件夹') : _T('新建 Markdown 文件'), isFolder ? _T('未命名文件夹') : _T('未命名.md')).then(function (name) {
      if (!name) return;
      if (!isFolder && !/\.(md|markdown|txt)$/i.test(name)) name += '.md';
      root.Bridge.fsNew(dir, name, isFolder).then(function (r) {
        var p = r && r.path;
        doneWithUndo(_T('新建'), {
          label: _T('新建 ') + name,
          run: function () { return root.Bridge.fsTrash(p); }
        });
        if (!isFolder && p) A.open(p);
      }).catch(function (e) { toast(_T('创建失败：') + (e.message || e)); });
    });
  }

  function renameEntry(path) {
    if (!root.Bridge || !root.Bridge.available) { toast(_T('需要桌面版应用')); return; }
    var old = path.split('/').pop();
    promptText(_T('重命名'), old).then(function (name) {
      if (!name || name === old) return;
      root.Bridge.fsRename(path, name).then(function (r) {
        var to = r && r.path;
        followTabs(path, to);
        doneWithUndo(_T('重命名'), {
          label: _T('重命名 ') + old,
          run: function () {
            return root.Bridge.fsRename(to, old).then(function (r2) {
              // 打开着这个文件的标签跟着切回旧路径，别让它指向一个不存在的文件
              followTabs(to, r2 && r2.path);
            });
          }
        });
        syncRefsAfterMove(path, to);
      }).catch(function (e) { toast(_T('重命名失败：') + (e.message || e)); });
    });
  }

  function dupEntry(path) {
    if (!root.Bridge || !root.Bridge.available) { toast(_T('需要桌面版应用')); return; }
    root.Bridge.fsDuplicate(path).then(function (r) {
      doneWithUndo(_T('创建副本'), {
        label: _T('创建副本 ') + path.split('/').pop(),
        run: function () { return root.Bridge.fsTrash(r && r.path); }
      });
    }).catch(function (e) { toast(_T('复制失败：') + (e.message || e)); });
  }

  function trashEntry(path) {
    if (!root.Bridge || !root.Bridge.available) { toast(_T('需要桌面版应用')); return; }
    root.Bridge.confirm(_T('把「') + path.split('/').pop() + _T('」移到废纸篓？'), _T('可在废纸篓里恢复。')).then(function (ok) {
      if (!ok) return;
      root.Bridge.fsTrash(path).then(function (r) {
        var trashPath = r && r.trashPath;
        if (A && A.removed) A.removed(path);
        doneWithUndo(_T('移到废纸篓'), {
          label: _T('废纸篓 ') + path.split('/').pop(),
          run: function () {
            if (!root.Bridge.fsRestore) throw new Error(_T('当前版本不支持从废纸篓恢复'));
            return root.Bridge.fsRestore(trashPath, path);
          }
        });
      }).catch(function (e) { toast(_T('删除失败：') + (e.message || e)); });
    });
  }

  function refreshTree() {
    if (A && A.reloadTree) A.reloadTree();
  }

  /* ---------------------------------------------------------- 目录变动监视 */

  function signature(tree) {
    var out = [];
    (function walk(nodes) {
      (nodes || []).forEach(function (n) {
        out.push(n.path + ':' + (n.mtime || 0) + ':' + (n.size || 0));
        if (n.children) walk(n.children);
      });
    })(tree || []);
    return out.join('|');
  }

  function startWatch() {
    if (watchTimer) clearInterval(watchTimer);
    if (!root.Bridge || !root.Bridge.available) return;
    watchTimer = setInterval(function () {
      var r = A && A.root && A.root();
      if (!r || gs.busy || (root.document && root.document.hidden)) return;
      root.Bridge.fsList(r).then(function (res) {
        var sig = signature(res && res.tree);
        if (!lastSig) { lastSig = sig; return; }
        if (sig !== lastSig) {
          lastSig = sig;
          searchCache = {};
          refreshTree();
        }
      }).catch(function () {});
    }, 4000);
  }

  function noteSig(tree) { lastSig = signature(tree); searchCache = {}; }

  /* ---------------------------------------------------------- 反向链接 */
  function normAbs(p) {
    return String(p || '').replace(/\/+/g, '/');
  }

  function stripMdExt(s) {
    return String(s || '').replace(/\.(md|markdown|mdown|txt)$/i, '');
  }

  function decodeLink(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }

  // Build the old workspace even when reloadTree has already replaced fromPath with toPath.
  // Preserve record order: findByTree uses the first exact title, then the first suffix.
  function wikiResolutionPaths(notes, targetPath, movedTo) {
    var paths = [], seen = Object.create(null);
    (notes || []).forEach(function (n) {
      if (!n || !n.path) return;
      var p = normAbs(n.path);
      if (movedTo && p === movedTo) p = targetPath;
      if (!seen[p]) { seen[p] = true; paths.push(p); }
    });
    if (targetPath && !seen[targetPath]) paths.push(targetPath);
    return paths;
  }

  function wikiRefMatches(refTarget, targetNorm, notePath, rootPath, paths) {
    var t = String(refTarget || '').split('|')[0].split('#')[0].trim();
    if (!t) return false;
    var existing = new Set(paths);
    var dirs = [];
    if (notePath) dirs.push(normAbs(notePath).replace(/\/[^/]+$/, ''));
    if (rootPath && dirs.indexOf(rootPath) < 0) dirs.push(rootPath);
    var names = /\.[a-z0-9]+$/i.test(t.split('/').pop()) ? [t] : [t, t + '.md'];
    var candidates = t.charAt(0) === '/' ? [t] : [];
    dirs.forEach(function (dir) {
      names.forEach(function (name) { candidates.push(resolveLink(name, dir + '/_index.md', rootPath)); });
    });
    for (var i = 0; i < candidates.length; i++) {
      var candidate = normAbs(candidates[i]);
      if (existing.has(candidate)) return candidate === targetNorm;
    }
    var want = stripMdExt(t.replace(/^\.\//, '')).toLowerCase();
    var titles = paths.map(function (p) {
      var rel = rootPath && p.indexOf(rootPath + '/') === 0 ? p.slice(rootPath.length + 1) : p;
      return stripMdExt(rel).toLowerCase();
    });
    for (var j = 0; j < titles.length; j++) {
      if (titles[j] === want) return paths[j] === targetNorm;
    }
    for (var k = 0; k < titles.length; k++) {
      if (titles[k].slice(-want.length - 1) === '/' + want) return paths[k] === targetNorm;
    }
    return false;
  }

  function mdHrefDest(href) {
    var raw = String(href || '').trim();
    if (raw.charAt(0) === '<') {
      var gt = raw.indexOf('>');
      return gt > 0 ? raw.slice(1, gt) : raw.slice(1);
    }
    return raw.split(/\s+/)[0] || '';
  }

  function mdHrefMatches(href, notePath, rootPath, targetNorm) {
    var clean = decodeLink(mdHrefDest(href)).split('#')[0];
    if (!clean || /^[a-z]+:/i.test(clean)) return false;
    var res = resolveLink(clean, notePath, rootPath);
    if (!res) return false;
    if (normAbs(res) === targetNorm) return true;
    if (!/\.(md|markdown|mdown|txt)$/i.test(res)) {
      return stripMdExt(normAbs(res)) === stripMdExt(targetNorm) && /\.md$/i.test(targetNorm);
    }
    return false;
  }

  /* 共用行扫描器：跳过围栏代码块并遮罩行内反引号，保证偏移量精确 */
  function scanContentLinks(text, onMatch) {
    var lines = String(text || '').split('\n');
    var offset = 0, fence = '';
    for (var li = 0; li < lines.length; li++) {
      var ln = lines[li];
      var fm = /^ {0,3}(`{3,}|~{3,})/.exec(ln);
      if (fm) {
        if (!fence) fence = fm[1].charAt(0);
        else if (fence === fm[1].charAt(0) && ln.trim().length >= 3) fence = '';
        offset += ln.length + 1;
        continue;
      }
      if (fence) { offset += ln.length + 1; continue; }
      var scanLine = ln.replace(/`[^`]*`/g, function (m) { return new Array(m.length + 1).join(' '); });
      var wRe = /(^|[^\\])\[\[([^\[\]\n]+?)\]\]/g, wm;
      while ((wm = wRe.exec(scanLine)) !== null) {
        var stop = onMatch({
          kind: 'wiki',
          line: li + 1,
          offset: offset + wm.index + wm[1].length,
          len: wm[0].length - wm[1].length,
          raw: ln.slice(wm.index + wm[1].length, wm.index + wm[0].length),
          inner: wm[2],
          snippet: ln.trim()
        });
        if (stop === true) break;
      }
      var lRe = /(^|[^!\\])(\[[^\]]*\]\(([^)\n]+)\))/g, lm;
      while ((lm = lRe.exec(scanLine)) !== null) {
        var stop2 = onMatch({
          kind: 'md',
          line: li + 1,
          offset: offset + lm.index + lm[1].length,
          len: lm[2].length,
          raw: ln.slice(lm.index + lm[1].length, lm.index + lm[0].length),
          href: lm[3],
          snippet: ln.trim()
        });
        if (stop2 === true) break;
      }
      offset += ln.length + 1;
    }
  }

  /* 扫描 notes([{path, rel, name, content}]) 中指向 targetPath 的 wikilink 与相对 .md 链接 */
  function scanBacklinks(notes, targetPath, rootPath, opt) {
    var tNorm = normAbs(targetPath);
    if (!tNorm) return [];
    var includeSelf = !!(opt && opt.includeSelf);
    var rNorm = normAbs(rootPath || '').replace(/\/+$/, '');
    var wikiPaths = wikiResolutionPaths(notes, tNorm);
    var out = [];

    (notes || []).forEach(function (n) {
      if (!n || !n.path) return;
      var nNorm = normAbs(n.path);
      if (!includeSelf && nNorm === tNorm) return;
      var text = String(n.content || '');
      if (!text) return;
      var hitLines = {};
      scanContentLinks(text, function (m) {
        if (hitLines[m.line]) return;
        var matched = m.kind === 'wiki'
          ? wikiRefMatches(m.inner, tNorm, nNorm, rNorm, wikiPaths)
          : mdHrefMatches(m.href, nNorm, rNorm, tNorm);
        if (!matched) return;
        hitLines[m.line] = 1;
        out.push({
          path: n.path,
          rel: n.rel || n.name || (n.path.split('/').pop()),
          name: n.name || (n.path.split('/').pop()),
          line: m.line,
          offset: m.offset,
          len: m.len,
          snippet: m.snippet
        });
      });
    });
    return out;
  }

  /* 扫描单篇文档的所有出链（[[wiki]] 与相对链接），标注目标路径及是否缺失 */
  function scanOutgoing(text, docPath, rootPath, notes) {
    var rNorm = normAbs(rootPath || '').replace(/\/+$/, '');
    var dNorm = normAbs(docPath || '');
    var list = notes || [];
    var byNorm = {}, byStem = {}, byRelStem = {};
    list.forEach(function (n) {
      if (!n || !n.path) return;
      var np = normAbs(n.path);
      byNorm[np] = n;
      byNorm[stripMdExt(np)] = n;
      var stem = stripMdExt(n.name || np.split('/').pop() || '').toLowerCase();
      if (!byStem[stem]) byStem[stem] = [];
      byStem[stem].push(n);
      var rel = n.rel || ((rNorm && np.indexOf(rNorm + '/') === 0) ? np.slice(rNorm.length + 1) : '');
      if (rel) byRelStem[stripMdExt(rel).toLowerCase()] = n;
    });

    var out = [];
    scanContentLinks(text, function (m) {
      if (m.kind === 'wiki') {
        var rawTarget = String(m.inner || '').split('|')[0].trim();
        var hPos = rawTarget.indexOf('#');
        var filePart = (hPos >= 0 ? rawTarget.slice(0, hPos) : rawTarget).trim();
        var anchor = hPos >= 0 ? rawTarget.slice(hPos + 1).trim() : '';
        if (!filePart) {
          out.push({ kind: 'wiki', target: m.inner, label: rawTarget, line: m.line, offset: m.offset, len: m.len, anchor: anchor, path: dNorm, missing: false });
          return;
        }
        var key = stripMdExt(filePart.replace(/^\.\//, '')).toLowerCase();
        var hit = null;
        if (key.indexOf('/') >= 0) {
          hit = byRelStem[key] || null;
          if (!hit) {
            Object.keys(byRelStem).some(function (rs) {
              if (rs.length > key.length && rs.slice(-key.length - 1) === '/' + key) { hit = byRelStem[rs]; return true; }
              return false;
            });
          }
        } else if (byStem[key] && byStem[key].length) {
          hit = byStem[key][0];
        }
        out.push({
          kind: 'wiki',
          target: m.inner,
          label: rawTarget,
          line: m.line,
          offset: m.offset,
          len: m.len,
          anchor: anchor,
          path: hit ? hit.path : '',
          missing: !!rootPath && !hit
        });
        return;
      }
      var dest = decodeLink(mdHrefDest(m.href));
      if (!dest || /^[a-z][a-z0-9+.-]*:/i.test(dest)) return;
      var hp = dest.indexOf('#');
      var relPart = (hp >= 0 ? dest.slice(0, hp) : dest).trim();
      var anc = hp >= 0 ? dest.slice(hp + 1).trim() : '';
      if (!relPart) {
        out.push({ kind: 'md', target: dest, label: dest, line: m.line, offset: m.offset, len: m.len, anchor: anc, path: dNorm, missing: false });
        return;
      }
      if (/\.[a-z0-9]+$/i.test(relPart) && !/\.(md|markdown|mdown|txt)$/i.test(relPart)) return;
      var res = resolveLink(relPart, dNorm, rNorm);
      var hitNote = res ? (byNorm[normAbs(res)] || byNorm[stripMdExt(normAbs(res))] || null) : null;
      out.push({
        kind: 'md',
        target: dest,
        label: relPart + (anc ? '#' + anc : ''),
        line: m.line,
        offset: m.offset,
        len: m.len,
        anchor: anc,
        path: hitNote ? hitNote.path : (res || ''),
        missing: !!rootPath && !hitNote
      });
    });
    out.sort(function (a, b) { return a.offset - b.offset; });
    return out;
  }

  function relFileHref(fromPath, toPath) {
    var a = normAbs(fromPath).replace(/\/[^/]+$/, '').split('/').filter(Boolean);
    var b = normAbs(toPath).split('/').filter(Boolean);
    var i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    var parts = [];
    for (var k = i; k < a.length; k++) parts.push('..');
    for (var j = i; j < b.length; j++) parts.push(b[j]);
    return parts.join('/') || (normAbs(toPath).split('/').pop() || '');
  }

  /* 笔记重命名 / 移动后批量改写工作区里的 [[wiki]] 与相对链接 */
  function rewriteRefsForMove(notes, fromPath, toPath, rootPath) {
    var fNorm = normAbs(fromPath), tNorm = normAbs(toPath);
    if (!fNorm || !tNorm || fNorm === tNorm) return { changed: [], totalCount: 0 };
    var rNorm = normAbs(rootPath || '').replace(/\/+$/, '');
    var wikiPaths = wikiResolutionPaths(notes, fNorm, tNorm);
    var tRel = (rNorm && tNorm.indexOf(rNorm + '/') === 0) ? tNorm.slice(rNorm.length + 1) : '';
    var tStemRaw = stripMdExt(tNorm.split('/').pop() || '');
    var tRelStemRaw = tRel ? stripMdExt(tRel) : tStemRaw;
    var stemCount = 0;
    (notes || []).forEach(function (n) {
      if (!n || !n.path) return;
      var np = normAbs(n.path);
      if (np === fNorm || np === tNorm) return;
      if (stripMdExt(np.split('/').pop() || '').toLowerCase() === tStemRaw.toLowerCase()) stemCount++;
    });

    var changed = [], totalCount = 0;
    (notes || []).forEach(function (n) {
      if (!n || !n.path) return;
      var nNorm = normAbs(n.path);
      if (nNorm === fNorm || nNorm === tNorm) return;
      var text = String(n.content || '');
      if (!text) return;
      var edits = [];
      scanContentLinks(text, function (m) {
        if (m.kind === 'wiki') {
          if (!wikiRefMatches(m.inner, fNorm, nNorm, rNorm, wikiPaths)) return;
          var parts = String(m.inner || '').split('|');
          var targetPart = parts[0];
          var alias = parts.length > 1 ? '|' + parts.slice(1).join('|') : '';
          var hp = targetPart.indexOf('#');
          var fileRaw = hp >= 0 ? targetPart.slice(0, hp) : targetPart;
          var anchor = hp >= 0 ? targetPart.slice(hp) : '';
          var newFile = (fileRaw.indexOf('/') >= 0 || stemCount > 0) ? tRelStemRaw : tStemRaw;
          edits.push({ start: m.offset, end: m.offset + m.len, repl: '[[' + newFile + anchor + alias + ']]' });
          return;
        }
        if (!mdHrefMatches(m.href, nNorm, rNorm, fNorm)) return;
        var rawH = String(m.href || '').trim();
        var rawDest = mdHrefDest(rawH);
        var tail = rawH.charAt(0) === '<'
          ? rawH.slice(rawH.indexOf('>') >= 0 ? rawH.indexOf('>') + 1 : rawH.length)
          : (/\s[\s\S]*$/.exec(rawH) || [''])[0];
        var ah = rawDest.indexOf('#');
        var anch = ah >= 0 ? rawDest.slice(ah) : '';
        var relNew = relFileHref(nNorm, tNorm);
        var wrapped = /\s/.test(relNew) ? '<' + relNew + anch + '>' : relNew + anch;
        var br = rawDest.indexOf('#');
        void br;
        var lbEnd = m.raw.indexOf('](');
        if (lbEnd < 0) return;
        var prefixTxt = m.raw.slice(0, lbEnd + 2);
        edits.push({ start: m.offset, end: m.offset + m.len, repl: prefixTxt + wrapped + tail + ')' });
      });
      if (!edits.length) return;
      edits.sort(function (a, b) { return b.start - a.start; });
      var out = text;
      edits.forEach(function (ed) { out = out.slice(0, ed.start) + ed.repl + out.slice(ed.end); });
      if (out !== text) {
        totalCount += edits.length;
        changed.push({ path: n.path, content: out, count: edits.length });
      }
    });
    return { changed: changed, totalCount: totalCount };
  }

  function syncRefsAfterMove(fromPath, toPath) {
    if (!fromPath || !toPath || fromPath === toPath) return Promise.resolve(0);
    if (!/\.(md|markdown|mdown|txt)$/i.test(fromPath)) return Promise.resolve(0);
    if (!A || !A.notes || !A.applyContentUpdates || !root.Bridge || !root.Bridge.confirm || !root.Bridge.readFile) return Promise.resolve(0);
    var notes = A.notes();
    var r = A.root ? A.root() : '';
    var live = A.liveContents ? A.liveContents() : {};
    return Promise.all(notes.map(function (n) {
      var np = normAbs(n.path);
      var local = Object.prototype.hasOwnProperty.call(live, np) ? live[np] : live[n.path];
      return root.Bridge.readFile(n.path).then(function (disk) {
        return { path: n.path, content: local == null ? disk.content : local, disk: disk };
      }).catch(function () { return { path: n.path, content: '' }; });
    })).then(function (loaded) {
      var res = rewriteRefsForMove(loaded, fromPath, toPath, r);
      if (!res.changed.length) return 0;
      return root.Bridge.confirm(
        _T('同步更新引用链接？'),
        _T('工作区中有 ') + res.changed.length + _T(' 篇笔记引用了此文件，是否自动更新链接？')
      ).then(function (ok) {
        if (!ok) return 0;
        var byPath = new Map(loaded.map(function (n) { return [n.path, n]; }));
        return A.applyContentUpdates(res.changed.map(function (u) {
          var source = byPath.get(u.path);
          return Object.assign(u, { original: source.content, disk: source.disk });
        })).then(function (counts) {
          var messages = [];
          if (counts.updated) messages.push(_T('已更新 ') + counts.updated + _T(' 处链接引用'));
          if (counts.skipped) messages.push(_T('部分笔记已更改或无法保存，请检查链接。'));
          if (messages.length) toast(messages.join(' · '));
          return counts.updated;
        });
      });
    }).catch(function () { return 0; });
  }

  async function findBacklinks(targetPath, opt) {
    opt = opt || {};
    var notes = A && A.notes ? A.notes() : [];
    var r = A && A.root ? A.root() : '';
    var live = opt.liveContents || {};
    var tNorm = normAbs(targetPath);
    if (!tNorm || !notes.length) return { target: targetPath, items: [] };
    var list = notes.filter(function (n) { return normAbs(n.path) !== tNorm; });
    var loaded = await Promise.all(list.map(function (n) {
      var nNorm = normAbs(n.path);
      if (Object.prototype.hasOwnProperty.call(live, nNorm)) {
        return Promise.resolve({ path: n.path, rel: n.rel, name: n.name, content: live[nNorm] });
      }
      if (Object.prototype.hasOwnProperty.call(live, n.path)) {
        return Promise.resolve({ path: n.path, rel: n.rel, name: n.name, content: live[n.path] });
      }
      return readNote(n.path).then(function (c) {
        return { path: n.path, rel: n.rel, name: n.name, content: c };
      });
    }));
    return {
      target: targetPath,
      items: scanBacklinks(loaded, targetPath, r, opt)
    };
  }

  /* ---------------------------------------------------------- 相对链接 / 草稿 */

  function resolveLink(href, curPath, rootPath) {
    var h = String(href || '').split('#')[0];
    if (!h || /^[a-z]+:/i.test(h)) return '';
    if (h.charAt(0) === '/') return h;
    var dir = curPath ? curPath.replace(/\/[^/]+$/, '') : (rootPath || '');
    var abs = dir.charAt(0) === '/';
    var parts = (dir + '/' + h).split('/');
    var stack = [];
    parts.forEach(function (p) {
      if (p === '..') stack.pop();
      else if (p && p !== '.') stack.push(p);
    });
    return (abs ? '/' : '') + stack.join('/');
  }

  function draftBackend(method) {
    return root.Bridge && root.Bridge.available && typeof root.Bridge[method] === 'function';
  }

  function saveDraft(draft) {
    if (draftBackend('writeDraft')) return root.Bridge.writeDraft(draft);
    try {
      root.localStorage.setItem(DRAFT_PREFIX + draft.id, JSON.stringify(draft));
      return Promise.resolve();
    } catch (e) { return Promise.reject(e); }
  }

  function clearDraft(id) {
    if (id !== 'legacy' && draftBackend('removeDraft')) return root.Bridge.removeDraft(id);
    try {
      root.localStorage.removeItem(id === 'legacy' ? LEGACY_DRAFT_KEY : DRAFT_PREFIX + id);
      return Promise.resolve();
    } catch (e) { return Promise.reject(e); }
  }

  function readStoredDraft(key) {
    try { return JSON.parse(root.localStorage.getItem(key)); }
    catch (e) { return null; }
  }

  async function listDrafts() {
    var drafts = draftBackend('listDrafts') ? await root.Bridge.listDrafts() : [];
    if (!draftBackend('listDrafts')) {
      for (var i = 0; i < root.localStorage.length; i++) {
        var key = root.localStorage.key(i);
        if (key && key.indexOf(DRAFT_PREFIX) === 0) drafts.push(readStoredDraft(key));
      }
    }
    var legacy = readStoredDraft(LEGACY_DRAFT_KEY);
    if (legacy) drafts.push(Object.assign({}, legacy, { id: 'legacy' }));
    return drafts.filter(function (d) {
      return d && typeof d.id === 'string' && typeof d.content === 'string';
    }).sort(function (a, b) { return b.ts - a.ts; });
  }

  /* ---------------------------------------------------------- 绑定 */

  function bind() {
    var q = $('palette-q');
    if (q) {
      q.addEventListener('input', palFilter);
      q.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); closeQuick(); return; }
        if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) {
          e.preventDefault();
          pal.idx = Math.min(pal.items.length - 1, pal.idx + 1); renderPalette(); return;
        }
        if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) {
          e.preventDefault();
          pal.idx = Math.max(0, pal.idx - 1); renderPalette(); return;
        }
        if (e.key === 'Enter') { e.preventDefault(); palChoose(pal.idx); return; }
      });
    }
    var overlay = $('palette');
    if (overlay) overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) closeQuick(); });

    var gq = $('gs-q');
    if (gq) {
      var timer = null;
      gq.addEventListener('input', function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(runSearch, 220);
      });
      gq.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); closeSearch(); return; }
        if (e.key === 'Enter') {
          e.preventDefault();
          var first = $('gs-list').querySelector('.gs-hit');
          if (first) first.click();
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          var act = $('gs-list').querySelector('.gs-hit.active');
          var next = act && act.nextElementSibling;
          while (next && !next.classList.contains('gs-hit')) next = next.nextElementSibling;
          if (next) { if (act) act.classList.remove('active'); next.classList.add('active'); next.scrollIntoView({ block: 'nearest' }); }
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          var act2 = $('gs-list').querySelector('.gs-hit.active');
          var prev = act2 && act2.previousElementSibling;
          while (prev && !prev.classList.contains('gs-hit')) prev = prev.previousElementSibling;
          if (prev) { if (act2) act2.classList.remove('active'); prev.classList.add('active'); prev.scrollIntoView({ block: 'nearest' }); }
        }
      });
    }
    ['gs-case:caseSensitive', 'gs-word:wholeWord', 'gs-regex:regex'].forEach(function (pair) {
      var p = pair.split(':');
      var btn = $(p[0]);
      if (!btn) return;
      btn.addEventListener('click', function () {
        gs[p[1]] = !gs[p[1]];
        btn.classList.toggle('on', gs[p[1]]);
        runSearch();
      });
    });
    var gsOverlay = $('gsearch');
    if (gsOverlay) gsOverlay.addEventListener('mousedown', function (e) { if (e.target === gsOverlay) closeSearch(); });

    d().addEventListener('mousedown', function (e) {
      if (!e.target.closest || !e.target.closest('#ctxmenu')) hideCtx();
    }, true);
    d().addEventListener('keydown', function (e) {
      var m = $('ctxmenu');
      if (e.key === 'Escape' && m && m.classList.contains('show')) hideCtx();
    }, true);


    bindTreeMenu();
  }

  function init(adapter) {
    A = adapter || {};
    bind();
    startWatch();
  }

  async function offerDrafts(manual) {
    var dialog = $('draft-recovery');
    if (!dialog || dialog.open || !A.restoreDraft) return;
    try {
      var drafts = (await listDrafts()).filter(function (d) { return !A.isDraftOpen(d.id); });
      if (dialog.open) return;
      if (!drafts.length) {
        if (manual) A.toast(_T('没有待恢复的草稿'));
        return;
      }
      var list = $('draft-list'), preview = $('draft-preview');
      var restore = $('draft-restore'), discard = $('draft-discard');
      var busy = false;
      function showPreview() {
        var draft = drafts.find(function (d) { return d.id === list.value; });
        preview.textContent = draft ? [draft.path, draft.content].filter(Boolean).join('\n\n') : '';
        preview.scrollTop = 0;
        return draft;
      }
      function renderList(index) {
        if (!drafts.length) { dialog.close(); return; }
        list.replaceChildren();
        drafts.forEach(function (d) {
          list.add(new Option((d.name || _T('未命名')) + ' · ' + timeAgo(d.ts), d.id));
        });
        list.size = Math.min(5, Math.max(2, drafts.length));
        list.selectedIndex = Math.min(index, drafts.length - 1);
        showPreview();
      }
      async function act(recover) {
        var draft = showPreview();
        if (busy || !draft) return;
        busy = restore.disabled = discard.disabled = true;
        try {
          if (recover) {
            if (!(await A.restoreDraft(draft))) return;
          } else {
            await clearDraft(draft.id);
          }
          drafts = drafts.filter(function (d) { return d.id !== draft.id; });
          if (dialog.open) renderList(list.selectedIndex);
        } catch (e) {
          A.toast(_T('无法更新草稿') + ' · ' + e.message);
        } finally {
          busy = restore.disabled = discard.disabled = false;
        }
      }
      list.onchange = showPreview;
      restore.onclick = function () { act(true); };
      discard.onclick = function () { act(false); };
      renderList(0);
      dialog.showModal();
    } catch (e) {
      A.toast(_T('无法读取草稿') + ' · ' + e.message);
    }
  }

  function MD() { return root.MD; }

  return {
    init: init,
    openQuick: openQuick,
    closeQuick: closeQuick,
    openSearch: openSearch,
    closeSearch: closeSearch,
    isOpen: anyOverlayOpen,
    addRecent: addRecent,
    setRecordRecent: setRecordRecent,
    arrangeTree: arrangeTree,
    normRecent: normRecent,
    sortedRecent: sortedRecent,
    capRecent: capRecent,
    touchRecent: touchRecent,
    togglePinned: togglePinned,
    isPinned: isPinned,
    RECENT_MAX: RECENT_MAX,
    refreshTree: refreshTree,
    noteSig: noteSig,
    resolveLink: resolveLink,
    readNote: readNote,
    scanBacklinks: scanBacklinks,
    scanOutgoing: scanOutgoing,
    rewriteRefsForMove: rewriteRefsForMove,
    syncRefsAfterMove: syncRefsAfterMove,
    findBacklinks: findBacklinks,
    showMenu: showMenu,
    saveDraft: saveDraft,
    listDrafts: listDrafts,
    clearDraft: clearDraft,
    offerDrafts: offerDrafts,
    showCtx: showCtx,
    hideCtx: hideCtx,
    prompt: promptText,
    // 文件操作撤销
    undoFileOp: undoFileOp,
    canUndoFileOp: canUndoFileOp,
    lastUndoLabel: lastUndoLabel,
    pushUndo: pushUndo,
    moveEntry: moveEntry,
    newEntry: newEntry,
    renameEntry: renameEntry,
    dupEntry: dupEntry,
    trashEntry: trashEntry,
    // 纯函数，单测用
    fuzzyScore: fuzzyScore,
    timeAgo: timeAgo
  };
});
