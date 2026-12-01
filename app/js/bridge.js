/* bridge.js — 与 Swift 原生壳通信（无原生环境时优雅降级） */
var Bridge = (function () {
  'use strict';
  var seq = 0, pending = {};

  function hasNative() {
    return !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.bridge);
  }

  function call(method, params) {
    if (!hasNative()) return Promise.reject(new Error('no-native'));
    return new Promise(function (res, rej) {
      var id = 'r' + (++seq);
      pending[id] = { res: res, rej: rej };
      try {
        window.webkit.messageHandlers.bridge.postMessage({ id: id, method: method, params: params || {} });
      } catch (err) {
        delete pending[id];
        rej(err);
      }
    });
  }

  // 原生侧回调入口
  window.__bridgeResolve = function (id, ok, payload) {
    var p = pending[id];
    if (!p) return;
    delete pending[id];
    if (ok) p.res(payload);
    else p.rej(new Error(String(payload || 'native error')));
  };

  return {
    available: hasNative(),
    previewBase: hasNative() ? 'scripleaf-media://local' : '',
    openFile: function () { return call('openFile'); },
    openFolder: function () { return call('openFolder'); },
    openFolderAt: function (path) { return call('openFolderAt', { path: path }); },
    readFile: function (path) { return call('readFile', { path: path }); },
    readClipboard: function (plain) { return call('readClipboard', { plain: !!plain }); },
    save: function (path, content, requireExisting, expectedRevision) {
      var args = { path: path, content: content, requireExisting: !!requireExisting };
      if (typeof expectedRevision === 'string') args.expectedRevision = expectedRevision;
      return call('save', args);
    },
    saveAs: function (name, content, sourcePath, otherPaths, expectedRevision) {
      return call('saveAs', { name: name, content: content, sourcePath: sourcePath || '', otherPaths: otherPaths || [], expectedRevision: expectedRevision || '' });
    },
    copyDroppedText: function (docPath, name, content) {
      return call('copyDroppedText', { docPath: docPath, name: name, content: content });
    },
    // dest：落盘目录（绝对，或相对文档目录）。空 = 文档同级的 assets/；
    // 文档未保存时落到临时目录，返回绝对路径
    saveImage: function (dataUrl, docPath, dest) {
      return call('saveImage', { data: dataUrl, docPath: docPath || '', dest: dest || '' });
    },
    // opts: { paper: 'a4'|'letter'|'a3'|'a5', margin: Number, headerFooter: Bool, h1page: Bool }
    exportPDF: function (opts) { return call('exportPDF', opts || {}); },
    // styles=false 导出「HTML without styles」：只要语义结构，样式由使用者自己的 CSS 决定
    // themeCss：自定义主题的 CSS 原文，原生侧排在 app.css 之后再内联
    exportHTML: function (name, html, styles, themeCss) {
      return call('exportHTML', {
        name: name, html: html, styles: styles !== false,
        themeCss: themeCss || ''
      });
    },
    // o: { width: 导出宽度（0 = 当前窗口宽）, quality: JPEG 画质 0–1 }
    exportImage: function (format, o) {
      o = o || {};
      return call('exportImage', { format: format || 'png', width: +o.width || 0, quality: +o.quality || 0.92 });
    },
    readBinary: function (path) { return call('readBinary', { path: path }); },
    importFile: function () { return call('importFile'); },
    inflateArchiveEntry: function (base64, size) { return call('inflateArchiveEntry', { base64: base64, size: size }); },
    saveImport: function (name, content, assets) {
      return call('saveImport', { name: name, content: content, assets: assets || [] });
    },
    exportFile: function (name, ext, base64) { return call('exportFile', { name: name, ext: ext, base64: base64 }); },
    openUrl: function (url, documentLink) { return call('openUrl', { url: url, documentLink: !!documentLink }); },
    setTitle: function (title) { return call('setTitle', { title: title }); },
    status: function (dirty, path) { return call('status', { dirty: !!dirty, path: path || '' }); },
    setFile: function (path) { return call('setFile', { path: path }); },
    // 专注 / 打字机模式的当前状态，原生菜单据此显示勾
    // focus / typewriter 之外的状态（源码、分栏、侧栏、严格模式、当前主题、深浅、自定义主题列表）放在 extra 里，
    // 原生侧据此给菜单打勾、重建「主题」菜单、切窗口外观
    viewState: function (focus, typewriter, extra) {
      var p = { focus: !!focus, typewriter: !!typewriter };
      if (extra) for (var k in extra) p[k] = extra[k];
      return call('viewState', p);
    },
    // 当前标签的文稿状态（标题栏系统弹窗用）：路径（未保存为空）、显示名、是否已编辑
    // 在顶栏标题下方弹原生的 名称 / 标签 / 位置 弹窗；rect = [x, y, w, h]（网页坐标）
    showTitlePopover: function (rect) { return call('showTitlePopover', { rect: rect }); },
    docState: function (path, name, dirty, tabId, fileName) {
      return call('docState', {
        path: path || '', name: name || '', dirty: !!dirty, tabId: tabId || '',
        fileName: fileName || ''
      });
    },
    reveal: function (path) { return call('reveal', { path: path }); },
    confirm: function (message, info, ok, cancel) { return call('confirm', { message: message, info: info, ok: ok, cancel: cancel }); },
    writeDraft: function (draft) { return call('draftWrite', draft); },
    removeDraft: function (id) { return call('draftRemove', { id: id }); },
    listDrafts: function () { return call('draftList'); },
    copy: function (text) { return call('copy', { text: text }); },
    listThemes: function () { return call('listThemes'); },
    readTheme: function (id) { return call('readTheme', { id: id }); },
    systemDark: function () { return call('systemDark'); },
    openThemeFolder: function () { return call('openThemeFolder'); },
    readText: function (path) { return call('readText', { path: path }); },
    fsList: function (path) { return call('fsList', { path: path }); },
    fsNew: function (dir, name, isFolder) {
      return call('fsOp', { op: isFolder ? 'newFolder' : 'newFile', dir: dir, name: name });
    },
    fsRename: function (path, name) { return call('fsOp', { op: 'rename', path: path, name: name }); },
    fsDuplicate: function (path) { return call('fsOp', { op: 'duplicate', path: path }); },
    fsTrash: function (path) { return call('fsOp', { op: 'trash', path: path }); },
    // 撤销「移到废纸篓」：把 trash 路径下的文件搬回原路径
    fsRestore: function (trashPath, path) {
      return call('fsOp', { op: 'restore', trash: trashPath, path: path });
    },
    fsStat: function (path) { return call('fsOp', { op: 'stat', path: path }); },
    fsCopyTo: function (path, dir) { return call('fsOp', { op: 'copyTo', path: path, dir: dir }); },
    fsMoveTo: function (path, dir) { return call('fsOp', { op: 'moveTo', path: path, dir: dir }); },
    // 选图：返回 [{path,name}]，取消返回 null
    pickImages: function () { return call('pickImages'); },
    // 选目录：返回绝对路径，取消返回 null
    chooseFolder: function (purpose) { return call('chooseFolder', { purpose: purpose || '' }); },
    // 把外部图片复制进文档资产目录，返回绝对路径
    imgUpload: function (cmd, paths, test) {
      return call('imgUpload', { cmd: cmd, paths: paths || [], test: !!test });
    },
    imgImport: function (src, docPath, dest, saveToken) {
      return call('imgImport', { src: src, docPath: docPath || '', dest: dest || '', saveToken: saveToken || '' });
    },
    // 下载 http(s) 图片到 dest（为空则文档同级 assets/），返回 {path,name,size}
    imgFetch: function (url, docPath, dest, name) {
      return call('imgFetch', { url: url, docPath: docPath || '', dest: dest || '', name: name || '' });
    },
    // 自定义导出命令（pandoc 等）：原生写临时 .md → 弹保存面板 → 执行预设或 shell 命令
    // params: { cmd, ext, name, dir, content }；返回 {path, log} 或 null（取消）
    runExport: function (o) {
      return call('runExport', {
        cmd: o.cmd, ext: o.ext || 'out', name: o.name || '',
        dir: o.dir || '', content: o.content || ''
      });
    },
    newWindow: function (path) { return call('newWindow', { path: path || '' }); },
    print: function () { return call('print'); },
    quit: function () { return call('quit'); },
    // 界面语言：'system' | 'zh' | 'en'，原生侧存 UserDefaults，下次启动用来建菜单
    setLanguage: function (lang) { return call('setLanguage', { lang: lang }); },
    // 自定义快捷键：覆盖表 { 命令 id: 组合键 | '' } 交给原生侧改菜单键位并记进 UserDefaults
    setKeymap: function (map) { return call('setKeymap', { map: map || {} }); },
    // 偏好里正在录制快捷键：原生侧别抢 ⌘F（改为转交给前端）
    setKeyRecording: function (on) { return call('setKeyRecording', { on: !!on }); },
    // 顶栏里可点的矩形（网页坐标，左上角为原点）：原生拖动条在这些位置放行点击
    setDragHoles: function (rects) { return call('setDragHoles', { rects: rects || [] }); },
    // 退出并重新打开应用（未保存修改照常询问）
    relaunch: function () { return call('relaunch'); },
    // 系统词典：批量判定拼错的词（resolve 成下标数组），以及取建议词
    // lang：系统词典的语言代码（如 en_GB）；空 = 跟随系统
    spellCheck: function (words, ignore, lang) {
      return call('spellCheck', { words: words || [], ignore: ignore || [], lang: lang || '' })
        .then(function (r) { return (r && r.bad) || []; });
    },
    spellGuesses: function (word, lang) {
      return call('spellGuesses', { word: word || '', lang: lang || '' })
        .then(function (r) { return (r && r.guesses) || []; });
    },
    spellLanguages: function () {
      return call('spellLanguages').then(function (r) { return (r && r.languages) || []; });
    },
    // 交给原生侧的偏好：keepEncoding（保存时保留原文件编码）、exportDir（'last' | 'doc'）
    setNativePrefs: function (o) { return call('setNativePrefs', o || {}); },
    ready: function () { return call('ready'); }
  };
})();

/* 换行符（偏好设置 → 文件）：编辑器内部一律 \n。读入时折成 \n 并记下文件原来的换行符，
 * 写回时按偏好还原。所有带正文的读写都过这里，编辑器和解析器不用关心 \r。 */
(function (B) {
  if (!B || typeof TLEol === 'undefined') return;
  var known = Object.create(null), mode = 'keep', def = 'lf', cur = '';
  function inbound(r) {
    if (r && typeof r.content === 'string') {
      var p = r.path || r.file;
      r.originalEol = TLEol.baseline(r.content);
      if (p) known[p] = r.originalEol;
      r.content = TLEol.toLF(r.content);
    }
    return r;
  }
  ['readFile', 'readText', 'openFile', 'ready'].forEach(function (k) {
    var f = B[k];
    if (typeof f !== 'function') return;
    B[k] = function () { return f.apply(B, arguments).then(inbound); };
  });
  var save = B.save, saveAs = B.saveAs, setFile = B.setFile, saveImport = B.saveImport;
  B.serializeForSave = function (content, sourcePath) {
    return TLEol.forSave(content, mode, known[sourcePath], def);
  };
  B.rememberSavedText = function (path, raw) {
    if (typeof raw === 'string') known[path] = TLEol.baseline(raw);
  };
  B.retargetEol = function (from, to) {
    if (typeof known[from] === 'string') known[to] = known[from];
    delete known[from];
  };
  B.save = function (path, content, requireExisting, expectedRevision, disk) {
    var raw = TLEol.forSave(content, mode, disk ? disk.originalEol : known[path], def);
    return save.call(B, path, raw, requireExisting, expectedRevision).then(function (r) {
      if (r && !r.conflict) B.rememberSavedText(path, typeof r.content === 'string' ? r.content : raw);
      return r;
    });
  };
  B.saveAs = function (name, content, sourcePath, otherPaths, expectedRevision) {
    var basePath = arguments.length >= 3 ? (sourcePath || '') : cur;
    var raw = B.serializeForSave(content, basePath);
    return saveAs.call(B, name, raw, sourcePath, otherPaths, expectedRevision).then(function (r) {
      if (r && r.path) B.rememberSavedText(r.path, typeof r.content === 'string' ? r.content : raw);
      return r;
    });
  };
  B.saveImport = function (name, content, assets) {
    var raw = B.serializeForSave(content, '');
    return saveImport.call(B, name, raw, assets).then(function (r) {
      if (r && r.path) B.rememberSavedText(r.path, raw);
      return r;
    });
  };
  B.setFile = function (path) { cur = path || ''; return setFile.apply(B, arguments); };
  B.setEol = function (m, d) {
    mode = m === 'lf' || m === 'crlf' ? m : 'keep';
    def = d === 'crlf' ? 'crlf' : 'lf';
  };
  B.eolOf = function (path) { return known[path] == null ? '' : TLEol.sniff(known[path]); };
})(typeof Bridge !== 'undefined' ? Bridge : null);
