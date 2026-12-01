// features5.test.js —— 五项新增功能端到端 WKWebView 回归：
//   1. PDF / 打印深色主题自动转浅色白底（含 Mermaid 重绘与恢复）
//   2. 标签页右键菜单（关闭当前/其他/右侧/Finder/复制路径）与拖动重排 + 会话持久化
//   3. 反向链接侧栏面板 + 点击跳转 + [[Doc#Heading]] / [[#Heading]] 补全与跨文档定位
//   4. 只读锁定模式（WYSIWYG / 源码 / 分栏 / 任务框 / 命令 / 查找替换）与图片拖拽缩放手柄（=W + 撤销）
//   5. HTML（含无样式）与 ePub 离线 Mermaid SVG 嵌入及严格 XML 校验
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'app', 'index.html');
const OUT = path.join(ROOT, 'app', '__features5_harness.html');

const ZIP_SRC = fs.readFileSync(path.join(ROOT, 'app', 'js', 'zip.js'), 'utf8');

const MOCK = `
<script>
window.__f5Files = {
  '/ws/target.md': '# 第一节\\n\\n目标正文开始。\\n\\n## 第二节\\n\\n目标锚点落点在这里。\\n',
  '/ws/index.md': '# 索引页\\n\\n引用 [[target#第二节]] 与 [[sub/note|子笔记]]。\\n',
  '/ws/sub/note.md': '---\\ntitle: note\\n---\\n\\n# 子标题\\n\\n## 细节\\n\\n[相对链接](../target.md#第一节)\\n',
  '/ws/a.md': '# A\\n\\n文档 A\\n',
  '/ws/b.md': '# B\\n\\n文档 B\\n',
  '/ws/c.md': '# C\\n\\n文档 C\\n',
  '/ws/pic.md': '![图](data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="%234a9"/></svg> =200)\\n\\n段落正文。\\n',
  '/ws/ro.md': '# 只读测试\\n\\n- [ ] 待办项\\n\\n普通**文本**段落。\\n',
  '/ws/mmd.md': '# 图表\\n\\n\`\`\`mermaid\\ngraph TD\\n  A[起点] --> B[终点]\\n\`\`\`\\n'
};
window.__f5Tree = [
  { name: 'target.md', path: '/ws/target.md', type: 'file', mtime: 10, size: 60 },
  { name: 'index.md', path: '/ws/index.md', type: 'file', mtime: 20, size: 60 },
  { name: 'a.md', path: '/ws/a.md', type: 'file', mtime: 30, size: 20 },
  { name: 'b.md', path: '/ws/b.md', type: 'file', mtime: 40, size: 20 },
  { name: 'c.md', path: '/ws/c.md', type: 'file', mtime: 50, size: 20 },
  { name: 'sub', path: '/ws/sub', type: 'dir', children: [
    { name: 'note.md', path: '/ws/sub/note.md', type: 'file', mtime: 60, size: 60 }
  ]}
];
window.__f5Cap = { pdf: [], print: [], html: [], exp: [], copied: [], viewStates: [], reveals: [], saves: [], docStates: [] };
window.__f5Confirm = true;
window.Bridge = {
  available: true,
  ready: function () { return Promise.resolve({ file: null, content: '' }); },
  openFolder: function () { return Promise.resolve({ root: '/ws', tree: window.__f5Tree }); },
  openFolderAt: function () { return Promise.resolve({ root: '/ws', tree: window.__f5Tree }); },
  fsList: function () { return Promise.resolve({ root: '/ws', tree: window.__f5Tree }); },
  readFile: function (p) {
    if (window.__f5Files[p] != null) return Promise.resolve({ content: window.__f5Files[p], path: p, name: p.split('/').pop(), revision: 'r1' });
    return Promise.reject(new Error('ENOENT: ' + p));
  },
  readText: function (p) {
    if (window.__f5Files[p] != null) return Promise.resolve({ content: window.__f5Files[p], path: p });
    return Promise.reject(new Error('ENOENT: ' + p));
  },
  save: function (p, c, req, rev) {
    window.__f5Cap.saves.push({ path: p, content: c, requireExisting: req, expectedRevision: rev });
    window.__f5Files[p] = c;
    return Promise.resolve({ path: p, revision: 'r2' });
  },
  setFile: function () { return Promise.resolve(); },
  setTitle: function () { return Promise.resolve(); },
  status: function () { return Promise.resolve(); },
  docState: function () { window.__f5Cap.docStates.push(Array.prototype.slice.call(arguments)); return Promise.resolve(); },
  viewState: function (f, t, ex) { window.__f5Cap.viewStates.push({ focus: f, typewriter: t, extra: ex }); return Promise.resolve(); },
  setDragHoles: function () { return Promise.resolve(); },
  allowMedia: function () { return Promise.resolve(); },
  setEol: function () { return Promise.resolve(); },
  setNativePrefs: function () { return Promise.resolve(); },
  setKeymap: function () { return Promise.resolve(); },
  themes: function () { return Promise.resolve([]); },
  listDrafts: function () { return Promise.resolve([]); },
  writeDraft: function () { return Promise.resolve(); },
  removeDraft: function () { return Promise.resolve(); },
  reveal: function (p) { window.__f5Cap.reveals.push(p); return Promise.resolve(); },
  copy: function (t) { window.__f5Cap.copied.push(t); return Promise.resolve(); },
  confirm: function () { return Promise.resolve(window.__f5Confirm); },
  exportPDF: function (o) {
    window.__f5Cap.pdf.push({
      opts: o,
      hasPrintLight: document.documentElement.classList.contains('print-light'),
      hasPdfLight: document.body.classList.contains('pdf-light'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      bodyColor: getComputedStyle(document.body).color,
      hasMmdSvg: !!document.querySelector('#editor .mermaid-fig svg')
    });
    return Promise.resolve({ path: '/tmp/out.pdf' });
  },
  print: function () {
    window.__f5Cap.print.push({
      hasPrintLight: document.documentElement.classList.contains('print-light'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      bodyColor: getComputedStyle(document.body).color
    });
    return Promise.resolve({ ok: true });
  },
  exportHTML: function (name, html, styles) {
    window.__f5Cap.html.push({ name: name, html: html, styles: styles });
    return Promise.resolve({ path: '/tmp/' + name });
  },
  exportFile: function (name, ext, base64) {
    window.__f5Cap.exp.push({ name: name, ext: ext, base64: base64 });
    return Promise.resolve({ path: '/tmp/' + name });
  },
  readClipboard: function (plain) {
    window.__f5Cap.clip = (window.__f5Cap.clip || 0) + 1;
    return Promise.resolve({ text: plain ? 'PASTED_RO' : 'PASTED_RO' });
  }
};
</script>
`;

const TEST = `
<script>
(function () {
  var asserts = [], R = [];
  function $(id) { return document.getElementById(id); }
  function q(s, root) { return (root || document).querySelector(s); }
  function qa(s, root) { return Array.prototype.slice.call((root || document).querySelectorAll(s)); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function ok(name, cond, extra) {
    asserts.push({ name: name, ok: !!cond });
    R.push((asserts.length) + '. ' + (cond ? 'PASS ' : 'FAIL ') + name + (!cond && extra ? ' | ' + extra : ''));
  }
  function unzipStore(b64) {
    var bin = atob(b64);
    var u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    var dv = new DataView(u.buffer), out = {}, pos = 0, dec = new TextDecoder();
    while (pos + 30 <= u.length && dv.getUint32(pos, true) === 0x04034b50) {
      var nlen = dv.getUint16(pos + 26, true);
      var xlen = dv.getUint16(pos + 28, true);
      var csize = dv.getUint32(pos + 18, true);
      var name = dec.decode(u.subarray(pos + 30, pos + 30 + nlen));
      var dataStart = pos + 30 + nlen + xlen;
      out[name] = u.subarray(dataStart, dataStart + csize);
      pos = dataStart + csize;
    }
    return out;
  }
  function report() {
    var n = 0;
    for (var i = 0; i < asserts.length; i++) if (asserts[i].ok) n++;
    window.__report = 'FEAT5 ' + n + '/' + asserts.length + '\\n' + R.join('\\n');
  }
  var watchdog = setTimeout(function () {
    R.push('WATCHDOG timeout');
    report();
  }, 24000);

  async function run() {
    await sleep(300);

    R.push('=== Feature 1: 深色主题白底 PDF / 打印 ===');
    ScripleafCmd.setTheme('night');
    await sleep(100);
    Editor.load(window.__f5Files['/ws/mmd.md'], '/ws/mmd.md', 'mmd.md');
    await Diagram.renderWait($('editor'));
    await sleep(120);
    ok('Night 主题初始背景为深色', getComputedStyle(document.body).backgroundColor === 'rgb(38, 41, 46)',
      getComputedStyle(document.body).backgroundColor);

    ScripleafCmd.pdfOptions();
    await sleep(80);
    var pd = $('pdf-dlg');
    ok('PDF 选项对话框含白底打印复选框且默认勾选', !!(pd && pd.querySelector('#pdf-light') && pd.querySelector('#pdf-light').checked));
    pd.querySelector('#pdf-go').click();
    await sleep(400);

    var pdf1 = window.__f5Cap.pdf[0] || {};
    ok('导出 PDF 时临时切入 print-light / pdf-light', pdf1.hasPrintLight === true && pdf1.hasPdfLight === true);
    ok('导出期间页面背景为纯白', pdf1.bodyBg === 'rgb(255, 255, 255)', pdf1.bodyBg);
    ok('导出期间正文文本为深色', pdf1.bodyColor === 'rgb(36, 41, 47)', pdf1.bodyColor);
    ok('导出期间 Mermaid 图仍在且重绘完', pdf1.hasMmdSvg === true);
    ok('导出结束后恢复深色背景与类清理',
      !document.documentElement.classList.contains('print-light') &&
      !document.body.classList.contains('pdf-light') &&
      getComputedStyle(document.body).backgroundColor === 'rgb(38, 41, 46)',
      getComputedStyle(document.body).backgroundColor);

    ScripleafCmd.print();
    await sleep(400);
    var pr1 = window.__f5Cap.print[0] || {};
    ok('直接打印也自动应用白底打印并恢复',
      pr1.hasPrintLight === true && pr1.bodyBg === 'rgb(255, 255, 255)' &&
      getComputedStyle(document.body).backgroundColor === 'rgb(38, 41, 46)');

    // 取消勾选时保留深色
    ScripleafCmd.pdfOptions();
    await sleep(80);
    pd = $('pdf-dlg');
    pd.querySelector('#pdf-light').checked = false;
    pd.querySelector('#pdf-go').click();
    await sleep(250);
    var pdf2 = window.__f5Cap.pdf[1] || {};
    ok('关闭白底选项后保持深色背景导出', pdf2.hasPrintLight === false && pdf2.bodyBg === 'rgb(38, 41, 46)', pdf2.bodyBg);

    ScripleafCmd.setTheme('github');
    await sleep(100);

    R.push('=== Feature 2: 标签页右键菜单与拖动排序 ===');
    await ScripleafCmd.openPath('/ws/a.md');
    await ScripleafCmd.openPath('/ws/b.md');
    await ScripleafCmd.openPath('/ws/c.md');
    await sleep(80);
    // 先关掉最初那张 mmd 标签，只留 a, b, c
    var initList = ScripleafCmd.tabInfo().list;
    if (initList.length > 3) await ScripleafCmd.closeTabById(initList[0].id);
    await sleep(60);
    var tinfo = ScripleafCmd.tabInfo();
    ok('已打开 a,b,c 三张标签', tinfo.list.length === 3 && tinfo.list.map(function (t) { return t.name; }).join(',') === 'a.md,b.md,c.md',
      JSON.stringify(tinfo.list.map(function (t) { return t.name; })));
    ok('标签元素启用 draggable=true', qa('#tab-list .tab').every(function (el) { return el.getAttribute('draggable') === 'true'; }));

    // 右键菜单
    var bTabEl = q('#tab-list .tab[data-name="b.md"]');
    var rect = bTabEl.getBoundingClientRect();
    bTabEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 8, clientY: rect.top + 8 }));
    await sleep(50);
    var ctx = $('ctxmenu');
    var ctxBtns = qa('.ctx-item', ctx);
    ok('标签右键菜单弹出且含全部项', ctx.classList.contains('show') && ctxBtns.length === 5,
      ctxBtns.map(function (x) { return x.textContent; }).join('|'));
    var copyBtn = ctxBtns.find(function (x) { return x.textContent.indexOf('复制文件路径') >= 0; });
    copyBtn.click();
    await sleep(40);
    ok('点击「复制文件路径」写入路径且菜单关闭', window.__f5Cap.copied.indexOf('/ws/b.md') >= 0 && !ctx.classList.contains('show'));

    // 拖动排序 a -> c 右侧
    var aEl = q('#tab-list .tab[data-name="a.md"]');
    var cEl = q('#tab-list .tab[data-name="c.md"]');
    var cr = cEl.getBoundingClientRect();
    var dt = new DataTransfer();
    aEl.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    cEl.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: cr.right - 2, clientY: cr.top + 8, dataTransfer: dt }));
    cEl.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: cr.right - 2, clientY: cr.top + 8, dataTransfer: dt }));
    aEl.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
    await sleep(60);
    ok('拖动 a.md 到 c.md 右侧后顺序变为 b,c,a',
      ScripleafCmd.tabInfo().list.map(function (t) { return t.name; }).join(',') === 'b.md,c.md,a.md',
      ScripleafCmd.tabInfo().list.map(function (t) { return t.name; }).join(','));
    ScripleafCmd.saveSession();
    ok('重排后的标签顺序写入会话', (ScripleafCmd.sessionRaw() || '').indexOf('"/ws/b.md","/ws/c.md","/ws/a.md"') >= 0,
      ScripleafCmd.sessionRaw());

    // 右键「关闭右侧标签」（在 b.md 右侧关掉 c.md, a.md）
    bTabEl = q('#tab-list .tab[data-name="b.md"]');
    bTabEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
    await sleep(40);
    qa('#ctxmenu .ctx-item').find(function (x) { return x.textContent.indexOf('关闭右侧标签') >= 0; }).click();
    await sleep(80);
    ok('「关闭右侧标签」仅保留 b.md', ScripleafCmd.tabInfo().list.map(function (t) { return t.name; }).join(',') === 'b.md');

    R.push('=== Feature 3: 反向链接与 [[文档#标题]] 补全跳转 ===');
    await ScripleafCmd.openFolder();
    await sleep(60);
    await ScripleafCmd.openPath('/ws/target.md');
    await sleep(80);
    Commands.run('panel-links');
    await sleep(300);
    var blHits = qa('#backlinks .bl-hit');
    ok('反向链接面板列出 2 条来自 index.md 与 sub/note.md 的引用', blHits.length === 2,
      blHits.map(function (el) { return el.textContent; }).join('|'));
    var idxHit = blHits.find(function (el) { return el.getAttribute('data-path') === '/ws/index.md'; });
    ok('target.md 可跳回来源行（点击来自 index.md 的反链）', !!(idxHit && (idxHit.click(), true)));
    await sleep(160);
    ok('点击反链确实打开了 index.md', Editor.getPath() === '/ws/index.md', Editor.getPath());
    Editor.exitEdit();
    await sleep(40);

    // [[Doc#Heading]] 坏链校验与跳转
    ok('[[target#第二节]] 不应标为坏链', !q('#editor .wiki-link[data-wiki="target#第二节"]').classList.contains('wiki-missing'));
    ok('反向链接面板同步展示当前文档出链', qa('#backlinks .ol-hit').length >= 2);
    q('#editor .wiki-link[data-wiki="target#第二节"]').click();
    await sleep(220);
    ok('点击 [[target#第二节]] 跳回 target.md', Editor.getPath() === '/ws/target.md', Editor.getPath());
    var secEl = Doc.findAnchor($('editor'), '第二节');
    ok('跳到目标标题 #第二节 且高亮/定位准确', !!(secEl && Math.abs(secEl.getBoundingClientRect().top) < 700));

    // [[target# 与 [[# 自动补全（在 live 段落真实输入不滞后一拍，避免改动标题本身）
    Editor.enterEdit(3, Editor.getRaw(3).length);
    await sleep(60);
    var ta = Editor.activeTextarea();
    if (ta && ta.__live && document.execCommand) {
      document.execCommand('insertText', false, ' [[target#第');
    } else {
      ta.value = ta.value + ' [[target#第';
      ta = Editor.activeTextarea() || ta;
      ta.setSelectionRange(ta.value.length, ta.value.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await sleep(220);
    ta = Editor.activeTextarea() || ta;
    ok('输入 [[target# 弹出跨文档标题补全', WikiPick.isOpen() && WikiPick.items().some(function (x) { return x.target === 'target#第二节'; }),
      JSON.stringify(WikiPick.items()));
    if (WikiPick.isOpen() && WikiPick.items().length) {
      var pickIdx = WikiPick.items().findIndex(function (x) { return x.target === 'target#第二节'; });
      WikiPick.choose(pickIdx >= 0 ? pickIdx : 0);
      ok('选择标题插入 [[target#第二节]]', ta.value.indexOf('[[target#第二节]]') >= 0, ta.value);
    } else {
      ok('选择标题插入 [[target#第二节]]', false, 'popup not open');
    }
    Editor.exitEdit();

    R.push('=== Feature 4: 只读模式与图片拖拽缩放手柄 ===');
    await ScripleafCmd.openPath('/ws/ro.md');
    await sleep(80);
    Commands.run('readonly');
    await sleep(60);
    ok('进入只读模式并显示状态栏只读徽标', Editor.isReadOnly() && document.body.classList.contains('readonly-mode') && !$('sb-lock').hidden);
    var roBefore = Editor.getText();
    Editor.enterEdit(0, 0);
    ok('只读时无法进入块编辑态', Editor.getState().editing === -1);
    var taskEl = q('#editor input.task');
    taskEl.checked = true;
    taskEl.dispatchEvent(new Event('change', { bubbles: true }));
    ok('只读时无法勾选任务清单', Editor.getText() === roBefore && !taskEl.checked);
    Commands.run('strong');
    ok('只读时编辑命令被拦截', Editor.getText() === roBefore);
    // 跨块选区 Backspace 拦截
    var roBlks = qa('#editor .blk');
    window.getSelection().setBaseAndExtent(roBlks[1], 0, roBlks[2], 1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await sleep(40);
    window.getSelection().removeAllRanges();
    ok('只读时跨块选区 Backspace 无法删改文档', Editor.getText() === roBefore && !Editor.isDirty());

    // 表格编辑与代码语言选择在只读下均禁用
    Editor.load('\\u0060\\u0060\\u0060js\\nconsole.log(1)\\n\\u0060\\u0060\\u0060\\n\\n| A | B |\\n| --- | --- |\\n| 1 | 2 |\\n', '/ws/ro2.md', 'ro2.md');
    await sleep(50);
    var roSel = q('#editor .code-lang-sel');
    var roTd = q('#editor td');
    if (roTd) roTd.click();
    await sleep(30);
    ok('只读时代码块语言下拉禁用且表格单元格不可输入', !!(roSel && roSel.disabled) && !q('#editor input.tbl-cell-input'));

    Editor.toggleSource(true);
    ok('只读下源码区 textarea 为 readOnly', $('source-area').readOnly === true);
    Editor.toggleSource(false);
    var lastVs = window.__f5Cap.viewStates[window.__f5Cap.viewStates.length - 1];
    ok('viewState 向原生报告 readonly=true', !!(lastVs && lastVs.extra && lastVs.extra.readonly === true));

    // 点顶栏锁徽标解除只读
    $('sb-lock').click();
    await sleep(40);
    ok('点击只读徽标可解锁编辑', !Editor.isReadOnly() && $('sb-lock').hidden === true);

    // 改代码块语言后可正常 ⌘Z 撤销
    var langSel = q('#editor .code-lang-sel');
    if (langSel) {
      langSel.value = 'python';
      langSel.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(30);
      Editor.undo();
      await sleep(30);
    }
    ok('更改代码块语言后 ⌘Z 撤销可恢复原语言', Editor.getText().indexOf('\\u0060\\u0060\\u0060js') >= 0, Editor.getText());

    // 图片缩放手柄测试（含 SVG Data URL 与 zoom 视图缩放）
    await ScripleafCmd.openPath('/ws/pic.md');
    await sleep(150);
    var imgEl = q('#editor img');
    imgEl.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await sleep(40);
    var rbox = $('img-resize-box'), grip = q('#img-resize-box .img-resize-grip');
    ok('悬停图片出现可视化缩放框与右下角手柄', !!(rbox && rbox.classList.contains('show') && grip));
    var gr = grip.getBoundingClientRect();
    grip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: gr.left + 4, clientY: gr.top + 4 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: gr.left + 84, clientY: gr.top + 40 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: gr.left + 84, clientY: gr.top + 40 }));
    await sleep(60);
    ok('拖拽手柄直接写回 Markdown =280 宽度', /=280\\)/.test(Editor.getText()), Editor.getText());
    Editor.undo();
    await sleep(60);
    ok('⌘Z 撤销图片缩放恢复原宽度 =200', /=200\\)/.test(Editor.getText()), Editor.getText());

    // 视图放大 150% 下拖 +60px 屏幕像素应精确写回 240（200 + 60/1.5）
    $('editor').style.zoom = '1.5';
    await sleep(60);
    var imgZ = q('#editor img');
    imgZ.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await sleep(40);
    var grZ = q('#img-resize-box .img-resize-grip').getBoundingClientRect();
    q('#img-resize-box .img-resize-grip').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: grZ.left + 4, clientY: grZ.top + 4 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: grZ.left + 64, clientY: grZ.top + 20 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: grZ.left + 64, clientY: grZ.top + 20 }));
    await sleep(60);
    ok('150% 缩放下拖拽手柄按比例写回 =240', /=240\\)/.test(Editor.getText()), Editor.getText());
    var origBtn = q('#img-resize-box .img-preset-btn[data-p="0"]');
    if (origBtn) origBtn.click();
    await sleep(50);
    ok('点击「原图」预设去掉固定宽度 =W', !/=240\\)/.test(Editor.getText()), Editor.getText());
    $('editor').style.zoom = '';

    R.push('=== Feature 5: HTML 与 ePub 离线 Mermaid SVG 嵌入 ===');
    Editor.load(window.__f5Files['/ws/mmd.md'], '/ws/mmd.md', 'mmd.md');
    await Diagram.renderWait($('editor'));
    await sleep(120);

    await ScripleafCmd.exportHTMLPlain();
    await sleep(180);
    var plainHtml = (window.__f5Cap.html[0] || {}).html || '';
    ok('无样式 HTML 含内嵌 Mermaid SVG', plainHtml.indexOf('<svg') > 0 && plainHtml.indexOf('mermaid-fig') > 0);
    ok('无样式 HTML 已剥离工具栏/重复源码块', plainHtml.indexOf('code-bar') < 0 && plainHtml.indexOf('<code class="language-mermaid">') < 0);

    // Night 深色编辑 + 源码态导出 GitHub 浅色 HTML，仍能产非空浅色 Mermaid SVG
    ScripleafCmd.setTheme('night');
    await sleep(60);
    Editor.toggleSource(true);
    await sleep(60);
    await ScripleafCmd.exportHTML({ styles: true, theme: 'github' });
    await sleep(320);
    var ghHtml = (window.__f5Cap.html[window.__f5Cap.html.length - 1] || {}).html || '';
    ok('深色编辑+源码态导出 GitHub HTML 含非空浅色 Mermaid SVG',
      ghHtml.indexOf('<svg') > 0 && !/viewBox="0 0 0 0"/.test(ghHtml) && !/#1f2020|#81B1DB/i.test(ghHtml));
    Editor.toggleSource(false);
    ScripleafCmd.setTheme('github');
    await sleep(60);

    // 普通代码块导出无样式 HTML 也不残留 .code-bar 工具栏
    Editor.load('# 代码\\n\\n\\u0060\\u0060\\u0060js\\nconst a = 1;\\n\\u0060\\u0060\\u0060\\n\\n[**跳转**](target.md#%E7%AC%AC%E4%BA%8C%E8%8A%82)\\n\\n[缺失](missing_ro.md)\\n', '/ws/code_exp.md', 'code_exp.md');
    await sleep(50);
    await ScripleafCmd.exportHTMLPlain();
    await sleep(160);
    var codePlain = (window.__f5Cap.html[window.__f5Cap.html.length - 1] || {}).html || '';
    ok('普通代码块导出 HTML 已剥离 .code-bar 与复制按钮', codePlain.indexOf('code-bar') < 0 && codePlain.indexOf('code-lang-sel') < 0);

    // 只读下点击缺失相对链接不弹窗新建文件；点击带格式嵌套链接可跳目标文件+编码锚点
    Commands.run('readonly');
    await sleep(40);
    var missingBtn = q('#editor a[href="missing_ro.md"]');
    var createdBefore = !!window.__f5Files['/ws/missing_ro.md'];
    if (missingBtn) missingBtn.click();
    await sleep(60);
    ok('只读时点击缺失相对链接不创建文件', !createdBefore && !window.__f5Files['/ws/missing_ro.md']);

    var nestedStrong = q('#editor a[href^="target.md"] strong');
    if (nestedStrong) nestedStrong.click();
    await sleep(200);
    ok('点击带行内加粗嵌套的相对链接并解码 #锚点 正确跳转',
      Editor.getPath() === '/ws/target.md' && !!Doc.findAnchor($('editor'), '%E7%AC%AC%E4%BA%8C%E8%8A%82'),
      Editor.getPath());
    if (Editor.isReadOnly()) Commands.run('readonly');
    await sleep(40);
    Editor.load(window.__f5Files['/ws/mmd.md'], '/ws/mmd.md', 'mmd.md');
    await Diagram.renderWait($('editor'));
    await sleep(80);

    await ScripleafCmd.exportEpub();
    await sleep(350);
    var epCap = window.__f5Cap.exp[0] || {};
    ok('导出 ePub 产物生成', epCap.ext === 'epub' && !!epCap.base64);
    var epFiles = unzipStore(epCap.base64);
    var dec = new TextDecoder();
    var mmdSvgBytes = epFiles['OEBPS/images/mmd1.svg'];
    var chXhtml = epFiles['OEBPS/chapter.xhtml'] ? dec.decode(epFiles['OEBPS/chapter.xhtml']) : '';
    var opfXml = epFiles['OEBPS/content.opf'] ? dec.decode(epFiles['OEBPS/content.opf']) : '';
    var svgXml = mmdSvgBytes ? dec.decode(mmdSvgBytes) : '';
    ok('ePub 包内含 OEBPS/images/mmd1.svg 资产', !!(mmdSvgBytes && svgXml.indexOf('<svg') >= 0));
    ok('content.opf 声明 image/svg+xml 资产', opfXml.indexOf('href="images/mmd1.svg" media-type="image/svg+xml"') >= 0);
    ok('chapter.xhtml 通过 img 引用离线 SVG 且不含生 mermaid 源码',
      chXhtml.indexOf('src="images/mmd1.svg"') >= 0 && chXhtml.indexOf('language-mermaid') < 0);
    var dp = new DOMParser();
    var xhtmlDoc = dp.parseFromString(chXhtml, 'application/xhtml+xml');
    var svgDoc = dp.parseFromString(svgXml, 'image/svg+xml');
    ok('chapter.xhtml 与 mmd1.svg 均通过严格 XML 解析',
      !xhtmlDoc.querySelector('parsererror') && !svgDoc.querySelector('parsererror'),
      (xhtmlDoc.querySelector('parsererror') || svgDoc.querySelector('parsererror') || {}).textContent);

    // 回归：只读模式拦截 ⌘⇧V 纯文本粘贴 + SVG/实体导出边界
    Editor.load('# 原文\\n\\n保持不变\\n', '/ws/ro_paste.md', 'ro_paste.md');
    await sleep(40);
    var beforePaste = Editor.getValue();
    Commands.run('readonly');
    await sleep(30);
    ok('只读模式 clipboardTarget() 返回 null', Editor.clipboardTarget() === null);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await sleep(60);
    await ScripleafCmd.pastePlain();
    await sleep(40);
    ok('只读渲染态按 ⌘⇧V / pastePlain 不会改写文档', Editor.getValue() === beforePaste, Editor.getValue());
    Editor.toggleSource(true);
    await sleep(40);
    ok('只读源码态 clipboardTarget() 返回 null', Editor.clipboardTarget() === null);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await sleep(60);
    ok('只读源码态按 ⌘⇧V 不会改写文档', Editor.getValue() === beforePaste, Editor.getValue());
    Editor.toggleSource(false);
    Commands.run('readonly');
    await sleep(40);

    var svgRaw = '<svg width="40" height="20"></svg>';
    var svgBytes = new TextEncoder().encode(svgRaw);
    var dx = await Docx.build('![svg](<data:image/svg+xml;utf8,' + svgRaw + '> =80)', {
      resolveImage: function () { return { bytes: svgBytes, mime: 'image/svg+xml' }; }
    });
    var dxFiles = {};
    Zip.read(dx.bytes).forEach(function (e) { dxFiles[e.name] = e; });
    ok('Docx 内嵌 SVG 使用 .svg 扩展名而非 .svg+xml',
      !!dxFiles['word/media/image1.svg'] && !dxFiles['word/media/image1.svg+xml']);
    ok('Docx [Content_Types].xml 声明 svg 类型且按 SVG 尺寸换算 EMU',
      dxFiles['[Content_Types].xml'] && dxFiles['[Content_Types].xml'].text.indexOf('Extension="svg"') >= 0 &&
      dxFiles['word/document.xml'].text.indexOf('cx="' + (80 * 9525) + '" cy="' + (40 * 9525) + '"') >= 0);

    var epSeen = [];
    var epEdge = await Export.build('epub', '![q](a&b.png)\\n\\n![miss](gone.png)\\n\\n\\u0060\\u0060\\u0060mermaid\\ngraph TD\\nA-->B\\n\\u0060\\u0060\\u0060', {
      title: 'T',
      resolveImage: function (s) {
        epSeen.push(s);
        if (s === 'a&b.png') return { bytes: svgBytes, mime: 'image/svg+xml' };
        return null;
      },
      mermaidSvgs: { 'graph TD\\nA-->B': '<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>' }
    });
    var epEdgeFiles = {};
    Zip.read(epEdge.bytes).forEach(function (e) { epEdgeFiles[e.name] = e; });
    ok('ePub 向 resolveImage 传入反转义后的路径', epSeen.indexOf('a&b.png') >= 0 && epSeen.indexOf('a&amp;b.png') < 0, JSON.stringify(epSeen));
    ok('ePub 对 image/svg+xml 生成 .svg 资产且保留 Mermaid 共存时的缺失图告警',
      !!epEdgeFiles['OEBPS/images/img1.svg'] && !epEdgeFiles['OEBPS/images/img1.svg+xml'] &&
      epEdge.warnings && epEdge.warnings.length === 1 && epEdge.warnings[0].indexOf('gone.png') >= 0,
      JSON.stringify(epEdge.warnings));

    // 回归：鼠标划选（非 Live 块首次拖选、跨块 复制/粘贴/回车、代码块起拖、底部空白起拖、⌘A 全选）
    function ptIn(el, idx) {
      var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null), n;
      while ((n = w.nextNode())) {
        if (n.nodeValue.trim() && !(n.parentNode && n.parentNode.closest && n.parentNode.closest('.code-bar, .code-gutter'))) {
          var rg = document.createRange();
          rg.setStart(n, Math.min(idx || 0, n.nodeValue.length));
          rg.setEnd(n, Math.min((idx || 0) + 1, n.nodeValue.length));
          var rc = rg.getBoundingClientRect();
          if (rc.width || rc.height) return { x: rc.left + 2, y: rc.top + rc.height / 2 };
        }
      }
      var br = el.getBoundingClientRect();
      return { x: br.left + 10, y: br.top + br.height / 2 };
    }

    Editor.load('- line one\\n- line two\\n- line three\\n', '/ws/sel_list.md', 'sel_list.md');
    await sleep(40);
    var lb0 = q('.blk[data-i="0"]');
    var lis = lb0.querySelectorAll('li');
    var lp1 = ptIn(lis[0], 2), lp2 = ptIn(lis[2], 9);
    lb0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: lp1.x, clientY: lp1.y }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: lp2.x, clientY: lp2.y }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: lp2.x, clientY: lp2.y }));
    var listTa = Editor.activeTextarea();
    ok('非 Live 列表首次按下即可拖选多行',
      !!(listTa && listTa.selectionStart < listTa.selectionEnd && listTa.value.slice(listTa.selectionStart, listTa.selectionEnd).indexOf('line two') >= 0 && listTa.selectionEnd > 24),
      listTa && (listTa.selectionStart + ':' + listTa.selectionEnd));

    Editor.load('第一段**粗体**文字\\n\\n第二段 [链接](https://a.b)\\n\\n第三段\\n', '/ws/sel_cross.md', 'sel_cross.md');
    await sleep(40);
    var cb0 = q('.blk[data-i="0"]'), cb1 = q('.blk[data-i="1"]');
    var cp0 = ptIn(cb0, 2), cp1 = ptIn(cb1, 3);
    cb0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: cp0.x, clientY: cp0.y }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: cp1.x, clientY: cp1.y }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: cp1.x, clientY: cp1.y }));
    ok('跨块拖选后 selectionRaw (⌘⇧C) 返回保留语法与空行的 Markdown',
      Editor.selectionRaw() === '段**粗体**文字\\n\\n第二段', JSON.stringify(Editor.selectionRaw()));
    var dtCross = new DataTransfer(); dtCross.setData('text/plain', 'REPLACED');
    $('editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dtCross, bubbles: true, cancelable: true }));
    await sleep(30);
    ok('跨块选区粘贴直接替换选中区域（而非追加到文末）',
      Editor.getValue().indexOf('第一REPLACED [链接](https://a.b)') === 0 && Editor.getValue().indexOf('第三段') > 0,
      JSON.stringify(Editor.getValue()));

    // Enter 替换跨块选区为段落拆分
    Editor.load('甲段尾部\\n\\n乙段头部\\n', '/ws/sel_enter.md', 'sel_enter.md');
    await sleep(40);
    var eb0 = q('.blk[data-i="0"]'), eb1 = q('.blk[data-i="1"]');
    var ep0 = ptIn(eb0, 2), ep1 = ptIn(eb1, 2);
    eb0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: ep0.x, clientY: ep0.y }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: ep1.x, clientY: ep1.y }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: ep1.x, clientY: ep1.y }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    await sleep(30);
    ok('跨块选区按 Enter 删除选区并拆分两段且一步撤销', Editor.getValue() === '甲段\\n\\n头部\\n', JSON.stringify(Editor.getValue()));

    // 代码块起拖与底部空白起拖
    Editor.load('\\u0060\\u0060\\u0060js\\nconst a = 1;\\n\\u0060\\u0060\\u0060\\n\\n尾段正文\\n', '/ws/sel_code.md', 'sel_code.md');
    await sleep(40);
    var k0 = q('.blk[data-i="0"]'), k1 = q('.blk[data-i="1"]');
    var kp0 = ptIn(k0, 2);
    k0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: kp0.x, clientY: kp0.y }));
    var kp1 = ptIn(q('.blk[data-i="1"]'), 2);
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: kp1.x, clientY: kp1.y }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: kp1.x, clientY: kp1.y }));
    ok('从代码块正文拖向后续段落产生有效跨块选区',
      Editor.selectionRaw().indexOf('nst a = 1;') >= 0 && Editor.selectionRaw().indexOf('尾段') >= 0,
      JSON.stringify(Editor.selectionRaw()));

    Editor.load('第一行\\n\\n第二行\\n', '/ws/sel_blank.md', 'sel_blank.md');
    await sleep(40);
    var scrEl = $('editor-scroll'), lastB = q('.blk[data-i="1"]').getBoundingClientRect();
    var upPt = ptIn(q('.blk[data-i="0"]'), 0);
    scrEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: lastB.left + 40, clientY: lastB.bottom + 24 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: upPt.x, clientY: upPt.y }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: upPt.x, clientY: upPt.y }));
    ok('从末段下方空白处按住向上拖选跨块选中且不误插空行',
      Editor.getValue() === '第一行\\n\\n第二行\\n' && window.getSelection().toString().indexOf('第一行') >= 0,
      JSON.stringify(window.getSelection().toString()));

    // ⌘A 全选文档（编辑态/只读态均不波及侧栏，且不丢 # 与 **）
    Editor.load('# 标题\\n\\n正文 **结尾**\\n', '/ws/sel_all.md', 'sel_all.md');
    await sleep(40);
    Editor.enterEdit(1, 2);
    await sleep(20);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', metaKey: true, bubbles: true, cancelable: true }));
    await sleep(20);
    var saAll = window.getSelection().toString();
    ok('在块编辑态按 ⌘A 全选整篇文档且不包含侧边栏文本',
      Editor.selectionRaw() === '# 标题\\n\\n正文 **结尾**' && saAll.indexOf('文件树') < 0,
      JSON.stringify(Editor.selectionRaw()));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', bubbles: true, cancelable: true }));
    await sleep(20);
    ok('全选文档后按 Backspace 清空全文', Editor.getValue() === '\\n' || Editor.getValue() === '', JSON.stringify(Editor.getValue()));

    // ⌘A 在查找框里不抢焦全选文档
    Editor.load('# 首行\\n\\n次行\\n', '/ws/sel_ro_all.md', 'sel_ro_all.md');
    await sleep(30);
    ScripleafCmd.find();
    await sleep(20);
    $('fb-q').value = 'abc';
    $('fb-q').focus();
    $('fb-q').dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', metaKey: true, bubbles: true, cancelable: true }));
    ok('查找框获焦时按 ⌘A 不会触发全选文档破坏查找框', Editor.selectionRaw() === '');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    Commands.run('readonly');
    await sleep(20);
    ScripleafCmd.selectAll();
    ok('只读模式点击全选完整选中 Markdown 原文', Editor.selectionRaw() === '# 首行\\n\\n次行', JSON.stringify(Editor.selectionRaw()));
    Commands.run('readonly');
    await sleep(20);

    // 回归：点击两段间隙退回排版态；拖入表格单元格松手 click 不误开输入框；单块 # 标题全选包含前缀且可整体复制/删除
    Editor.load('段甲\\n\\n段乙\\n', '/ws/sel_gap.md', 'sel_gap.md');
    await sleep(30);
    Editor.enterEdit(0, 1);
    await sleep(20);
    var g0 = q('.blk[data-i="0"]').getBoundingClientRect(), g1 = q('.blk[data-i="1"]').getBoundingClientRect();
    var gapY = (g0.bottom + g1.top) / 2;
    $('editor-scroll').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: g0.left + 15, clientY: gapY }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: g0.left + 15, clientY: gapY }));
    await sleep(20);
    ok('点击两段之间的缝隙正常退出块编辑态', Editor.getState().editing === -1, Editor.getState().editing);

    Editor.load('| A | B |\\n| --- | --- |\\n| c1 | c2 |\\n\\n尾段\\n', '/ws/sel_tbl_click.md', 'sel_tbl_click.md');
    await sleep(30);
    var tCell = q('.blk[data-i="0"] td'), tPara = q('.blk[data-i="1"]');
    var tRc = tCell.getBoundingClientRect(), pRc = tPara.getBoundingClientRect();
    tPara.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: pRc.left + 12, clientY: pRc.top + 8 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: tRc.left + 12, clientY: tRc.top + 8 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: tRc.left + 12, clientY: tRc.top + 8 }));
    tCell.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: tRc.left + 12, clientY: tRc.top + 8 }));
    await sleep(20);
    ok('拖选进入表格后 click 不触发单元格输入框、保留跨块选区',
      !q('.tbl-cell-input') && Editor.selectionRaw().indexOf('c1') >= 0 && Editor.selectionRaw().indexOf('尾') >= 0,
      Editor.selectionRaw());

    Editor.load('# 单块标题\\n', '/ws/sel_one_h1.md', 'sel_one_h1.md');
    await sleep(30);
    ScripleafCmd.selectAll();
    await sleep(20);
    var h1Dt = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: h1Dt, bubbles: true, cancelable: true }));
    ok('单块 # 标题全选包含前缀且 ⌘C 复制完整原文',
      window.getSelection().toString() === '# 单块标题' && h1Dt.getData('text/plain') === '# 单块标题',
      JSON.stringify([window.getSelection().toString(), h1Dt.getData('text/plain')]));
    var h1Target = Editor.activeTextarea() || document;
    h1Target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', bubbles: true, cancelable: true }));
    await sleep(20);
    ok('单块 # 标题全选按 Backspace 清空不留残余 # 前缀', Editor.getValue() === '\\n' || Editor.getValue() === '', JSON.stringify(Editor.getValue()));

    // 任务清单点击修复与源码模式不误标脏回归
    Editor.load('- [ ] Block0\\n\\n段落\\n\\n- [ ] B2_first\\n- [ ] B2_second\\n', '/ws/task_multi.md', 'task_multi.md');
    await sleep(30);
    var tBoxes = qa('#editor input.task');
    tBoxes[2].checked = true;
    tBoxes[2].dispatchEvent(new Event('change', { bubbles: true }));
    ok('多任务块点击后续块第二个复选框不偏移',
      Editor.getText() === '- [ ] Block0\\n\\n段落\\n\\n- [ ] B2_first\\n- [x] B2_second\\n',
      JSON.stringify(Editor.getText()));

    Editor.load('- [ ] Block0\\n\\n段落\\n\\n- 普通列表项\\n- [ ] B2_task\\n', '/ws/task_mixed.md', 'task_mixed.md');
    await sleep(30);
    tBoxes = qa('#editor input.task');
    tBoxes[1].checked = true;
    tBoxes[1].dispatchEvent(new Event('change', { bubbles: true }));
    ok('首项非任务的混合列表也能正确勾选后续任务',
      Editor.getText() === '- [ ] Block0\\n\\n段落\\n\\n- 普通列表项\\n- [x] B2_task\\n',
      JSON.stringify(Editor.getText()));

    Editor.load('1. [ ] Ord1\\n2. [ ] Ord2\\n\\n> \`\`\`\\n> - [ ] FakeInFence\\n> \`\`\`\\n> - [ ] QuoteTask\\n', '/ws/task_ord_q.md', 'task_ord_q.md');
    await sleep(30);
    tBoxes = qa('#editor input.task');
    tBoxes[1].checked = true;
    tBoxes[1].dispatchEvent(new Event('change', { bubbles: true }));
    tBoxes = qa('#editor input.task');
    tBoxes[2].checked = true;
    tBoxes[2].dispatchEvent(new Event('change', { bubbles: true }));
    ok('有序任务列表与引用块内任务（跳过围栏代码假项）均可精确勾选',
      Editor.getText() === '1. [ ] Ord1\\n2. [x] Ord2\\n\\n> \`\`\`\\n> - [ ] FakeInFence\\n> \`\`\`\\n> - [x] QuoteTask\\n',
      JSON.stringify(Editor.getText()));
    var nestedLi = q('#editor .blk.quote li span');
    var nr = nestedLi.getBoundingClientRect();
    nestedLi.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: nr.left + 2, clientY: nr.top + 4 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: nr.left + 2, clientY: nr.top + 4 }));
    ok('点击引用块内嵌套子列表进入当前引用块编辑而非误跳到块 0',
      Editor.getState().editing === 1,
      String(Editor.getState().editing));
    Editor.exitEdit();

    Editor.load('# 首块\\n\\n- [ ] 待办\\n', '/ws/task_edit.md', 'task_edit.md');
    await sleep(30);
    Editor.enterEdit(0, 0);
    await sleep(20);
    var editTask = q('#editor input.task');
    editTask.checked = true;
    editTask.dispatchEvent(new Event('change', { bubbles: true }));
    ok('编辑其他块时直接点击任务框会先退出编辑并更新任务',
      Editor.getState().editing === -1 && Editor.getText() === '# 首块\\n\\n- [x] 待办\\n',
      JSON.stringify([Editor.getState().editing, Editor.getText()]));

    Editor.load('# 源码不误标脏\\n\\n正文\\n', '/ws/src_clean.md', 'src_clean.md');
    await sleep(30);
    Editor.toggleSource(true);
    Editor.toggleSource(false);
    var dirtyClean = Editor.isDirty();
    Editor.setReadOnly(true);
    Editor.toggleSource(true);
    Editor.toggleSource(false);
    var dirtyRO = Editor.isDirty();
    Editor.setReadOnly(false);
    Editor.toggleSource(true);
    $('source-area').value = '# 源码已改\\n\\n正文\\n';
    Editor.toggleSource(false);
    ok('进出源码模式未改内容（含只读）不误标脏，真实修改后仍标脏',
      !dirtyClean && !dirtyRO && Editor.isDirty() && Editor.getText().indexOf('源码已改') >= 0,
      JSON.stringify([dirtyClean, dirtyRO, Editor.isDirty(), Editor.getText()]));

    // 链接同步保存未打开文件时透传 revision 且 docState 带原始文件名
    window.__f5Cap.saves.length = 0;
    window.__f5Cap.docStates.length = 0;
    Editor.load('未保存别名', null, 'note.txt');
    await sleep(20);
    var lastDs = window.__f5Cap.docStates[window.__f5Cap.docStates.length - 1];
    ok('docState 附带原始文件名后缀用于未保存文稿弹窗',
      !!lastDs && lastDs[1] === 'note' && lastDs[4] === 'note.txt',
      JSON.stringify(lastDs));
    await ScripleafCmd.openPath('/ws/target.md');
    await sleep(40);
    window.__f5Files['/ws/moved.md'] = window.__f5Files['/ws/target.md'];
    window.__f5Cap.saves.length = 0;
    window.__f5Confirm = true;
    await Workbench.syncRefsAfterMove('/ws/target.md', '/ws/moved.md');
    await sleep(80);
    var idxSave = window.__f5Cap.saves.find(function (s) { return s.path === '/ws/index.md'; });
    ok('syncRefsAfterMove 保存未打开关联笔记时先获取 revision 并透传',
      !!idxSave && idxSave.requireExisting === true && idxSave.expectedRevision === 'r1',
      JSON.stringify(idxSave));

    // An external edit made while the confirmation is open must survive the update.
    var originalReadFile = Bridge.readFile, originalConfirm = Bridge.confirm, originalSave = Bridge.save;
    var conflictPath = '/ws/sub/note.md', oldIndex = window.__f5Files[conflictPath];
    var externalRevision = 'before-confirm';
    window.__f5Files[conflictPath] = '[Reference](../target.md)';
    Bridge.readFile = function (p) {
      return originalReadFile(p).then(function (r) {
        if (p === conflictPath) r.revision = externalRevision;
        return r;
      });
    };
    Bridge.confirm = function () {
      window.__f5Files[conflictPath] += String.fromCharCode(10, 10) + 'External paragraph';
      externalRevision = 'after-confirm';
      return Promise.resolve(true);
    };
    var attemptedRevision = '';
    Bridge.save = function (p, content, required, revision) {
      if (p === conflictPath) {
        attemptedRevision = revision;
        if (revision !== externalRevision) return Promise.resolve({ conflict: true, revision: externalRevision });
      }
      return originalSave(p, content, required, revision);
    };
    await Workbench.syncRefsAfterMove('/ws/target.md', '/ws/moved.md');
    ok('确认期间外部保存的正文不被链接更新覆盖',
      attemptedRevision === 'before-confirm' && window.__f5Files[conflictPath].includes('External paragraph') &&
      window.__f5Files[conflictPath].includes('(../target.md)'),
      JSON.stringify({ attemptedRevision: attemptedRevision, content: window.__f5Files[conflictPath], saves: window.__f5Cap.saves.filter(function (s) { return s.path === conflictPath; }) }));
    window.__f5Files[conflictPath] = oldIndex;
    Bridge.readFile = originalReadFile;
    Bridge.confirm = originalConfirm;
    Bridge.save = originalSave;

    // 回归：任务列表回车延续 [ ] 、空任务项回车退出；表格真实单击/跨格切换/跳出段落/Tab 均正常工作
    Editor.load('- [ ] 待办甲\\n', '/ws/task_enter.md', 'task_enter.md');
    await sleep(30);
    Editor.enterEdit(0, '- [ ] 待办甲'.length);
    await sleep(20);
    Editor.activeTextarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await sleep(20);
    var taskUncheckedAfter = Editor.getText();
    Editor.load('- [x] 已完成乙\\n', '/ws/task_enter2.md', 'task_enter2.md');
    await sleep(30);
    Editor.enterEdit(0, '- [x] 已完成乙'.length);
    await sleep(20);
    Editor.activeTextarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await sleep(20);
    var taskCheckedAfter = Editor.getText();
    Editor.load('1. [ ] 有序任务\\n', '/ws/task_enter3.md', 'task_enter3.md');
    await sleep(30);
    Editor.enterEdit(0, '1. [ ] 有序任务'.length);
    await sleep(20);
    Editor.activeTextarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await sleep(20);
    var taskOrderedAfter = Editor.getText();
    Editor.load('- [ ] \\n', '/ws/task_enter4.md', 'task_enter4.md');
    await sleep(30);
    Editor.enterEdit(0, '- [ ] '.length);
    await sleep(20);
    Editor.activeTextarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await sleep(20);
    ok('任务列表回车延续未勾选复选框（含已勾/有序），空任务项回车退出',
      taskUncheckedAfter === '- [ ] 待办甲\\n- [ ] \\n' &&
      taskCheckedAfter === '- [x] 已完成乙\\n- [ ] \\n' &&
      taskOrderedAfter === '1. [ ] 有序任务\\n2. [ ] \\n' &&
      Editor.getText() === '\\n',
      JSON.stringify([taskUncheckedAfter, taskCheckedAfter, taskOrderedAfter, Editor.getText()]));

    Editor.load('| 列一 | 列二 |\\n| --- | --- |\\n| v1 | v2 |\\n\\n表后段落\\n', '/ws/tbl_flow.md', 'tbl_flow.md');
    await sleep(30);
    var c0 = q('.blk[data-i="0"] td[data-r="0"][data-c="0"]'), r0 = c0.getBoundingClientRect();
    c0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: r0.left + 8, clientY: r0.top + 8 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: r0.left + 8, clientY: r0.top + 8 }));
    c0.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: r0.left + 8, clientY: r0.top + 8 }));
    await sleep(20);
    var openCell0 = q('.blk[data-i="0"] td[data-r="0"][data-c="0"] .tbl-cell-input');
    ok('真实鼠标点击单元格可进入原位编辑而不拆表', !!openCell0 && !q('.blk[data-i="0"] textarea.src'));
    openCell0.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    await sleep(20);
    var afterTabCnt = qa('.tbl-cell-input').length;
    var openCell1 = q('.blk[data-i="0"] td[data-r="0"][data-c="1"] .tbl-cell-input');
    if (openCell1) openCell1.value = 'v2x';
    var afterPara = q('.blk[data-i="1"]'), rp = afterPara.getBoundingClientRect();
    afterPara.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rp.left + 8, clientY: rp.top + 8 }));
    await sleep(20);
    var pSrc = Editor.activeTextarea();
    ok('Tab 跳格不留死框，且单元格编辑中点击表外段落可保存并切进段落编辑态',
      afterTabCnt === 1 && !!openCell1 && Editor.getState().editing === 1 &&
      !!(pSrc && pSrc.isConnected && pSrc.closest('.blk[data-i="1"]')) &&
      qa('.tbl-cell-input').length === 0 && Editor.getText().indexOf('v2x') >= 0,
      JSON.stringify([afterTabCnt, !!openCell1, Editor.getState().editing, !!(pSrc && pSrc.isConnected), Editor.getText()]));

    // 回归：任务列表无圆点、混排有序/无序正确、列表点击定位/拖选/跨块删改/单行 live 拖选锚点精确
    Editor.load('- [ ] 待办1\\n- [x] 待办2\\n\\n- 普通\\n1. 有序\\n', '/ws/bullet_css.md', 'bullet_css.md');
    await sleep(30);
    var taskUl = q('.blk[data-i="0"] ul.task-ul');
    var taskLi = q('.blk[data-i="0"] li.task-item');
    ok('任务列表外层 ul 隐藏圆点且不出现 • 复选框重叠',
      !!(taskUl && taskLi) && getComputedStyle(taskUl).listStyleType === 'none' && getComputedStyle(taskLi).listStyleType === 'none',
      taskUl ? getComputedStyle(taskUl).listStyleType + '/' + getComputedStyle(taskLi).listStyleType : 'missing');
    ok('同级无序/有序混排列表各自使用 ul 与 ol',
      !!(q('.blk[data-i="1"] > ul') && q('.blk[data-i="1"] > ol')),
      q('.blk[data-i="1"]') ? q('.blk[data-i="1"]').innerHTML : '');

    Editor.load('- Apple\\n- Banana\\n  - SubA\\n- Cherry\\n\\nTail paragraph\\n', '/ws/bullet_click.md', 'bullet_click.md');
    await sleep(30);
    var bSp = qa('.blk[data-i="0"] li')[1].querySelector('[data-s]'), rB = bSp.getBoundingClientRect();
    bSp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rB.left + 12, clientY: rB.top + rB.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rB.left + 12, clientY: rB.top + rB.height / 2 }));
    await sleep(20);
    var taBan = Editor.activeTextarea();
    ok('点击列表第 2 项光标精确落在该项内而不跳回第一行',
      !!taBan && taBan.selectionStart >= '- Apple\\n- '.length && taBan.selectionStart <= '- Apple\\n- Banana'.length,
      taBan ? String(taBan.selectionStart) : 'no-ta');

    Editor.load('- Apple\\n- Banana\\n- Cherry\\n\\nTail paragraph\\n', '/ws/bullet_drag1.md', 'bullet_drag1.md');
    await sleep(30);
    var bSp2 = qa('.blk[data-i="0"] li')[1].querySelector('[data-s]'), rB2 = bSp2.getBoundingClientRect();
    var cSp2 = qa('.blk[data-i="0"] li')[2].querySelector('[data-s]'), rC2 = cSp2.getBoundingClientRect();
    bSp2.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rB2.left + 1, clientY: rB2.top + rB2.height / 2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rC2.right - 2, clientY: rC2.top + rC2.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rC2.right - 2, clientY: rC2.top + rC2.height / 2 }));
    await sleep(20);
    ok('列表内部从第 2 项拖到第 3 项不会把第 1 项一起选中',
      Editor.selectionRaw().indexOf('Apple') === -1 && Editor.selectionRaw().indexOf('Banana') >= 0 && Editor.selectionRaw().indexOf('Cherry') >= 0,
      JSON.stringify(Editor.selectionRaw()));

    Editor.load('- Apple\\n- Banana\\n- Cherry\\n\\nTail paragraph\\n', '/ws/bullet_drag2.md', 'bullet_drag2.md');
    await sleep(30);
    var bSp3 = qa('.blk[data-i="0"] li')[1].querySelector('[data-s]'), rB3 = bSp3.getBoundingClientRect();
    var tail3 = q('.blk[data-i="1"]'), rT3 = tail3.getBoundingClientRect();
    bSp3.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rB3.left + 1, clientY: rB3.top + rB3.height / 2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rT3.left + 25, clientY: rT3.top + rT3.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rT3.left + 25, clientY: rT3.top + rT3.height / 2 }));
    await sleep(20);
    var outRaw = Editor.selectionRaw();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await sleep(20);
    ok('从列表第 2 项向下跨块拖选并删除时保留第 1 项不被误删',
      outRaw.indexOf('Apple') === -1 && outRaw.indexOf('Banana') >= 0 && Editor.getText().indexOf('- Apple') === 0,
      JSON.stringify([outRaw, Editor.getText()]));

    Editor.load('Head paragraph\\n\\n- Apple\\n- Banana\\n- Cherry\\n', '/ws/bullet_drag3.md', 'bullet_drag3.md');
    await sleep(30);
    var head4 = q('.blk[data-i="0"]'), rH4 = head4.getBoundingClientRect();
    var bSp4 = qa('.blk[data-i="1"] li')[1].querySelector('[data-s]'), rB4 = bSp4.getBoundingClientRect();
    head4.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rH4.left + 20, clientY: rH4.top + rH4.height / 2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rB4.left + 25, clientY: rB4.top + rB4.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rB4.left + 25, clientY: rB4.top + rB4.height / 2 }));
    await sleep(20);
    var inRaw = Editor.selectionRaw();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await sleep(20);
    ok('从前一段拖选进入列表第 2 项包含第 1 项且删除后结果正确',
      inRaw.indexOf('Apple') >= 0 && inRaw.indexOf('Ban') >= 0 && Editor.getText().indexOf('Apple') === -1 && Editor.getText().indexOf('Cherry') >= 0,
      JSON.stringify([inRaw, Editor.getText()]));

    Editor.load('- **hello** world\\n', '/ws/bullet_live_drag.md', 'bullet_live_drag.md');
    await sleep(30);
    var strongEl = q('.blk[data-i="0"] strong'), rSt = strongEl.getBoundingClientRect();
    strongEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rSt.left + 1, clientY: rSt.top + rSt.height / 2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rSt.right + 40, clientY: rSt.top + rSt.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rSt.right + 40, clientY: rSt.top + rSt.height / 2 }));
    await sleep(20);
    ok('单行 live bullet 从行内词首向右拖选不因缩进变化偏移锚点',
      Editor.selectionRaw().indexOf('hello') === 0,
      JSON.stringify(Editor.selectionRaw()));

    // 回归：引用块/Callout/多级嵌套/脚注/表格/Frontmatter/标题 live/行内转义与 Wiki 别名偏移精确
    Editor.load('> First line\\n> Second line\\n\\nTail paragraph\\n', '/ws/q_drag.md', 'q_drag.md');
    await sleep(30);
    var qSps = qa('.blk[data-i="0"] span[data-s]');
    var rq2 = qSps[1].getBoundingClientRect();
    var tailQ = q('.blk[data-i="1"]'), rtQ = tailQ.getBoundingClientRect();
    qSps[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rq2.left + 1, clientY: rq2.top + rq2.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rq2.left + 1, clientY: rq2.top + rq2.height / 2 }));
    await sleep(20);
    var qTa = Editor.activeTextarea();
    var qClickOk = !!qTa && qTa.selectionStart === '> First line\\n> '.length;
    Editor.load('> First line\\n> Second line\\n\\nTail paragraph\\n', '/ws/q_drag2.md', 'q_drag2.md');
    await sleep(30);
    var q2Sps = qa('.blk[data-i="0"] span[data-s]');
    var rq2b = q2Sps[1].getBoundingClientRect();
    var tailQ2 = q('.blk[data-i="1"]'), rtQ2 = tailQ2.getBoundingClientRect();
    q2Sps[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rq2b.left + 1, clientY: rq2b.top + rq2b.height / 2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rtQ2.left + 20, clientY: rtQ2.top + rtQ2.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rtQ2.left + 20, clientY: rtQ2.top + rtQ2.height / 2 }));
    await sleep(20);
    var qSelOut = Editor.selectionRaw();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await sleep(20);
    ok('多行引用第 2 行点击光标精准，且向下跨块拖选删除不破坏第 1 行',
      qClickOk && qSelOut.indexOf('First') === -1 && qSelOut.indexOf('Second') === 0 && Editor.getText().indexOf('> First line') === 0,
      JSON.stringify([qClickOk, qTa ? qTa.selectionStart : -1, qSelOut, Editor.getText()]));

    Editor.load('> [!NOTE]\\n> Alpha note\\n\\n> - Apple\\n> - Banana\\n\\n> outer\\n> > inner\\n\\n> # QHead\\n', '/ws/q_kinds.md', 'q_kinds.md');
    await sleep(30);
    var cSp = q('.blk[data-i="0"] .blk span[data-s]'), rcSp = cSp.getBoundingClientRect();
    cSp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rcSp.left + 1, clientY: rcSp.top + rcSp.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rcSp.left + 1, clientY: rcSp.top + rcSp.height / 2 }));
    await sleep(20);
    var cPos = Editor.activeTextarea() ? Editor.activeTextarea().selectionStart : -1;
    var qlSp = qa('.blk[data-i="1"] li')[1].querySelector('[data-s]'), rql = qlSp.getBoundingClientRect();
    qlSp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rql.left + 1, clientY: rql.top + rql.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rql.left + 1, clientY: rql.top + rql.height / 2 }));
    await sleep(20);
    var qlPos = Editor.activeTextarea() ? Editor.activeTextarea().selectionStart : -1;
    var nqSp = q('.blk[data-i="2"] blockquote blockquote span[data-s]'), rnq = nqSp.getBoundingClientRect();
    nqSp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rnq.left + 1, clientY: rnq.top + rnq.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rnq.left + 1, clientY: rnq.top + rnq.height / 2 }));
    await sleep(20);
    var nqPos = Editor.activeTextarea() ? Editor.activeTextarea().selectionStart : -1;
    var qhSp = q('.blk[data-i="3"] .blk.h1 span[data-s]'), rqh = qhSp.getBoundingClientRect();
    qhSp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rqh.left + 1, clientY: rqh.top + rqh.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rqh.left + 1, clientY: rqh.top + rqh.height / 2 }));
    await sleep(20);
    var qhPos = Editor.activeTextarea() ? Editor.activeTextarea().selectionStart : -1;
    ok('Callout、引用嵌套列表、嵌套引用与引用标题点击定位均准确',
      cPos === '> [!NOTE]\\n> '.length && qlPos === '> - Apple\\n> - '.length &&
      nqPos === '> outer\\n> > '.length && qhPos === '> # '.length,
      JSON.stringify([cPos, qlPos, nqPos, qhPos]));

    Editor.load('> **hello** world\\n', '/ws/q_live.md', 'q_live.md');
    await sleep(30);
    var qSt = q('.blk[data-i="0"] strong'), rqSt = qSt.getBoundingClientRect();
    qSt.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rqSt.left + 1, clientY: rqSt.top + rqSt.height / 2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rqSt.right + 30, clientY: rqSt.top + rqSt.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rqSt.right + 30, clientY: rqSt.top + rqSt.height / 2 }));
    await sleep(20);
    ok('单行 live 引用从行内词首向右拖选不偏移并包含 hello',
      Editor.selectionRaw().indexOf('hello') === 0,
      JSON.stringify(Editor.selectionRaw()));

    Editor.load('Ref[^1]\\n\\n[^1]: First fn\\n    Second fn\\n\\nTail\\n', '/ws/fn_off.md', 'fn_off.md');
    await sleep(30);
    var fnSps = qa('.blk[data-i="1"] .fn-text span[data-s]');
    var rfn1 = fnSps[0].getBoundingClientRect();
    fnSps[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rfn1.left + 1, clientY: rfn1.top + rfn1.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rfn1.left + 1, clientY: rfn1.top + rfn1.height / 2 }));
    await sleep(20);
    var fnPos = Editor.activeTextarea() ? Editor.activeTextarea().selectionStart : -1;
    Editor.exitEdit();
    await sleep(20);
    var fnSps2 = qa('.blk[data-i="1"] .fn-text span[data-s]'), rfn2 = fnSps2[1].getBoundingClientRect();
    var fnTail = q('.blk[data-i="2"]');
    fnSps2[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rfn2.left + 1, clientY: rfn2.top + rfn2.height / 2 }));
    var rFnTail = fnTail.getBoundingClientRect();
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rFnTail.left + 20, clientY: rFnTail.top + rFnTail.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rFnTail.left + 20, clientY: rFnTail.top + rFnTail.height / 2 }));
    await sleep(20);
    var fnSelOut = Editor.selectionRaw();
    ok('脚注定义跳过冒号空白，且从缩进续行向下跨块拖选不左偏',
      fnPos === '[^1]: '.length && fnSelOut.indexOf('First') === -1 && fnSelOut.indexOf('Second') === 0,
      JSON.stringify([fnPos, fnSelOut]));

    Editor.load('Head\\n\\n| H1 | H2 |\\n| --- | --- |\\n| Cell1 | Cell2 |\\n\\nTail\\n', '/ws/tbl_sel.md', 'tbl_sel.md');
    await sleep(30);
    var hdT = q('.blk[data-i="0"]'), rHdT = hdT.getBoundingClientRect();
    var tdC2 = q('.blk[data-i="1"] td[data-r="0"][data-c="1"] [data-s]'), rC2 = tdC2.getBoundingClientRect();
    hdT.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rHdT.left + 1, clientY: rHdT.top + rHdT.height / 2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rC2.left + 18, clientY: rC2.top + rC2.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rC2.left + 18, clientY: rC2.top + rC2.height / 2 }));
    await sleep(20);
    var tblInSel = Editor.selectionRaw();
    var tdC2Out = q('.blk[data-i="1"] td[data-r="0"][data-c="1"] [data-s]'), rC2Out = tdC2Out.getBoundingClientRect();
    var tailTbl = q('.blk[data-i="2"]'), rTailTbl = tailTbl.getBoundingClientRect();
    tdC2Out.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rC2Out.left + 1, clientY: rC2Out.top + rC2Out.height / 2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rTailTbl.left + 20, clientY: rTailTbl.top + rTailTbl.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rTailTbl.left + 20, clientY: rTailTbl.top + rTailTbl.height / 2 }));
    await sleep(20);
    var tblOutSel = Editor.selectionRaw();
    Editor.setReadOnly(true);
    await sleep(10);
    var tdC2Ro = q('.blk[data-i="1"] td[data-r="0"][data-c="1"] [data-s]');
    var selRo = window.getSelection(), rRo = document.createRange();
    rRo.setStart(tdC2Ro.firstChild, 0); rRo.setEnd(tdC2Ro.firstChild, 5);
    selRo.removeAllRanges(); selRo.addRange(rRo);
    var tblRoSel = Editor.selectionRaw();
    Editor.setReadOnly(false);
    ok('表格单元格拖入、从单元格拖出及只读格内选区均精确对齐单元格偏移',
      tblInSel.indexOf('Cell1') >= 0 && tblInSel.indexOf('Ce') >= 0 &&
      tblOutSel.indexOf('H1') === -1 && tblOutSel.indexOf('Cell2') === 0 &&
      tblRoSel === 'Cell2',
      JSON.stringify([tblInSel, tblOutSel, tblRoSel]));

    Editor.load('# hello world\\n', '/ws/live_h.md', 'live_h.md');
    await sleep(30);
    var lhSp = q('.blk[data-i="0"] span[data-s]'), rlh = lhSp.getBoundingClientRect();
    lhSp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rlh.left + 1, clientY: rlh.top + rlh.height / 2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rlh.left + 70, clientY: rlh.top + rlh.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rlh.left + 70, clientY: rlh.top + rlh.height / 2 }));
    await sleep(20);
    var lhDrag = Editor.selectionRaw();
    Editor.exitEdit();
    await sleep(20);
    var lhSp2 = q('.blk[data-i="0"] span[data-s]'), rlh2 = lhSp2.getBoundingClientRect();
    lhSp2.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rlh2.left + 1, clientY: rlh2.top + rlh2.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rlh2.left + 1, clientY: rlh2.top + rlh2.height / 2 }));
    await sleep(20);
    ok('单行 live 标题首字右拖不因插入 # 而丢字，单击后正常显示前缀',
      lhDrag.indexOf('hell') === 0 && q('.blk[data-i="0"]').textContent === '# hello world',
      JSON.stringify([lhDrag, q('.blk[data-i="0"]').textContent]));

    Editor.load('---\\ntitle: Foo\\nauthor: Bar\\n---\\n\\na\\\\*b tail [[target|Alias]]\\n', '/ws/fm_esc.md', 'fm_esc.md');
    await sleep(30);
    var fmL2 = qa('.blk[data-i="0"] .fm-line')[1], rfmL2 = fmL2.getBoundingClientRect();
    fmL2.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rfmL2.left + 2, clientY: rfmL2.top + rfmL2.height / 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rfmL2.left + 2, clientY: rfmL2.top + rfmL2.height / 2 }));
    await sleep(20);
    var fmPos = Editor.activeTextarea() ? Editor.activeTextarea().selectionStart : -1;
    var escSp = q('.blk[data-i="1"] span[data-s="0"]');
    var rEsc = document.createRange();
    if (escSp && escSp.firstChild) { rEsc.setStart(escSp.firstChild, 3); rEsc.collapse(true); }
    var rescB = escSp ? rEsc.getBoundingClientRect() : null;
    if (escSp) {
      escSp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: rescB.left + 1, clientY: rescB.top + rescB.height / 2 }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: rescB.left + 1, clientY: rescB.top + rescB.height / 2 }));
    }
    await sleep(20);
    var escPos = Editor.activeTextarea() ? Editor.activeTextarea().selectionStart : -1;
    Editor.exitEdit();
    await sleep(20);
    Editor.setReadOnly(true);
    await sleep(10);
    var wkAl = q('.blk[data-i="1"] .wiki-link span[data-s]');
    var selWk = window.getSelection(), rWk = document.createRange();
    rWk.setStart(wkAl.firstChild, 0); rWk.setEnd(wkAl.firstChild, 5);
    selWk.removeAllRanges(); selWk.addRange(rWk);
    var wkRaw = Editor.selectionRaw();
    Editor.setReadOnly(false);
    ok('Frontmatter 后续行、行内反斜杠转义后与 Wiki 别名偏移均准确',
      fmPos === '---\\ntitle: Foo\\n'.length && escPos === 'a\\\\*b'.length && wkRaw === 'Alias',
      JSON.stringify([fmPos, escPos, wkRaw]));


    // Regressions for source offsets and pointer gestures at rendered boundaries.
    var selection = window.getSelection();
    function selectRange(startNode, start, endNode, end) {
      selection.setBaseAndExtent(startNode, start, endNode, end);
      return Editor.selectionRaw();
    }
    for (var entry of [['.fn-ref', '[^longfnname]'], ['.emoji', ':confetti_ball:'], ['.math-inline', '$x$']]) {
      var token = entry[1];
      Editor.load('Head\\n\\nAlpha ' + token + ' tail\\n\\nTail', null, 'atoms.md');
      Editor.setReadOnly(true);
      var atom = q(entry[0]);
      var walker = document.createTreeWalker(atom, NodeFilter.SHOW_TEXT);
      var atomText = walker.nextNode();
      var headText = q('.blk[data-i="0"] [data-s]').firstChild;
      ok('跨块选区末端保留完整行内语法 ' + token,
        selectRange(headText, 0, atomText, 1) === 'Head\\n\\nAlpha ' + token);
      var beforeAtom = q('.blk[data-i="1"] [data-s]').firstChild;
      ok('只读选区同样保留完整行内语法 ' + token,
        selectRange(beforeAtom, 0, atomText, 1) === 'Alpha ' + token);
      selection.removeAllRanges();
      Editor.setReadOnly(false);
    }


    Editor.load('Head\\n\\nAlpha \u0060code\u0060 tail', null, 'inline-code-selection.md');
    var codeText = q('#editor .blk[data-i="1"] code').firstChild;
    var initialText = q('#editor .blk[data-i="0"] [data-s]').firstChild;
    ok('跨块选中部分行内代码仍复制完整标记',
      selectRange(initialText, 0, codeText, 2) === 'Head\\n\\nAlpha \u0060code\u0060');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    ok('跨块删除行内代码后没有孤立反引号', Editor.getText() === ' tail');

    var imageToken = '![plot][img]';
    Editor.load('Head\\n\\nAlpha ' + imageToken + ' tail\\n\\n[img]: plot.png', null, 'image-selection.md');
    var imageEnd = document.createRange();
    imageEnd.setEndAfter(q('#editor img'));
    initialText = q('#editor .blk[data-i="0"] [data-s]').firstChild;
    ok('终点紧跟图片时跨块选区包含完整的图片引用',
      selectRange(initialText, 0, imageEnd.endContainer, imageEnd.endOffset) ===
        'Head\\n\\nAlpha ' + imageToken);
    selection.removeAllRanges();


    for (var wrapped of ['[**example**](doc.md)', '[[Note|example]]', '**example**']) {
      Editor.load('Head\\n\\nAlpha ' + wrapped + ' tail', null, 'wrapped-selection.md');
      var wrappedLabel = q('#editor .blk[data-i="1"] [data-range-end] span[data-s]').firstChild;
      var rangeHead = q('#editor .blk[data-i="0"] [data-s]').firstChild;
      ok('同块仍可选链接或格式内的部分文字',
        selectRange(wrappedLabel, 1, wrappedLabel, 3) === 'xa');
      ok('反向跨块选区包含完整的链接或格式 ' + wrapped,
        selectRange(wrappedLabel, 2, rangeHead, 0) === 'Head\\n\\nAlpha ' + wrapped);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
      ok('跨块删除后无残留标记 ' + wrapped, Editor.getText() === ' tail');
    }

    Editor.load('[example target](https://example.com)', null, 'link.md');
    var externalLink = q('#editor a');
    var linkText = externalLink.querySelector('[data-s]').firstChild;
    var oldOpenUrl = Bridge.openUrl, opened = 0;
    Bridge.openUrl = function () { opened++; return Promise.resolve(); };
    try {
      selectRange(linkText, 1, linkText, 7);
      externalLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      ok('链接文字划选后松手不打开链接', opened === 0 && selection.toString() === 'xample');
      selection.removeAllRanges();
      externalLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      ok('普通单击仍打开链接', opened === 1);
    } finally { Bridge.openUrl = oldOpenUrl; }

    function clickSourceAt(node, offset) {
      var range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      var box = range.getBoundingClientRect();
      var x = box.left + box.width / 4, y = box.top + box.height / 2;
      node.parentElement.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: x, clientY: y
      }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: x, clientY: y }));
      return Editor.activeTextarea();
    }

    var quotedFence = '> \u0060\u0060\u0060js\\n> const a = 1;\\n> const b = 2;\\n> \u0060\u0060\u0060';
    Editor.load(quotedFence, null, 'quoted-code.md');
    var quotedCode = q('#editor blockquote code');
    quotedCode.scrollIntoView({ block: 'center' });
    var secondConst = quotedCode.querySelectorAll('.tok-kw')[1].firstChild;
    ok('引用内围栏第二行原生选区映射到原文', selectRange(secondConst, 0, secondConst, 5) === 'const');
    selection.removeAllRanges();
    var quotedArea = clickSourceAt(secondConst, 0);
    ok('引用内围栏第二行可点击定位', !!quotedArea && quotedArea.selectionStart === quotedFence.indexOf('const b'));


    var multiInlineCode = '> Before \u0060one\\n> two\u0060 after';
    Editor.load(multiInlineCode, null, 'quoted-inline-code.md');
    var inlineCodeText = q('#editor blockquote code').firstChild;
    var inlineCodeArea = clickSourceAt(inlineCodeText, 4);
    ok('引用内跨行行内代码的点击定位跳过续行引用前缀',
      !!inlineCodeArea && inlineCodeArea.selectionStart === multiInlineCode.indexOf('two'));

    Editor.load('## #', null, 'atx.md');
    var headingSign = q('#editor .blk.h2 [data-s]').firstChild;
    var headingArea = clickSourceAt(headingSign, 0);
    ok('井号标题点击正文定位在标题前缀之后', !!headingArea && headingArea.selectionStart === 3);

    var wasNumbered = Editor.getState().codeLineNo;
    Editor.setTyping({ codeLineNo: true });
    Editor.load('\u0060\u0060\u0060js\\nconst visible = 1;\\n\u0060\u0060\u0060', null, 'gutter.md');
    var numberedCode = q('#editor .code.has-lines pre code');
    numberedCode.scrollIntoView({ block: 'center' });
    var firstConst = numberedCode.querySelector('.tok-kw').firstChild;
    var glyph = document.createRange();
    glyph.setStart(firstConst, 0); glyph.setEnd(firstConst, 1);
    var beforeEdit = glyph.getBoundingClientRect().left;
    var numberedArea = clickSourceAt(firstConst, 0);
    ok('带行号的代码块进入编辑时保留代码起始横坐标',
      !!numberedArea && Math.abs(numberedArea.getBoundingClientRect().left - beforeEdit) <= 1);
    Editor.exitEdit();
    Editor.setTyping({ codeLineNo: wasNumbered });

    clearTimeout(watchdog);
    report();
  }
  window.addEventListener('load', function () {
    setTimeout(function () {
      run().catch(function (e) {
        R.push('THROW ' + (e && e.message) + ' ' + (e && e.stack ? e.stack.split('\\n')[0] : ''));
        report();
      });
    }, 60);
  });
})();
</script>
`;

let html = fs.readFileSync(SRC, 'utf8');
html = html.replace('</body>', function () { return MOCK + TEST + '\\n</body>'; });
fs.writeFileSync(OUT, html);
console.log('wrote ' + path.relative(ROOT, OUT));
