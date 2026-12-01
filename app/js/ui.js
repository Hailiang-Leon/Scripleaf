/* ui.js — 侧边栏、大纲、状态栏、快捷键、文件与导出 */
var _T = (typeof ScripleafI18n !== 'undefined') ? ScripleafI18n.t : function (s) { return s; };
(function () {
  'use strict';

  var treeRoot = [], treeRaw = [], collapsed = {}, currentPath = null, folderRoot = null;
  var outlineItems = [];

  /* ------------------------------------------------ 工具 */
  function $(id) { return document.getElementById(id); }

  var toastTimer = null;
  // action: { label, fn } —— 带操作的 toast 会显示久一些（文件操作撤销用）
  function toast(msg, action) {
    var el = $('toast');
    if (!el) return;
    el.textContent = '';
    el.appendChild(document.createTextNode(msg));
    if (action && action.label && typeof action.fn === 'function') {
      var b = document.createElement('button');
      b.className = 'toast-act';
      b.type = 'button';
      b.textContent = action.label;
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        el.classList.remove('show');
        action.fn();
      });
      el.appendChild(b);
    }
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, action ? 5200 : 1600);
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function baseName(p) { return p ? p.split('/').pop() : ''; }
  function dirName(p) {
    if (!p) return '';
    var a = p.split('/'); a.pop();
    return a.join('/');
  }

  /* ------------------------------------------------ 状态同步 */
  var nativeState = new Map();
  var lastHeader = '';

  function publishNative(key, values, send) {
    var signature = JSON.stringify(values);
    var previous = nativeState.get(key);
    if (previous && previous.signature === signature) return;
    var update = { signature: signature };
    nativeState.set(key, update);
    send().catch(function () {
      if (nativeState.get(key) === update) nativeState.delete(key);
    });
  }

  function refresh(st) {
    syncNativeView();   // 源码 / 分栏 / 侧栏 / 严格模式变了才会真发
    var name = Editor.getName();
    var dirty = Editor.isDirty();
    var path = Editor.getPath();

    // 活动标签跟着文档走（名字 / 路径 / 脏标记）；标签栏只在签名变了时重画
    if (window.Tabs) {
      var at = Tabs.activeTab(tabsState);
      if (at && (at.name !== name || at.path !== path || at.dirty !== dirty)) {
        tabsState = Tabs.patch(tabsState, at.id, { name: name, path: path, dirty: dirty });
      }
    }

    // 顶栏标题：和 Typora 一样只显示文件名，后面跟「— 已编辑」；完整路径放在悬停提示里
    var tabId = tabsState.active || '';
    var title = (dirty ? '● ' : '') + name;
    var header = JSON.stringify([path, name, dirty]);
    if (header !== lastHeader) {
      lastHeader = header;
      $('sb-path').textContent = splitName(name).stem || name;
      $('sb-state').textContent = dirty ? _T('— 已编辑') : '';
      $('sb-title').title = path || (name + _T('  （未保存）'));
      document.title = title + ' — Scripleaf';
    }
    // 退出保护看的是「有没有任何一个标签没保存」，不是当前这个
    var any = window.Tabs ? anyDirty() : dirty;
    window.__appDirty = any;
    if (window.Bridge && window.Bridge.available) {
      publishNative('title', [tabId, title], function () { return Bridge.setTitle(title); });
      if (window.Bridge.docState) {
        publishNative('document', [tabId, path, name, dirty], function () {
          return Bridge.docState(path || '', splitName(name).stem || name, dirty, tabId, name);
        });
      }
      publishNative('status', [any, path], function () { return Bridge.status(any, path); });
    }

    scheduleWordCount();

    renderOutline();
    markTreeActive();
    renderTabs();
    fbDocChanged();
    scheduleBacklinks();
    syncReadOnlyUI();
  }

  /* ------------------------------------------------ 大纲 */
  var outlineFilter = '';
  var outlineFold = {};        // 块序号 → true 表示折叠
  var outlineRendered = false;

  function renderOutline(force) {
    var box = $('outline');
    var items = Editor.getOutline();
    if (!force && outlineRendered && items.length === outlineItems.length &&
        items.every(function (item, i) {
          var old = outlineItems[i];
          return item.index === old.index && item.level === old.level && item.text === old.text;
        })) {
      scheduleOutlineSync();
      return;
    }
    outlineRendered = true;
    outlineItems = items;
    if (!items.length) {
      box.innerHTML = _T('<div class="outline-empty">这篇文档还没有标题</div>');
      return;
    }
    var q = String(outlineFilter || '').trim().toLowerCase();

    // 有子标题：紧邻的下一个标题级别更深
    function hasKids(k) {
      return !!(items[k + 1] && items[k + 1].level > items[k].level);
    }
    // 任一祖先被折叠就藏起来
    function folded(k) {
      var lv = items[k].level;
      for (var j = k - 1; j >= 0; j--) {
        if (items[j].level < lv) {
          if (outlineFold[items[j].index]) return true;
          lv = items[j].level;
        }
      }
      return false;
    }

    var html = '';
    items.forEach(function (it, k) {
      if (folded(k)) return;
      if (q && String(it.text || '').toLowerCase().indexOf(q) < 0) return;
      var kids = hasKids(k);
      var open = !outlineFold[it.index];
      html += '<button class="outline-item" data-idx="' + it.index + '" data-k="' + k + '"' +
        ' style="padding-left:' + (6 + (it.level - 1) * 11) + 'px">' +
        (kids
          ? '<span class="ol-caret' + (open ? '' : ' fold') + '" data-fold="' + it.index + _T('" title="折叠/展开">▾</span>')
          : '<span class="ol-caret ghost"></span>') +
        '<span class="ol-text">' + esc(it.text || _T('(空标题)')) + '</span></button>';
    });
    box.innerHTML = html || _T('<div class="outline-empty">没有匹配的标题</div>');

    Array.prototype.forEach.call(box.querySelectorAll('.ol-caret[data-fold]'), function (c) {
      c.addEventListener('click', function (e) {
        e.stopPropagation();
        var key = +c.getAttribute('data-fold');
        outlineFold[key] = !outlineFold[key];
        renderOutline(true);
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll('.outline-item'), function (btn) {
      btn.addEventListener('click', function () {
        outlineLockUntil = Date.now() + 300;
        Editor.focusBlock(+btn.getAttribute('data-idx'));
        setActiveOutline(btn.getAttribute('data-k'));
      });
    });
    syncOutlineByScroll();
  }

  function setActiveOutline(k) {
    var box = $('outline');
    var previous = box.querySelector('.outline-item.active');
    var next = box.querySelector('.outline-item[data-k="' + k + '"]');
    if (previous === next) return;
    if (previous) previous.classList.remove('active');
    if (next) next.classList.add('active');
  }

  var scrollTick = null, outlineLockUntil = 0;
  function scheduleOutlineSync() {
    if (scrollTick || !outlineItems.length) return;
    scrollTick = requestAnimationFrame(function () {
      scrollTick = null;
      syncOutlineByScroll();
    });
  }

  function syncOutlineByScroll() {
    if (!outlineItems.length || Date.now() < outlineLockUntil) return;
    if (Editor.isSourceMode && Editor.isSourceMode()) {
      var idx = Editor.activeOutlineIndex ? Editor.activeOutlineIndex(outlineItems) : -1;
      if (idx >= 0) setActiveOutline(idx);
      return;
    }
    var split = Editor.isSplitMode && Editor.isSplitMode();
    var scroller = split ? $('split-prev') : $('editor-scroll');
    var container = split ? $('split-prev-inner') : $('editor');
    if (!scroller || !container) return;
    var mid = scroller.getBoundingClientRect().top + 90;
    var best = 0;
    var lo = 0, hi = outlineItems.length;
    while (lo < hi) {
      var k = (lo + hi) >>> 1;
      var el = container.children[outlineItems[k].index];
      if (el && el.getBoundingClientRect().top <= mid) {
        best = k;
        lo = k + 1;
      } else hi = k;
    }
    setActiveOutline(best);
  }

  /* ------------------------------------------------ 文件树 */
  var treeFocusPath = '';    // 键盘在文件树里最后停留的那一项
  var treeRefocus = false;   // 重绘后要不要把焦点还给它（折叠/展开会整棵重绘）

  /* 文件树键盘操作：↑↓ 上一项/下一项，Home/End 首尾，→ 展开（已展开就进第一个子项），
   * ← 折叠（已折叠或是文件就回父文件夹），Enter/空格 打开（按钮自带，这里不拦）。 */
  function treeKey(e) {
    var item = e.target && e.target.closest ? e.target.closest('.tree-item') : null;
    if (!item || e.metaKey || e.ctrlKey || e.altKey) return;
    var all = Array.prototype.slice.call($('tree').querySelectorAll('.tree-item'));
    var i = all.indexOf(item);
    if (i < 0) return;
    var depthOf = function (el) { return +el.getAttribute('data-depth') || 0; };
    var isDir = item.getAttribute('data-dir') === '1';
    var open = isDir && !collapsed[item.getAttribute('data-path')];
    var to = null;
    switch (e.key) {
      case 'ArrowDown': to = all[Math.min(all.length - 1, i + 1)]; break;
      case 'ArrowUp': to = all[Math.max(0, i - 1)]; break;
      case 'Home': to = all[0]; break;
      case 'End': to = all[all.length - 1]; break;
      case 'ArrowRight':
        if (!isDir) return;
        if (!open) { collapsed[item.getAttribute('data-path')] = false; treeFocusPath = item.getAttribute('data-path'); treeRefocus = true; renderTree(); e.preventDefault(); return; }
        to = all[i + 1] && depthOf(all[i + 1]) > depthOf(item) ? all[i + 1] : null;
        break;
      case 'ArrowLeft':
        if (open) { collapsed[item.getAttribute('data-path')] = true; treeFocusPath = item.getAttribute('data-path'); treeRefocus = true; renderTree(); e.preventDefault(); return; }
        for (var k = i - 1; k >= 0; k--) { if (depthOf(all[k]) < depthOf(item)) { to = all[k]; break; } }
        break;
      default: return;
    }
    e.preventDefault();
    if (!to) return;
    all.forEach(function (el) { el.setAttribute('tabindex', '-1'); });
    to.setAttribute('tabindex', '0');
    treeFocusPath = to.getAttribute('data-path');
    to.focus();
    if (to.scrollIntoView) { try { to.scrollIntoView({ block: 'nearest' }); } catch (err) {} }
  }

  function renderTree() {
    var box = $('tree');
    if (!treeRoot.length) {
      box.innerHTML = _T('<div class="outline-empty">⌘O 打开一个文件夹</div>');
      return;
    }
    box.innerHTML = treeHTML(treeRoot, 0);
    // 方向键导航用「单一 Tab 停靠点」：当前文件 > 上次聚焦的 > 第一项
    var stops = box.querySelectorAll('.tree-item');
    var stop = null;
    Array.prototype.forEach.call(stops, function (el) {
      var pth = el.getAttribute('data-path');
      if (!stop && pth === treeFocusPath) stop = el;
    });
    if (!stop) Array.prototype.forEach.call(stops, function (el) {
      if (!stop && el.getAttribute('data-path') === currentPath) stop = el;
    });
    if (!stop) stop = stops[0] || null;
    if (stop) stop.setAttribute('tabindex', '0');
    if (treeRefocus && stop) { treeRefocus = false; try { stop.focus(); } catch (e) {} }
    Array.prototype.forEach.call(box.querySelectorAll('[data-path]'), function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        var p = el.getAttribute('data-path');
        treeFocusPath = p;
        if (el.getAttribute('data-dir') === '1') {
          collapsed[p] = !collapsed[p];
          treeRefocus = true;
          renderTree();
        } else {
          openPath(p);
        }
      });
    });
  }

  function treeHTML(nodes, depth) {
    var html = '';
    nodes.forEach(function (n) {
      var pad = 8 + depth * 12;
      if (n.type === 'dir') {
        var isOpen = !collapsed[n.path];
        html += '<button class="tree-item dir" tabindex="-1" data-depth="' + depth + '" title="' + esc(n.name) + '"' +
          ' data-path="' + esc(n.path) + '" data-dir="1"' +
          ' style="padding-left:' + pad + 'px">' + (isOpen ? '▾ ' : '▸ ') + esc(n.name) + '</button>';
        if (isOpen && n.children) html += treeHTML(n.children, depth + 1);
      } else {
        html += '<button class="tree-item" tabindex="-1" data-depth="' + depth + '" title="' + esc(n.name) + '"' +
          ' data-path="' + esc(n.path) + '" style="padding-left:' + pad + 'px">' +
          esc(n.name) + '</button>';
      }
    });
    return html;
  }

  function markTreeActive() {
    Array.prototype.forEach.call(document.querySelectorAll('.tree-item'), function (el) {
      el.classList.toggle('active', el.getAttribute('data-path') === currentPath);
    });
  }

  /* ------------------------------------------------ 文件操作 */

  /* 打开文件 = 开一个标签页。原来这里要先问「要不要丢弃当前修改」，
   * 现在不需要了：当前文档原样留在它自己的标签里。 */
  function openPath(p, start, len, opt) {
    var extra = opt || {};
    return window.Bridge.readFile(p).then(function (r) {
      openTab(r.content, r.path, r.name || baseName(r.path), {
        start: start, len: len, anchor: extra.anchor, disk: r
      });
    }).catch(function (e) { toast(_T('打开失败：') + e.message); });
  }

  /* 重新扫描当前文件夹（右键操作、外部改动后） */
  function reloadFolder(silent) {
    if (!folderRoot || !window.Bridge || !window.Bridge.available) return Promise.resolve();
    return window.Bridge.fsList(folderRoot).then(function (r) {
      if (!r) return;
      treeRaw = r.tree || [];
      treeRoot = arranged(treeRaw);
      renderTree();
      if (window.Split) Split.refreshLinks();
      if (window.Workbench) Workbench.noteSig(treeRaw);
      if (window.WikiPick && WikiPick.clearCache) WikiPick.clearCache();
      scheduleBacklinks(true);
      if (!silent) toast(_T('文件树已刷新'));
    }).catch(function () {});
  }

  /* 文件树拍平：给 Open Quickly / 全局搜索用 */
  function flatNotes() {
    var out = [];
    (function walk(nodes, rel, folder) {
      (nodes || []).forEach(function (n) {
        if (n.type === 'dir') walk(n.children, rel ? rel + '/' + n.name : n.name, rel ? rel + '/' + n.name : n.name);
        else if (/\.(md|markdown|mdown|txt)$/i.test(n.name)) {
          out.push({
            name: n.name, path: n.path,
            rel: rel ? rel + '/' + n.name : n.name,
            folder: folder || '',
            mtime: n.mtime || 0, size: n.size || 0
          });
        }
      });
    })(treeRoot, '', '');
    return out;
  }

  /* 相对 .md 链接：先按当前文档目录解析，再退回文件夹根，最后按文件名找 */
  /* ------------------------------------------------ 拖文件插入链接
   * 从 Finder 拖进来的非图片文件：插一条 Markdown 链接。
   * 优先级（决策在 dropfile.js，纯函数）：拿到绝对路径 → 相对当前文档；
   * 拿不到但能读到文本 → 复制进 assets/ 再链过去；都不行 → 只链文件名。 */
  function insertDroppedFile(f, target) {
    if (!attachmentTab(target)) return;
    var name = (f && f.name) || 'file';
    var docDir = target.path ? dirName(target.path) : '';
    var D = window.Dropfile;
    var p = D ? D.plan({
      name: name, path: f.path, text: f.text, docDir: docDir,
      canCopy: !!(window.Bridge && Bridge.available && Bridge.copyDroppedText),
      rel: window.ImgMan ? ImgMan.relPath : null
    }) : { kind: f.path ? 'abs' : 'name', target: f.path || name };

    var insert = function (href) {
      var text = D ? D.linkText(name, href) : '[' + name + '](' + href + ')';
      return insertAttachmentBlocks(target, [text], function () { return Editor.insertMarkdown(text); });
    };

    if (p.kind === 'rel' || p.kind === 'abs') { insert(p.target); return; }

    if (p.kind === 'name') {
      if (insert(p.target)) toast(_T('已插入文件名链接（WebKit 拿不到真实路径，可能需要手工修正）'));
      return;
    }

    // The native bridge reserves a unique filename at the point of writing.
    Bridge.copyDroppedText(target.path, name, f.text).then(function (result) {
      if (insert('assets/' + result.name)) toast(_T('已复制到 assets/ 并插入链接'));
    }).catch(function () {
      if (insert(name)) toast(_T('复制到 assets/ 失败，只插入了文件名链接'));
    });
  }

  /* ------------------------------------------------ 粘贴 / 拖入的图片
   * 与 ⌘⌃I 插入本地图片走**同一套路径解析**：front matter 里的
   * typora-copy-images-to 决定落盘目录，typora-root-url 决定正文里怎么写。
   * 原生侧只负责写盘并回绝对路径，相对引用的换算是这里做的（纯函数 ImgMan）。 */
  /* 上传图片：偏好里选了「自定义命令」且填了命令时，把本地图片交给它，
   * 拿回图床地址。任何一步失败都返回 null（调用方保留本地路径），只弹一条提示。 */
  function uploadOn() {
    return pref.imgUpload === 'cmd' && String(pref.imgUploadCmd || '').trim() &&
      window.Bridge && window.Bridge.imgUpload;
  }
  function uploadImages(absPaths) {
    if (!uploadOn() || !absPaths || !absPaths.length) return Promise.resolve(null);
    var list = absPaths.filter(function (p) { return p && p.charAt(0) === '/'; });
    if (list.length !== absPaths.length) return Promise.resolve(null);
    toast(_T('正在上传图片…'));
    return window.Bridge.imgUpload(pref.imgUploadCmd, list, false).then(function (r) {
      var urls = window.ImgMan ? ImgMan.parseUploadOutput(r && r.out, list.length) : null;
      if (!urls) { toast(_T('上传命令没有返回图片地址，已保留本地图片')); return null; }
      toast(_T('图片已上传'));
      return urls;
    }).catch(function (e) {
      toast(_T('上传失败，已保留本地图片：') + ((e && e.message) || e));
      return null;
    });
  }

  function attachmentTarget(path, text) {
    return { id: tabsState.active, path: path, context: text != null && window.ImgMan ? ImgMan.context(path, text) : null };
  }

  function savePastedImage(dataUrl, target) {
    if (!attachmentTab(target)) return null;
    if (!window.Bridge || !window.Bridge.saveImage) return '';
    var docPath = target.path, ctx = target.context;
    // 文档还没落盘时不给目录：原生侧落到临时目录，引用就用绝对路径
    var dest = (ctx && docPath) ? ctx.dest : '';
    return window.Bridge.saveImage(dataUrl, docPath, dest).then(function (r) {
      var abs = (r && r.path) || (typeof r === 'string' ? r : '');
      if (!abs) return '';
      // 原生侧回的是绝对路径；已经是相对引用的（老接口/测试桩）就别再换算
      if (abs.charAt(0) !== '/' || !ctx) return abs;
      return uploadImages([abs]).then(function (urls) {
        if (urls && urls[0]) return urls[0];
        return ImgMan.newHref ? ImgMan.newHref(abs, ctx) : ImgMan.hrefOf(abs, ctx);
      });
    });
  }

  function scrollToAnchor(anchor) {
    var a = String(anchor || '').replace(/^#/, '').trim();
    try { a = decodeURIComponent(a); } catch (e) {}
    if (!a) return false;
    var slug = window.Doc && Doc.slugify ? Doc.slugify(a) : a.toLowerCase();
    if (Editor.isSplitMode && Editor.isSplitMode()) {
      var pv = $('split-prev-inner');
      var pel = pv && window.Doc && (Doc.findAnchor(pv, a) || Doc.findAnchor(pv, slug));
      if (pel) return Doc.scrollTo($('split-prev'), pel, { center: true });
    }
    if (Editor.isSourceMode && Editor.isSourceMode()) {
      var heads = Editor.getOutline ? Editor.getOutline() : [];
      var targetLo = a.toLowerCase();
      for (var i = 0; i < heads.length; i++) {
        var hSlug = window.Doc && Doc.slugify ? Doc.slugify(heads[i].text || '') : '';
        if (String(heads[i].text || '').trim().toLowerCase() === targetLo || hSlug === slug || hSlug === targetLo) {
          Editor.focusBlock(heads[i].index);
          return true;
        }
      }
      return false;
    }
    var ed = $('editor');
    var el = ed && window.Doc && (Doc.findAnchor(ed, a) || Doc.findAnchor(ed, slug));
    if (el) return Doc.scrollTo($('editor-scroll'), el, { center: true });
    return false;
  }

  function openRelLink(href) {
    if (!window.Bridge || !window.Bridge.available) return;
    var rawHref = String(href || '');
    var hPos = rawHref.indexOf('#');
    var anchor = hPos >= 0 ? rawHref.slice(hPos + 1) : '';
    try { anchor = decodeURIComponent(anchor); } catch (e) {}
    var rawRel = hPos >= 0 ? rawHref.slice(0, hPos) : rawHref;
    var decRel = rawRel;
    try { decRel = decodeURIComponent(rawRel); } catch (e) {}
    var path = window.Workbench ? Workbench.resolveLink(decRel, currentPath, folderRoot) : decRel;
    var candidates = [path];
    if (decRel !== rawRel && window.Workbench) {
      var rawResolved = Workbench.resolveLink(rawRel, currentPath, folderRoot);
      if (rawResolved && candidates.indexOf(rawResolved) < 0) candidates.push(rawResolved);
    }
    if (folderRoot && path.indexOf(folderRoot) !== 0) {
      candidates.push(folderRoot.replace(/\/+$/, '') + '/' + decRel.replace(/^\.\//, ''));
    }
    var name = decRel.split('/').pop();
    flatNotes().forEach(function (n) {
      if (n.name === name) candidates.push(n.path);
    });
    (function tryAt(k) {
      if (k >= candidates.length) {
        if (Editor.isReadOnly && Editor.isReadOnly()) {
          toast(_T('找不到文件：') + (name || rawRel));
          return;
        }
        window.Bridge.confirm(_T('找不到「') + href + _T('」'), _T('要在当前文件夹里新建这个文件吗？')).then(function (ok) {
          if (!ok) return;
          var rootClean = folderRoot ? folderRoot.replace(/\/+$/, '') : '';
          var target = null;
          if (rootClean) {
            if (path && (path === rootClean || path.indexOf(rootClean + '/') === 0)) target = path;
            else target = rootClean + '/' + (name || 'untitled.md');
          }
          if (!target) { toast(_T('先打开一个文件夹')); return; }
          window.Bridge.save(target, '# ' + name.replace(/\.[^.]+$/, '') + '\n').then(function () {
            reloadFolder(true);
            openPath(target, null, null, anchor ? { anchor: anchor } : null);
          }).catch(function (e) { toast(_T('新建失败：') + e.message); });
        });
        return;
      }
      window.Bridge.readText(candidates[k]).then(function (r) {
        if (r && r.content != null) openPath(candidates[k], null, null, anchor ? { anchor: anchor } : null);
        else tryAt(k + 1);
      }).catch(function () { tryAt(k + 1); });
    })(0);
  }

  /* ------------------------------------------------ wiki 链接 */

  function joinPath(dir, rel) {
    if (!dir) return rel;
    if (rel.charAt(0) === '/') return rel;
    return String(dir).replace(/\/+$/, '') + '/' + rel;
  }

  /* 文件树拍平成笔记清单（wiki 选单用；rel 是相对文件夹根的路径） */
  function noteRecords() {
    var out = [];
    (function walk(nodes, rel) {
      (nodes || []).forEach(function (n) {
        var r = rel ? rel + '/' + n.name : n.name;
        if (n.type === 'dir') walk(n.children, r);
        else if (/\.(md|markdown|mdown|txt)$/i.test(n.name)) {
          out.push({ name: n.name, path: n.path, rel: r });
        }
      });
    })(treeRoot, '');
    return out;
  }

  function noteTitle(rec) {
    return rec.rel.replace(/\.(md|markdown|mdown|txt)$/i, '');
  }

  /* 按名字在已打开的文件夹里找（忽略扩展名与大小写）—— 移动过文件也能找到 */
  function findByTree(target) {
    var t = String(target).replace(/^\.\//, '');
    var want = t.replace(/\.(md|markdown|mdown|txt)$/i, '').toLowerCase();
    var recs = noteRecords();
    var i;
    for (i = 0; i < recs.length; i++) {
      if (noteTitle(recs[i]).toLowerCase() === want) return recs[i];
    }
    for (i = 0; i < recs.length; i++) {
      if (noteTitle(recs[i]).toLowerCase().slice(-want.length - 1) === '/' + want) return recs[i];
    }
    return null;
  }

  function headingsFromText(txt) {
    if (!window.MD || !MD.parse || !MD.outline) return [];
    return MD.outline(MD.parse(String(txt || '')).blocks);
  }

  function noteHeadings(noteTarget) {
    var t = String(noteTarget == null ? '' : noteTarget).trim();
    if (!t) return Editor.getOutline ? Editor.getOutline() : headingsFromText(Editor.getText());
    var rec = findByTree(t);
    var candPaths = rec ? [rec.path] : [];
    if (!candPaths.length) {
      var cur = Editor.getPath() || currentPath;
      var dirs = [];
      if (cur) dirs.push(dirName(cur));
      if (folderRoot && dirs.indexOf(folderRoot) < 0) dirs.push(folderRoot);
      var names = /\.[a-z0-9]+$/i.test(baseName(t)) ? [t] : [t + '.md', t];
      if (t.charAt(0) === '/') candPaths.push(t);
      dirs.forEach(function (d) { names.forEach(function (n) { candPaths.push(joinPath(d, n)); }); });
    }
    // 优先读已打开标签的内存内容
    if (window.Tabs) {
      for (var i = 0; i < candPaths.length; i++) {
        var openTabRec = Tabs.findByPath(tabsState, candPaths[i]);
        if (openTabRec) {
          var liveTxt = openTabRec.id === tabsState.active ? Editor.getText() : (openTabRec.doc ? openTabRec.doc.content : null);
          if (liveTxt != null) return headingsFromText(liveTxt);
        }
      }
    }
    if (candPaths.length && window.Workbench && Workbench.readNote) {
      return (function tryRead(k) {
        if (k >= candPaths.length) return Promise.resolve([]);
        return Workbench.readNote(candPaths[k]).then(function (c) {
          return c ? headingsFromText(c) : tryRead(k + 1);
        }).catch(function () { return tryRead(k + 1); });
      })(0);
    }
    return [];
  }

  function openWiki(target) {
    target = String(target == null ? '' : target).trim();
    if (!target) return;
    if (target.charAt(0) === '#') {
      if (!scrollToAnchor(target.slice(1))) toast(_T('没找到标题：') + target.slice(1));
      return;
    }
    var hPos = target.indexOf('#');
    var fileTarget = hPos >= 0 ? target.slice(0, hPos).trim() : target;
    var anchor = hPos >= 0 ? target.slice(hPos + 1).trim() : '';
    if (!fileTarget) {
      if (anchor && !scrollToAnchor(anchor)) toast(_T('没找到标题：') + anchor);
      return;
    }
    if (window.Bridge && window.Bridge.available) {
      var dirs = [];
      var cur = Editor.getPath() || currentPath;
      if (cur) dirs.push(dirName(cur));
      if (folderRoot && dirs.indexOf(folderRoot) < 0) dirs.push(folderRoot);

      var names = [fileTarget];
      if (!/\.[a-z0-9]+$/i.test(baseName(fileTarget))) names.push(fileTarget + '.md');

      var cands = [];
      if (fileTarget.charAt(0) === '/') cands.push(fileTarget);
      dirs.forEach(function (d) {
        names.forEach(function (n) { cands.push(joinPath(d, n)); });
      });

      (function tryAt(k) {
        if (k >= cands.length) {
          var rec = findByTree(fileTarget);
          if (rec) { openPath(rec.path, null, null, anchor ? { anchor: anchor } : null); return; }
          toast(_T('找不到笔记：') + fileTarget);
          return;
        }
        window.Bridge.readFile(cands[k]).then(function (r) {
          loadInto(r.content, r.path, r.name || baseName(r.path), r, anchor ? { anchor: anchor } : null);
        }).catch(function () { tryAt(k + 1); });
      })(0);
      return;
    }
    // 没有原生环境（测试 / 浏览器预览）：只按文件树找
    var rec2 = findByTree(fileTarget);
    if (rec2) { openPath(rec2.path, null, null, anchor ? { anchor: anchor } : null); return; }
    toast(_T('找不到笔记：') + fileTarget);
  }

  // 最近切走/关掉的文件。⌘⇧T 按栈顶重开（「重开已关闭文件」）
  var closedStack = [];

  function pushClosed(path) {
    if (!path) return;
    var k = closedStack.indexOf(path);
    if (k >= 0) closedStack.splice(k, 1);
    closedStack.push(path);
    if (closedStack.length > 20) closedStack.shift();
  }

  function reopenClosed() {
    if (!closedStack.length) { toast(_T('没有可以重新打开的文件')); return; }
    var p = closedStack.pop();
    window.Bridge.readFile(p).then(function (r) {
      loadInto(r.content, r.path, r.name, r);
      toast(_T('已重新打开 ') + baseName(r.path));
    }).catch(function () {
      toast(_T('文件已不存在：') + baseName(p));
      if (closedStack.length) reopenClosed();
    });
  }

  /* ------------------------------------------------ 标签页
   * 状态机在 tabs.js（纯函数，Node 里单测）。
   * 这里只做三件事：切页时把现场存回旧标签、把新标签的现场装回去、画这一条。
   * 活动标签的正文活在 Editor 里，只有切走时才 snapshotDoc() 存进 tab.doc。
   */
  var tabsState = { list: [], active: null, seq: 0 };
  var tabSig = '';
  var saveQueues = new Map();

  function anyDirty() {
    if (!window.Tabs) return Editor.isDirty();
    for (var i = 0; i < tabsState.list.length; i++) if (tabsState.list[i].dirty) return true;
    return false;
  }

  // harness / 浏览器里可能没有原生 confirm，缺了就当成「同意」
  function confirmAsk(msg, info, okLabel, cancelLabel) {
    if (window.Bridge && window.Bridge.available && window.Bridge.confirm) {
      return window.Bridge.confirm(msg, info, okLabel, cancelLabel);
    }
    return Promise.resolve(true);
  }

  function stashActive() {
    if (!window.Tabs || !Editor.snapshotDoc) return;
    var t = Tabs.activeTab(tabsState);
    if (!t) return;
    var s = Editor.snapshotDoc();
    tabsState = Tabs.patch(tabsState, t.id, {
      doc: s, path: s.path, name: s.name, dirty: s.dirty
    });
    if (s.dirty) storeDraft(t.id, s);
  }

  /* 标签上的名字：和顶栏标题一样不显示 .md；两个标签去掉扩展名后同名（a.md 与 a.txt）才带上扩展名 */
  function tabLabel(t) {
    var stem = splitName(t.name).stem || t.name;
    var clash = tabsState.list.some(function (o) {
      return o !== t && (splitName(o.name).stem || o.name) === stem;
    });
    return clash ? t.name : stem;
  }

  function renderTabs() {
    var bar = $('tabbar'), list = $('tab-list');
    if (!bar || !list || !window.Tabs) return;
    scheduleSession();
    var show = Tabs.count(tabsState) > 1;
    if (bar.hidden === show) bar.hidden = !show;
    document.body.classList.toggle('has-tabs', show);

    var sig = Tabs.order(tabsState).join(',') + '|' + tabsState.active + '|' +
      tabsState.list.map(function (t) { return (t.dirty ? '1' : '0') + t.name; }).join(',');
    if (sig === tabSig) return;
    tabSig = sig;
    if (!show) { list.innerHTML = ''; return; }

    var html = '';
    tabsState.list.forEach(function (t) {
      var on = t.id === tabsState.active;
      html += '<div class="tab' + (on ? ' active' : '') + (t.dirty ? ' dirty' : '') +
        '" data-id="' + t.id + '" data-name="' + esc(t.name) + '" draggable="true" role="tab" aria-selected="' + on + '"' +
        ' title="' + esc(t.path || (t.name + _T('（未保存）'))) + '">' +
        '<span class="tab-name">' + esc(tabLabel(t)) + '</span>' +
        '<span class="tab-dot"></span>' +
        _T('<button class="tab-x" type="button" title="关闭标签页 (⌘W)" aria-label="关闭 ') + esc(tabLabel(t)) + '">✕</button>' +
        '</div>';
    });
    list.innerHTML = html;
  }

  function showTabCtxMenu(id, x, y) {
    if (!window.Tabs || !window.Workbench || !Workbench.showMenu) return;
    var t = Tabs.find(tabsState, id);
    if (!t) return;
    var idx = Tabs.indexOf(tabsState, id);
    var total = Tabs.count(tabsState);
    var items = [
      [_T('关闭当前标签'), function () { closeTab(id); }],
      [_T('关闭其他标签'), function () { closeManyTabs('others', id); }, '', total < 2],
      [_T('关闭右侧标签'), function () { closeManyTabs('right', id); }, '', idx < 0 || idx >= total - 1],
      ['—'],
      [_T('在 Finder 中显示'), function () {
        if (t.path && window.Bridge && window.Bridge.available) window.Bridge.reveal(t.path);
      }, '', !t.path],
      [_T('复制文件路径'), function () {
        if (!t.path) return;
        if (window.Bridge && window.Bridge.available) window.Bridge.copy(t.path);
        else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t.path);
        toast(_T('已复制文件路径'));
      }, '', !t.path]
    ];
    Workbench.showMenu(items, x, y);
  }

  function bindTabBar() {
    var list = $('tab-list'), add = $('tab-add');
    if (!list || !add) return;
    list.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('.tab') : null;
      if (!t) return;
      var id = t.getAttribute('data-id');
      if (e.target.closest('.tab-x')) { closeTab(id); return; }
      switchTab(id);
    });
    // 中键关标签（浏览器习惯）
    list.addEventListener('auxclick', function (e) {
      if (e.button !== 1) return;
      var t = e.target.closest ? e.target.closest('.tab') : null;
      if (!t) return;
      e.preventDefault();
      closeTab(t.getAttribute('data-id'));
    });
    list.addEventListener('contextmenu', function (e) {
      var t = e.target.closest ? e.target.closest('.tab') : null;
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      showTabCtxMenu(t.getAttribute('data-id'), e.clientX, e.clientY);
    });

    // 标签拖动排序
    var dragId = null, dropId = null, dropAfter = false;
    function clearDropMarks() {
      Array.prototype.forEach.call(list.querySelectorAll('.tab.drop-before, .tab.drop-after, .tab.dragging'), function (el) {
        el.classList.remove('drop-before', 'drop-after', 'dragging');
      });
    }
    function pickDropTarget(e) {
      var t = e.target && e.target.closest ? e.target.closest('.tab[data-id]') : null;
      if (t) {
        var r = t.getBoundingClientRect();
        return { el: t, id: t.getAttribute('data-id'), after: e.clientX > r.left + r.width / 2 };
      }
      var all = list.querySelectorAll('.tab[data-id]');
      if (!all.length) return null;
      var first = all[0], last = all[all.length - 1];
      if (e.clientX < first.getBoundingClientRect().left) return { el: first, id: first.getAttribute('data-id'), after: false };
      return { el: last, id: last.getAttribute('data-id'), after: true };
    }
    list.addEventListener('dragstart', function (e) {
      if (e.target && e.target.closest && e.target.closest('.tab-x')) { e.preventDefault(); return; }
      var t = e.target.closest ? e.target.closest('.tab[data-id]') : null;
      if (!t) return;
      dragId = t.getAttribute('data-id');
      t.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', dragId); } catch (err) {}
      }
    });
    list.addEventListener('dragover', function (e) {
      if (!dragId) return;
      var hit = pickDropTarget(e);
      if (!hit) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      dropId = hit.id;
      dropAfter = hit.after;
      Array.prototype.forEach.call(list.querySelectorAll('.tab.drop-before, .tab.drop-after'), function (el) {
        el.classList.remove('drop-before', 'drop-after');
      });
      if (hit.id !== dragId) hit.el.classList.add(hit.after ? 'drop-after' : 'drop-before');
    });
    list.addEventListener('dragleave', function (e) {
      if (e.relatedTarget && list.contains(e.relatedTarget)) return;
      Array.prototype.forEach.call(list.querySelectorAll('.tab.drop-before, .tab.drop-after'), function (el) {
        el.classList.remove('drop-before', 'drop-after');
      });
    });
    list.addEventListener('drop', function (e) {
      if (!dragId) return;
      e.preventDefault();
      var hit = dropId ? { id: dropId, after: dropAfter } : pickDropTarget(e);
      clearDropMarks();
      var fromId = dragId;
      dragId = null; dropId = null;
      if (!hit) return;
      var fromIdx = Tabs.indexOf(tabsState, fromId);
      var targetIdx = Tabs.indexOf(tabsState, hit.id);
      if (fromIdx < 0 || targetIdx < 0) return;
      var slot = targetIdx + (hit.after ? 1 : 0);
      var toIdx = fromIdx < slot ? slot - 1 : slot;
      moveTab(fromId, toIdx);
    });
    list.addEventListener('dragend', function () {
      dragId = null; dropId = null;
      clearDropMarks();
    });

    add.addEventListener('click', function () { newTab(); });
  }

  /* ------------------------------------------------ 会话还原（重启后整排标签还在）
   * 只记 path：正文一律以磁盘为准 —— 标签里没保存的内容不该跨重启活着，
   * 未保存的修改从独立草稿恢复。
   */
  var SESSION_KEY = 'scripleaf.session';
  var sessionTimer = null;
  var sessionLast = '';
  /* 首屏 renderTabs 也会排一次写盘。原生桥 ready() 要是慢过 600ms，
   * 那一次写盘会赶在「读会话」之前把会话清成空 —— 所以读完之前不许写。 */
  var sessionArmed = false;

  function saveSessionNow() {
    if (!window.Tabs || !sessionArmed) return;
    var txt;
    try { txt = JSON.stringify(Tabs.sessionOf(tabsState)); } catch (e) { return; }
    if (txt === sessionLast) return;
    sessionLast = txt;
    try { localStorage.setItem(SESSION_KEY, txt); } catch (e) {}
  }

  /* 每次 refresh 都会走到 renderTabs（打字也算），所以这里只排一个防抖，
   * 真正落盘时再比一次串，内容没变就不写 */
  function scheduleSession() {
    if (!window.Tabs) return;
    if (sessionTimer) clearTimeout(sessionTimer);
    sessionTimer = setTimeout(function () {
      sessionTimer = null;
      saveSessionNow();
    }, 600);
  }

  function clearSession() {
    sessionLast = '';
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  /* 首篇文档就位之后才允许写会话（见 sessionArmed 的注释） */
  function armSession() {
    if (sessionArmed) return;
    sessionArmed = true;
    saveSessionNow();
    if (window.Workbench) Workbench.offerDrafts();
  }

  /* 把上次的整排标签装回来。打不开的（文件被删/挪走）跳过，一个都打不开就当没有会话。 */
  function restoreSession() {
    if (!window.Tabs || !window.Bridge || !window.Bridge.available) return Promise.resolve(false);
    var sess = null;
    try { sess = Tabs.parseSession(localStorage.getItem(SESSION_KEY)); } catch (e) { sess = null; }
    if (!sess) return Promise.resolve(false);
    return Promise.all(sess.paths.map(function (p) {
      return window.Bridge.readFile(p).then(function (r) {
        var path = (r && r.path) || p;
        return { path: path, name: (r && r.name) || baseName(path), content: (r && r.content) || '', disk: r };
      }).catch(function () { return null; });
    })).then(function (arr) {
      var files = arr.filter(Boolean);
      if (!files.length) { clearSession(); return false; }
      var st = { list: [], active: null, seq: tabsState.seq }, activeId = null;
      files.forEach(function (f) {
        trackDisk(f.path, f.disk);
        var res = Tabs.add(st, Tabs.create(f.name, f.path, {
          content: f.content, path: f.path, name: f.name, dirty: false,
          undo: [], redo: [], scroll: 0, editBlock: -1, editOff: 0
        }));
        if (res.full || !res.tab) return;
        st = res.state;
        if (Tabs.normPath(f.path) === Tabs.normPath(sess.active)) activeId = res.tab.id;
      });
      if (activeId) st = Tabs.activate(st, activeId);
      tabsState = st;
      applyTab(Tabs.activeTab(tabsState));
      renderTabs();
      var lost = sess.paths.length - files.length;
      if (lost > 0) toast(_T('有 ') + lost + _T(' 个文件打不开了，已跳过'));
      return true;
    }).catch(function () { return false; });
  }

  // 关窗口/退出时把最后那次变更同步落盘（防抖可能还没到点）
  window.addEventListener('beforeunload', saveSessionNow);

  /* 把某个标签的现场装进编辑器（路径、<base>、大纲、滚动位置一起跟上） */
  function applyTab(t) {
    if (!t) return;
    setBase(t.path, t.doc ? t.doc.content : '');
    if (t.doc && Editor.restoreDoc) {
      Editor.restoreDoc(t.doc);
    } else {
      Editor.load('', null, t.name);
    }
    currentPath = Editor.getPath();
    if (window.Bridge && window.Bridge.setFile) window.Bridge.setFile(currentPath).catch(function () {});
    markTreeActive();
    refresh(Editor.getState());
    if (window.Split) Split.refresh();
    checkDisk();
  }

  function switchTab(id) {
    if (!window.Tabs || !id || id === tabsState.active) return false;
    var target = Tabs.find(tabsState, id);
    if (!target) return false;
    Editor.flushAutosave();
    stashActive();
    tabsState = Tabs.activate(tabsState, id);
    applyTab(Tabs.find(tabsState, id));
    renderTabs();
    return true;
  }

  function cycleTab(dir) {
    if (!window.Tabs || Tabs.count(tabsState) < 2) return false;
    var next = Tabs.cycle(tabsState, dir);
    if (next.active === tabsState.active) return false;
    return switchTab(next.active);
  }

  /* 新开一个标签并切过去；同一个 path 已开着就直接切过去 */
  function openTab(content, path, name, opt) {
    opt = opt || {};
    if (!window.Tabs) {                       // 兜底：没有状态机就退回单文档
      Editor.load(content, path, name);
      currentPath = path || null;
      if (opt.dirty) Editor.markDirty();
      refresh(Editor.getState());
      return null;
    }
    if (path) {
      var dup = Tabs.findByPath(tabsState, path);
      if (dup) {
        switchTab(dup.id);
        if (opt.start != null && opt.start >= 0) revealSoon(opt.start, opt.len);
        else if (opt.anchor) anchorSoon(opt.anchor);
        return dup;
      }
    }
    var nm = name || (path ? baseName(path) : Tabs.untitled(tabsState));
    if (Tabs.count(tabsState) >= Tabs.MAX) { toast(_T('标签页最多 ') + Tabs.MAX + _T(' 个，先关几个吧')); return null; }
    Editor.flushAutosave();
    stashActive();
    var res = Tabs.add(tabsState, Tabs.create(nm, path));
    tabsState = res.state;
    if (opt.draftId) draftIds.set(res.tab.id, opt.draftId);
    if (path) trackDisk(path, opt.disk);

    setBase(path, content);
    Editor.load(content == null ? '' : content, path || null, nm);
    if (opt.dirty) Editor.markDirty();
    currentPath = path || null;
    if (window.Bridge && window.Bridge.setFile && currentPath) {
      window.Bridge.setFile(currentPath).catch(function () {});
    }
    markTreeActive();
    refresh(Editor.getState());
    var sc = $('editor-scroll');
    if (sc) {
      // 打开新文档要「啪」地回到文首，不要顺滑滚过去
      var prevB = sc.style.scrollBehavior;
      sc.style.scrollBehavior = 'auto';
      sc.scrollTop = 0;
      sc.style.scrollBehavior = prevB || '';
    }
    if (window.Split) Split.refresh();
    if (path && window.Workbench) Workbench.addRecent(path, nm);
    if (opt.start != null && opt.start >= 0) revealSoon(opt.start, opt.len);
    else if (opt.anchor) anchorSoon(opt.anchor);
    renderTabs();
    return res.tab;
  }

  function revealSoon(start, len) {
    setTimeout(function () {
      try { Editor.revealOffset(start, len || 0); } catch (e) {}
    }, 40);
  }

  function anchorSoon(anchor) {
    setTimeout(function () {
      if (!scrollToAnchor(anchor)) toast(_T('没找到标题：') + anchor);
    }, 45);
  }

  function newTab() {
    var cur = window.Tabs ? Tabs.activeTab(tabsState) : null;
    // 已经站在一张空白未命名页上就别再叠一张
    if (cur && !cur.path && !Editor.isDirty() && !String(Editor.getValue()).trim()) {
      toast(_T('当前就是空白标签页'));
      revealSoon(0, 0);
      return cur;
    }
    // 和 Typora 一样：新标签页一出来光标就在里面，可以直接打字
    return openTab('', null, Tabs.untitled(tabsState), { start: 0 });
  }

  /* force：不再追问未保存修改；opt.skipClosed：不进「重开已关闭标签」历史（文件已被删时用） */
  function closeTab(id, force, opt) {
    if (!window.Tabs) return Promise.resolve(false);
    var t = Tabs.find(tabsState, id);
    if (!t) return Promise.resolve(false);
    var active = id === tabsState.active;
    var cur = Tabs.find(tabsState, id) || t;
    var dirty = active ? Editor.isDirty() : !!cur.dirty;
    var ask = dirty && force !== true
      ? confirmAsk(_T('「') + (cur.name || _T('未命名')) + _T('」有未保存的修改'),
          _T('关闭标签页会丢弃这些修改。')).catch(function () { return false; })
      : Promise.resolve(true);

    return ask.then(function (ok) {
      if (!ok || !Tabs.find(tabsState, id)) return false;
      if (id === tabsState.active) Editor.cancelAutosave();

      // 最后一个标签页不关窗口：换成一张空白文档（关窗口该由 ⌘⇧W 负责）
      var r = Tabs.close(tabsState, id);
      tabsState = r.state;
      if (r.tab.path && !(opt && opt.skipClosed)) pushClosed(r.tab.path);
      if (!Tabs.count(tabsState)) openTab('', null, _T('未命名.md'), { start: 0 });
      else if (r.closedActive) applyTab(Tabs.find(tabsState, r.nextId));
      else refresh(Editor.getState());
      removeTabDraft(id);
      return true;
    });
  }

  function moveTab(id, toIdx) {
    if (!window.Tabs) return false;
    var next = Tabs.move(tabsState, id, toIdx);
    if (next === tabsState) return false;
    tabsState = next;
    renderTabs();
    return true;
  }

  function closeManyTabs(mode, id) {
    if (!window.Tabs) return Promise.resolve(false);
    var res = mode === 'right' ? Tabs.closeRight(tabsState, id) : Tabs.closeOthers(tabsState, id);
    if (!res || !res.closed || !res.closed.length) return Promise.resolve(false);
    var dirty = res.closed.filter(function (c) {
      return c.id === tabsState.active ? Editor.isDirty() : !!c.dirty;
    });
    var ask = dirty.length
      ? confirmAsk(_T('有 ') + dirty.length + _T(' 个标签有未保存的修改'),
          _T('关闭这些标签页会丢弃这些修改。')).catch(function () { return false; })
      : Promise.resolve(true);
    return ask.then(function (ok) {
      if (!ok) return false;
      var curRes = mode === 'right' ? Tabs.closeRight(tabsState, id) : Tabs.closeOthers(tabsState, id);
      if (!curRes || !curRes.closed || !curRes.closed.length) return false;
      if (curRes.closedActive) Editor.cancelAutosave();
      tabsState = curRes.state;
      curRes.closed.forEach(function (c) {
        if (c.path) pushClosed(c.path);
        removeTabDraft(c.id);
      });
      if (!Tabs.count(tabsState)) openTab('', null, _T('未命名.md'), { start: 0 });
      else if (curRes.closedActive) applyTab(Tabs.find(tabsState, tabsState.active));
      else refresh(Editor.getState());
      renderTabs();
      return true;
    });
  }

  function loadInto(content, path, name, disk, opt) {
    var o = Object.assign({ disk: disk }, opt || {});
    return openTab(content, path, name, o);
  }


  // 让文档里的相对图片路径相对于文件所在目录解析；
  // front matter 里有 `typora-root-url` 时，改按该目录解析
  function setBase(path, content) {
    var base = document.querySelector('base');
    if (!base) {
      base = document.createElement('base');
      document.head.insertBefore(base, document.head.firstChild);
    }
    var dir = path ? dirName(path) : '';
    if (dir && window.ImgMan) {
      var fo = ImgMan.parseFront(content || '');
      var root = fo.rootUrl ? ImgMan.rootDir(path, fo.rootUrl) : '';
      if (root) dir = root;
    }
    var media = window.Bridge && window.Bridge.previewBase;
    if (media) {
      var encoded = dir.split('/').map(encodeURIComponent).join('/');
      base.setAttribute('href', media + encoded.replace(/\/+$/, '') + '/');
    } else {
      base.setAttribute('href', dir ? 'file://' + dir + '/' : '');
    }
  }

  function doOpenFile() {
    return window.Bridge.openFile().then(function (r) {
      if (!r) return;
      if (r.root) {                     // 面板里选的是文件夹
        if (applyTree(r)) { showSidebar(); toast(_T('已打开文件夹 ') + baseName(r.root)); }
        return;
      }
      loadInto(r.content, r.path, r.name || baseName(r.path), r);
      toast(_T('已打开 ') + (r.name || baseName(r.path)));
    }).catch(function (e) { toast(_T('打开失败：') + e.message); });
  }

  function applyTree(r) {
    if (!r || !r.root) return false;
    folderRoot = r.root;
    treeRaw = r.tree || [];
    treeRoot = arranged(treeRaw);
    $('folder-name').textContent = baseName(folderRoot);
    $('folder-name').title = folderRoot;
    renderTree();
    if (window.Split) Split.refreshLinks();
    if (window.Workbench) Workbench.noteSig(treeRaw);
    if (window.WikiPick && WikiPick.clearCache) WikiPick.clearCache();
    switchPanel('files');
    return true;
  }

  function doOpenFolder() {
    return window.Bridge.openFolder().then(function (r) { if (applyTree(r)) showSidebar(); })
      .catch(function (e) { toast(_T('打开文件夹失败：') + e.message); });
  }

  // CLI / 拖拽进来的目录：不开面板，直接按路径展开
  function openFolderPath(p) {
    if (!window.Bridge || !window.Bridge.available || !window.Bridge.openFolderAt) {
      toast(_T('桌面版应用才支持打开文件夹'));
      return Promise.resolve();
    }
    return window.Bridge.openFolderAt(p).then(function (r) {
      if (applyTree(r)) { showSidebar(); toast(_T('已打开文件夹 ') + baseName(r.root)); }
    }).catch(function (e) { toast(_T('打开文件夹失败：') + e.message); });
  }

  function saveSnapshot(content) {
    return {
      id: tabsState.active, path: Editor.getPath(), name: Editor.getName(),
      revision: diskVersions.get(Editor.getPath()) || null,
      content: content == null ? Editor.getValue() : content
    };
  }

  function tabForSave(snapshot) {
    var tab = Tabs.find(tabsState, snapshot.id);
    return tab && tab.path === snapshot.path ? tab : null;
  }

  function queueSave(snapshot, write) {
    var previous = saveQueues.get(snapshot.id) || Promise.resolve();
    var pending = previous.catch(function () {}).then(function () {
      if (tabForSave(snapshot)) return write();
    });
    saveQueues.set(snapshot.id, pending);
    return pending.finally(function () {
      if (saveQueues.get(snapshot.id) === pending) saveQueues.delete(snapshot.id);
    });
  }

  function finishSave(snapshot, path, result) {
    var tab = tabForSave(snapshot);
    if (!tab) return;
    var renamed = path !== snapshot.path;
    var name = renamed ? baseName(path) : tab.name;
    function savedText(current) {
      if (!result || typeof result.content !== 'string') return current;
      if (current === snapshot.content) return TLEol.toLF(result.content);
      if (!renamed && !result.tempDir) return current;
      return ImgMan.saveImageContext(current, snapshot.path, path, result.tempDir, result.copied || {}).content;
    }
    if (tab.id === tabsState.active) {
      var content = Editor.getValue();
      var transformed = savedText(content);
      if (transformed !== content) {
        var readOnly = Editor.isReadOnly();
        if (readOnly) Editor.setReadOnly(false);
        Editor.applyText(transformed);
        if (readOnly) Editor.setReadOnly(true);
      }
      if (renamed) {
        currentPath = path;
        setBase(path, transformed);
        if (window.Bridge.setFile) window.Bridge.setFile(path).catch(function () {});
      }
      if (content === snapshot.content) {
        Editor.cancelAutosave();
        Editor.markSaved(path, name);
      } else {
        Editor.getState().path = path;
        Editor.getState().name = name;
        refresh(Editor.getState());
      }
    } else if (tab.doc) {
      var dirty = tab.doc.content !== snapshot.content;
      var doc = Object.assign({}, tab.doc, { path: path, name: name, dirty: dirty, content: savedText(tab.doc.content) });
      tabsState = Tabs.patch(tabsState, tab.id, { path: path, name: name, dirty: dirty, doc: doc });
      refresh(Editor.getState());
    }
    var current = Tabs.find(tabsState, tab.id);
    if (!current.dirty) removeTabDraft(tab.id);
    else storeDraft(tab.id, tab.id === tabsState.active ? saveSnapshot() : current.doc);
    if (window.WikiPick && WikiPick.clearCache) WikiPick.clearCache();
    scheduleBacklinks();
  }

  var reportedSaveConflicts = new Map();

  function saveInPlace(snapshot, automatic) {
    var path = snapshot.path;
    return queueSave(snapshot, function () {
      function write(expectedRevision) {
        if (!tabForSave(snapshot)) return;
        return window.Bridge.save(path, snapshot.content, true, expectedRevision).then(function (result) {
          if (result && result.conflict) {
            if (automatic) {
              if (reportedSaveConflicts.get(path) !== result.revision) {
                reportedSaveConflicts.set(path, result.revision);
                toast(_T('自动保存已暂停，磁盘上的文件已变化。请手动保存以处理冲突。'));
              }
              return;
            }
            return confirmAsk(_T('「') + baseName(path) + _T('」在打开之后被其他程序修改过'),
              _T('继续保存会覆盖磁盘上的版本。'), _T('覆盖保存'), _T('取消'))
              .catch(function () { return false; }).then(function (go) { if (go) return write(result.revision); });
          }
          reportedSaveConflicts.delete(path);
          return trackDisk(path, result).then(function () {
            finishSave(snapshot, path, result);
            if (!automatic) toast(_T('已保存'));
          });
        });
      }
      return write(diskVersions.get(path));
    }).catch(function (e) {
      if (!automatic) toast(_T('保存失败：') + e.message);
    });
  }

  function doSave() {
    var snapshot = saveSnapshot();
    return snapshot.path ? saveInPlace(snapshot, false) : doSaveAs();
  }

  /* ------------------------------------------------ 文件被其他程序改了
   * 每个有路径的文档记一份「磁盘签名」（修改时间 + 大小），载入 / 保存后更新。
   * 切回应用、切换标签、保存前对比：编辑区没有未保存修改 → 静默重新载入；有 → 问一次。 */
  var diskSig = {};
  var diskVersions = new Map();
  var diskBusy = false;

  function statSig(path) {
    if (!path || !window.Bridge || !window.Bridge.available || !window.Bridge.fsStat) return Promise.resolve(null);
    return window.Bridge.fsStat(path).then(function (s) { return { m: s.mtime, z: s.size }; })
      .catch(function () { return null; });            // 文件被删 / 移走：不当作「被修改」
  }
  function trackDisk(path, result) {
    if (result && result.revision) diskVersions.set(path, result.revision);
    if (result && typeof result.mtime === 'number' && typeof result.size === 'number') {
      diskSig[path] = { m: result.mtime, z: result.size };
      return Promise.resolve();
    }
    return statSig(path).then(function (s) { if (s) diskSig[path] = s; });
  }
  function reloadFromDisk(path, r, sig) {
    var sc = $('editor-scroll'), top = sc ? sc.scrollTop : 0;
    setBase(path, r.content);
    if (r.revision) diskVersions.set(path, r.revision);
    Editor.load(r.content, path, Editor.getName());
    diskSig[path] = sig;
    if (sc) {
      var prevB = sc.style.scrollBehavior;
      sc.style.scrollBehavior = 'auto';
      sc.scrollTop = top;
      sc.style.scrollBehavior = prevB || '';
    }
    toast(_T('「') + baseName(path) + _T('」已被其他程序修改，已重新载入'));
  }
  function checkDisk() {
    var path = Editor.getPath();
    var tabId = tabsState.active;
    if (!path || diskBusy || saveQueues.has(tabId)) return Promise.resolve();
    if (!diskSig[path]) return trackDisk(path);
    diskBusy = true;
    return statSig(path).then(function (sig) {
      var old = diskSig[path];
      if (!sig || (sig.m === old.m && sig.z === old.z)) return;
      return window.Bridge.readFile(path).then(function (r) {
        if (tabsState.active !== tabId || Editor.getPath() !== path || saveQueues.has(tabId)) return;
        if (r.content === Editor.getValue()) { trackDisk(path, r); diskSig[path] = sig; return; }   // 只是时间变了（同步软件碰了一下）
        if (!Editor.isDirty()) { reloadFromDisk(path, r, sig); return; }
        return confirmAsk(_T('「') + baseName(path) + _T('」已被其他程序修改'),
          _T('重新载入会丢弃这里未保存的修改；选「保留我的版本」会保留编辑内容，手动保存时再确认是否覆盖磁盘版本。'),
          _T('重新载入'), _T('保留我的版本')).catch(function () { return false; }).then(function (reload) {
          if (tabsState.active !== tabId || Editor.getPath() !== path || saveQueues.has(tabId)) return;
          if (reload) reloadFromDisk(path, r, sig); else diskSig[path] = sig;   // 保留：记下新状态，不再重复问
        });
      });
    }).catch(function () {}).then(function () { diskBusy = false; });
  }

  // 移动后保留图片原位置，同时保留文稿在自己标签里的编辑现场。
  function movedContent(content, oldDir, newDir) {
    if (!window.ImgMan || !oldDir || oldDir === newDir || ImgMan.parseFront(content).rootUrl) return content;
    var model = MD.parse(content);
    model.blocks.forEach(function (block) {
      var map = Object.create(null);
      ImgMan.refs(block.raw).forEach(function (ref) {
        if (ImgMan.isLocal(ref.href) && !ImgMan.isAbs(ref.href)) {
          map[ref.href] = ImgMan.relPath(newDir, ImgMan.join(oldDir, ref.href));
        }
      });
      if (Object.keys(map).length) block.raw = ImgMan.rewrite(block.raw, map);
    });
    return MD.serialize(model);
  }

  function retargetTab(id, oldPath, path) {
    var tab = Tabs.find(tabsState, id);
    if (!tab || Tabs.normPath(tab.path) !== Tabs.normPath(oldPath)) return;

    if (window.Bridge.retargetEol) Bridge.retargetEol(oldPath, path);
    var revision = diskVersions.get(oldPath);
    diskVersions.delete(oldPath);
    if (revision) diskVersions.set(path, revision);
    if (diskSig[oldPath]) diskSig[path] = diskSig[oldPath];
    else trackDisk(path);
    delete diskSig[oldPath];

    var active = id === tabsState.active;
    var doc = active ? Editor.snapshotDoc() : tab.doc;
    var content = doc ? movedContent(doc.content, dirName(oldPath), dirName(path)) : '';
    var rewritten = doc && content !== doc.content;
    var name = baseName(path);
    if (active) {
      var st = Editor.getState();
      st.path = path;
      st.name = name;
      currentPath = path;
      setBase(path, content);
      if (window.Bridge.setFile) window.Bridge.setFile(path).catch(function () {});
      if (rewritten) {
        Editor.applyDoc(content);
        Editor.markDirty();
      }
      flushDraft();
    } else {
      var updated = doc && Object.assign({}, doc, { path: path, name: name, content: content, dirty: doc.dirty || rewritten });
      if (rewritten) {
        updated.undo = (doc.undo || []).concat({ src: doc.content, abs: 0, tail: doc.tail }).slice(-300);
        updated.redo = [];
      }
      tabsState = Tabs.patch(tabsState, id, { path: path, name: name, doc: updated, dirty: updated ? updated.dirty : tab.dirty });
      if (updated && updated.dirty) storeDraft(id, updated);
    }
    markTreeActive();
    refresh(Editor.getState());
    if (active && window.Split) Split.refresh();
    if (window.Workbench && Workbench.refreshTree) Workbench.refreshTree();
    saveSessionNow();
    return { active: active, rewritten: rewritten };
  }

  // A bridge reply can arrive after switching tabs. Work with the initiating
  // document's latest text and leave the selected tab and its undo stack alone.
  function attachmentTab(target) {
    var tab = target && Tabs.find(tabsState, target.id);
    return tab && (tab.path || '') === target.path ? tab : null;
  }

  function editAttachmentDocument(target, edit, editActive) {
    var tab = attachmentTab(target);
    if (!tab) return 0;
    var active = tab.id === tabsState.active;
    if (active && Editor.isReadOnly()) return 0;
    if (active && editActive) return editActive();
    var doc = tab.doc;
    if (!active && !doc) return 0;
    var content = active ? Editor.getText() : doc.content;
    var result = edit(content);
    if (!result.count || result.content === content) return 0;
    if (active) {
      Editor.applyDoc(result.content);
    } else {
      var updated = Object.assign({}, doc, {
        content: result.content, dirty: true,
        undo: (doc.undo || []).concat({ src: content, abs: 0, tail: doc.tail }).slice(-300),
        redo: []
      });
      tabsState = Tabs.patch(tabsState, tab.id, { doc: updated, dirty: true });
      storeDraft(tab.id, updated);
      refresh(Editor.getState());
      if (pref.autosave && updated.path && window.Bridge && Bridge.available) {
        saveInPlace({ id: tab.id, path: updated.path, name: updated.name, content: updated.content }, true);
      }
    }
    return result.count;
  }

  function mapImageBlocks(target, fn) {
    return editAttachmentDocument(target, function (content) {
      var model = MD.parse(content), count = 0;
      model.blocks.forEach(function (block, i) {
        var next = fn(block.raw, i);
        if (next != null && next !== block.raw) { block.raw = next; count++; }
      });
      return { count: count, content: count ? MD.serialize(model) : content };
    }, !Editor.isSourceMode() && !Editor.isSplitMode() ? function () { return Editor.mapRaw(fn); } : null);
  }

  function insertAttachmentBlocks(target, lines, editActive) {
    return editAttachmentDocument(target, function (content) {
      var ending = content.match(/[\r\n]*$/)[0].replace(/\r\n/g, '\n');
      var newline = (content.match(/\r\n|\r|\n/) || ['\n'])[0];
      var add = content ? newline.repeat(Math.max(0, 2 - ending.length)) : '';
      return { count: lines.length, content: content + add + lines.join(newline + newline) };
    }, editActive || (!Editor.isSourceMode() && !Editor.isSplitMode() ? function () { return Editor.insertBlocks(lines); } : null));
  }

  // 路径 p 是否就是 base 本身，或在文件夹 base 里面
  function underPath(p, base) {
    p = Tabs.normPath(p); base = Tabs.normPath(base).replace(/\/+$/, '');
    return !!p && !!base && (p === base || p.indexOf(base + '/') === 0);
  }

  // 侧栏改名 / 移动：文件本身或文件夹里的所有已打开标签，换成新路径
  function retargetPaths(from, to) {
    var hit = [];
    tabsState.list.forEach(function (t) {
      if (t.path && underPath(t.path, from)) hit.push({ id: t.id, old: t.path, now: to + Tabs.normPath(t.path).slice(Tabs.normPath(from).replace(/\/+$/, '').length) });
    });
    hit.forEach(function (h) { retargetTab(h.id, h.old, h.now); });
    return hit.length;
  }

  // 侧栏删除（移到废纸篓）：没改动的标签直接关掉；有未保存修改的留着，提示保存会重建文件
  function removedPaths(p) {
    var keep = 0;
    tabsState.list.slice().forEach(function (t) {
      if (!t.path || !underPath(t.path, p)) return;
      var dirty = t.id === tabsState.active ? Editor.isDirty() : !!t.dirty;
      if (dirty) { keep++; return; }
      closeTab(t.id, true, { skipClosed: true });
    });
    if (keep) toast(_T('文件已移到废纸篓，但标签里还有未保存的修改；保存会重新创建这个文件'));
  }

  function folderLabel(dir) {
    if (!dir) return _T('未选择');
    if (/\/Library\/Mobile Documents\/com~apple~CloudDocs$/.test(dir)) return 'iCloud Drive';
    return dir.split('/').pop() || '/';
  }

  function splitName(name) {
    var m = /^(.*?)(\.(md|markdown|mdown|mkd|txt))$/i.exec(name || '');
    return m ? { stem: m[1], ext: m[2] } : { stem: name || '', ext: '.md' };
  }

  function doSaveAs() {
    var snapshot = saveSnapshot();
    var name = snapshot.name || _T('未命名.md');
    // 还没落盘的文档：保存面板里预填偏好里的默认扩展名
    if (!snapshot.path && /^\.(md|markdown|txt)$/.test(pref.defaultExt || '')) {
      name = name.replace(/\.(md|markdown|mdown|txt)$/i, '') + pref.defaultExt;
    }
    return queueSave(snapshot, function () {
      var otherPaths = tabsState.list.filter(function (tab) { return tab.id !== snapshot.id && tab.path; })
        .map(function (tab) { return tab.path; });
      return window.Bridge.saveAs(name, snapshot.content, snapshot.path, otherPaths, snapshot.revision).then(function (r) {
        if (!r || !r.path) return;
        return trackDisk(r.path, r).then(function () {
          finishSave(snapshot, r.path, r);
          if (window.Workbench) Workbench.addRecent(r.path, baseName(r.path));
          toast(_T('已保存到 ') + r.path);
        });
      });
    }).catch(function (e) { toast(_T('保存失败：') + e.message); });
  }

  function doNew() {
    return newTab();
  }

  /* ------------------------------------------------ 导出 */
  function docStem() {
    return (Editor.getName() || _T('未命名.md')).replace(/\.(md|markdown|txt)$/i, '') || _T('未命名');
  }

  // 带样式 / 无样式、图片是否内嵌、正文是否限宽，都是导出选项决定的；
  // 默认值记在偏好里，下次导出直接用上一次的选择。
  function htmlOptsFromPrefs() {
    var raw = {
      styles: pref.htmlStyles !== false,
      embed: !!pref.htmlEmbed,
      width: pref.htmlWidth !== false,
      head: pref.htmlHead || '',
      tail: pref.htmlTail || '',
      // 没选过就跟当前主题走；选了就记住那次的选择
      theme: pref.htmlTheme || curTheme(),
      base: pref.base || 'github',
      // 导出的单页也带上用户调过的版式，做到「所见即导出」
      font: pref.font || '',
      leading: pref.leading,
      bg: pref.bg || ''
    };
    return window.Export ? Export.htmlOptions(raw) : raw;
  }

  function cleanExportBody(body) {
    var s = String(body || '');
    if (s.indexOf('mermaid-on') < 0 && s.indexOf('flow-on') < 0 && s.indexOf('code-bar') < 0) return s;
    var wrap = document.createElement('div');
    wrap.innerHTML = s;
    Array.prototype.forEach.call(wrap.querySelectorAll('.blk.mermaid-on'), function (blk) {
      var fig = blk.querySelector('.mermaid-fig');
      if (!fig || !fig.querySelector('svg')) return;
      blk.classList.remove('mermaid-on');
      blk.replaceChildren(fig);
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('.blk.flow-on'), function (blk) {
      var fig = blk.querySelector('.flow-fig');
      if (!fig || !fig.querySelector('svg')) return;
      blk.classList.remove('flow-on');
      blk.replaceChildren(fig);
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('.code-bar'), function (bar) {
      if (bar.parentNode) bar.parentNode.removeChild(bar);
    });
    return wrap.innerHTML;
  }

  /* opts: 覆盖项；传布尔值兼容老调用（true = 无样式） */
  function exportHTML(opts) {
    if (typeof opts === 'boolean') opts = { styles: !opts };
    var o = htmlOptsFromPrefs();
    if (opts) for (var k in opts) if (opts[k] != null) o[k] = opts[k];
    // 对话框给的是原始选择（'night' / 'user:x.css'），这里再归一化成 id + 文件名。
    // 不整个重跑 htmlOptions：那会按 o.theme 反推，把已经拆好的 themeFile 丢掉。
    if (opts && opts.theme != null) {
      var pick = window.Export ? Export.themePick(opts.theme, pref.base || 'github')
        : { id: 'github', file: '' };
      o.theme = pick.id; o.themeFile = pick.file;
    }
    pref.htmlStyles = o.styles; pref.htmlEmbed = o.embed; pref.htmlWidth = o.width;
    pref.htmlHead = o.head || ''; pref.htmlTail = o.tail || '';
    pref.htmlTheme = o.themeFile ? 'user:' + o.themeFile : o.theme;
    savePrefs();
    if (!window.Bridge || !window.Bridge.available) {
      toast(_T('桌面版应用才支持 HTML 导出'));
      return Promise.resolve();
    }
    var themeCssProm = Promise.resolve('');
    if (o.styles && o.themeFile && window.Bridge.readTheme) {
      themeCssProm = window.Bridge.readTheme(o.themeFile).then(function (r) {
        return tweakUserCss((r && r.css) || '');
      }).catch(function () { return ''; });
    }
    return themeCssProm.then(function (resolvedCss) {
      var sendWithCss = function (rawBody) {
        var body = cleanExportBody(rawBody);
        var name = docStem() + '.html';
        var y = window.Export ? Export.readYaml(Editor.getText()) : null;
        var html = window.Export
          ? Export.htmlDoc(body, {
            width: o.width,
            theme: o.theme,
            title: (y && y.title) || Editor.getName(),
            author: y && y.author, keywords: y && y.keywords,
            description: y && y.subtitle, date: y && y.date,
            head: o.head, tail: o.tail
          }).replace('<body class="scripleaf-export">', '<body class="scripleaf-export' +
            (pref.keepBreaksExport ? ' keep-breaks-export' : '') + (pref.mathNumber === 'all' ? ' math-number' : '') + '">')
          : '<!DOCTYPE html>\n<html data-theme="' + esc(o.theme || 'github') + '" class="scripleaf-export">' +
            '<head><meta charset="utf-8">' +
            (o.head ? '\n' + o.head : '') +
            '\n<title>' + esc(Editor.getName()) +
            '</title></head>\n<body class="scripleaf-export">\n<div class="editor">' + body + '</div>' +
            (o.tail ? '\n' + o.tail : '') + '\n</body></html>';

        var chain = Promise.resolve(html);
        if (o.embed && window.Export) {
          var refs = Export.imageRefs(html, { includeFile: true });
          chain = Promise.all(refs.map(function (src) {
            return readLocalBinary(src).then(function (r) {
              return r && r.base64 ? { src: src, uri: Export.dataUri(src, r.base64) } : null;
            });
          })).then(function (list) {
            var map = {};
            list.forEach(function (x) { if (x) map[x.src] = x.uri; });
            return Export.applyImageMap(html, map);
          });
        }

        return chain.then(function (finalHtml) {
          return window.Bridge.exportHTML(name, finalHtml, o.styles, resolvedCss);
        }).then(function (r) {
          if (r && r.path) exported(r.path);
          else toast(_T('已取消'));
        }).catch(function (e) { toast(_T('导出失败：') + e.message); });
      };

      var targetDark = false;
      if (o.styles) {
        targetDark = (o.theme === 'night' || o.theme === 'gothic');
        if (resolvedCss) {
          if (/color-scheme\s*:\s*dark/i.test(resolvedCss)) targetDark = true;
          else if (/color-scheme\s*:\s*light/i.test(resolvedCss)) targetDark = false;
          else {
            var bgm = /--bg\s*:\s*#([0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(resolvedCss);
            if (bgm) {
              var hx = bgm[1].length === 3 ? bgm[1].replace(/(.)/g, '$1$1') : bgm[1];
              var rr = parseInt(hx.slice(0, 2), 16), gg = parseInt(hx.slice(2, 4), 16), bb = parseInt(hx.slice(4, 6), 16);
              targetDark = (0.2126 * rr + 0.7152 * gg + 0.0722 * bb) < 128;
            }
          }
        }
      }
      return Editor.exportHTMLWith ? Editor.exportHTMLWith(sendWithCss, { dark: targetDark }) : sendWithCss(Editor.exportHTML());
    });
  }

  /* 导出主题下拉：内置 + 自定义（和编辑器主题同一份数据源） */
  function themeOptionsHtml() {
    var html = '';
    BUILTIN_THEMES.forEach(function (t) {
      html += '<option value="' + esc(t[0]) + '">' + esc(t[1]) + '</option>';
    });
    if (userThemes.length) {
      html += _T('<optgroup label="自定义">');
      userThemes.forEach(function (t) {
        html += '<option value="user:' + esc(t.id) + '">' + esc(t.name) + '</option>';
      });
      html += '</optgroup>';
    }
    return html;
  }

  /* HTML 导出选项对话框（选完就导，同时记进偏好） */
  function openHtmlOpts() {
    closeHtmlOpts();
    var o = htmlOptsFromPrefs();
    var mask = document.createElement('div');
    mask.className = 'tbl-dlg-mask';
    mask.id = 'html-dlg';
    mask.innerHTML = _T('<div class="tbl-dlg wide" role="dialog" aria-label="HTML 导出选项">') +
      _T('<div class="tbl-dlg-title">导出 HTML</div>') +
      _T('<label>包含样式 <input id="html-styles" type="checkbox" class="tbl-dlg-check"></label>') +
      _T('<label>导出主题 <select id="html-theme" class="tbl-dlg-sel">') + themeOptionsHtml() +
      '</select></label>' +
      _T('<label>图片内嵌为 data URI <input id="html-embed" type="checkbox" class="tbl-dlg-check"></label>') +
      _T('<label>正文限宽 830px <input id="html-width" type="checkbox" class="tbl-dlg-check"></label>') +
      _T('<div class="html-frag-label">自定义 &lt;head&gt; 内容（原样插入 &lt;/head&gt; 之前）</div>') +
      '<textarea id="html-head" class="html-frag" rows="3" spellcheck="false" ' +
      'placeholder="&lt;link rel=&quot;stylesheet&quot; href=&quot;theme.css&quot;&gt;"></textarea>' +
      _T('<div class="html-frag-label">自定义 &lt;body&gt; 末尾（原样插入 &lt;/body&gt; 之前）</div>') +
      '<textarea id="html-tail" class="html-frag" rows="3" spellcheck="false" ' +
      'placeholder="&lt;script src=&quot;app.js&quot;&gt;&lt;/script&gt;"></textarea>' +
      _T('<div class="tbl-dlg-actions"><button id="html-cancel" class="tbl-dlg-btn">取消</button>') +
      _T('<button id="html-go" class="tbl-dlg-btn primary">导出…</button></div></div>');
    document.body.appendChild(mask);
    var stylesBox = mask.querySelector('#html-styles');
    var themeSel = mask.querySelector('#html-theme');
    stylesBox.checked = o.styles;
    mask.querySelector('#html-embed').checked = o.embed;
    mask.querySelector('#html-width').checked = o.width;
    mask.querySelector('#html-head').value = o.head || '';
    mask.querySelector('#html-tail').value = o.tail || '';
    var wanted = o.themeFile ? 'user:' + o.themeFile : o.theme;
    themeSel.value = wanted;
    // 偏心里记的主题文件可能已经被删了，别让下拉停在一个不存在的项上
    if (themeSel.value !== wanted) themeSel.value = pref.base || 'github';
    // 不导出样式的话主题没有意义，直接把下拉灰掉（比导出个无效选项清楚）
    function syncThemeEnabled() { themeSel.disabled = !stylesBox.checked; }
    stylesBox.addEventListener('change', syncThemeEnabled);
    syncThemeEnabled();

    function close() {
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      document.removeEventListener('keydown', onKey, true);
    }
    function onKey(e) {
      if (e.key === 'Escape') { close(); e.stopPropagation(); }
      // 两个片段框里 Enter 是换行，不是「导出」
      else if (e.key === 'Enter' && !(e.target && e.target.tagName === 'TEXTAREA')) {
        e.preventDefault(); go();
      }
      else if (e.key === 'Enter') { e.stopPropagation(); }
    }
    function go() {
      var picked = {
        styles: stylesBox.checked,
        theme: themeSel.value,
        embed: mask.querySelector('#html-embed').checked,
        width: mask.querySelector('#html-width').checked,
        head: mask.querySelector('#html-head').value,
        tail: mask.querySelector('#html-tail').value
      };
      close();
      exportHTML(picked);
    }
    mask.querySelector('#html-cancel').addEventListener('click', close);
    mask.querySelector('#html-go').addEventListener('click', go);
    mask.addEventListener('mousedown', function (e) { if (e.target === mask) close(); });
    document.addEventListener('keydown', onKey, true);
    return mask;
  }

  function closeHtmlOpts() {
    var m = document.getElementById('html-dlg');
    if (m && m.parentNode) m.parentNode.removeChild(m);
  }

  function inlineCSS() {
    var links = document.querySelectorAll('link[rel=stylesheet]');
    return ''; // 由原生侧注入样式文件，避免重复读取
  }

  /* PDF 选项：偏好里存上次用过的纸张/边距/页眉页脚，导出时直接复用 */
  function pdfOptsFromPrefs() {
    var raw = {
      paper: pref.pdfPaper, margin: pref.pdfMargin,
      headerFooter: pref.pdfHF, h1page: pref.pdfH1,
      bookmarks: pref.pdfBook !== false
    };
    return window.Export ? Export.pdfOptions(raw) : raw;
  }

  function isPageDark() {
    try {
      var cs = getComputedStyle(document.documentElement).colorScheme;
      if (cs && cs.indexOf('dark') >= 0) return true;
      var bg = getComputedStyle(document.body).backgroundColor;
      var m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(bg || '');
      if (m) {
        var lum = 0.2126 * parseFloat(m[1]) + 0.7152 * parseFloat(m[2]) + 0.0722 * parseFloat(m[3]);
        if (lum < 128) return true;
      }
    } catch (err) {}
    return false;
  }

  function withLightPrint(wantLight, fn) {
    var sw = !!(wantLight && isPageDark());
    var userCss = $('user-theme');
    var wasDisabled = userCss ? userCss.disabled : false;
    var ed = $('editor');
    var hasMmd = !!(ed && ed.querySelector('.blk.mermaid-on, pre > code.language-mermaid'));
    var chain = Promise.resolve();
    if (sw) {
      document.documentElement.classList.add('print-light');
      document.body.classList.add('pdf-light');
      if (userCss) userCss.disabled = true;
      try { if (window.Flow) Flow.refresh(); } catch (err) {}
      if (hasMmd && window.Diagram && Diagram.renderWait) {
        try { Diagram.refresh(); } catch (err) {}
        if (Diagram.needsWait && Diagram.needsWait(ed)) chain = Diagram.renderWait(ed);
      }
    }
    function restore() {
      if (!sw) return;
      document.documentElement.classList.remove('print-light');
      document.body.classList.remove('pdf-light');
      if (userCss) userCss.disabled = wasDisabled;
      try { if (window.Flow) Flow.refresh(); } catch (err) {}
      try { if (hasMmd && window.Diagram) Diagram.refresh(); } catch (err) {}
    }
    return chain.then(function () { return fn(); }).then(function (res) {
      restore();
      return res;
    }, function (err) {
      restore();
      throw err;
    });
  }

  function exportPDF(opts) {
    if (!window.Bridge || !window.Bridge.available) { toast(_T('桌面版应用才支持 PDF 导出')); return; }
    var o = window.Export ? Export.pdfOptions(opts || pdfOptsFromPrefs()) : (opts || {});
    var lightFlag = (opts && opts.lightPrint != null) ? !!opts.lightPrint : (pref.pdfLight !== false);
    // YAML 的 papersize 覆盖偏好里的纸张（文档元信息比全局偏好更具体）
    if (window.Export) {
      var yp = Export.readYaml(Editor.getText());
      if (yp.paper && Export.papers[yp.paper]) o.paper = yp.paper;
    }
    pref.pdfPaper = o.paper; pref.pdfMargin = o.margin;
    pref.pdfHF = o.headerFooter; pref.pdfH1 = o.h1page;
    pref.pdfBook = o.bookmarks; pref.pdfLight = lightFlag;
    savePrefs();
    // 书签：把标题层级交给原生，PDF 生成后用 PDFKit 按标题找到页再加 outline
    o.outline = (o.bookmarks && window.Export && Export.pdfOutline)
      ? Export.pdfOutline(Editor.getText()) : [];
    return withRenderedPreview(function () {
      return withLightPrint(lightFlag, function () {
        document.body.classList.add('printing');
        // H1 分页在原生侧是异步注入的，可能赶不上 printOperation，
        // 这里先在主线程把类挂上，保证样式已经生效。
        document.body.classList.toggle('pdf-h1page', !!o.h1page);
        return window.Bridge.exportPDF(o).then(function (r) {
          document.body.classList.remove('printing');
          document.body.classList.remove('pdf-h1page');
          if (r && r.path) exported(r.path);
          else toast(_T('已取消'));
        }).catch(function (e) {
          document.body.classList.remove('printing');
          document.body.classList.remove('pdf-h1page');
          toast(_T('导出失败：') + e.message);
        });
      });
    });
  }

  /* PDF 选项对话框 */
  function openPdfOpts() {
    closePdfOpts();
    var o = pdfOptsFromPrefs();
    var papers = (window.Export && Export.papers) || { a4: { label: 'A4' } };
    var optHtml = '';
    for (var k in papers) {
      optHtml += '<option value="' + esc(k) + '">' + esc(papers[k].label) + '</option>';
    }
    var mask = document.createElement('div');
    mask.className = 'tbl-dlg-mask';
    mask.id = 'pdf-dlg';
    mask.innerHTML = _T('<div class="tbl-dlg" role="dialog" aria-label="PDF 导出选项">') +
      _T('<div class="tbl-dlg-title">导出 PDF</div>') +
      _T('<label>纸张 <select id="pdf-paper" class="tbl-dlg-sel">') + optHtml + '</select></label>' +
      _T('<label>页边距 <input id="pdf-margin" type="number" min="0" max="120" step="1" value="') + o.margin + '"></label>' +
      _T('<label>页眉页脚 <input id="pdf-hf" type="checkbox" class="tbl-dlg-check"></label>') +
      _T('<label>H1 另起页 <input id="pdf-h1" type="checkbox" class="tbl-dlg-check"></label>') +
      _T('<label>书签（用标题生成） <input id="pdf-book" type="checkbox" class="tbl-dlg-check"></label>') +
      _T('<label>深色主题自动转浅色（白底打印） <input id="pdf-light" type="checkbox" class="tbl-dlg-check"></label>') +
      _T('<div class="tbl-dlg-actions"><button id="pdf-cancel" class="tbl-dlg-btn">取消</button>') +
      _T('<button id="pdf-go" class="tbl-dlg-btn primary">导出…</button></div></div>');
    document.body.appendChild(mask);
    mask.querySelector('#pdf-paper').value = o.paper;
    mask.querySelector('#pdf-hf').checked = o.headerFooter;
    mask.querySelector('#pdf-h1').checked = o.h1page;
    mask.querySelector('#pdf-book').checked = o.bookmarks !== false;
    mask.querySelector('#pdf-light').checked = pref.pdfLight !== false;

    function close() {
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      document.removeEventListener('keydown', onKey, true);
    }
    function onKey(e) {
      if (e.key === 'Escape') { close(); e.stopPropagation(); }
      else if (e.key === 'Enter') { e.preventDefault(); go(); }
    }
    function go() {
      var picked = {
        paper: mask.querySelector('#pdf-paper').value,
        margin: +mask.querySelector('#pdf-margin').value,
        headerFooter: mask.querySelector('#pdf-hf').checked,
        h1page: mask.querySelector('#pdf-h1').checked,
        bookmarks: mask.querySelector('#pdf-book').checked,
        lightPrint: mask.querySelector('#pdf-light').checked
      };
      close();
      exportPDF(picked);
    }
    mask.querySelector('#pdf-cancel').addEventListener('click', close);
    mask.querySelector('#pdf-go').addEventListener('click', go);
    mask.addEventListener('mousedown', function (e) { if (e.target === mask) close(); });
    document.addEventListener('keydown', onKey, true);
    setTimeout(function () {
      var m = mask.querySelector('#pdf-margin');
      if (m) { m.focus(); m.select(); }
    }, 0);
    return mask;
  }

  function closePdfOpts() {
    var m = document.getElementById('pdf-dlg');
    if (m && m.parentNode) m.parentNode.removeChild(m);
  }

  /* 图片导出：整页快照，原生侧临时把 WebView 撑到全文高度 */
  // 导出 PDF / 图片或直接打印前：提交分栏 / 源码内容，或退出正在编辑的块以免输出源码 <textarea>
  function syncRenderedPreview() {
    if (Editor.isSplitMode()) { Editor.syncSplitModel(); Editor.render(); }
    else if (Editor.isSourceMode && Editor.isSourceMode()) { Editor.syncSourceModel(); Editor.render(); }
    else { Editor.exitEdit(); }
  }

  // 若正文包含未画完的 Mermaid 图，等其异步 render 完成后再进入导出/打印
  function withRenderedPreview(fn) {
    syncRenderedPreview();
    var ed = $('editor');
    if (window.Diagram && Diagram.needsWait && Diagram.needsWait(ed)) {
      return Diagram.renderWait(ed).then(fn);
    }
    return fn();
  }

  function printDoc() {
    if (!window.Bridge || !window.Bridge.available || !window.Bridge.print) {
      exportPDF();
      return;
    }
    return withRenderedPreview(function () {
      return withLightPrint(pref.pdfLight !== false, function () {
        document.body.classList.add('printing');
        return window.Bridge.print().then(function () {
          document.body.classList.remove('printing');
        }).catch(function (e) {
          document.body.classList.remove('printing');
          toast(_T('打印失败：') + (e && e.message ? e.message : e));
        });
      });
    });
  }

  function exportImage(fmt) {
    if (!window.Bridge || !window.Bridge.available ||
        typeof window.Bridge.exportImage !== 'function') {
      toast(_T('桌面版应用才支持图片导出'));
      return;
    }
    var f = window.Export ? Export.imageFormat(fmt) : (fmt === 'jpeg' ? 'jpeg' : 'png');
    return withRenderedPreview(function () {
      return window.Bridge.exportImage(f, { width: +pref.imgExportWidth || 0, quality: +pref.imgExportQuality || 0.92 }).then(function (r) {
        if (r && r.path) exported(r.path);
        else toast(_T('已取消'));
      }).catch(function (e) { toast(_T('导出失败：') + e.message); });
    });
  }

  /* ------------------------------------------------ 内置导出（Word / ePub / LaTeX）
   * 这三个格式不调 pandoc：docx 与 epub 都是 zip 包，包内直接生成；
   * 好处是零外部依赖、离线可用、包体只涨几十 KB。
   */
  function bytesToB64(bytes) {
    var chunk = 0x8000, out = '';
    for (var i = 0; i < bytes.length; i += chunk) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(out);
  }

  function b64ToBytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function dataUrlBytes(url) {
    var m = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(url);
    if (!m) return null;
    if (m[2]) return { bytes: b64ToBytes(m[3]), mime: m[1] || '' };
    var raw = m[3];
    try { raw = decodeURIComponent(raw); } catch (e) {}
    return { bytes: new TextEncoder().encode(raw), mime: m[1] || '' };
  }

  // 读取本地图片（供 Word/ePub/HTML 导出共用）：相对路径按文档目录 / typora-root-url 解析
  function readLocalBinary(src) {
    if (!src || /^data:/i.test(src) || /^https?:/i.test(src)) return Promise.resolve(null); // 不联网抓图
    var p = src;
    if (/^file:/i.test(p)) p = p.replace(/^file:\/\//, '');
    try { p = decodeURIComponent(p); } catch (e) {}
    // 相对路径按「文档目录 / typora-root-url」补成绝对路径，导出时才找得到文件
    if (window.ImgMan && !/^\//.test(p) && currentPath) {
      try { p = ImgMan.absOf(p, ImgMan.context(currentPath, Editor.getText())); } catch (e2) {}
    }
    if (!window.Bridge || !window.Bridge.readBinary) return Promise.resolve(null);
    return window.Bridge.readBinary(p).catch(function () { return null; });
  }

  // 导出引擎回调：把图片读成字节。
  function resolveImage(src) {
    if (!src) return Promise.resolve(null);
    if (/^data:/i.test(src)) return Promise.resolve(dataUrlBytes(src));
    return readLocalBinary(src).then(function (r) {
      if (!r || !r.base64) return null;
      return { bytes: b64ToBytes(r.base64), mime: '' };
    });
  }

  function mermaidCodesIn(src) {
    if (!window.MD || !MD.parse) return [];
    var out = [], seen = {};
    function walk(blocks) {
      (blocks || []).forEach(function (b) {
        if (b.type === 'code' && String(b.lang || '').toLowerCase() === 'mermaid') {
          var code = String(b.code || '');
          if (!seen[code]) { seen[code] = 1; out.push(code); }
        } else if (b.type === 'quote' && b.inner) {
          walk(MD.parse(b.inner).blocks);
        } else if (b.type === 'list' && b.items) {
          b.items.forEach(function (it) {
            if (it && it.text) walk(MD.parse(it.text).blocks);
          });
        }
      });
    }
    walk(MD.parse(src).blocks);
    return out;
  }

  function collectMermaidSvgs(src) {
    var list = mermaidCodesIn(src);
    if (!list.length || !window.Diagram || !Diagram.renderWait) return Promise.resolve(null);
    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-99999px;top:0;width:820px;visibility:hidden;pointer-events:none;';
    host.innerHTML = list.map(function (c) {
      return '<div class="blk code"><pre><code class="language-mermaid">' + esc(c) + '</code></pre></div>';
    }).join('');
    document.body.appendChild(host);
    function drop() { if (host.parentNode) host.parentNode.removeChild(host); }
    return Diagram.renderWait(host, { dark: false }).then(function () {
      var map = {};
      var blks = host.querySelectorAll('.blk');
      for (var i = 0; i < blks.length; i++) {
        var svg = blks[i].querySelector('.mermaid-fig svg');
        if (svg) map[list[i]] = svg.outerHTML;
      }
      drop();
      return map;
    }, function () {
      drop();
      return {};
    });
  }

  function exportDoc(kind) {
    var fmt = window.Export && window.Export.formats[kind];
    if (!fmt) { toast(_T('导出模块未加载')); return; }
    var name = Editor.getName().replace(/\.(md|markdown|txt)$/i, '');
    var src = Editor.getText();
    if (!src || !src.trim()) { toast(_T('文档是空的')); return; }

    toast(_T('正在生成 ') + fmt.label + '…');
    var prep = (kind === 'epub' || kind === 'revealjs')
      ? collectMermaidSvgs(src)
      : Promise.resolve(null);
    return prep.then(function (mermaidSvgs) {
      return window.Export.build(kind, src, {
        title: name, filename: name, resolveImage: resolveImage,
        mermaidSvgs: mermaidSvgs
      });
    }).then(function (r) {
      if (r && r.warnings && r.warnings.length) console.warn(r.warnings.join('\n'));
      var b64 = (r.text != null)
        ? bytesToB64(new TextEncoder().encode(r.text))
        : bytesToB64(r.bytes);
      return window.Bridge.exportFile(name + '.' + fmt.ext, fmt.ext, b64);
    }).then(function (r) {
      if (r && r.path) exported(r.path);
      else toast(_T('已取消'));
    }).catch(function (e) {
      console.error(e);
      toast(_T('导出失败：') + (e && e.message ? e.message : e));
    });
  }

  /* ------------------------------------------------ 自定义导出命令
   * 内置导出器覆盖不到的格式（icml / docbook / asciidoc…）交给外部命令。
   * 文档先存成临时 .md，路径由原生侧作为参数传给转换器或 shell 命令。
   */
  function docDir() {
    var p = Editor.getPath ? Editor.getPath() : '';
    return p ? p.replace(/[\\/][^\\/]*$/, '') : '';
  }

  function runCustomExport(cid) {
    if (!window.Bridge || !window.Bridge.available) { toast(_T('桌面版应用才支持自定义导出命令')); return; }
    if (!window.Xcmd) { toast(_T('导出命令模块未加载')); return; }
    var list = Xcmd.norm(pref.exportCmds);
    var cmd = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === cid) cmd = list[i];
    if (!cmd) { toast(_T('找不到这条导出命令，可能在偏好里被删掉了')); return; }

    var chk = Xcmd.check(cmd);
    if (!chk.ok) { toast(chk.error); return; }

    var src = Editor.getText();
    if (!src || !src.trim()) { toast(_T('文档是空的')); return; }

    toast(_T('正在导出到 ') + cmd.ext + '…');
    window.Bridge.runExport({
      cmd: cmd.cmd, ext: cmd.ext, name: docStem(),
      dir: docDir(), content: src
    }).then(function (r) {
      if (!r || !r.path) { toast(_T('已取消')); return; }
      if (pref.afterExport && pref.afterExport !== 'none') { exported(r.path); return; }
      toast(_T('已导出 ') + baseName(r.path), {
        label: _T('在 Finder 中显示'),
        fn: function () { if (window.Bridge) Bridge.reveal(r.path); }
      });
    }).catch(function (e) {
      // 「程序没装」在原生侧已经翻成提示，这里只兜底补一句
      toast(_T('导出失败：') + (e && e.message ? e.message : e));
    });
  }

  /* 偏好面板：命令列表编辑 */
  function renderXcmds() {
    var box = $('xcmd-list');
    if (!box) return;
    var list = window.Xcmd ? Xcmd.norm(pref.exportCmds) : [];
    if (!list.length) {
      box.innerHTML = _T('<div class="xcmd-empty">还没有命令。点「添加命令」自己写一条，') +
        _T('或「填入 pandoc 预设」用现成的（需要 brew install pandoc）。</div>');
      return;
    }
    box.innerHTML = list.map(function (c, i) {
      return '<div class="xcmd-row" data-idx="' + i + '">' +
        '<input class="xcmd-name" data-f="name" value="' + esc(c.name) + _T('" placeholder="名称">') +
        '<input class="xcmd-ext" data-f="ext" value="' + esc(c.ext) + '" placeholder="ext">' +
        '<input class="xcmd-cmd" data-f="cmd" value="' + esc(c.cmd) + '" placeholder="pandoc … {src} -o {out}">' +
        _T('<button class="xcmd-del" title="删除">✕</button></div>');
    }).join('');
  }

  function bindXcmds() {
    var box = $('xcmd-list');
    if (!box) return;
    box.addEventListener('input', function (e) {
      var row = e.target.closest ? e.target.closest('.xcmd-row') : null;
      if (!row) return;
      var i = +row.getAttribute('data-idx');
      var f = e.target.getAttribute('data-f');
      var list = Xcmd.norm(pref.exportCmds);
      if (list[i]) {
        list[i][f] = e.target.value;
        pref.exportCmds = list;
        savePrefs();
      }
    });
    box.addEventListener('click', function (e) {
      if (!e.target.classList || !e.target.classList.contains('xcmd-del')) return;
      var row = e.target.closest('.xcmd-row');
      var i = +row.getAttribute('data-idx');
      var list = Xcmd.norm(pref.exportCmds);
      list.splice(i, 1);
      pref.exportCmds = list;
      savePrefs();
      renderXcmds();
    });
    var add = $('xcmd-add');
    if (add) add.addEventListener('click', function () {
      var list = Xcmd.norm(pref.exportCmds);
      if (list.length >= Xcmd.MAX) { toast(_T('最多 ') + Xcmd.MAX + _T(' 条命令')); return; }
      list.push({ name: '', cmd: 'pandoc -f markdown "{src}" -o "{out}"', ext: 'docx' });
      pref.exportCmds = list;
      savePrefs();
      renderXcmds();
      var rows = $('xcmd-list').querySelectorAll('.xcmd-row');
      var last = rows[rows.length - 1];
      if (last) last.querySelector('.xcmd-name').focus();
    });
    var pd = $('xcmd-pandoc');
    if (pd) pd.addEventListener('click', function () {
      var list = Xcmd.norm(pref.exportCmds);
      var added = 0;
      Xcmd.DEFAULTS.forEach(function (d) {
        if (list.length >= Xcmd.MAX) return;
        if (list.some(function (c) { return c.cmd === d.cmd; })) return;
        list.push({ name: d.name, cmd: d.cmd, ext: d.ext });
        added++;
      });
      pref.exportCmds = list;
      savePrefs();
      renderXcmds();
      toast(added ? _T('已添加 ') + added + _T(' 条 pandoc 预设') : _T('预设都在了'));
    });
  }

  /* 导出菜单（状态栏那颗「导出」按钮，向上弹） */
  var xpop = null;

  function closeExportMenu() {
    if (xpop) { xpop.parentNode && xpop.parentNode.removeChild(xpop); xpop = null; }
    document.removeEventListener('mousedown', onXpopOutside, true);
    document.removeEventListener('keydown', onXpopKey, true);
  }

  function onXpopOutside(e) {
    if (xpop && !xpop.contains(e.target)) closeExportMenu();
  }

  function onXpopKey(e) {
    if (e.key === 'Escape') { closeExportMenu(); e.stopPropagation(); }
  }

  function openExportMenu() {
    if (xpop) { closeExportMenu(); return; }
    // 顶栏不再放导出按钮（导出走菜单栏「文件 → 导出」）；从别处调起时贴着窗口右上角、顶栏之下弹出
    var rect = { right: window.innerWidth - 12, bottom: 30, top: 30, left: window.innerWidth - 12 };
    // 每组之间画一条分隔线；第三列是右侧的快捷键提示
    var groups = [
      [['html', 'HTML', _T('单文件网页 · ⌘⇧E')],
       ['html-plain', _T('HTML（无样式）'), _T('只导结构，不带 CSS')],
       ['html-opts', _T('HTML 选项…'), _T('样式 · 图片 · 限宽 · head/body 片段')]],
      [['pdf', 'PDF', _T('⌘P 打印当前设置')],
       ['pdf-opts', _T('PDF 选项…'), _T('纸张 · 边距 · 页眉页脚')]],
      [['png', _T('图片（PNG）'), _T('整页长图')],
       ['jpeg', _T('图片（JPEG）'), _T('体积更小')]],
      [['docx', _T('Word（.docx）'), _T('表格 · 脚注 · 图片')],
       ['odt', _T('OpenDocument（.odt）'), 'LibreOffice · WPS'],
       ['epub', _T('ePub 电子书'), _T('带目录与脚注')],
       ['tex', _T('LaTeX（.tex）'), _T('XeLaTeX 编译')]],
      [['rtf', _T('RTF 富文本'), _T('Word 全能打开')],
       ['rst', 'reStructuredText', 'Sphinx / docutils'],
       ['mediawiki', 'MediaWiki', _T('维基语法')],
       ['textile', 'Textile', _T('RedCloth · 论坛')],
       ['opml', _T('OPML 大纲'), _T('导入思维导图')],
       ['revealjs', _T('RevealJS 幻灯片'), _T('单文件 HTML 放映')]]
    ];
    var el = document.createElement('div');
    el.className = 'xpop';
    var rows = '';
    // 自定义导出命令接在最后一组，没有配置就不显示这一组
    var cmds = window.Xcmd ? Xcmd.norm(pref.exportCmds) : [];
    if (cmds.length) {
      groups.push(cmds.map(function (c) {
        return ['cmd:' + c.id, c.name, Xcmd.summary(c.cmd)];
      }));
    }
    for (var g = 0; g < groups.length; g++) {
      if (g) rows += '<div class="xpop-sep"></div>';
      for (var i = 0; i < groups[g].length; i++) {
        var it = groups[g][i];
        rows += '<button class="xpop-item" data-kind="' + esc(it[0]) + '">' +
          '<span class="xpop-t">' + esc(it[1]) + '</span>' +
          '<span class="xpop-d">' + esc(it[2]) + '</span></button>';
      }
    }
    el.innerHTML = rows;
    document.body.appendChild(el);

    var w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.right - w)) + 'px';
    el.style.top = Math.min(window.innerHeight - h - 8, rect.bottom + 6) + 'px';   // 从顶栏往下展开
    xpop = el;

    el.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.xpop-item') : null;
      if (!b) return;
      var k = b.getAttribute('data-kind');
      closeExportMenu();
      if (k === 'html') exportHTML({});
      else if (k === 'html-plain') exportHTML({ styles: false });
      else if (k === 'html-opts') openHtmlOpts();
      else if (k === 'pdf') exportPDF();
      else if (k === 'pdf-opts') openPdfOpts();
      else if (k === 'png') exportImage('png');
      else if (k === 'jpeg') exportImage('jpeg');
      else if (k.indexOf('cmd:') === 0) runCustomExport(k.slice(4));
      else exportDoc(k);
    });

    setTimeout(function () {
      document.addEventListener('mousedown', onXpopOutside, true);
      document.addEventListener('keydown', onXpopKey, true);
    }, 0);
  }

  /* ------------------------------------------------ 侧边栏 */
  var blTimer = null, blSeq = 0;

  function backlinksLiveContents() {
    var map = {};
    if (window.Tabs) {
      tabsState.list.forEach(function (t) {
        if (!t || !t.path) return;
        var txt = t.id === tabsState.active ? Editor.getText() : (t.doc ? t.doc.content : null);
        if (txt != null) map[t.path] = txt;
      });
    } else if (currentPath) {
      map[currentPath] = Editor.getText();
    }
    return map;
  }

  function renderBacklinks(force) {
    var box = $('backlinks'), sum = $('links-summary');
    if (!box) return;
    var active = $('panel-links') && $('panel-links').classList.contains('active');
    var sideOpen = $('sidebar') && !$('sidebar').classList.contains('collapsed');
    if (!force && (!active || !sideOpen)) return;
    if (!folderRoot || !window.Workbench || !Workbench.findBacklinks) {
      if (sum) sum.textContent = _T('反向链接');
      box.innerHTML = _T('<div class="outline-empty">打开文件夹后可查看反向链接</div>');
      return;
    }
    var target = Editor.getPath() || currentPath;
    var curText = Editor.getText();
    var outLinks = (window.Workbench && Workbench.scanOutgoing)
      ? Workbench.scanOutgoing(curText, target || '', folderRoot || '', noteRecords())
      : [];
    if (!target && !outLinks.length) {
      if (sum) sum.textContent = _T('反向链接');
      box.innerHTML = _T('<div class="outline-empty">保存当前文档后可查看反向链接</div>');
      return;
    }
    function outHtml() {
      if (!outLinks.length) return '';
      var broken = outLinks.filter(function (o) { return o.missing; }).length;
      var head = '<div class="ol-head"><span>' + _T('出链 · ') + outLinks.length + '</span>' +
        (broken ? '<span class="ol-broken">' + _T('未创建 ') + broken + '</span>' : '') + '</div>';
      return '<div class="ol-section">' + head + outLinks.map(function (o) {
        return '<button type="button" class="ol-hit' + (o.missing ? ' missing' : '') +
          '" data-kind="' + esc(o.kind) + '" data-target="' + esc(o.target) + '">' +
          '<span class="bl-line">L' + o.line + '</span>' +
          '<span class="bl-text">' + esc(o.label) + '</span>' +
          (o.missing ? '<span class="ol-tag">' + _T('未创建') + '</span>' : '') + '</button>';
      }).join('') + '</div>';
    }
    var seq = ++blSeq;
    var blProm = target ? Workbench.findBacklinks(target, { liveContents: backlinksLiveContents() })
      : Promise.resolve({ items: [] });
    blProm.then(function (res) {
      if (seq !== blSeq) return;
      var items = (res && res.items) || [];
      if (sum) {
        var parts = [];
        parts.push(items.length ? (_T('反向链接 · ') + items.length) : _T('反向链接'));
        if (outLinks.length) parts.push(_T('出链 ') + outLinks.length);
        sum.textContent = parts.join(' / ');
      }
      var inHtml = '';
      if (!items.length) {
        inHtml = '<div class="outline-empty">' +
          esc(target ? _T('还没有笔记链接到当前文档') : _T('保存当前文档后可查看反向链接')) + '</div>';
      } else {
        var groups = [], byPath = {};
        items.forEach(function (it) {
          if (!byPath[it.path]) {
            byPath[it.path] = { path: it.path, rel: it.rel || it.name, hits: [] };
            groups.push(byPath[it.path]);
          }
          byPath[it.path].hits.push(it);
        });
        inHtml = groups.map(function (g) {
          return '<div class="bl-group"><div class="bl-file" title="' + esc(g.path) + '">' +
            '<span>' + esc(g.rel) + '</span><span class="bl-count">' + g.hits.length + '</span></div>' +
            g.hits.map(function (h) {
              return '<button type="button" class="bl-hit" data-path="' + esc(h.path) +
                '" data-off="' + h.offset + '" data-len="' + (h.len || 0) + '">' +
                '<span class="bl-line">L' + h.line + '</span>' +
                '<span class="bl-text">' + esc(h.snippet) + '</span></button>';
            }).join('') + '</div>';
        }).join('');
      }
      box.innerHTML = inHtml + outHtml();
      Array.prototype.forEach.call(box.querySelectorAll('.bl-hit'), function (btn) {
        btn.addEventListener('click', function () {
          openPath(btn.getAttribute('data-path'), +btn.getAttribute('data-off'), +btn.getAttribute('data-len'));
        });
      });
      Array.prototype.forEach.call(box.querySelectorAll('.ol-hit'), function (btn) {
        btn.addEventListener('click', function () {
          var kind = btn.getAttribute('data-kind'), tgt = btn.getAttribute('data-target');
          if (kind === 'wiki') openWiki(tgt);
          else openRelLink(tgt);
        });
      });
    }).catch(function () {});
  }

  function scheduleBacklinks(force) {
    var active = $('panel-links') && $('panel-links').classList.contains('active');
    var sideOpen = $('sidebar') && !$('sidebar').classList.contains('collapsed');
    if (!force && (!active || !sideOpen)) return;
    if (blTimer) clearTimeout(blTimer);
    blTimer = setTimeout(function () { blTimer = null; renderBacklinks(force); }, force ? 0 : 180);
  }

  function switchPanel(name) {
    Array.prototype.forEach.call(document.querySelectorAll('.side-tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-panel') === name);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.panel'), function (p) {
      p.classList.toggle('active', p.id === 'panel-' + name);
    });
    if (name === 'links') renderBacklinks(true);
  }

  /* ------------------------------------------------ 快捷键 */
  function bindKeys() {
    document.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229 || (e.target && e.target.__composing)) return;
      if ($('draft-recovery') && $('draft-recovery').open) return;
      // 段落 / 格式 / 视图等 Typora 键位统一在 commands.js
      if (window.Commands && Commands.handleKey(e)) return;
      // 已经被编辑区自己处理过的键（源码区的 ⌘/、代码块里 ⌘/ 切注释…）不要再处理一遍，
      // 否则 ⌘/ 会先退出源码模式又立刻切回去
      if (e.defaultPrevented) return;
      var meta = (typeof Platform !== 'undefined' ? Platform.isCmd(e) : !!(e.metaKey || e.ctrlKey));
      if (!meta && e.key === 'Escape' && window.Workbench && Workbench.isOpen()) {
        Workbench.closeQuick();
        Workbench.closeSearch();
        return;
      }
      // ⌃⇥ / ⌃⇧⇥ 循环标签页是 ⌃ 的专属用法（macOS 上 meta 只认 ⌘，所以这里单独放行）
      if (e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'Tab' || e.key === 'Tab')) {
        e.preventDefault(); cycleTab(e.shiftKey ? -1 : 1); return;
      }
      if (!meta) return;
      var k = e.key.toLowerCase();
      // 标签页：⌃⇥ / ⌃⇧⇥ 循环，⌘⇧[ ⌘⇧] 前后（按物理键位 + 字符双重判断，
      // 不吃键盘布局的亏：美式布局 shift 之后 e.key 是 } 和 {，code 仍是 Bracket*）
      if (e.code === 'Tab' || k === 'tab') {
        e.preventDefault(); cycleTab(e.shiftKey ? -1 : 1); return;
      }
      // ⌘⇧] / ⌘⇧[ 切标签页；不带 ⇧ 的 ⌘] ⌘[ 是 Typora 的列表缩进（commands.js）
      if ((e.code === 'BracketRight' || k === '}') && e.shiftKey) {
        if (!e.altKey) { e.preventDefault(); cycleTab(1); return; }
      }
      if ((e.code === 'BracketLeft' || k === '{') && e.shiftKey) {
        if (!e.altKey) { e.preventDefault(); cycleTab(-1); return; }
      }
      if (k === 't' && !e.shiftKey && !e.altKey) { e.preventDefault(); newTab(); return; }
      if (k === 'w' && !e.shiftKey) { e.preventDefault(); closeTab(tabsState.active); return; }
      if (k === 't' && e.shiftKey) { e.preventDefault(); reopenClosed(); return; }
      if (k === 'f' && !e.shiftKey && !e.altKey) { e.preventDefault(); openFind(false); return; }
      if (k === 'g' && !e.altKey) {
        e.preventDefault();
        if (fb.open && fb.matches.length) fbStep(e.shiftKey ? -1 : 1); else openFind(false);
        return;
      }
      if (k === ',') { e.preventDefault(); openPrefs(); return; }
      if (k === 'o' && e.shiftKey && e.altKey) { e.preventDefault(); doOpenFolder(); return; }
      if (k === 'o' && e.shiftKey) {
        e.preventDefault();
        if (window.Workbench) Workbench.openQuick();
        return;
      }
      if (k === 'o') { e.preventDefault(); doOpenFile(); return; }
      if (k === 'f' && e.shiftKey) { e.preventDefault(); if (window.Workbench) Workbench.openSearch(); return; }
      if (k === 'n' && e.shiftKey) {
        e.preventDefault();
        if (window.Bridge && window.Bridge.newWindow) window.Bridge.newWindow(Editor.getPath());
        else toast(_T('需要桌面版应用'));
        return;
      }
      if (k === 's') { e.preventDefault(); if (e.shiftKey) doSaveAs(); else doSave(); return; }
      if (k === 'n') { e.preventDefault(); doNew(); return; }
      if (k === '/') {
        e.preventDefault();
        if (Editor.isSplitMode()) Split.exit();
        Editor.toggleSource();
        syncSplitBtn();
        return;
      }
      if (k === 'p' && e.shiftKey) { e.preventDefault(); exportPDF(); return; }
      if (k === 'p') { e.preventDefault(); printDoc(); return; }
      // 视图缩放：⌘+（Typora 里 ⌘= ⌘- 是标题级别，所以缩放挪到 ⌃⌘= / ⌃⌘- / ⌃⌘0，见 commands.js）
      if (k === '+' && e.shiftKey) { e.preventDefault(); setZoom((pref.zoom || 100) + 10); return; }
      // 查找替换（⌘H）
      if (k === 'h') { e.preventDefault(); openFind(true); return; }
      // 复制为 Markdown / 粘贴为纯文本
      if (k === 'c' && e.shiftKey) { e.preventDefault(); copyAsMarkdown(); return; }
      if (k === 'v' && e.shiftKey) { e.preventDefault(); pastePlainText(); return; }
      // 全选 / 选择单词 / 当前行
      if (k === 'a' && !e.shiftKey && !e.altKey) {
        if (!(window.Commands && Commands.inForeignField && Commands.inForeignField(e)) &&
            Editor.selectAll && Editor.selectAll()) {
          e.preventDefault();
          return;
        }
      }
      if (k === 'd' && !e.shiftKey) {
        if (Editor.selectWordAtCaret()) { e.preventDefault(); return; }
      }
      if (k === 'l' && !e.shiftKey) {
        if (Editor.selectLineAtCaret()) { e.preventDefault(); return; }
      }
    });
  }

  function copyAsMarkdown() {
    var txt = '';
    try { txt = Editor.selectionRaw(); } catch (e) {}
    if (!txt) { toast(_T('先选中一段内容')); return; }
    var done = function () { toast(_T('已复制为 Markdown')); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done).catch(function () { legacyCopy(txt); done(); });
    } else { legacyCopy(txt); done(); }
  }

  function legacyCopy(txt) {
    var ta = document.createElement('textarea');
    ta.value = txt;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }

  function pastePlainText() {
    if (Editor.isReadOnly && Editor.isReadOnly()) { toast(_T('当前为只读模式，无法编辑')); return; }
    var insert = Editor.clipboardTarget();
    if (!insert) return;
    var read;
    if (window.Bridge && Bridge.available && Bridge.readClipboard) {
      read = Bridge.readClipboard(true).then(function (data) { return data.text; });
    } else if (navigator.clipboard && navigator.clipboard.readText) {
      read = navigator.clipboard.readText();
    } else {
      toast(_T('当前环境不支持读取剪贴板'));
      return;
    }
    return read.then(function (txt) {
      if (insert(txt)) toast(_T('已按纯文本粘贴'));
    }).catch(function () { toast(_T('读取剪贴板失败')); });
  }

  // 打开文件夹后把侧边栏亮出来，不然文件树在收起的侧边栏里看不到
  function showSidebar() {
    if ($('sidebar').classList.contains('collapsed')) toggleSidebar();
  }

  /* ---------------- 侧边栏宽度（拖右边缘调整，双击恢复，聚焦后 ←/→ 微调） */
  var SB_MIN = 180, SB_DEFAULT = 252;
  function sbMax() { return Math.max(SB_MIN + 40, Math.min(560, Math.floor(window.innerWidth * 0.6))); }
  function clampSb(w) {
    w = Math.round(+w);
    if (!isFinite(w)) w = SB_DEFAULT;
    return Math.max(SB_MIN, Math.min(sbMax(), w));
  }
  function setSidebarWidth(w, persist) {
    w = clampSb(w);
    document.documentElement.style.setProperty('--sb-w', w + 'px');
    pref.sidebarWidth = w;
    if (persist) savePrefs();
    scheduleDragHoles();
    return w;
  }
  function initSidebarResize() {
    var h = $('sb-resizer');
    if (!h) return;
    setSidebarWidth(pref.sidebarWidth || SB_DEFAULT, false);
    h.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      document.body.classList.add('sb-dragging');
      var move = function (ev) { setSidebarWidth(ev.clientX, false); };
      var up = function () {
        document.removeEventListener('mousemove', move, true);
        document.removeEventListener('mouseup', up, true);
        document.body.classList.remove('sb-dragging');
        savePrefs();
        syncDragHoles();
      };
      document.addEventListener('mousemove', move, true);
      document.addEventListener('mouseup', up, true);
    });
    h.addEventListener('dblclick', function () { setSidebarWidth(SB_DEFAULT, true); });
    h.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 48 : 16;
      if (e.key === 'ArrowLeft') { e.preventDefault(); setSidebarWidth((pref.sidebarWidth || SB_DEFAULT) - step, true); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); setSidebarWidth((pref.sidebarWidth || SB_DEFAULT) + step, true); }
      else if (e.key === 'Home') { e.preventDefault(); setSidebarWidth(SB_MIN, true); }
      else if (e.key === 'Enter') { e.preventDefault(); setSidebarWidth(SB_DEFAULT, true); }
    });
    // 窗口缩小后别让侧边栏比窗口还宽
    window.addEventListener('resize', function () {
      if ((pref.sidebarWidth || SB_DEFAULT) > sbMax()) setSidebarWidth(pref.sidebarWidth, false);
    });
  }

  function toggleSidebar() {
    var sb = $('sidebar');
    sb.classList.toggle('collapsed');
    document.body.classList.toggle('side-hidden', sb.classList.contains('collapsed'));
    syncDragHoles();
    if (window.Editor && Editor.repositionImgBox) {
      Editor.repositionImgBox();
      setTimeout(Editor.repositionImgBox, 260);
    }
    setTimeout(syncDragHoles, 260);   // 侧边栏有 .18s 的滑动动画，结束后再报一次
    syncNativeView();
  }

  /* ---------------- 顶栏与原生拖动条
   * 原生壳在窗口最上面 28pt 盖了一条透明的拖动条（DragStripView），拖它能移动窗口、双击能缩放。
   * 顶栏的按钮正好在这条里，所以把它们的位置报给原生：拖动条在这些矩形里放行点击，其余地方照常拖窗口。 */
  var lastHoles = '';
  function syncDragHoles() {
    if (!window.Bridge || !window.Bridge.available || !window.Bridge.setDragHoles) return;
    var els = document.querySelectorAll('#statusbar button, #statusbar select, #statusbar .sb-title');
    var rects = [];
    Array.prototype.forEach.call(els, function (el) {
      var r = el.getBoundingClientRect();
      if (r.width && r.height && r.top < 40) {
        rects.push([Math.floor(r.left) - 2, Math.floor(r.top) - 2, Math.ceil(r.width) + 4, Math.ceil(r.height) + 4]);
      }
    });
    var sig = JSON.stringify(rects);
    if (sig === lastHoles) return;
    lastHoles = sig;
    window.Bridge.setDragHoles(rects).catch(function () {});
  }
  var holeTimer = 0;
  function scheduleDragHoles() {
    clearTimeout(holeTimer);
    holeTimer = setTimeout(syncDragHoles, 60);
  }

  /* ------------------------------------------------ 分栏模式 */
  // 源码 / 分栏切换后重算状态栏账目（顶栏已没有这两个按钮，只剩刷新）
  function syncSplitBtn() { refresh(Editor.getState()); syncNativeView(); }

  function toggleSplit(force) {
    if (!window.Split) return;
    if (force === true && Editor.isSplitMode()) return;
    var now = Split.toggle(force);
    syncSplitBtn();
    // Split.enter() 是「先切模式、后把全文填进 textarea」，上面这一拍 read 到的是空源码，
    // 状态栏字数会停在 0 字 · 0 字符。等这一轮跑完再同步一次账目才对。
    setTimeout(syncSplitBtn, 0);
    if (now) toast(_T('分栏模式：左侧编辑，右侧实时预览 · ⌥⌘/ 切回'));
  }

  /* ------------------------------------------------ 查找 / 替换 */
  var fb = {
    open: false, replace: false, q: '',
    matches: [], idx: -1,
    caseSensitive: false, regex: false, wholeWord: false, invalid: false,
    timer: null, docTimer: null
  };

  function fbOpt() { return { caseSensitive: fb.caseSensitive, regex: fb.regex, wholeWord: fb.wholeWord }; }

  function initFind() {
    $('fb-q').addEventListener('input', scheduleFind);
    $('fb-q').addEventListener('keydown', onFindKey);
    $('fb-r').addEventListener('keydown', onFindKey);
    $('fb-prev').addEventListener('click', function () { fbStep(-1); });
    $('fb-next').addEventListener('click', function () { fbStep(1); });
    $('fb-close').addEventListener('click', closeFind);
    $('fb-case').addEventListener('click', function () { toggleFbFlag('caseSensitive', 'fb-case'); });
    $('fb-regex').addEventListener('click', function () { toggleFbFlag('regex', 'fb-regex'); });
    $('fb-word').addEventListener('click', function () { toggleFbFlag('wholeWord', 'fb-word'); });
    $('fb-rep').addEventListener('click', fbReplaceOne);
    $('fb-repall').addEventListener('click', fbReplaceAll);
    // 焦点不在查找框里时，Esc 也要能关掉
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && fb.open) closeFind();
    }, true);
  }

  function openFind(withReplace) {
    var ro = !!(Editor.isReadOnly && Editor.isReadOnly());
    if (withReplace && ro) toast(_T('当前为只读模式，仅支持查找'));
    fb.open = true;
    fb.replace = !!(withReplace && !ro);
    $('findbar').classList.add('show');
    $('findbar').setAttribute('aria-hidden', 'false');
    if ($('fb-rep')) $('fb-rep').disabled = ro;
    if ($('fb-repall')) $('fb-repall').disabled = ro;
    if ($('fb-replace-row')) $('fb-replace-row').hidden = ro || !fb.replace;

    // 把当前选区（单行、不太长）带进查找框，省一次输入
    var q = $('fb-q');
    if (!q.value) {
      var sel = '';
      try {
        var ctx = Editor.selectionContext();
        if (ctx && ctx.text && ctx.text.indexOf('\n') < 0 && ctx.text.length <= 120) sel = ctx.text;
      } catch (err) {}
      if (sel) q.value = sel;
    }
    q.focus();
    q.select();
    runFind(true);
  }

  function closeFind() {
    fb.open = false;
    if (fb.timer) clearTimeout(fb.timer);
    if (fb.docTimer) clearTimeout(fb.docTimer);
    $('findbar').classList.remove('show');
    $('findbar').setAttribute('aria-hidden', 'true');
    fb.matches = []; fb.idx = -1;
  }

  function toggleFbFlag(key, btnId) {
    fb[key] = !fb[key];
    $(btnId).classList.toggle('on', fb[key]);
    runFind(true);
  }

  function scheduleFind() {
    if (fb.timer) clearTimeout(fb.timer);
    fb.timer = setTimeout(function () { runFind(true); }, 110);
  }

  function fbSetCount() {
    var c = $('fb-count'), q = $('fb-q');
    q.classList.toggle('bad', fb.invalid);
    c.classList.toggle('bad', fb.invalid);
    if (fb.invalid) { c.textContent = _T('正则有误'); return; }
    if (!fb.q) { c.textContent = ''; return; }
    c.textContent = (fb.idx >= 0 ? fb.idx + 1 : 0) + '/' + fb.matches.length;
  }

  // reset=true 时从第一个匹配开始；否则尽量停在当前匹配位置附近
  function runFind(reset, silent) {
    if (!fb.open) return;
    fb.q = $('fb-q').value;
    if (!fb.q) { fb.matches = []; fb.idx = -1; fb.invalid = false; fbSetCount(); return; }

    var r = Editor.search(fb.q, fbOpt());
    if (r == null) {                       // 正则写坏了
      fb.invalid = true; fb.matches = []; fb.idx = -1; fbSetCount(); return;
    }
    fb.invalid = false;
    fb.matches = r.matches;
    if (!fb.matches.length) { fb.idx = -1; fbSetCount(); return; }

    if (reset) fb.idx = 0;
    else if (fb.idx < 0 || fb.idx >= fb.matches.length) fb.idx = 0;
    fbSetCount();
    if (!silent) revealCurrent();
  }

  function revealCurrent() {
    var m = fb.matches[fb.idx];
    if (!m) return;
    var prev = document.activeElement;
    Editor.revealOffset(m.start, m.end - m.start);
    // reveal 会把焦点交给编辑区，用户还在查找框里打字，抢回来
    if (prev && (prev.id === 'fb-q' || prev.id === 'fb-r') && document.activeElement !== prev) prev.focus();
  }

  function fbStep(dir) {
    if (!fb.matches.length) return;
    fb.idx = (fb.idx + dir + fb.matches.length) % fb.matches.length;
    fbSetCount();
    revealCurrent();
  }

  function onFindKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      closeFind();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      var meta = (typeof Platform !== 'undefined' ? Platform.isCmd(e) : !!(e.metaKey || e.ctrlKey));
      if (meta && e.altKey) { fbReplaceAll(); return; }
      if (meta) { fbReplaceOne(); return; }
      if (e.target.id === 'fb-r' && !e.shiftKey) { fbReplaceOne(); return; }
      fbStep(e.shiftKey ? -1 : 1);
      return;
    }
    e.stopPropagation();   // 别让文档快捷键（⌘B 等）在输入框里生效
  }

  function fbReplaceOne() {
    if (Editor.isReadOnly && Editor.isReadOnly()) { toast(_T('当前为只读模式，无法替换')); return; }
    if (!fb.open || !fb.q) return;
    runFind(false, true);
    var m = fb.matches[fb.idx];
    if (!m) { toast(_T('没有可替换的匹配')); return; }
    var rep = $('fb-r').value;
    var caret = Editor.replaceAt(m.start, m.end, rep);

    // 文本变了，重新算匹配，并跳到替换位置之后的第一个
    var r = Editor.search(fb.q, fbOpt());
    fb.matches = r ? r.matches : [];
    if (!fb.matches.length) { fb.idx = -1; fbSetCount(); return; }
    var next = 0;
    for (var i = 0; i < fb.matches.length; i++) {
      if (fb.matches[i].start >= caret) { next = i; break; }
      next = i + 1 >= fb.matches.length ? 0 : i + 1;
    }
    fb.idx = next;
    fbSetCount();
    revealCurrent();
  }

  function fbReplaceAll() {
    if (Editor.isReadOnly && Editor.isReadOnly()) { toast(_T('当前为只读模式，无法替换')); return; }
    if (!fb.open || !fb.q) return;
    var rep = $('fb-r').value;
    var n = Editor.replaceAllMatches(fb.q, rep, fbOpt());
    if (!n) { toast(_T('没有可替换的匹配')); return; }
    toast(_T('已替换 ') + n + _T(' 处'));
    runFind(true);
  }

  // 文档内容变化（在查找条打开时）→ 静默刷新计数，别抢光标
  function fbDocChanged() {
    if (!fb.open || !fb.q) return;
    if (fb.docTimer) clearTimeout(fb.docTimer);
    fb.docTimer = setTimeout(function () { runFind(false, true); }, 260);
  }

  /* ------------------------------------------------ 字数面板 */
  var wc = { open: false };
  var wordCountTimer = null;

  function scheduleWordCount() {
    if (wordCountTimer == null) wordCountTimer = setTimeout(refreshWordCount, 150);
  }

  function refreshWordCount() {
    clearTimeout(wordCountTimer);
    wordCountTimer = null;
    var text = Editor.getValue(), count = MD.countWords(text);
    wcStats(text, count);
    if (wc.open) wcRender(text, count);
  }

  /* 状态栏只显示选中的那一项（和 Typora 一样：点开菜单里打勾的那项就是栏上显示的） */
  /* 行数只算有内容的行：回车产生的空块/段落间空行（原文里是 "\n\n"）不计入 */
  function wcLines(text) {
    return (text || '').split('\n').filter(function (l) { return l.trim(); }).length;
  }

  function wcStats(text, c) {
    var mode = pref.wcMode || 'words', label;
    if (mode === 'chars') label = c.chars + _T(' 字符');
    else if (mode === 'lines') label = wcLines(text) + _T(' 行');
    else if (mode === 'time') label = (c.words ? Math.max(1, Math.round(c.words / 300)) : 0) + _T(' 分钟');
    else label = c.words + _T(' 字');
    $('sb-count').textContent = label;
  }

  function wcMarkPicked() {
    var mode = pref.wcMode || 'words';
    Array.prototype.forEach.call(document.querySelectorAll('#wc-pop .wc-pick'), function (row) {
      row.classList.toggle('on', row.getAttribute('data-wc') === mode);
    });
  }

  function wcRender(text, c) {
    var lines = wcLines(text);
    var paras = text.split(/\n\s*\n/).filter(function (s) { return s.trim(); }).length;
    var minutes = c.words ? Math.max(1, Math.round(c.words / 300)) : 0;
    $('wc-words').textContent = c.words;
    $('wc-chars').textContent = c.chars;
    $('wc-lines').textContent = lines;
    $('wc-paras').textContent = paras;
    $('wc-time').textContent = minutes + _T(' 分钟');
    wcMarkPicked();
    var ctx = null;
    try { ctx = Editor.selectionContext(); } catch (e) {}
    if (ctx && ctx.text) {
      var c2 = MD.countWords(ctx.text);
      $('wc-sel').textContent = c2.words + _T(' 字 / ') + c2.chars + _T(' 字符');
    } else {
      $('wc-sel').textContent = '—';
    }
  }

  function toggleWc() {
    wc.open = !wc.open;
    var pop = $('wc-pop');
    pop.classList.toggle('show', wc.open);
    pop.setAttribute('aria-hidden', wc.open ? 'false' : 'true');
    if (wc.open) {
      refreshWordCount();
      var r = $('sb-count').getBoundingClientRect();
      var w = pop.offsetWidth || 190;
      var left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
      pop.style.left = Math.round(left) + 'px';
      pop.style.top = Math.round(r.bottom + 6) + 'px';   // 顶栏在上，面板往下展开
    }
  }

  /* ------------------------------------------------ 偏好设置 / 主题 */
  var PREF_DEFAULT = {
    sidebarWidth: 252,
    size: 15.5, width: 830, autosave: true, spellcheck: false, base: 'github',
    // 跟随系统：开了以后只认下面两个，主题那一行隐藏
    followSystem: false, lightTheme: 'github', darkTheme: 'night',
    // 版式三件套：font 是预设 id 或 'custom:<字体族>'；leading 是正文行高倍数；
    // bg 为空串表示跟随主题（写死颜色就不跟着主题变了）
    font: 'system', leading: 1.72, bg: '',
    // 「加入词典」的词：渲染态波浪线的豁免表，落进偏好一起存
    spellIgnore: [],
    autoPair: true, smart: true, lineno: false, zoom: 100,
    imgCenter: false, strict: false, live: true,
    // 启动时默认开启专注 / 打字机模式（平时用 F8 / F9 随时切换，不记住上次的状态）
    startFocus: false, startTypewriter: false,
    quickInsert: true,
    wcMode: 'words',       // 状态栏显示哪一项：words / chars / lines / time
    codeLang: '',          // 新建代码块时默认写上的语言（空 = 不写）
    exportCmds: [],
    htmlStyles: true, htmlEmbed: false, htmlWidth: true,
    htmlHead: '', htmlTail: '',
    // 空串 = 跟随当前编辑器主题；'user:x.css' = 自定义主题
    htmlTheme: '',
    pdfPaper: 'a4', pdfMargin: 42, pdfHF: false, pdfH1: false, pdfBook: true, pdfLight: true,
    // ---- 以下是参照 MarkText 补的设置项（第一批） ----
    // 通用：启动时 restore / blank；自动保存延迟（秒）
    startup: 'restore', autosaveDelay: 0.7,
    // 外观：隐藏滚动条
    hideScroll: false,
    // 编辑器：自动配对分三类；代码字体 / 字号（0 = 随正文）/ 换行 / 缩进 / 制表符宽度；源码模式行号
    pairBracket: true, pairQuote: true, pairMd: true,
    codeFont: '', codeSize: 0, codeWrap: false, codeIndent: 2, tabSize: 4, srcLineNo: true,
    // Markdown：扩展语法逐项开关；新建列表的符号；Mermaid 浅色 / 深色主题
    extMark: true, extSupSub: true, extEmoji: true, extWiki: true, extCallout: true,
    bullet: '-', olDelim: '.', mmLight: 'default', mmDark: 'dark',
    // 图片：⌃⌘I 复制还是引用原文件；默认图片文件夹；新插入的图片写相对路径
    imgInsert: 'copy', imgDir: 'assets', imgRel: true, imgUpload: 'off', imgUploadCmd: '',
    // 快捷键：只存用户改过的 { 命令 id: 组合键 | '' }，默认键位在 keys.js
    keymap: {},
    // ---- 第二批 ----
    // Markdown：单个换行（编辑区 / 导出）；行内公式；公式编号 none | all
    keepBreaks: false, keepBreaksExport: false, mathInline: true, mathNumber: 'none',
    // 编辑器：智能引号 / 破折号分开；拼写检查语言（'' = 跟随系统）
    smartQuotes: true, smartDashes: true, spellLang: '',
    // 文件：换行符 keep | lf | crlf，新文件用哪种；保存时保留原编码
    eolMode: 'keep', eolNew: 'lf', keepEncoding: true,
    // 文件：默认扩展名；拖入 .md 是插入链接还是打开；记录最近文件
    defaultExt: '.md', dropMd: 'link', recordRecent: true,
    // 文件树：排序 name | mtime、asc | desc、文件夹在前、排除规则（每行一条）
    treeSort: 'name', treeOrder: 'asc', treeFoldersFirst: true,
    // 导出：导出后 none | reveal | open；保存面板位置 last | doc；图片导出宽度（0 = 窗口宽）与 JPEG 画质
    afterExport: 'none', exportDir: 'last', imgExportWidth: 0, imgExportQuality: 0.92,
    // 图片：相对路径加 ./；自动转义
    imgDotSlash: false, imgEscape: false
  };
  var pref = {};
  var userThemes = [];
  // 单一来源：内置主题表在 export.js（导出的 data-theme 也用它），这里只取显示用
  var BUILTIN_THEMES = (window.Export && Export.themes
    ? Export.themes.map(function (t) { return [t.id, t.label]; })
    : [['github', 'GitHub'], ['night', 'Night'], ['newsprint', 'Newsprint'],
       ['pixyll', 'Pixyll'], ['whitey', 'Whitey'], ['gothic', 'Gothic']]);

  function loadPrefs() {
    pref = {};
    for (var k in PREF_DEFAULT) pref[k] = PREF_DEFAULT[k];
    try {
      var raw = localStorage.getItem('scripleaf.prefs');
      if (raw) {
        var o = JSON.parse(raw);
        for (var k2 in PREF_DEFAULT) if (o[k2] != null) pref[k2] = o[k2];
        // 老版本只有一个「智能标点」开关：关着的话引号、破折号都关
        if (o.smart === false && o.smartQuotes == null) pref.smartQuotes = pref.smartDashes = false;
        // 老版本只有一个「自动配对」总开关：关着的话三类都关
        if (o.autoPair === false && o.pairBracket == null) {
          pref.pairBracket = pref.pairQuote = pref.pairMd = false;
        }
      }
    } catch (err) {}
    // 命令列表可能被手工改坏，过一遍归一化（丢空项、补 id/ext、限条数）
    pref.exportCmds = window.Xcmd ? Xcmd.norm(pref.exportCmds) : [];
    pref.keymap = window.Keys ? Keys.normalize(pref.keymap) : {};
  }

  function savePrefs() {
    try { localStorage.setItem('scripleaf.prefs', JSON.stringify(pref)); } catch (err) {}
    if (prefsOpen()) syncAdvancedSummaries();
  }

  /* 严格模式切换要重解析：块类型（标题/列表归属）会变，
   * 只重渲染的话模型还是旧档位解析出来的。 */
  var lastStrict = null;
  function applyPrefs() {
    var root = document.documentElement;
    root.style.setProperty('--base-size', (+pref.size || 15.5) + 'px');
    root.style.setProperty('--content-width', (+pref.width || 830) + 'px');
    applyTypo(root);
    applyCodeVars(root);
    if (window.Editor) {
      Editor.setSpellcheck(!!pref.spellcheck);
      Editor.setTyping({
        autoPair: !!(pref.pairBracket || pref.pairQuote || pref.pairMd),
        pairs: { bracket: !!pref.pairBracket, quote: !!pref.pairQuote, md: !!pref.pairMd },
        smart: !!(pref.smartQuotes || pref.smartDashes),
        smartQuotes: pref.smartQuotes !== false, smartDashes: pref.smartDashes !== false,
        dropOpen: pref.dropMd === 'open',
        codeLineNo: !!pref.lineno
      });
      if (Editor.setAutosaveDelay) Editor.setAutosaveDelay(autosaveMs());
      Editor.setLivePreview(pref.live !== false);
    }
    // 渲染态的波浪线：先灌忽略表，再开关（开关打开时会立刻扫一遍当前文档）
    if (window.Spell) {
      Spell.setIgnore(Array.isArray(pref.spellIgnore) ? pref.spellIgnore : []);
      Spell.setEnabled(!!pref.spellcheck);
    }
    if (window.MD && MD.setStrict) MD.setStrict(!!pref.strict);
    // 扩展语法逐项开关：变了就重解析（Callout 是块级结构）
    var extChanged = window.MD && MD.setExt ? MD.setExt({
      mark: pref.extMark !== false, supsub: pref.extSupSub !== false, emoji: pref.extEmoji !== false,
      wiki: pref.extWiki !== false, callout: pref.extCallout !== false,
      math: pref.mathInline !== false
    }) : false;
    // 行内实时预览不能藏「已经不算语法」的标记
    if (window.Live && Live.setOff) {
      var off = [];
      if (pref.strict || pref.extMark === false) off.push('mark');
      if (pref.strict || pref.extSupSub === false) off.push('sup', 'sub');
      Live.setOff(off);
    }
    if (((lastStrict !== null && lastStrict !== !!pref.strict) || (lastStrict !== null && extChanged)) &&
        window.Editor && Editor.reparse) Editor.reparse();
    lastStrict = !!pref.strict;
    syncExtRows();
    if (window.CmdText && CmdText.setMarkers) CmdText.setMarkers({ bullet: pref.bullet, delim: pref.olDelim });
    if (window.Code && Code.setUnit) Code.setUnit(pref.codeIndent);
    if (window.QuickInsert) QuickInsert.setEnabled(pref.quickInsert !== false);
    // 空白页的淡色引导：「@ 快速插入」关了就别再教人按 @
    var edEl = $('editor');
    if (edEl) edEl.style.setProperty('--empty-ph', JSON.stringify(pref.quickInsert !== false ? _T('开始写作… 输入 @ 快速插入') : _T('开始写作…')));
    if (window.ImgMan && ImgMan.setOptions) {
      ImgMan.setOptions({
        dir: pref.imgDir, relative: pref.imgRel !== false, insert: pref.imgInsert,
        dotSlash: !!pref.imgDotSlash, escape: !!pref.imgEscape
      });

    }
    if (window.Diagram && Diagram.setThemes &&
        Diagram.setThemes({ light: pref.mmLight, dark: pref.mmDark })) {
      try { Diagram.refresh(); } catch (err) {}
    }
    applyZoom();
    requestAnimationFrame(function () { syncNativeView(true); });
    document.body.classList.toggle('img-center', !!pref.imgCenter);
    document.body.classList.toggle('hide-scroll', !!pref.hideScroll);
    document.body.classList.toggle('code-wrap', !!pref.codeWrap);
    document.body.classList.toggle('src-nolines', pref.srcLineNo === false);
    document.body.classList.toggle('keep-breaks', !!pref.keepBreaks);
    document.body.classList.toggle('keep-breaks-export', !!pref.keepBreaksExport);
    document.body.classList.toggle('math-number', pref.mathNumber === 'all');
    if (window.Workbench && Workbench.setRecordRecent) Workbench.setRecordRecent(pref.recordRecent !== false);
    if (window.Bridge && Bridge.setEol) Bridge.setEol(pref.eolMode, pref.eolNew);
    applyNativePrefs();
    applyTreeArrange();
  }

  /* 原生侧要知道的两项：保存时保留原编码、导出保存面板打开在哪。变了才发 */
  var nativePrefSent = '';
  function applyNativePrefs() {
    if (!window.Bridge || !window.Bridge.available || !window.Bridge.setNativePrefs) return;
    var o = { keepEncoding: pref.keepEncoding !== false, exportDir: pref.exportDir === 'doc' ? 'doc' : 'last' };
    var sig = JSON.stringify(o);
    if (sig === nativePrefSent) return;
    nativePrefSent = sig;
    window.Bridge.setNativePrefs(o).catch(function () {});
  }

  /* 文件树：原生侧给的原始树（treeRaw）按偏好排序 / 排除后才显示（treeRoot）。
   * 快速打开、全局搜索、wiki 选单都读 treeRoot，所以排除规则对它们同样生效。 */
  var treeArrangeSig = '';
  function arrangeOpts() {
    return { sort: pref.treeSort, order: pref.treeOrder, foldersFirst: pref.treeFoldersFirst !== false };
  }
  function arranged(raw) {
    return window.Workbench && Workbench.arrangeTree ? Workbench.arrangeTree(raw || [], arrangeOpts()) : (raw || []);
  }
  function applyTreeArrange() {
    var sig = JSON.stringify(arrangeOpts());
    if (sig === treeArrangeSig) return;
    treeArrangeSig = sig;
    if (!treeRaw.length) return;
    treeRoot = arranged(treeRaw);
    renderTree();
  }

  /* 导出完成：按偏好「导出之后」在 Finder 中显示或直接打开 */
  function exported(path) {
    var mode = pref.afterExport || 'none';
    if (window.Bridge && window.Bridge.available) {
      if (mode === 'reveal' && window.Bridge.reveal) window.Bridge.reveal(path).catch(function () {});
      else if (mode === 'open' && window.Bridge.openUrl) window.Bridge.openUrl(path).catch(function () {});
    }
    toast(_T('已导出 ') + baseName(path));
  }

  var RESET_APPEARANCE = ['size', 'width', 'font', 'leading', 'bg', 'hideScroll', 'zoom', 'followSystem', 'lightTheme', 'darkTheme'];

  function autosaveMs() {
    var sec = +pref.autosaveDelay;
    if (!(sec >= 0.5 && sec <= 10)) sec = PREF_DEFAULT.autosaveDelay;
    return Math.round(sec * 1000);
  }

  /* 代码字体 / 字号 / 制表符宽度：没改过就把行内变量清掉，回到 app.css 的默认 */
  function applyCodeVars(root) {
    var font = window.Typo && Typo.cleanStack ? Typo.cleanStack(pref.codeFont || '') : String(pref.codeFont || '').trim();
    if (font) root.style.setProperty('--font-mono', font + ', monospace');
    else root.style.removeProperty('--font-mono');
    var cs = +pref.codeSize;
    if (cs >= 10 && cs <= 24) root.style.setProperty('--code-size', cs + 'px');
    else root.style.removeProperty('--code-size');
    var ts = +pref.tabSize;
    if (ts === 2 || ts === 8) root.style.setProperty('--tab-size', String(ts));
    else root.style.removeProperty('--tab-size');
  }

  /* 版式三件套落到 :root 的行内变量。空值 = 清掉自定义、回到 app.css / 主题的默认，
   * 所以「跟随主题」走的是 removeProperty，而不是猜一个颜色写进去。 */
  function applyTypo(root) {
    if (!window.Typo) return;
    var pairs = Typo.vars({ font: pref.font, leading: pref.leading, bg: pref.bg });
    for (var i = 0; i < pairs.length; i++) {
      if (pairs[i][1]) root.style.setProperty(pairs[i][0], pairs[i][1]);
      else root.style.removeProperty(pairs[i][0]);
    }
  }

  /* 当前主题的背景色：只在没自定义背景时读，这时 --bg 还没被行内样式盖住 */
  function themeBg() {
    try {
      var v = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(v)) return v;
    } catch (err) {}
    return '#ffffff';
  }

  /* 视图缩放：只在正文区放大，侧边栏/工具栏保持原尺寸 */
  function applyZoom() {
    var z = Math.max(0.8, Math.min(2, (+pref.zoom || 100) / 100));
    ['editor', 'split-prev-inner'].forEach(function (id) {
      var el = $(id);
      if (el) el.style.zoom = z === 1 ? '' : String(z);
    });
    // 源码 / 分栏左侧是按字号排的纯文本，不吃 zoom，用变量同步缩放
    if (z === 1) document.documentElement.style.removeProperty('--zoom');
    else document.documentElement.style.setProperty('--zoom', String(z));
    var v = $('prefs-zoom-val');
    if (v) v.textContent = Math.round(z * 100) + '%';
    if (window.Editor && Editor.repositionImgBox) Editor.repositionImgBox();
  }

  function setZoom(pct) {
    pref.zoom = Math.max(80, Math.min(200, Math.round(pct / 10) * 10));
    savePrefs();
    applyZoom();
    var r = $('prefs-zoom');
    if (r) { r.value = pref.zoom; }
    var v = $('prefs-zoom-val');
    if (v) v.textContent = pref.zoom + '%';
  }

  function pickTheme(id) {
    // 在菜单里手动选了主题：就是要固定用它，自动跟随先关掉
    if (pref.followSystem) { pref.followSystem = false; savePrefs(); syncFollowRows(); }
    setThemeId(id);
  }

  function curTheme() {
    try { return localStorage.getItem('scripleaf.theme') || 'github'; } catch (err) { return 'github'; }
  }

  function setThemeId(id) {
    try { localStorage.setItem('scripleaf.theme', id); } catch (err) {}
    if (String(id).indexOf('user:') === 0) {
      Editor.setTheme(pref.base || 'github');   // 自定义主题叠加在内置基底上
      loadUserThemeCss(String(id).slice(5));
    } else {
      pref.base = id;
      clearUserThemeCss();
      Editor.setTheme(id);
    }
    syncThemeSelects();
    // 窗口外壳（标题弹窗、保存面板、右键菜单）与菜单勾选跟着主题；样式要等这一帧落定再读
    requestAnimationFrame(function () { syncNativeView(true); });
    // 「跟随主题」状态下色块要跟着换；自定义背景时它本来就不该动
    if (prefsOpen()) syncBgSwatch();
    // Mermaid 的配色是 initialize 时定死的，换主题必须整篇重画
    try { if (window.Diagram) Diagram.refresh(); } catch (err) {}
    // Flowchart 的 SVG 是同步生成的，但配色也要跟着主题走
    try { if (window.Flow) Flow.refresh(); } catch (err) {}
  }

  // 内置主题把变量挂在 html[data-theme="…"] 上，权重比 :root 高；
  // 用户主题习惯写 :root / html，这里把它们的权重抬到同一级，靠"后插入"取胜。
  function tweakUserCss(css) {
    return String(css || '')
      .replace(/(^|\})\s*:root\s*(?=[,{])/g, '$1 html[data-theme]')
      .replace(/(^|\})\s*html\s*(?=[,{])/g, '$1 html[data-theme]');
  }

  function loadUserThemeCss(name) {
    if (!window.Bridge || !window.Bridge.available) { toast(_T('自定义主题需要桌面版应用')); return; }
    window.Bridge.readTheme(name).then(function (r) {
      var css = tweakUserCss((r && r.css) || '');
      var el = $('user-theme');
      if (!el) {
        el = document.createElement('style');
        el.id = 'user-theme';
        document.head.appendChild(el);
      }
      el.textContent = css;
      if (!css && name) toast(_T('主题文件为空：') + name);
      try { if (window.Diagram) Diagram.refresh(); } catch (err) {}
      try { if (window.Flow) Flow.refresh(); } catch (err) {}
      // CSS 此时才真正生效：深色自定义主题的 color-scheme 要在这之后再读一次，原生窗口外观才跟着变
      requestAnimationFrame(function () { syncNativeView(true); });
    }).catch(function () { toast(_T('读取主题失败')); });
  }

  function clearUserThemeCss() {
    var el = $('user-theme');
    if (el) el.textContent = '';
  }

  function syncThemeSelects() {
    var cur = curTheme();
    ['theme-select', 'prefs-theme', 'prefs-theme-light', 'prefs-theme-dark'].forEach(function (sid) {
      var sel = $(sid);
      if (!sel) return;
      var want = sid === 'prefs-theme-light' ? (pref.lightTheme || 'github')
               : sid === 'prefs-theme-dark' ? (pref.darkTheme || 'night') : cur;
      var html = '';
      BUILTIN_THEMES.forEach(function (t) {
        html += '<option value="' + t[0] + '">' + t[1] + '</option>';
      });
      if (userThemes.length) {
        html += _T('<optgroup label="自定义">');
        userThemes.forEach(function (t) {
          html += '<option value="user:' + esc(t.id) + '">' + esc(t.name) + '</option>';
        });
        html += '</optgroup>';
      }
      sel.innerHTML = html;
      sel.value = want;
      if (sel.value !== want) sel.value = sid === 'prefs-theme-dark' ? 'night' : sid === 'prefs-theme-light' ? 'github' : (pref.base || 'github');
    });
    syncFollowRows();
  }

  /* ---- 跟随系统外观
   * 系统是浅色还是深色由原生侧报告（窗口外壳自己被我们按主题强制了外观，
   * 所以前端的 prefers-color-scheme 反映的是窗口、不是系统，不能用）。 */
  var systemDark = null;

  function syncFollowRows() {
    var on = !!pref.followSystem;
    var f = $('prefs-follow');
    if (f) f.checked = on;
    [['prefs-theme-row', !on], ['prefs-light-row', on], ['prefs-dark-row', on]].forEach(function (r) {
      var el = $(r[0]);
      if (el) el.hidden = !r[1];
    });
  }

  function querySystemDark() {
    if (window.Bridge && window.Bridge.available && window.Bridge.systemDark) {
      return window.Bridge.systemDark().then(function (v) { return !!v; }).catch(function () { return null; });
    }
    var mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    return Promise.resolve(mq ? mq.matches : null);
  }

  function applySystemTheme() {
    if (!pref.followSystem || systemDark === null) return;
    var id = systemDark ? (pref.darkTheme || 'night') : (pref.lightTheme || 'github');
    if (id !== curTheme()) setThemeId(id);
  }

  function refreshSystemAppearance() {
    return querySystemDark().then(function (v) {
      if (v === null) return;
      systemDark = v;
      applySystemTheme();
    });
  }

  function scanThemes() {
    if (!window.Bridge || !window.Bridge.available ||
        typeof window.Bridge.listThemes !== 'function') {
      userThemes = [];
      $('prefs-themedir').textContent = _T('（桌面版应用才支持自定义主题目录）');
      syncThemeSelects();
      return Promise.resolve();
    }
    return window.Bridge.listThemes().then(function (r) {
      userThemes = (r && r.themes) || [];
      $('prefs-themedir').textContent = (r && r.dir) || '—';
      syncThemeSelects();
      syncNativeView();
    }).catch(function () {});
  }

  /* 字体下拉：选项表只来自 typography.js，不要第二份 */
  function buildFontSelect() {
    var sel = $('prefs-font');
    if (!sel || !window.Typo || sel.options.length) return;
    var html = '';
    Typo.FONTS.forEach(function (f) {
      html += '<option value="' + esc(f.id) + '">' + esc(f.label) + '</option>';
    });
    sel.innerHTML = html;
  }

  function syncFontRow() {
    var f = window.Typo ? Typo.pickFont(pref.font) : { id: 'system', stack: '' };
    var sel = $('prefs-font');
    if (sel) sel.value = f.id;
    var row = $('prefs-font-row');
    if (row) row.style.display = f.id === 'custom' ? '' : 'none';
    var inp = $('prefs-font-custom');
    if (inp && f.id === 'custom' && document.activeElement !== inp) inp.value = f.stack;
  }

  /* 背景色块始终可选；无自定义色时显示主题色，并禁用「跟随主题」按钮。 */
  function syncBgSwatch() {
    var el = $('prefs-bg');
    if (!el) return;
    var bg = window.Typo ? Typo.normBg(pref.bg) : '';
    el.value = bg || themeBg();
    var btn = $('prefs-bg-reset');
    if (btn) btn.disabled = !bg;
  }

  /* ------------------------------------------------ 自定义快捷键
   * 没改过任何键时 keyTable 为空，按键完全走原来的逻辑（commands.js 的 KEYMAP、
   * 下面全局 keydown 里写死的文件类快捷键、原生菜单）。改过之后，window 捕获阶段先看：
   *   - 新设的组合键 → 执行对应命令，并截住事件，原来的逻辑不再处理
   *   - 被换下来、现在没有主人的默认组合键 → 截住，免得旧命令照常触发
   * 原生菜单的键位由 Bridge.setKeymap 同步（菜单显示 + 焦点不在网页时兜底）。 */
  var keyTable = null, keySent = null, keyRec = null;

  function applyKeys() {
    if (!window.Keys) return;
    pref.keymap = Keys.normalize(pref.keymap);
    keyTable = Keys.table(pref.keymap);
    var sig = JSON.stringify(pref.keymap);
    if (sig !== keySent && window.Bridge && window.Bridge.available && window.Bridge.setKeymap) {
      keySent = sig;
      window.Bridge.setKeymap(pref.keymap).catch(function () {});
    }
  }

  function onCustomKey(e) {
    if (keyRec) { onRecordKey(e); return; }
    if (!keyTable || keyTable.empty || e.defaultPrevented || e.isComposing || !window.Commands) return;
    var combo = Keys.comboOf(e);
    var id = keyTable.run[combo];
    if (id) {
      var a = Keys.get(id);
      if (Commands.handleId(id, e, !!(a && a.scope === 'app'))) e.stopImmediatePropagation();
      return;
    }
    var old = keyTable.mute[combo];
    if (!old) return;
    var a2 = Keys.get(old);
    // 编辑类命令在输入框里本来就不响应；⌘↑ 之类在源码态是 textarea 的原生行为，都别拦
    if (a2 && a2.scope !== 'app' && Commands.inForeignField(e)) return;
    if (Commands.renderOnlyNow(old)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  function setKeyRecording(on) {
    if (window.Bridge && window.Bridge.available && window.Bridge.setKeyRecording) {
      window.Bridge.setKeyRecording(on).catch(function () {});
    }
  }

  function startRecord(id) {
    if (keyRec === id) return;
    keyRec = id;
    setKeyRecording(true);
    renderKeys();
  }

  function stopRecord() {
    if (!keyRec) return;
    keyRec = null;
    setKeyRecording(false);
    renderKeys();
  }

  function onRecordKey(e) {
    if (e.isComposing) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (Keys.isModifierOnly(e)) return;
    if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) { stopRecord(); return; }
    recordCombo(Keys.comboOf(e));
  }

  function keymapSnapshot() { return JSON.parse(JSON.stringify(pref.keymap || {})); }

  function commitKeymap(map) {
    pref.keymap = map;
    savePrefs();
    applyKeys();
    renderKeys();
  }

  // 录到一个组合键：校验 → 占用的命令让位（可撤销）→ 存
  function recordCombo(combo) {
    var id = keyRec;
    if (!id || !window.Keys) return;
    if (!Keys.valid(combo)) {
      toast(_T('快捷键要带 ⌘、⌥ 或 ⌃ 之一（F1–F19 除外）'));
      return;
    }
    var why = Keys.reserved(combo);
    if (why) {
      toast(Keys.display(combo) + _T(' 是「') + why + _T('」的固定快捷键，不能更改'));
      return;
    }
    var before = keymapSnapshot();
    var res = Keys.assign(pref.keymap, id, combo);
    if (res.error) return;
    keyRec = null;
    setKeyRecording(false);
    commitKeymap(res.map);
    if (res.displaced) {
      toast(Keys.display(combo) + _T(' 原来属于「') + Keys.label(res.displaced) + _T('」，已改给「') +
        Keys.label(id) + _T('」'), { label: _T('撤销'), fn: function () { commitKeymap(before); } });
    }
  }

  function renderKeys() {
    var box = $('keys-list');
    if (!box || !window.Keys) return;
    var fEl = $('keys-filter');
    var q = fEl ? String(fEl.value || '').trim().toLowerCase() : '';
    var eff = Keys.effective(pref.keymap), over = Keys.normalize(pref.keymap);
    var html = '';
    Keys.GROUPS.forEach(function (g) {
      var rows = Keys.ACTIONS.filter(function (a) {
        if (a.group !== g[0]) return false;
        if (!q) return true;
        var shown = Keys.display(eff[a.id]).toLowerCase();
        return Keys.label(a.id).toLowerCase().indexOf(q) >= 0 || a.id.indexOf(q) >= 0 ||
          a.label.indexOf(q) >= 0 || (!!shown && shown.indexOf(q) >= 0);
      });
      if (!rows.length) return;
      html += '<div class="prefs-group">' + esc(_T(g[1])) + '</div>';
      rows.forEach(function (a) {
        var cur = eff[a.id];
        var changed = Object.prototype.hasOwnProperty.call(over, a.id);
        var rec = keyRec === a.id;
        var capText = rec ? _T('按下新快捷键…') : (cur ? Keys.display(cur) : _T('无'));
        var resetTip = _T('恢复默认') + (a.key ? '（' + Keys.display(a.key) + '）' : '（' + _T('无') + '）');
        html += '<div class="key-row' + (changed ? ' changed' : '') + '">' +
          '<span class="key-name">' + esc(Keys.label(a.id)) + '</span>' +
          '<button type="button" class="key-cap' + (rec ? ' rec' : '') + (cur ? '' : ' none') +
            '" data-id="' + a.id + '" title="' + esc(_T('点一下，然后按下新的快捷键')) + '">' + esc(capText) + '</button>' +
          '<button type="button" class="key-act key-clear" data-id="' + a.id + '" title="' +
            esc(_T('取消这个快捷键')) + '"' + (cur ? '' : ' disabled') + '>✕</button>' +
          '<button type="button" class="key-act key-reset" data-id="' + a.id + '" title="' +
            esc(resetTip) + '"' + (changed ? '' : ' disabled') + '>↺</button>' +
          '</div>';
      });
    });
    if (!html) html = '<div class="prefs-note keys-empty">' + esc(_T('没有匹配的命令')) + '</div>';
    box.innerHTML = html;
    var all = $('keys-reset-all');
    if (all) all.disabled = !Object.keys(over).length;
  }

  function initKeysPane() {
    var box = $('keys-list');
    if (!box) return;
    box.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-id]') : null;
      if (!b || b.disabled) return;
      var id = b.getAttribute('data-id');
      if (b.classList.contains('key-cap')) { startRecord(id); return; }
      stopRecord();
      var before = keymapSnapshot();
      var res = Keys.assign(pref.keymap, id, b.classList.contains('key-reset') ? null : '');
      if (res.error) return;
      commitKeymap(res.map);
      if (res.displaced) {
        toast(_T('默认快捷键已从「') + Keys.label(res.displaced) + _T('」改回「') + Keys.label(id) + _T('」'),
          { label: _T('撤销'), fn: function () { commitKeymap(before); } });
      }
    });
    // 录制中点到别处 = 取消录制
    $('prefs').addEventListener('mousedown', function (e) {
      if (keyRec && !(e.target.closest && e.target.closest('.key-cap'))) stopRecord();
    });
    var f = $('keys-filter');
    if (f) f.addEventListener('input', renderKeys);
    var all = $('keys-reset-all');
    if (all) all.addEventListener('click', function () {
      stopRecord();
      var before = keymapSnapshot();
      if (!Object.keys(before).length) return;
      commitKeymap({});
      toast(_T('快捷键已全部恢复默认'), { label: _T('撤销'), fn: function () { commitKeymap(before); } });
    });
  }

  var spellLangs = null;
  function buildSpellLangs() {
    var sel = $('prefs-spell-lang');
    if (!sel) return;
    var fill = function (list) {
      var cur = pref.spellLang || '';
      var html = '<option value="">' + esc(_T('跟随系统')) + '</option>';
      (list || []).forEach(function (code) {
        html += '<option value="' + esc(code) + '">' + esc(langName(code)) + '</option>';
      });
      // 存着的语言在这台机器上没有了：仍列出来，免得静默改掉
      if (cur && (list || []).indexOf(cur) < 0) html += '<option value="' + esc(cur) + '">' + esc(cur) + '</option>';
      sel.innerHTML = html;
      sel.value = cur;
    };
    if (spellLangs) { fill(spellLangs); return; }
    fill([]);
    if (window.Bridge && window.Bridge.available && window.Bridge.spellLanguages) {
      window.Bridge.spellLanguages().then(function (list) { spellLangs = list || []; fill(spellLangs); }).catch(function () {});
    }
  }
  function langName(code) {
    try {
      if (typeof Intl !== 'undefined' && Intl.DisplayNames) {
        var dn = new Intl.DisplayNames([document.documentElement.lang || navigator.language || 'zh'], { type: 'language' });
        var n = dn.of(String(code).replace(/_/g, '-'));
        if (n && n !== code) return n + ' (' + code + ')';
      }
    } catch (e) {}
    return code;
  }

  function setChecks(map) {
    for (var id in map) { var el = $(id); if (el) el.checked = !!map[id]; }
  }
  function setValues(map) {
    for (var id in map) { var el = $(id); if (el) el.value = map[id]; }
  }
  function syncDelayLabel() {
    var v = $('prefs-autosave-delay-val');
    if (v) v.textContent = (autosaveMs() / 1000).toFixed(1).replace(/\.0$/, '') + ' s';
  }
  // 严格模式开着时，扩展语法开关不起作用：灰掉，免得误以为勾上就有效
  function syncExtRows() {
    var toggle = $('prefs-strict'), status = $('prefs-strict-state');
    if (toggle) toggle.checked = !!pref.strict;
    if (status) status.hidden = !pref.strict;
    Array.prototype.forEach.call(document.querySelectorAll('.prefs-ext'), function (el) {
      el.disabled = !!pref.strict;
    });
  }
  function buildMermaidSelects() {
    var names = window.Diagram && Diagram.MM_THEMES ? Diagram.MM_THEMES : ['default', 'neutral', 'forest', 'base', 'dark'];
    [['prefs-mm-light', 'mmLight', 'default'], ['prefs-mm-dark', 'mmDark', 'dark']].forEach(function (d) {
      var sel = $(d[0]);
      if (!sel) return;
      sel.innerHTML = names.map(function (n) { return '<option value="' + n + '">' + n + '</option>'; }).join('');
      sel.value = pref[d[1]] || d[2];
    });
  }
  // 左侧分类：只切显示；记住上次停在哪一页
  var prefsPane = 'general';
  function syncAdvancedSummaries() {
    var files = $('prefs-files-advanced-status');
    var image = $('prefs-image-advanced-status');
    var exported = $('prefs-export-advanced-status');
    if (files) {
      var eol = pref.eolMode === 'crlf' ? 'CRLF' : pref.eolMode === 'lf' ? 'LF' : '';
      files.textContent = [
        eol ? _T('换行符 {value}').replace('{value}', eol) : _T('保留原换行符'),
        _T('新文件使用 {value}').replace('{value}', pref.eolNew === 'crlf' ? 'CRLF' : 'LF'),
        pref.keepEncoding !== false ? _T('保留原编码') : _T('保存为 UTF-8')
      ].join(' · ');
    }
    if (image) {
      var parts = [pref.imgRel !== false ? _T('相对路径') : _T('绝对路径')];
      if (pref.imgRel !== false && pref.imgDotSlash) parts.push(_T('带 ./ 前缀'));
      if (pref.imgEscape) parts.push(_T('路径自动转义'));
      if (pref.imgUpload === 'cmd') {
        parts.push(pref.imgUploadCmd ? _T('使用自定义上传命令') : _T('尚未填写上传命令'));
      } else {
        parts.push(_T('图片上传已关闭'));
      }
      image.textContent = parts.join(' · ');
    }
    if (exported) {
      var width = +pref.imgExportWidth;
      var quality = Math.round((+pref.imgExportQuality || PREF_DEFAULT.imgExportQuality) * 100);
      exported.textContent = [
        width > 0 ? _T('图片宽度 {value} px').replace('{value}', width) : _T('图片沿用窗口宽度'),
        _T('JPEG 画质 {value}%').replace('{value}', quality),
        _T('自定义导出命令 {count} 条').replace('{count}', window.Xcmd ? Xcmd.norm(pref.exportCmds).length : 0)
      ].join(' · ');
    }
  }

  function showPrefsPane(id) {
    var panes = document.querySelectorAll('.prefs-pane');
    var hit = false;
    Array.prototype.forEach.call(panes, function (p) {
      var on = p.getAttribute('data-pane') === id;
      p.classList.toggle('on', on);
      if (on) hit = true;
    });
    if (!hit) return false;
    prefsPane = id;
    Array.prototype.forEach.call(document.querySelectorAll('#prefs-nav button'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-pane') === id);
    });
    var body = document.querySelector('.prefs-body');
    if (body) body.scrollTop = 0;
    return true;
  }

  function openPrefs(pane) {
    if (!prefsOpen()) {
      document.querySelectorAll('.prefs-advanced[open]').forEach(function (section) { section.open = false; });
    }
    if (typeof pane === 'string') showPrefsPane(pane);
    syncAdvancedSummaries();
    $('prefs-size').value = pref.size;
    $('prefs-size-val').textContent = pref.size;
    $('prefs-width').value = pref.width;
    $('prefs-width-val').textContent = pref.width;
    buildFontSelect();
    syncFontRow();
    var ldEl = $('prefs-leading');
    if (ldEl && window.Typo) {
      ldEl.value = Typo.normLeading(pref.leading);
      $('prefs-leading-val').textContent = Typo.normLeading(pref.leading).toFixed(2);
    }
    syncBgSwatch();
    $('prefs-autosave').checked = !!pref.autosave;
    $('prefs-spell').checked = !!pref.spellcheck;
    setChecks({
      'prefs-pair-bracket': pref.pairBracket !== false, 'prefs-pair-quote': pref.pairQuote !== false,
      'prefs-pair-md': pref.pairMd !== false, 'prefs-hidescroll': !!pref.hideScroll,
      'prefs-codewrap': !!pref.codeWrap, 'prefs-srclineno': pref.srcLineNo !== false,
      'prefs-ext-mark': pref.extMark !== false, 'prefs-ext-supsub': pref.extSupSub !== false,
      'prefs-ext-emoji': pref.extEmoji !== false, 'prefs-ext-wiki': pref.extWiki !== false,
      'prefs-ext-callout': pref.extCallout !== false, 'prefs-imgrel': pref.imgRel !== false
    });
    setChecks({
      'prefs-smart-quotes': pref.smartQuotes !== false, 'prefs-smart-dashes': pref.smartDashes !== false,
      'prefs-keepbreaks': !!pref.keepBreaks, 'prefs-keepbreaks-export': !!pref.keepBreaksExport,
      'prefs-math-inline': pref.mathInline !== false, 'prefs-keepenc': pref.keepEncoding !== false,
      'prefs-recent': pref.recordRecent !== false, 'prefs-treedirs': pref.treeFoldersFirst !== false,
      'prefs-img-dotslash': !!pref.imgDotSlash, 'prefs-img-escape': !!pref.imgEscape,
      'prefs-pdflight': pref.pdfLight !== false,
      'prefs-quickinsert': pref.quickInsert !== false
    });
    setValues({
      'prefs-math-number': pref.mathNumber === 'all' ? 'all' : 'none',
      'prefs-defext': pref.defaultExt || '.md', 'prefs-eol': pref.eolMode || 'keep',
      'prefs-eol-new': pref.eolNew || 'lf', 'prefs-dropmd': pref.dropMd || 'link',
      'prefs-treesort': pref.treeSort || 'name', 'prefs-treeorder': pref.treeOrder || 'asc',
      'prefs-export-dir': pref.exportDir || 'last',
      'prefs-after-export': pref.afterExport || 'none', 'prefs-imgexp-width': String(+pref.imgExportWidth || 0),
      'prefs-imgexp-quality': String(+pref.imgExportQuality || 0.92)
    });
    buildSpellLangs();
    setValues({
      'prefs-startup': pref.startup || 'restore', 'prefs-codesize': String(+pref.codeSize || 0),
      'prefs-codelang': pref.codeLang || '',
      'prefs-codeindent': String(pref.codeIndent || 2), 'prefs-tabsize': String(pref.tabSize || 4),
      'prefs-bullet': pref.bullet || '-', 'prefs-oldelim': pref.olDelim || '.',
      'prefs-imginsert': pref.imgInsert || 'copy', 'prefs-codefont': pref.codeFont || '',
      'prefs-imgdir': pref.imgDir && pref.imgDir !== 'assets' ? pref.imgDir : '',
      'prefs-imgupload': pref.imgUpload === 'cmd' ? 'cmd' : 'off', 'prefs-imgupload-cmd': pref.imgUploadCmd || ''
    });
    var adEl = $('prefs-autosave-delay');
    if (adEl) { adEl.value = autosaveMs() / 1000; syncDelayLabel(); }
    buildMermaidSelects();
    syncExtRows();
    syncThemeSelects();
    renderKeys();
    $('prefs-lineno').checked = !!pref.lineno;
    var lvEl = $('prefs-live');
    if (lvEl) lvEl.checked = pref.live !== false;
    $('prefs-zoom').value = pref.zoom || 100;
    $('prefs-zoom-val').textContent = (pref.zoom || 100) + '%';
    var ic = $('prefs-imgcenter');
    if (ic) ic.checked = !!pref.imgCenter;
    if ($('prefs-startfocus')) $('prefs-startfocus').checked = !!pref.startFocus;
    if ($('prefs-starttw')) $('prefs-starttw').checked = !!pref.startTypewriter;
    renderXcmds();
    $('prefs').classList.add('show');
    $('prefs').setAttribute('aria-hidden', 'false');
    scanThemes();
  }

  function closePrefs() {
    stopRecord();
    $('prefs').classList.remove('show');
    $('prefs').setAttribute('aria-hidden', 'true');
  }

  function prefsOpen() { return $('prefs').classList.contains('show'); }

  function initPrefs() {
    $('prefs-close').addEventListener('click', closePrefs);
    $('prefs').addEventListener('mousedown', function (e) {
      if (e.target === $('prefs')) closePrefs();
    });

    $('prefs-size').addEventListener('input', function () {
      pref.size = +this.value;
      $('prefs-size-val').textContent = pref.size;
      applyPrefs(); savePrefs();
    });
    $('prefs-width').addEventListener('input', function () {
      pref.width = +this.value;
      $('prefs-width-val').textContent = pref.width;
      applyPrefs(); savePrefs();
    });
    // --- 版式：字体 / 行距 / 背景 ---
    var fontSel = $('prefs-font');
    if (fontSel) fontSel.addEventListener('change', function () {
      if (this.value === 'custom') {
        var cur = window.Typo ? Typo.pickFont(pref.font) : { id: '', stack: '' };
        pref.font = Typo.CUSTOM_PREFIX + (cur.id === 'custom' ? cur.stack : '');
        syncFontRow();
        var inp = $('prefs-font-custom');
        if (inp) { inp.focus(); inp.select(); }
      } else {
        pref.font = this.value;
        syncFontRow();
      }
      applyPrefs(); savePrefs();
    });
    var fontInp = $('prefs-font-custom');
    if (fontInp) {
      var applyFontText = function () {
        var stack = window.Typo ? Typo.cleanStack(fontInp.value) : fontInp.value;
        fontInp.value = stack;
        pref.font = Typo.CUSTOM_PREFIX + stack;
        applyPrefs(); savePrefs();
      };
      fontInp.addEventListener('input', applyFontText);
      fontInp.addEventListener('change', applyFontText);
    }
    var ldEl2 = $('prefs-leading');
    if (ldEl2) ldEl2.addEventListener('input', function () {
      pref.leading = window.Typo ? Typo.normLeading(this.value) : +this.value;
      $('prefs-leading-val').textContent = (+pref.leading).toFixed(2);
      applyPrefs(); savePrefs();
    });
    var bgEl = $('prefs-bg');
    if (bgEl) {
      bgEl.addEventListener('input', function () {
        pref.bg = this.value;
        applyPrefs(); savePrefs();
        var btn = $('prefs-bg-reset');
        if (btn) btn.disabled = false;
      });
      var bgReset = $('prefs-bg-reset');
      if (bgReset) bgReset.addEventListener('click', function () {
        pref.bg = '';
        applyPrefs(); savePrefs();
        syncBgSwatch();
        toast(_T('背景已跟随主题'));
      });
    }
    $('prefs-autosave').addEventListener('change', function () {
      pref.autosave = this.checked; savePrefs();
      toast(pref.autosave ? _T('已开启自动保存') : _T('已关闭自动保存'));
    });
    // 勾选框 → 偏好键，一律「存 + 应用」
    var CHECKS = {
      'prefs-smart-quotes': 'smartQuotes', 'prefs-smart-dashes': 'smartDashes',
      'prefs-keepbreaks': 'keepBreaks', 'prefs-keepbreaks-export': 'keepBreaksExport',
      'prefs-math-inline': 'mathInline', 'prefs-keepenc': 'keepEncoding', 'prefs-recent': 'recordRecent',
      'prefs-treedirs': 'treeFoldersFirst', 'prefs-img-dotslash': 'imgDotSlash', 'prefs-img-escape': 'imgEscape',
      'prefs-pair-bracket': 'pairBracket', 'prefs-pair-quote': 'pairQuote', 'prefs-pair-md': 'pairMd',
      'prefs-hidescroll': 'hideScroll', 'prefs-codewrap': 'codeWrap', 'prefs-srclineno': 'srcLineNo',
      'prefs-ext-mark': 'extMark', 'prefs-ext-supsub': 'extSupSub', 'prefs-ext-emoji': 'extEmoji',
      'prefs-ext-wiki': 'extWiki', 'prefs-ext-callout': 'extCallout', 'prefs-imgrel': 'imgRel',
      'prefs-pdflight': 'pdfLight', 'prefs-quickinsert': 'quickInsert'
    };
    Object.keys(CHECKS).forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('change', function () {
        pref[CHECKS[id]] = this.checked; savePrefs(); applyPrefs();
      });
    });
    // 下拉框：数字型的转成数字
    var SELECTS = {
      'prefs-math-number': ['mathNumber', false], 'prefs-defext': ['defaultExt', false],
      'prefs-eol': ['eolMode', false], 'prefs-eol-new': ['eolNew', false], 'prefs-dropmd': ['dropMd', false],
      'prefs-treesort': ['treeSort', false], 'prefs-treeorder': ['treeOrder', false],
      'prefs-export-dir': ['exportDir', false], 'prefs-after-export': ['afterExport', false],
      'prefs-imgexp-width': ['imgExportWidth', true], 'prefs-imgexp-quality': ['imgExportQuality', true],
      'prefs-startup': ['startup', false], 'prefs-codesize': ['codeSize', true], 'prefs-codelang': ['codeLang', false],
      'prefs-codeindent': ['codeIndent', true], 'prefs-tabsize': ['tabSize', true],
      'prefs-bullet': ['bullet', false], 'prefs-oldelim': ['olDelim', false],
      'prefs-imginsert': ['imgInsert', false], 'prefs-imgupload': ['imgUpload', false], 'prefs-mm-light': ['mmLight', false],
      'prefs-mm-dark': ['mmDark', false]
    };
    Object.keys(SELECTS).forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('change', function () {
        pref[SELECTS[id][0]] = SELECTS[id][1] ? +this.value : this.value;
        savePrefs(); applyPrefs();
      });
    });
    var slEl = $('prefs-spell-lang');
    if (slEl) slEl.addEventListener('change', function () {
      pref.spellLang = this.value || '';
      savePrefs();
      // 换了语言，以前的判定作废
      if (window.Spell && Spell.clearCache) Spell.clearCache();
    });
    var adRange = $('prefs-autosave-delay');
    if (adRange) adRange.addEventListener('input', function () {
      pref.autosaveDelay = Math.max(0.5, Math.min(10, +this.value || PREF_DEFAULT.autosaveDelay));
      syncDelayLabel(); savePrefs(); applyPrefs();
    });
    // 文本框：失焦或回车时生效，打字途中不反复重排
    var cfEl = $('prefs-codefont');
    if (cfEl) cfEl.addEventListener('change', function () {
      var v = window.Typo && Typo.cleanStack ? Typo.cleanStack(this.value) : String(this.value).trim();
      this.value = v;
      pref.codeFont = v; savePrefs(); applyPrefs();
    });
    var ucEl = $('prefs-imgupload-cmd');
    if (ucEl) ucEl.addEventListener('change', function () {
      var v = String(this.value).replace(/[\u0000-\u001f]/g, '').trim();
      this.value = v; pref.imgUploadCmd = v; savePrefs();
    });
    var utEl = $('prefs-imgupload-test');
    if (utEl) utEl.addEventListener('click', function () {
      var cmd = String(($('prefs-imgupload-cmd') || {}).value || '').trim();
      if (!cmd) { toast(_T('先填上传命令')); return; }
      if (!window.Bridge || !window.Bridge.imgUpload) { toast(_T('需要桌面版应用')); return; }
      toast(_T('正在测试上传…'));
      window.Bridge.imgUpload(cmd, [], true).then(function (r) {
        var urls = window.ImgMan ? ImgMan.parseUploadOutput(r && r.out, 1) : null;
        toast(urls ? _T('测试成功：') + urls[0] : _T('命令运行了，但输出里没有图片地址'));
      }).catch(function (e) { toast(_T('测试失败：') + ((e && e.message) || e)); });
    });
    var idEl = $('prefs-imgdir');
    if (idEl) idEl.addEventListener('change', function () {
      // 只挡掉换行与控制字符；绝对路径、../ 都是合法的选择
      var v = String(this.value).replace(/[\u0000-\u001f]/g, '').trim();
      this.value = v;
      pref.imgDir = v || 'assets'; savePrefs(); applyPrefs();
    });
    var pdfBtn = $('prefs-pdfopts');
    if (pdfBtn) pdfBtn.addEventListener('click', function () { closePrefs(); openPdfOpts(); });
    var htmlBtn = $('prefs-htmlopts');
    if (htmlBtn) htmlBtn.addEventListener('click', function () { closePrefs(); openHtmlOpts(); });
    initKeysPane();
    // 左侧分类
    var nav = $('prefs-nav');
    if (nav) nav.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-pane]') : null;
      if (b) showPrefsPane(b.getAttribute('data-pane'));
    });
    $('prefs-lineno').addEventListener('change', function () {
      pref.lineno = this.checked; savePrefs(); applyPrefs();
    });
    var lvToggle = $('prefs-live');
    if (lvToggle) lvToggle.addEventListener('change', function () {
      pref.live = this.checked; savePrefs(); applyPrefs();
    });
    $('prefs-zoom').addEventListener('input', function () { setZoom(+this.value); });
    var icEl = $('prefs-imgcenter');
    if (icEl) icEl.addEventListener('change', function () {
      pref.imgCenter = this.checked; savePrefs(); applyPrefs();
    });
    var sfEl = $('prefs-startfocus');
    if (sfEl) sfEl.addEventListener('change', function () { pref.startFocus = this.checked; savePrefs(); });
    var stEl2 = $('prefs-starttw');
    if (stEl2) stEl2.addEventListener('change', function () { pref.startTypewriter = this.checked; savePrefs(); });
    var strictEl = $('prefs-strict');
    if (strictEl) strictEl.addEventListener('change', function () {
      pref.strict = this.checked; savePrefs(); applyPrefs();
      toast(pref.strict ? _T('已开启严格模式') : _T('已关闭严格模式'));
    });
    $('prefs-spell').addEventListener('change', function () {
      pref.spellcheck = this.checked; savePrefs(); applyPrefs();
    });
    $('prefs-theme').addEventListener('change', function () { pickTheme(this.value); });
    $('prefs-follow').addEventListener('change', function () {
      pref.followSystem = this.checked;
      if (this.checked) {
        // 第一次打开：浅色档沿用当前主题（如果它是浅色的），免得一开就变样
        if (!pref.lightTheme) pref.lightTheme = pref.base || 'github';
      }
      savePrefs(); syncFollowRows();
      if (this.checked) refreshSystemAppearance();
    });
    $('prefs-theme-light').addEventListener('change', function () {
      pref.lightTheme = this.value; savePrefs(); applySystemTheme();
    });
    $('prefs-theme-dark').addEventListener('change', function () {
      pref.darkTheme = this.value; savePrefs(); applySystemTheme();
    });

    // 界面语言：存到 localStorage（前端）和 UserDefaults（原生菜单），重启后生效
    var langEl = $('prefs-lang');
    if (langEl && window.ScripleafI18n) {
      langEl.value = ScripleafI18n.pref();
      langEl.addEventListener('change', function () {
        var v = this.value;
        var needRestart = ScripleafI18n.setPref(v);
        if (window.Bridge && window.Bridge.setLanguage) window.Bridge.setLanguage(v).catch(function () {});
        if (!needRestart) { toast(_T('语言设置已保存')); return; }
        var canRelaunch = window.Bridge && window.Bridge.available && window.Bridge.relaunch;
        toast(_T('语言已切换，重启 Scripleaf 后生效'), canRelaunch ? {
          label: _T('立即重启'),
          fn: function () { window.Bridge.relaunch().catch(function () {}); }
        } : null);
      });
    }

    $('prefs-openthemes').addEventListener('click', function () {
      if (!window.Bridge || !window.Bridge.available) { toast(_T('桌面版应用才支持')); return; }
      window.Bridge.openThemeFolder().catch(function () {});
    });
    $('prefs-reloadthemes').addEventListener('click', function () {
      scanThemes().then(function () { toast(_T('已扫描主题目录')); });
    });
    $('prefs-reset').addEventListener('click', function () {
      // 只重置「外观」这几项。之前是重建整个 pref 对象，顺手把拼写忽略表、
      // 文本片段、自定义导出命令这些跟外观无关的东西一起抹了（不可逆）。
      // 「外观」页上的项（字体 / 字号 / 版心 / 行距 / 背景 / 滚动条 / 缩放 / 代码字体）；
      // 自动保存、拼写检查在「通用 / 编辑器」页，不属于外观，不动。
      RESET_APPEARANCE.forEach(function (k) { if (k in PREF_DEFAULT) pref[k] = PREF_DEFAULT[k]; });
      setThemeId(PREF_DEFAULT.base);   // 当前主题（含自定义主题）也回到默认
      savePrefs(); applyPrefs(); openPrefs();
      toast(_T('已恢复默认外观'));
    });

    bindXcmds();

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && prefsOpen()) closePrefs();
    }, true);
  }

  /* 标签 ID 只在本窗口有效。草稿 ID 跨重启保留，恢复后继续写同一份草稿。 */
  var draftIds = new Map();
  var draftSnapshots = new Map();
  var draftRemovals = new Set();
  var draftErrorShown = false;

  function trackDraftWrite(operation, onError) {
    return operation.catch(function (err) {
      if (onError) onError();
      if (!draftErrorShown) {
        draftErrorShown = true;
        toast(_T('无法更新草稿') + ' · ' + err.message);
      }
      return false;
    });
  }

  function storeDraft(id, doc, retry) {
    if (!id || !window.Workbench || !sessionArmed) return;
    var previous = draftSnapshots.get(id);
    var path = doc.path || '';
    var baseRevision = diskVersions.get(path) || null;
    if (previous && previous.content === doc.content && previous.name === doc.name && previous.path === path &&
        previous.baseRevision === baseRevision && (!retry || previous.written)) {
      return previous.pending;
    }
    var key = draftIds.get(id);
    if (!key) {
      key = Array.from(crypto.getRandomValues(new Uint8Array(16)), function (n) {
        return n.toString(16).padStart(2, '0');
      }).join('');
      draftIds.set(id, key);
    }
    var draft = { id: key, path: path, name: doc.name, content: doc.content, ts: Date.now(), baseRevision: baseRevision };
    var snapshot = Object.assign({}, draft);
    snapshot.pending = trackDraftWrite(Workbench.saveDraft(draft).then(function () {
      snapshot.written = true;
      return true;
    }), function () {
      if (draftSnapshots.get(id) === snapshot) draftSnapshots.delete(id);
    });
    draftSnapshots.set(id, snapshot);
    return snapshot.pending;
  }

  function removeTabDraft(id) {
    var key = draftIds.get(id);
    if (!key) return;
    draftIds.delete(id);
    draftSnapshots.delete(id);
    var removal = trackDraftWrite(Workbench.clearDraft(key)).finally(function () { draftRemovals.delete(removal); });
    draftRemovals.add(removal);
    return removal;
  }

  function flushDraft() {
    if (Editor.isDirty()) return storeDraft(tabsState.active, saveSnapshot());
  }

  function recoveryWrites(retry) {
    return tabsState.list.filter(function (tab) {
      return tab.id === tabsState.active ? Editor.isDirty() : tab.dirty;
    }).map(function (tab) {
      var doc = tab.id === tabsState.active ? saveSnapshot() : tab.doc;
      return doc && storeDraft(tab.id, doc, retry);
    });
  }

  async function flushRecovery(retry) {
    var writes = recoveryWrites(retry);
    for (;;) {
      if (!(await Promise.all(writes)).every(function (written) { return written === true; })) return false;
      if (draftRemovals.size) await Promise.all(Array.from(draftRemovals));
      // Typing or switching tabs while the bridge replies may have queued
      // a newer snapshot. Finish only after all latest snapshots are confirmed.
      var latest = recoveryWrites(false);
      if (!draftRemovals.size && writes.length === latest.length && writes.every(function (write, i) { return write === latest[i]; })) {
        saveSessionNow();
        return true;
      }
      writes = latest;
    }
  }

  window.addEventListener('beforeunload', flushDraft);

  /* 专注 / 打字机模式：开关只在视图菜单（F8 / F9）里，顶栏不放按钮。
   * 切换时给一句提示，并把状态告诉原生侧，让菜单项显示勾。 */
  function setViewMode(kind, on, announce) {
    if (kind === 'focus') Editor.setFocus(on); else Editor.setTypewriter(on);
    if (announce) {
      toast(kind === 'focus'
        ? (on ? _T('专注模式已开启（F8 关闭）') : _T('专注模式已关闭'))
        : (on ? _T('打字机模式已开启（F9 关闭）') : _T('打字机模式已关闭')));
    }
    syncNativeView();
  }

  /* 把「菜单要打勾的状态」和「窗口该深还是浅」告诉原生侧。
   * 状态没变就不发（refresh 每次按键都会走到这里）；深浅要读样式，只在换主题 / 改偏好时重算。 */
  var nativeDark = false, nativeSig = '';
  function syncNativeView(recomputeDark) {
    if (!(window.Bridge && Bridge.available && Bridge.viewState) || !window.Editor || !pref) return;
    if (recomputeDark) {
      try {
        var cs = getComputedStyle(document.documentElement).colorScheme;
        nativeDark = cs ? cs.indexOf('dark') >= 0 : ['night', 'gothic'].indexOf(pref.base) >= 0;
      } catch (err) {}
    }
    var side = $('sidebar');
    var extra = {
      source: !!(Editor.isSourceMode && Editor.isSourceMode()),
      split: !!(Editor.isSplitMode && Editor.isSplitMode()),
      readonly: !!(Editor.isReadOnly && Editor.isReadOnly()),
      sidebar: !!side && !side.classList.contains('collapsed'),
      strict: !!pref.strict, theme: curTheme(), dark: nativeDark,
      userThemes: (userThemes || []).map(function (t) { return { id: t.id, name: t.name }; })
    };
    var sig = JSON.stringify([Editor.isFocus(), Editor.isTypewriter(), extra]);
    if (sig === nativeSig) return;
    nativeSig = sig;
    Bridge.viewState(Editor.isFocus(), Editor.isTypewriter(), extra).catch(function () {});
  }

  var lastReadOnlyUi = null;
  function syncReadOnlyUI() {
    var ro = !!(window.Editor && Editor.isReadOnly && Editor.isReadOnly());
    document.body.classList.toggle('readonly-mode', ro);
    var lock = $('sb-lock');
    if (lock) lock.hidden = !ro;
    if ($('fb-rep')) $('fb-rep').disabled = ro;
    if ($('fb-repall')) $('fb-repall').disabled = ro;
    if ($('fb-replace-row')) $('fb-replace-row').hidden = ro || !fb.replace;
    if (lastReadOnlyUi !== ro) {
      lastReadOnlyUi = ro;
      scheduleDragHoles();
    }
  }

  function setReadOnlyMode(on, announce) {
    if (!window.Editor || !Editor.setReadOnly) return false;
    var ro = Editor.setReadOnly(on);
    syncReadOnlyUI();
    syncNativeView();
    if (announce) {
      toast(ro ? _T('已开启只读模式（⌥⌘R 解锁）') : _T('已关闭只读模式'));
    }
    return ro;
  }

  function toggleReadOnly() {
    var cur = !!(window.Editor && Editor.isReadOnly && Editor.isReadOnly());
    return setReadOnlyMode(!cur, true);
  }

  /* ------------------------------------------------ 启动 */
  function boot() {
    loadPrefs();
    if (pref.startFocus) setViewMode('focus', true, false);
    if (pref.startTypewriter) setViewMode('typewriter', true, false);
    applyKeys();
    window.addEventListener('keydown', onCustomKey, true);
    // 渲染态拼写的两个原生入口（没有原生壳时留空，Spell 自己会静默跳过）
    if (window.Spell) {
      if (window.Bridge && window.Bridge.available) {
        if (Bridge.spellCheck) Spell.setEngine(function (words, ignore) { return Bridge.spellCheck(words, ignore, pref.spellLang); });
        if (Bridge.spellGuesses) Spell.setGuesses(function (word) { return Bridge.spellGuesses(word, pref.spellLang); });
      }
      Spell.onIgnore(function (w) {
        var list = Array.isArray(pref.spellIgnore) ? pref.spellIgnore.slice() : [];
        if (list.indexOf(w) < 0) list.push(w);
        pref.spellIgnore = list;
        savePrefs();
      });
    }
    Editor.init({
      onChange: function (st) { refresh(st); flushDraft(); },
      onLoad: function () {
        refreshWordCount();
        if (window.Split) Split.refresh();
      },
      onAutosave: function (st, src) {
        if (pref.autosave && st.path && window.Bridge && window.Bridge.available) {
          saveInPlace(saveSnapshot(src), true);
        }
      },
      onOpenPath: openPath,
      onOpenFile: function (f) { loadInto(f.content, null, f.name); },
      onDropFile: insertDroppedFile,
      attachmentTarget: attachmentTarget,
      onSaveImage: savePastedImage,
      onInsertImage: insertAttachmentBlocks,
      onWiki: openWiki,
      onOpenLink: openRelLink
    });

    window.addEventListener('focus', function () { checkDisk(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) checkDisk(); });
    $('btn-open-file').addEventListener('click', doOpenFile);
    $('btn-open-folder').addEventListener('click', doOpenFolder);
    $('btn-sidebar').addEventListener('click', toggleSidebar);
    if ($('sb-lock')) $('sb-lock').addEventListener('click', toggleReadOnly);
    $('sb-title').addEventListener('click', function () { window.ScripleafCmd.titlePopover(); });

    if ($('theme-select')) $('theme-select').addEventListener('change', function () { pickTheme(this.value); });
    $('sb-count').addEventListener('click', function (e) { e.stopPropagation(); toggleWc(); });
    $('wc-pop').addEventListener('click', function (e) {
      var row = e.target.closest ? e.target.closest('.wc-pick') : null;
      if (!row) return;
      pref.wcMode = row.getAttribute('data-wc');
      savePrefs();
      refreshWordCount();
      toggleWc();   // 选完就收起，和菜单一样
    });
    document.addEventListener('mousedown', function (e) {
      if (wc.open && !e.target.closest('#wc-pop') && !e.target.closest('#sb-count')) toggleWc();
    }, true);

    Array.prototype.forEach.call(document.querySelectorAll('.side-tab'), function (b) {
      b.addEventListener('click', function () { switchPanel(b.getAttribute('data-panel')); });
    });
    if ($('btn-links-refresh')) {
      $('btn-links-refresh').addEventListener('click', function () {
        if (window.Workbench && Workbench.noteSig) Workbench.noteSig(treeRaw);
        renderBacklinks(true);
      });
    }

    var scroller = $('editor-scroll');
    scroller.addEventListener('scroll', scheduleOutlineSync);
    if ($('split-prev')) $('split-prev').addEventListener('scroll', scheduleOutlineSync);
    if ($('source-area')) $('source-area').addEventListener('scroll', scheduleOutlineSync);

    bindKeys();
    bindTabBar();
    initFind();
    if (window.Split) Split.init();
    renderTree();

    if (window.Workbench) {
      Workbench.init({
        notes: flatNotes,
        root: function () { return folderRoot; },
        current: function () { return currentPath; },
        open: function (p, start, len) { openPath(p, start, len); },
        reopen: function (p) { openPath(p); },
        // 侧栏里改名 / 移动 / 删除了文件或文件夹：打开着它的标签要跟着变
        retarget: function (from, to) { return retargetPaths(from, to); },
        removed: function (p) { return removedPaths(p); },
        reloadTree: function () { reloadFolder(true); },
        liveContents: backlinksLiveContents,
        applyContentUpdates: async function (updates) {
          function tabText(tab) {
            return tab.id === tabsState.active ? Editor.getValue() : tab.doc && tab.doc.content;
          }
          function applyToTab(tab, content, dirty) {
            if (tab.id === tabsState.active) {
              var readOnly = Editor.isReadOnly();
              if (readOnly) Editor.setReadOnly(false);
              Editor.applyDoc(content);
              if (!dirty) {
                Editor.cancelAutosave();
                Editor.markSaved(tab.path, tab.name);
                removeTabDraft(tab.id);
              }
              if (readOnly) Editor.setReadOnly(true);
            } else {
              var doc = Object.assign({}, tab.doc, {
                content: content, dirty: dirty, redo: [],
                undo: (tab.doc.undo || []).concat({ src: tab.doc.content, abs: 0, tail: tab.doc.tail }).slice(-300)
              });
              tabsState = Tabs.patch(tabsState, tab.id, { dirty: dirty, doc: doc });
              if (dirty) storeDraft(tab.id, doc);
              refresh(Editor.getState());
            }
          }
          var results = await Promise.all(updates.map(async function (u) {
            var tab = Tabs.findByPath(tabsState, u.path);
            if (!u.disk || !u.disk.revision) return 0;
            if (tab) {
              if (saveQueues.has(tab.id) || tabText(tab) !== u.original ||
                  diskVersions.get(u.path) !== u.disk.revision) return 0;
              if (tab.dirty || (tab.id === tabsState.active && Editor.isDirty())) {
                applyToTab(tab, u.content, true);
                return u.count;
              }
            }
            if (u.original !== u.disk.content) return 0;
            async function write() {
              var r = await Bridge.save(u.path, u.content, true, u.disk.revision, u.disk);
              if (!r || r.conflict) return 0;
              // A new edit made while the bridge was responding must stay in the editor.
              var current = Tabs.findByPath(tabsState, u.path);
              if (current && tabText(current) === u.original && !current.dirty &&
                  !(current.id === tabsState.active && Editor.isDirty())) {
                applyToTab(current, u.content, false);
              }
              await trackDisk(u.path, r);
              return u.count;
            }
            try {
              return tab ? await queueSave({ id: tab.id, path: tab.path }, write) || 0 : await write();
            } catch (e) { return 0; }
          }));
          renderBacklinks();
          renderOutline();
          return { updated: results.reduce(function (a, b) { return a + b; }, 0),
            skipped: results.filter(function (count) { return !count; }).length };
        },
        toast: toast,
        isDraftOpen: function (id) {
          return Array.from(draftIds.values()).includes(id);
        },
        restoreDraft: async function (dr) {
          var name = dr.name || _T('草稿.md');
          var key = dr.id === 'legacy' ? null : dr.id;
          var disk = dr.path ? await Bridge.readFile(dr.path).catch(function () { return null; }) : null;
          var existing = Tabs.findByPath(tabsState, dr.path);
          var occupied = existing && (existing.dirty || saveQueues.has(existing.id));
          var matchesDisk = disk && dr.baseRevision && disk.revision === dr.baseRevision;
          if (disk && disk.content === dr.content && !occupied) {
            if (existing) {
              switchTab(existing.id);
              if (Editor.getValue() !== disk.content) {
                trackDisk(existing.path, disk);
                setBase(existing.path, disk.content);
                Editor.load(disk.content, existing.path, existing.name);
              }
            }
            else if (!loadInto(disk.content, disk.path, disk.name, disk)) return false;
            await Workbench.clearDraft(dr.id);
            return true;
          }
          var copy = !!dr.path && (!matchesDisk || occupied);
          if (!copy && existing) {
            switchTab(existing.id);
            trackDisk(existing.path, disk);
            setBase(existing.path, dr.content);
            Editor.load(dr.content, existing.path, existing.name);
            if (key) draftIds.set(existing.id, key);
            Editor.markDirty();
          } else if (!openTab(dr.content, copy ? null : dr.path, name,
            { dirty: true, draftId: key, disk: disk })) {
            return false;
          }
          var result = await flushDraft();
          if (dr.id === 'legacy' && result !== false) await Workbench.clearDraft(dr.id);
          toast(copy ? _T('已将草稿恢复为未保存的副本，原文件未改动') : _T('已恢复未保存的草稿'));
          return true;
        }
      });
    }

    // 偏好/主题初始化单独兜底：这里出问题不该把整个 UI（含命令表）拖死
    try {
      initPrefs();
      applyPrefs();
      setThemeId(curTheme());
      scanThemes();
      if (pref.followSystem) refreshSystemAppearance();
    } catch (err) {
      console.warn('prefs init failed', err);
    }

    // 图片管理：右键菜单、⌘⌃I 插入、路径改写
    if (window.ImgMan) {
      ImgMan.init({
        Bridge: window.Bridge,
        getText: function () { return Editor.getText(); },
        documentTarget: function () { return { id: tabsState.active, path: Editor.getPath() || '' }; },
        isReadOnly: function () { return Editor.isReadOnly(); },
        getRaw: function (i) { return Editor.getRaw(i); },
        blockCount: function () { return Editor.blockCount(); },
        mapRaw: mapImageBlocks,
        insertBlocks: insertAttachmentBlocks,
        upload: uploadImages,
        toast: toast,
        prompt: function (t, v) { return Workbench.prompt(t, v); },
        copyText: function (t) {
          if (window.Bridge && window.Bridge.available) window.Bridge.copy(t);
          else try { navigator.clipboard.writeText(t); } catch (err) {}
          toast(_T('已复制'));
        },
        confirm: function (m, i) {
          if (window.Bridge && window.Bridge.available) return window.Bridge.confirm(m, i);
          return Promise.resolve(window.confirm(m));
        }
      });
    }

    if ($('tree')) $('tree').addEventListener('keydown', treeKey);
    initSidebarResize();

    var oq = $('outline-q');
    if (oq) {
      oq.addEventListener('input', function () {
        outlineFilter = oq.value;
        renderOutline(true);
      });
    }

    // 上次退出时是不是分栏模式
    var restoreView = function () {
      var wantSplit = false;
      try { wantSplit = localStorage.getItem('scripleaf.split') === '1'; } catch (err) {}
      if (wantSplit && window.Split) Split.enter();
      syncSplitBtn();
    };

    /* 第一篇文档也走标签页：即使只有一个标签（标签栏不显示），
     * 后面的 ⌘T / 打开文件才有「从哪儿切走」这回事。 */
    var bootDoc = function (content, path, name, disk) {
      // 启动时是一张空白文档：光标直接闪在里面，可以马上打字（和新建标签页一样）
      var blank = !path && !String(content || '').trim();
      openTab(content, path, name || _T('未命名.md'), blank ? { disk: disk, start: 0 } : { disk: disk });
      restoreView();
    };

    if (window.Bridge && window.Bridge.available) {
      // 原生侧的语言偏好以前端为准（偏好面板里改的是 localStorage）
      if (window.ScripleafI18n && window.Bridge.setLanguage) {
        window.Bridge.setLanguage(ScripleafI18n.pref()).catch(function () {});
      }
      document.body.classList.add('native-app');   // 桌面版：顶栏标题可点（弹原生的名称 / 位置弹窗）
      // 顶栏按钮的位置变了（窗口缩放、侧边栏开合、字数变长、换语言…）就重新报给原生拖动条
      scheduleDragHoles();
      window.addEventListener('resize', scheduleDragHoles);
      if (window.ResizeObserver) {
        var ro = new ResizeObserver(scheduleDragHoles);
        Array.prototype.forEach.call(document.querySelectorAll('#statusbar, #statusbar > div'), function (el) { ro.observe(el); });
      }
      if (window.MutationObserver) {
        new MutationObserver(scheduleDragHoles).observe($('statusbar'), { subtree: true, childList: true, characterData: true });
      }
      window.Bridge.ready().then(function (info) {
        var extra = (info && Array.isArray(info.extraOpens) && info.extraOpens.length) ? info.extraOpens : null;
        // 命令行/双击打开的文件或文件夹优先（用户的明确意图压过上次会话）
        if (info && info.file) {
          bootDoc(info.content, info.file, baseName(info.file), info);
          armSession();
          return extra ? openExternalList(extra) : undefined;
        }
        if (extra) {
          bootDoc('', null, _T('未命名.md'));
          armSession();
          return openExternalList(extra);
        }
        var startup = pref.startup || 'restore';
        return (startup === 'restore' ? restoreSession() : Promise.resolve(false)).then(function (ok) {
          if (ok) { restoreView(); armSession(); return; }
          bootDoc('', null, _T('未命名.md'));   // 没有可恢复的会话（或选了「新建空白文档」）就是一张空白文档
          armSession();
        });
      }).catch(function () { bootDoc('', null, _T('未命名.md')); armSession(); });
    } else {
      bootDoc('', null, _T('未命名.md'));
      armSession();
    }

  /* ------------------------------------------------ 导入（docx / html → md） */
  function safeStem(name) {
    return String(name || 'import').replace(/\.[^.]+$/, '')
      .replace(/[\/\\:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'import';
  }

  function doImport() {
    // 导入现在是「再开一个标签」，不再需要为丢弃当前修改发问
    return window.Bridge.importFile().then(function (r) {
      if (!r) return;
      var stem = safeStem(r.name);
      toast(_T('正在转换 ') + (r.name || '') + '…');
      return window.Importer.convert(r.ext, r.base64, {
        stem: stem,
        assetDir: 'assets/' + stem + '-media/'
      }).then(function (res) {
        var md = res.markdown || '';
        if (!md.trim()) { toast(_T('这个文件里没有可转换的正文')); return; }
        var title = String(res.title || '').replace(/\s+/g, ' ').trim();

        if (res.assets && res.assets.length) {
          // 有内嵌图片：图片总得落到某个目录，所以先问存哪儿
          return window.Bridge.saveImport(stem + '.md', md, res.assets).then(function (rr) {
            if (!rr || !rr.path) { toast(_T('已取消')); return; }
            loadInto(md, rr.path, baseName(rr.path), rr);
            toast(_T('已导入，') + res.assets.length + _T(' 张图片存到 assets/'));
          });
        }

        // 纯文本：直接开成未命名文档，⌘S 再决定放哪儿
        if (openTab(md, null, (title || stem) + '.md', { dirty: true })) {
          flushDraft();
          toast(_T('已转换为未命名文档（⌘S 保存）'));
        }
      });
    }).catch(function (e) {
      console.error(e);
      toast(_T('导入失败：') + (e && e.message ? e.message : e));
    });
  }

  window.ScripleafCmd = {
      // 菜单 / 快捷键统一入口（commands.js）
      run: function (id) { return window.Commands ? Commands.run(id) : false; },
      defaultCodeLang: function () { return /^[A-Za-z0-9_+#.-]{1,24}$/.test(pref.codeLang || '') ? pref.codeLang : ''; },
      // 切回应用时由原生侧调用：当前文件被别的程序改过就重新载入 / 询问
      checkDisk: function () { return checkDisk(); },
      // 偏好里录制快捷键时，原生侧截下的组合键（目前只有 ⌘F）转交到这里
      recordCombo: function (combo) { if (keyRec) recordCombo(String(combo || '')); },
      // 原生标题栏弹窗改了名称 / 位置：文件已在磁盘上移好，前端只换路径（必要时修图片路径）
      nativeRetarget: function (id, oldPath, p) {
        var moved = retargetTab(id, oldPath, p);
        if (!moved) return;
        if (dirName(oldPath) !== dirName(p)) {
          toast(_T('已移动到 ') + folderLabel(dirName(p)) + (moved.rewritten ? _T('，图片仍引用原位置') : ''),
            moved.active && moved.rewritten ? { label: _T('复制图片到新位置'), fn: function () {
              if (tabsState.active === id && Editor.getPath() === p) ImgMan.moveAll();
            } } : null);
        } else {
          toast(_T('已重命名为 ') + baseName(p));
        }
        if (folderRoot && window.Workbench && Workbench.syncRefsAfterMove) {
          Workbench.syncRefsAfterMove(oldPath, p);
        }
      },
      // 点顶栏中间的文件名（或 文件 → 重命名…）：在标题正下方弹原生的 名称 / 标签 / 位置 弹窗
      titlePopover: function () {
        if (!window.Bridge || !window.Bridge.available || !window.Bridge.showTitlePopover) return;
        var r = $('sb-title').getBoundingClientRect();
        window.Bridge.showTitlePopover([Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)])
          .catch(function () {});
      },
      // 未保存的文档在弹窗里只改了名称：作为默认文件名
      setUntitledName: function (name, id) {
        var tab = Tabs.find(tabsState, id);
        if (!tab || tab.path) return;
        if (id !== tabsState.active) {
          var doc = tab.doc && Object.assign({}, tab.doc, { name: name });
          tabsState = Tabs.patch(tabsState, id, { name: name, doc: doc });
          if (doc && doc.dirty) storeDraft(id, doc);
          renderTabs();
          return;
        }
        Editor.getState().name = name;
        refresh(Editor.getState());
        flushDraft();
      },
      // 未保存的文档在原生弹窗里选了位置并已写盘
      saveSnapshot: function () { return saveSnapshot(); },
      prepareSaveContent: async function (content, from, to, tempDir, token) {
        var copied = Object.create(null);
        var plan = ImgMan.saveImageContext(content, from, to, tempDir, copied);
        for (var abs of plan.pending) {
          var file = await Bridge.imgImport(abs, to, plan.dest, token);
          copied[abs] = file.path;
        }
        var prepared = plan.pending.length
          ? ImgMan.saveImageContext(content, from, to, tempDir, copied).content : plan.content;
        return { content: prepared, copied: copied, tempDir: tempDir };
      },
      systemAppearanceChanged: function () { return refreshSystemAppearance(); },
      recoverDrafts: function () { return Workbench.offerDrafts(true); },
      flushRecovery: flushRecovery,
      nativeSaved: function (p, snapshot, disk) {
        trackDisk(p, disk).then(function () {
          if (Bridge.rememberSavedText) Bridge.rememberSavedText(p, disk.content);
          finishSave(snapshot, p, disk);
          toast(_T('已保存到 ') + p);
        });
      },
      showPanel: function (name) {
        if ($('sidebar').classList.contains('collapsed')) toggleSidebar();
        switchPanel(name);
      },
      zoom: function (delta) { setZoom(delta ? (pref.zoom || 100) + delta : 100); },
      pastePlain: pastePlainText,
      selectAll: function () {
        var ae = document.activeElement;
        if (window.Commands && Commands.inForeignField && Commands.inForeignField({ target: ae })) {
          if (ae && ae.select) ae.select();
          else try { document.execCommand('selectAll'); } catch (e) {}
          return true;
        }
        return !!(Editor.selectAll && Editor.selectAll());
      },
      editUndo: function (redo) {
        if (Editor.isReadOnly && Editor.isReadOnly()) return;
        if (!Editor.isSourceMode() && !Editor.isSplitMode() && Editor.clipboardTarget()) {
          if (redo) Editor.redo(); else Editor.undo();
        } else {
          document.execCommand(redo ? 'redo' : 'undo');
        }
      },
      findStep: function (d) { if (fb.open && fb.matches.length) fbStep(d); else openFind(false); },
      print: printDoc,
      newWindow: function () {
        if (window.Bridge && window.Bridge.newWindow) window.Bridge.newWindow(Editor.getPath());
        else toast(_T('需要桌面版应用'));
      },
      setTheme: function (id) {
        pickTheme(id);
        ['theme-select', 'prefs-theme'].forEach(function (sid) { var el = $(sid); if (el) el.value = id; });
      },
      newDoc: doNew,
      newTab: newTab,
      setLivePreview: function (on) {
        pref.live = !!on; savePrefs(); applyPrefs();
        return Editor.isLivePreview();
      },
      closeTab: function () { return closeTab(tabsState.active); },
      closeTabById: function (id) { return closeTab(id); },
      closeOtherTabs: function (id) { return closeManyTabs('others', id || tabsState.active); },
      closeRightTabs: function (id) { return closeManyTabs('right', id || tabsState.active); },
      moveTab: moveTab,
      // 系统「要保留这个新文稿吗？」弹窗里点了「删除」：丢掉这张未命名标签页和它的草稿，不再追问
      discardUntitled: function (id) {
        var t = window.Tabs && Tabs.find(tabsState, id);
        if (!t || t.path) return Promise.resolve(false);
        return closeTab(id, true);
      },
      switchTab: switchTab,
      nextTab: function () { return cycleTab(1); },
      prevTab: function () { return cycleTab(-1); },
      tabInfo: function () {
        return window.Tabs ? {
          list: tabsState.list.map(function (t) {
            return { id: t.id, name: t.name, path: t.path, dirty: !!t.dirty };
          }),
          active: tabsState.active
        } : null;
      },
      open: doOpenFile,
      openPath: openPath,
      openFolder: doOpenFolder,
      importFile: doImport,
      reopenClosed: reopenClosed,
      saveSession: saveSessionNow,
      restoreSession: restoreSession,
      clearSession: clearSession,
      sessionRaw: function () {
        try { return localStorage.getItem(SESSION_KEY); } catch (e) { return null; }
      },
      undoFileOp: function () {
        if (window.Workbench && Workbench.canUndoFileOp()) Workbench.undoFileOp();
        else toast(_T('没有可撤销的文件操作'));
      },
      insertImage: function () { if (window.ImgMan) ImgMan.insertImages(); },
      moveImages: function () { if (window.ImgMan) ImgMan.moveAll(); },
      downloadImages: function () { if (window.ImgMan) ImgMan.downloadAll(); },
      openWiki: openWiki,
      openRelLink: openRelLink,
      listNotes: noteRecords,
      noteHeadings: noteHeadings,
      renderBacklinks: function () { return renderBacklinks(true); },
      save: doSave,
      saveAs: doSaveAs,
      exportHTML: exportHTML,
      exportHTMLPlain: function () { exportHTML({ styles: false }); },
      htmlOptions: openHtmlOpts,
      exportPDF: exportPDF,
      pdfOptions: openPdfOpts,
      exportImage: exportImage,
      exportDocx: function () { exportDoc('docx'); },
      exportDoc: exportDoc,
      exportEpub: function () { exportDoc('epub'); },
      exportLatex: function () { exportDoc('tex'); },
      exportMenu: openExportMenu,
      toggleSidebar: toggleSidebar,
      find: function () { openFind(false); },
      findReplace: function () { openFind(true); },
      preferences: function () { openPrefs(); },
      toggleSplit: function () { toggleSplit(); },
      toggleSource: function () {
        if (Editor.isSplitMode()) Split.exit();
        Editor.toggleSource();
        syncSplitBtn();
      },
      toggleFocus: function () { setViewMode('focus', !Editor.isFocus(), true); },
      toggleTypewriter: function () { setViewMode('typewriter', !Editor.isTypewriter(), true); },
      toggleReadOnly: toggleReadOnly,
      setReadOnly: function (on) { return setReadOnlyMode(on, false); },
      isReadOnly: function () { return !!(Editor.isReadOnly && Editor.isReadOnly()); },
      toggleStrict: function () {
        pref.strict = !pref.strict;
        savePrefs();
        applyPrefs();
        syncNativeView();
        toast(pref.strict ? _T('已开启严格模式') : _T('已关闭严格模式'));
      },
      handleExternalOpen: openExternal,
      handleExternalOpens: openExternalList
    };

    function openExternal(path) {
      if (!path) return Promise.resolve();
      var p = String(path).replace(/\/+$/, '') || '/';
      var openFile = function () {
        return window.Bridge.readFile(path).then(function (r) {
          loadInto(r.content, r.path, r.name, r);
        }).catch(function (e) { toast(_T('打开失败：') + e.message); });
      };
      if (!window.Bridge || !window.Bridge.fsStat) return openFile();
      return window.Bridge.fsStat(p).then(function (s) {
        if (s && s.isDir) return openFolderPath(p);
        return openFile();
      }).catch(openFile);
    }

    function openExternalList(paths) {
      if (!Array.isArray(paths) || !paths.length) return Promise.resolve();
      return paths.reduce(function (p, item) {
        return p.then(function () { return openExternal(item); });
      }, Promise.resolve());
    }

    window.ScripleafUI = {
      openFile: doOpenFile,
      openFolder: doOpenFolder,
      importFile: doImport,
      reopenClosed: reopenClosed,
      undoFileOp: function () {
        if (window.Workbench && Workbench.canUndoFileOp()) Workbench.undoFileOp();
        else toast(_T('没有可撤销的文件操作'));
      },
      save: doSave,
      saveAs: doSaveAs,
      newDoc: doNew,
      exportHTML: exportHTML,
      exportHTMLPlain: function () { exportHTML({ styles: false }); },
      htmlOptions: openHtmlOpts,
      exportPDF: exportPDF,
      pdfOptions: openPdfOpts,
      exportImage: exportImage,
      exportDocx: function () { exportDoc('docx'); },
      exportDoc: exportDoc,
      exportEpub: function () { exportDoc('epub'); },
      exportLatex: function () { exportDoc('tex'); },
      exportMenu: openExportMenu,
      runCustomExport: function (cid) {
        var list = window.Xcmd ? Xcmd.norm(pref.exportCmds) : [];
        runCustomExport(cid || (list[0] && list[0].id));
      },
      toggleSidebar: toggleSidebar,
      toggleSplit: function () { toggleSplit(); },
      toast: toast
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
