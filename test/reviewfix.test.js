// reviewfix.test.js —— 代码评审那一批修复的回归：平台键判断 / 重置范围 / CSS 契约 / 严格模式快捷键 / 欢迎页
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

console.log('平台键：macOS 只认 ⌘，⌃ 留给系统文本编辑');
{
  const P = require(path.join(ROOT, 'app/js/platform.js'));
  ok('mac：⌘ 是命令键', P.isCmd({ metaKey: true }, true));
  ok('mac：⌃F 之类不算命令键', !P.isCmd({ ctrlKey: true }, true));
  ok('非 mac：⌃ 是命令键', P.isCmd({ ctrlKey: true }, false));
  ok('非 mac：⌘ 也认', P.isCmd({ metaKey: true }, false));
  ok('空事件不抛', P.isCmd(null, true) === false);
  const bad = [];
  ['app/js/ui.js', 'app/js/editor.js', 'app/js/code.js', 'app/js/split.js'].forEach(f => {
    read(f).split('\n').forEach((l, i) => {
      if (/var meta = .*metaKey \|\| e\.ctrlKey/.test(l) && !/Platform\.isCmd/.test(l)) bad.push(f + ':' + (i + 1));
    });
  });
  ok('命令键判断都走 Platform.isCmd', bad.length === 0, bad.join(' '));
  ok('index.html 在业务脚本前加载 platform.js', /platform\.js/.test(read('app/index.html')) &&
    read('app/index.html').indexOf('platform.js') < read('app/index.html').indexOf('js/ui.js'));
  ok('⌃⇥ 切标签单独放行', /e\.ctrlKey && !e\.metaKey && !e\.altKey && \(e\.code === 'Tab'/.test(read('app/js/ui.js')));
}

console.log('偏好：恢复默认只动外观');
{
  const ui = read('app/js/ui.js');
  const m = /var RESET_APPEARANCE = \[([^\]]*)\]/.exec(ui);
  const keys = m ? m[1].match(/'[A-Za-z]+'/g).map(s => s.slice(1, -1)) : [];
  ok('能读到重置名单', keys.length > 5, keys.join());
  ['autosave', 'spellcheck'].forEach(k => ok('不重置「' + k + '」', keys.indexOf(k) < 0));
  ['zoom'].forEach(k => ok('重置「' + k + '」', keys.indexOf(k) >= 0));
  ['codeFont', 'codeSize', 'tabSize'].forEach(k => ok('不重置编辑器页的「' + k + '」', keys.indexOf(k) < 0));
  ok('重置同时回到默认主题', /RESET_APPEARANCE\.forEach[\s\S]{0,200}setThemeId\(PREF_DEFAULT\.base\)/.test(ui));
  ok('自动保存滑块步长容得下 0.7', /id="prefs-autosave-delay" type="range" min="0\.5" max="10" step="0\.1"/.test(read('app/index.html')));
  const html = read('app/index.html'), cssT = read('app/css/app.css'), br2 = read('app/js/bridge.js'), sw3 = read('native/main.swift');
  ok('外观页是单开关：主题一行 + 跟随系统，开了才出浅 / 深两行', /id="prefs-follow"/.test(html) && /id="prefs-light-row" hidden/.test(html) && /id="prefs-dark-row" hidden/.test(html) && /id="prefs-theme-row"/.test(html));
  ok('开关控制三行的显隐', /function syncFollowRows[\s\S]{0,400}prefs-theme-row', !on[\s\S]{0,120}prefs-light-row', on[\s\S]{0,80}prefs-dark-row', on/.test(ui));
  ok('没有再出现三个下拉打架：关着时只有主题一行', !/prefs-theme-light/.test(html.split('prefs-light-row')[0]));
  ok('[hidden] 的设置行真的隐藏', /\.prefs-row\[hidden\] \{ display: none; \}/.test(cssT));
  ok('系统深浅由原生报告（不用窗口自己的 prefers-color-scheme）', /systemDark: function/.test(br2) && /case "systemDark":[\s\S]{0,160}NSApp\.effectiveAppearance/.test(sw3));
  ok('原生监听系统外观变化并通知前端', /AppleInterfaceThemeChangedNotification/.test(sw3) && /systemAppearanceChanged/.test(sw3) && /systemAppearanceChanged: function/.test(ui));
  ok('跟随系统：按浅 / 深取对应主题', /function applySystemTheme[\s\S]{0,260}systemDark \? \(pref\.darkTheme/.test(ui) && /followSystem: false, lightTheme: 'github', darkTheme: 'night'/.test(ui));
  ok('手动选主题会关掉跟随', /function pickTheme\(id\) \{[\s\S]{0,200}pref\.followSystem = false/.test(ui));
  ok('空白文档有淡色引导，且在 CSS 里真的用上', /#editor\.empty-doc > \.blk:first-child::after/.test(cssT) && /--empty-ph/.test(ui));
  ok('打字后空文档标记会更新（引导才会消失）', /function bumpDirty\(\) \{\s*st\.dirty = true;[\s\S]{0,120}syncEmptyDoc\(\);/.test(read('app/js/editor.js')));
  const edj = read('app/js/editor.js');
  ok('点内容下方空白：光标进末尾空行（必要时补一行）', /function clickBlank\(e\)[\s\S]{0,900}bl\.push\(\{ raw: '' \}\)[\s\S]{0,400}enterEdit\(n, 0\)/.test(edj) && /clickBlank\(e\)\) \{ e\.stopPropagation\(\)/.test(edj));
  ok('补出来的空行没写东西就撤掉、不算已编辑', /var ph = phantom;[\s\S]{0,300}st\.model\.blocks\.splice\(i, 1\)/.test(edj) && /phantom = -1;\s*\/\/ 写了东西/.test(edj));
  ok('启动的空白文档光标直接闪（前端 start:0 + 原生让网页成第一响应者）', /var blank = !path && !String\(content \|\| ''\)\.trim\(\);[\s\S]{0,200}start: 0/.test(ui) && /didFinish navigation[\s\S]{0,260}makeFirstResponder\(webView\)/.test(sw3));
  ok('「@ 快速插入」复选框按勾选状态回填（不是 setValues）', /setChecks\(\{[^}]*'prefs-quickinsert': pref\.quickInsert !== false/.test(ui) && !/setValues\(\{[^}]*'prefs-quickinsert'/.test(ui));
  ok('补行不会混进读出的正文 / 存档，退格不标脏', /function getValue\(\)[\s\S]{0,500}phantomValid\(\)/.test(edj) && /i === phantom && !v && phantomValid\(\)/.test(edj) && /function load\(text, path, name\) \{\s*phantom = -1;/.test(edj) && /function restoreDoc\(snap\) \{\s*phantom = -1;/.test(edj));
  ok('恢复默认连「跟随系统」一起重置', /RESET_APPEARANCE = \[[^\]]*'followSystem', 'lightTheme', 'darkTheme'/.test(ui));
  ok('深 / 浅主题下拉的兜底各自是 night / github', /sid === 'prefs-theme-dark' \? 'night'/.test(ui));
  ok('空白页引导跟「@ 快速插入」开关走', /pref\.quickInsert !== false \? _T\('开始写作… 输入 @ 快速插入'\) : _T\('开始写作…'\)/.test(ui));
  ok('换绑文稿不会被当成「删除」而丢掉标签', /var rebinding = false/.test(read('native/document.swift')) && /!tabId\.isEmpty && !rebinding/.test(read('native/document.swift')) && /old\.rebinding = true/.test(sw3));
  ok('引导和新设置有英文', /"开始写作…/.test(read('app/js/lang/en.js')) && /"浅色时用"/.test(read('app/js/lang/en.js')) && /"深色时用"/.test(read('app/js/lang/en.js')));
}

console.log('侧栏文件操作同步标签');
{
  const w = read('app/js/workbench.js'), ui = read('app/js/ui.js');
  ok('移动 / 重命名正向操作都调 followTabs', (w.match(/followTabs\(/g) || []).length >= 5);
  ok('删除通知 A.removed', /A\.removed\(path\)/.test(w));
  ok('适配器提供 retarget / removed', /retarget: function \(from, to\)/.test(ui) && /removed: function \(p\)/.test(ui));
  ok('文件夹改名连带里面打开的标签', /function underPath\(p, base\)/.test(ui) && /indexOf\(base \+ '\/'\) === 0/.test(ui));
}

console.log('CSS 契约');
{
  const css = read('app/css/app.css');
  ok('代码块 pre 撑满且不撑破版心', /\.blk\.code \.code-body pre \{ flex: 1 1 0; min-width: 0; \}/.test(css));
  ok('Gothic 引用线画在 blockquote 上', /html\[data-theme="gothic"\] \.blk\.quote blockquote \{ border-left-color/.test(css));
  ok('不再有外层 .blk.quote 的失效规则', !/html\[data-theme="gothic"\] \.blk\.quote \{/.test(css));
  ['night', 'gothic'].forEach(t => ok(t + ' 声明 color-scheme: dark',
    new RegExp('html\\[data-theme="' + t + '"\\] \\{\\s*color-scheme: dark').test(css)));
  ok('默认 color-scheme: light', /:root \{\s*color-scheme: light/.test(css));
  const FB = 'calc(var(--base-size, 15.5px) * .83)';
  ok('源码模式字号跟代码字号与缩放', css.indexOf('font-size: calc(var(--code-size, ' + FB + ') * var(--zoom, 1))') >= 0 && /#source-area, #source-hl \{[^}]*--code-size/.test(css));
  ok('分栏字号与行高同步缩放', css.indexOf('font-size: calc(var(--code-size, ' + FB + ') * var(--zoom, 1)); line-height: calc(var(--code-size, ' + FB + ') * var(--zoom, 1) * 1.68)') >= 0);
  ok('applyZoom 同步 --zoom', /setProperty\('--zoom'/.test(read('app/js/ui.js')));
}

console.log('快捷键表 / 残留');
{
  const K = require(path.join(ROOT, 'app/js/keys.js'));
  const a = K.get('strict');
  ok('严格模式进了可配置表（无默认键）', !!a && a.key === '', JSON.stringify(a));
  ok('commands.js 有 strict 命令', /'strict': function \(\) \{ if \(UI\(\)\.toggleStrict\)/.test(read('app/js/commands.js')));
  ok('原生菜单是 cmd(... id: "strict")', /cmd\(viewMenu, L\("严格模式"\), id: "strict"\)/.test(read('native/main.swift')));
  const ui = read('app/js/ui.js');
  ['tb-export', 'tb-source', 'tb-split'].forEach(id => ok('ui.js 不再引用已移除的 #' + id, ui.indexOf(id) < 0));
  const en = read('app/js/lang/en.js');
  ok('英文分栏提示是 ⌥⌘/', en.indexOf('⌥⌘/ 切回": "Split view: edit on the left, live preview on the right · ⌥⌘/ to switch back') >= 0 && en.indexOf('⌘⇧L to switch back') < 0);
  ok('侧栏删除保留脏标签的提示有英文', en.indexOf('"文件已移到废纸篓，但标签里还有未保存的修改；保存会重新创建这个文件"') >= 0);
  ok('取色器默认可点（不再按 bg 禁用）', !/el\.disabled = !bg/.test(ui) && !/this\.disabled = false/.test(ui));
  ok('用户主题 CSS 注入后再同步原生外观', /el\.textContent = css;[\s\S]{0,400}syncNativeView\(true\)/.test(ui));
  ok('侧栏删除不进重开历史', /closeTab\(t\.id, true, \{ skipClosed: true \}\)/.test(ui) && /!\(opt && opt\.skipClosed\)/.test(ui));
  const css = read('app/css/app.css');
  ok('源码/分栏字号兜底跟正文字号', !/var\(--code-size, 1[23](\.5)?px\)/.test(css));
  const sw2 = read('native/main.swift');
  ok('侧栏改名 / 移动会迁移文件编码记录', /case "rename":[\s\S]{0,700}migrateEncodings\(from: src\.path, to: dst\.path\)/.test(sw2) && /try fm\.moveItem\(at: src, to: dst\)\s*migrateEncodings/.test(sw2));
  ok('迁移覆盖文件夹前缀', /func migrateEncodings[\s\S]{0,300}hasPrefix\(prefix\)/.test(sw2));
  ok('自定义主题说明里 </code> 后没有多余空格', /<\/code>覆盖变量即可。/.test(read('app/index.html')) && en.indexOf('分栏：源码 + 实时预览 (⌘⇧L)') < 0);
  ok('Info.plist 版权已规范', !/FW 自研/.test(read('native/Info.plist')) && /MIT/.test(read('native/Info.plist')));
  ok('分栏提示写对了切回键', /⌥⌘\/ 切回/.test(ui) && !/⌘⇧L 切回/.test(ui + read('app/js/lang/en.js')));
}

console.log('关于窗口 / LICENSE 资源 / README 署名');
{
  const sw = read('native/main.swift');
  const l10n = read('native/l10n.swift');
  const plist = read('native/Info.plist');
  const build = read('build.sh');
  const enReadme = read('README.md');
  const zhReadme = read('README.zh-CN.md');
  ok('关于窗口不再显示 OpenTypora 链接', !/opentypora|基于 OpenTypora/.test(sw + l10n));
  ok('关于窗口版权为 Scripleaf contributors · MIT License', /Copyright © 2026 Scripleaf contributors · MIT License/.test(plist));
  ok('构建脚本复制并校验 LICENSE 资源', /cp "\$ROOT\/LICENSE" "\$APP\/Contents\/Resources\/LICENSE"/.test(build) && /cmp -s "\$ROOT\/LICENSE" "\$APP\/Contents\/Resources\/LICENSE"/.test(build));
  ok('README 不再包含改名迁移和第三方组件声明', !/原名 Typoleaf|Bundled third-party components|内置第三方组件|唯一第三方依赖/.test(enReadme + zhReadme));
}

console.log('原生侧：菜单勾选 / 主题菜单 / 窗口外观');
{
  const sw = read('native/main.swift'), br = read('app/js/bridge.js'), ui = read('app/js/ui.js');
  ok('bridge.viewState 带 extra', /viewState: function \(focus, typewriter, extra\)/.test(br));
  ['source', 'split', 'sidebar', 'strict'].forEach(id =>
    ok('菜单项「' + id + '」按状态打勾', new RegExp('case KEY_ID_PREFIX \\+ "' + id + '": item\\.state').test(sw)));
  ok('当前主题在「主题」菜单里打勾', /raw\.hasPrefix\(KEY_ID_PREFIX \+ "theme-"\)/.test(sw));
  ok('自定义主题进菜单', /func rebuildUserThemeItems\(\)/.test(sw) && /menuUserTheme/.test(sw) && /ScripleafCmd\.setTheme/.test(sw));
  ok('窗口外观跟主题深浅', /func applyWindowAppearance\(\)/.test(sw) && /window\.appearance = NSAppearance\(named:/.test(sw));
  ok('viewState 收齐新字段', ['source', 'split', 'sidebar', 'strict', 'theme', 'dark', 'userThemes'].every(k => sw.indexOf('params["' + k + '"]') >= 0));
  ok('前端只在状态变化时才发（签名去重）', /if \(sig === nativeSig\) return;/.test(ui));
  ok('换主题后重新读 color-scheme', /requestAnimationFrame\(function \(\) \{ syncNativeView\(true\); \}\)/.test(ui));
}

console.log('导出长图 / 源码导出 / 新建文件夹 / 预览沙箱 / 加固修复');
{
  const css = read('app/css/app.css');
  const ed = read('app/js/editor.js');
  const ui = read('app/js/ui.js');
  const br = read('app/js/bridge.js');
  const ws = read('native/workspace.swift');
  const sw = read('native/main.swift');

  ok('长图打印解除 #shell/#main/#editor-scroll 裁剪',
    css.indexOf('html:has(body.printing), body.printing { height: auto; overflow: visible; }') >= 0 &&
    css.indexOf('body.printing #editor-scroll { flex: none; height: auto; overflow: visible; }') >= 0);
  ok('源码模式打印/截长图时临时切回 #editor 并隐藏源码区',
    css.indexOf('body.printing.source-mode #editor { display: block !important; }') >= 0 &&
    /body\.printing\.source-mode #source-area[\s\S]{0,60}display: none !important;/.test(css));
  ok('整页截图保留版心边距和最大宽度（snapshotting）',
    css.indexOf('body.printing.snapshotting #editor { padding: 36px 48px; max-width: var(--content-width); }') >= 0);
  ok('snapshotPage 同时加减 printing 与 snapshotting',
    sw.indexOf("document.body.classList.add('printing', 'snapshotting')") >= 0 &&
    sw.indexOf("document.body.classList.remove('printing', 'snapshotting')") >= 0);

  ok('源码模式导出 HTML 走源码现渲染',
    ed.indexOf('if (st.sourceMode && SRCAREA) return renderHtmlSnapshot(SRCAREA.value);') >= 0);
  ok('Editor 暴露 syncSourceModel 且不误标脏',
    /function syncSourceModel\(\) \{\s*if \(st\.sourceMode && SRCAREA\) \{\s*st\.model = MD\.parse\(SRCAREA\.value\);/.test(ed) &&
    /syncSourceModel: syncSourceModel/.test(ed));
  ok('PDF 和图片导出都调用 withRenderedPreview / syncRenderedPreview（含源码模式同步）',
    /function syncRenderedPreview\(\)[\s\S]{0,250}Editor\.syncSourceModel\(\)/.test(ui) &&
    /function exportPDF\([\s\S]{0,1000}withRenderedPreview\(function \(\)/.test(ui) &&
    /function exportImage[\s\S]{0,400}withRenderedPreview\(function \(\)/.test(ui));

  ok('WorkspaceTree.scan 默认保留既有空目录忽略行为并支持 keepEmpty',
    ws.indexOf('static func scan(_ url: URL, keepEmpty: Set<String> = []) -> [Node]') >= 0 &&
    ws.indexOf('keepEmpty.contains(e.standardizedFileURL.path)') >= 0);
  ok('新建文件夹跟踪到 createdFolders 并在改名/移动/删除/恢复时同步',
    sw.indexOf('var createdFolders = Set<String>()') >= 0 &&
    sw.indexOf('func scanWorkspace(_ url: URL) -> [Node]') >= 0 &&
    sw.indexOf('createdFolders.insert(target.standardizedFileURL.path)') >= 0 &&
    (sw.match(/migrateCreatedFolders\(from: src\.path, to: dst\.path\)/g) || []).length >= 2 &&
    sw.indexOf('removeCreatedFolders(under: p)') >= 0);

  ok('文档打开仍授权自身目录，但 Bridge 不再接受内容驱动的目录白名单',
    br.indexOf('allowMedia:') < 0 &&
    sw.indexOf('case "allowMedia":') < 0 &&
    sw.indexOf('func allowDocumentMedia(filePath: String, content: String)') >= 0 &&
    /case "ready":[\s\S]{0,600}allowDocumentMedia/.test(sw) &&
    /case "readFile":[\s\S]{0,260}allowDocumentMedia/.test(sw));
  const choose = sw.slice(sw.indexOf('case "chooseFolder":'), sw.indexOf('case "imgImport":'));
  ok('前端只解析图片路径；额外图片目录必须经原生文件夹选择器确认',
    ui.indexOf('Bridge.allowMedia') < 0 && ui.indexOf('syncMediaDirs') < 0 && ui.indexOf('scheduleMediaSync') < 0 &&
    /function setBase\(path, content\)[\s\S]{0,600}ImgMan\.rootDir/.test(ui) &&
    choose.indexOf('NSOpenPanel()') >= 0 && choose.indexOf('panel.beginSheetModal') >= 0 &&
    choose.indexOf('guard resp == .OK, let url = panel.url') < choose.indexOf('self.previewImages.allowDirectory(url)'));
  ok('HTML 嵌图导出复用 readLocalBinary 解析 typora-root-url',
    /readLocalBinary\(src\)\.then\(function \(r\) \{[\s\S]{0,120}Export\.dataUri/.test(ui) &&
    /function readLocalBinary\(src\)[\s\S]{0,400}ImgMan\.absOf/.test(ui));

  ok('openUrl 协议小写化判断',
    sw.indexOf('["http", "https", "mailto"].contains((u.scheme ?? "").lowercased())') >= 0);
  ok('自定义导出命令写临时文件失败时清理 tmpDir',
    /try content\.write\(to: srcUrl[\s\S]{0,120}try\? FileManager\.default\.removeItem\(at: tmpDir\)/.test(sw));

  const ex = read('app/js/export.js');
  ok('打印与导出关闭聚焦模式淡化及光标高亮条',
    css.indexOf('body.printing.focus-mode #editor .blk { opacity: 1 !important; transition: none !important; }') >= 0 &&
    css.indexOf('body.printing .caret-line { opacity: 0 !important; transition: none !important; }') >= 0);
  ok('正在块编辑态导出时现渲染源码而非吐出 textarea，导出 PDF/图/打印退出编辑态',
    ed.indexOf('if (st.editing >= 0) return renderHtmlSnapshot(getValue());') >= 0 &&
    /function syncRenderedPreview\(\)[\s\S]{0,280}Editor\.exitEdit\(\)/.test(ui));
  ok('⌘P 与 ScripleafCmd.print 经由 printDoc 同步视图并等待打印面板完成后清理 printing',
    /function printDoc\(\)[\s\S]{0,400}classList\.add\('printing'\)[\s\S]{0,200}classList\.remove\('printing'\)/.test(ui) &&
    /if \(k === 'p'\) \{ e\.preventDefault\(\); printDoc\(\); return; \}/.test(ui) &&
    /print: printDoc/.test(ui) &&
    sw.indexOf('printOperationDidRun(_') >= 0);
  ok('HTML 保留 file:// 引用解析，导出读取与预览共用授权边界',
    ex.indexOf('var includeFile = !!(opt && opt.includeFile);') >= 0 &&
    ui.indexOf('Export.imageRefs(html, { includeFile: true })') >= 0 &&
    sw.indexOf('previewImages.imageFile(at: request)') >= 0 &&
    /func documentDidMove[\s\S]{0,700}allowDocumentMedia/.test(sw));

  const sp = read('app/js/split.js'), dg = read('app/js/diagram.js');
  ok('源码与分栏模式下大纲点击跳转与滚动同步有效',
    /focusBlock: function \(i\)[\s\S]{0,400}Split\.focusBlock\(i\)[\s\S]{0,400}scrollTextareaTo\(SRCAREA/.test(ed) &&
    /function focusBlock\(i\)[\s\S]{0,260}jumpToSource\(i\)/.test(sp) &&
    /function syncOutlineByScroll\(\)[\s\S]{0,400}activeOutlineIndex/.test(ui));
  ok('导出前对未完成 Mermaid 图异步等待（Diagram.renderWait / exportHTMLWith / withRenderedPreview）',
    dg.indexOf('function renderWait(root)') >= 0 &&
    ed.indexOf('exportHTMLWith: function (cb)') >= 0 &&
    /function withRenderedPreview\(fn\)[\s\S]{0,200}Diagram\.renderWait/.test(ui));
  ok('原生与前端支持 Finder 一次打开多个文件并排队序列化打开',
    sw.indexOf('var pendingOpens: [String] = []') >= 0 &&
    sw.indexOf('handleExternalOpens(') >= 0 &&
    sw.indexOf('result["extraOpens"]') >= 0 &&
    ui.indexOf('handleExternalOpens: openExternalList') >= 0);
}

console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
