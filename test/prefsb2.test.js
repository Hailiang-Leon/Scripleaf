// prefsb2.test.js —— 偏好设置第二批里能脱离 DOM 验证的部分
//   换行符（eol.js）、行内公式开关、文件树排序 / 排除、最近文件开关、
//   图片路径加 ./ 与转义（含转义路径还原）。纯 Node，不需要 WKWebView。
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EOL = require(path.join(ROOT, 'app/js/eol.js'));
const MD = require(path.join(ROOT, 'app/js/md.js'));
const Inline = require(path.join(ROOT, 'app/js/inline.js'));
const I = require(path.join(ROOT, 'app/js/imgman.js'));

// workbench.js 是浏览器脚本（挂 window.Workbench），给它一个最小的 window / localStorage
const store = {};
global.window = global.window || {};
global.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; }
};
window.localStorage = global.localStorage;
const wbSrc = fs.readFileSync(path.join(ROOT, 'app/js/workbench.js'), 'utf8');
let W = null;
try {
  const mod = { exports: {} };
  new Function('module', 'exports', 'window', 'localStorage', 'document', wbSrc)(mod, mod.exports, window, localStorage, undefined);
  W = window.Workbench || mod.exports;
} catch (e) { console.log('workbench 加载失败：' + e.message); }

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), 'got: ' + JSON.stringify(a) + '  want: ' + JSON.stringify(b)); }

console.log('换行符');
{
  eq('LF 文件', EOL.sniff('a\nb\n'), 'lf');
  eq('CRLF 文件', EOL.sniff('a\r\nb\r\n'), 'crlf');
  eq('混合以多数为准（CRLF 多）', EOL.sniff('a\r\nb\r\nc\n'), 'crlf');
  eq('混合以多数为准（LF 多）', EOL.sniff('a\r\nb\nc\n'), 'lf');
  eq('没有换行算 LF', EOL.sniff('abc'), 'lf');
  eq('读入折成 LF（含单独的 \\r）', EOL.toLF('a\r\nb\rc\n'), 'a\nb\nc\n');
  eq('写回 CRLF', EOL.apply('a\nb\n', 'crlf'), 'a\r\nb\r\n');
  eq('写回 CRLF 不会叠成 \\r\\r\\n', EOL.apply('a\r\nb\n', 'crlf'), 'a\r\nb\r\n');
  eq('写回 LF', EOL.apply('a\r\nb', 'lf'), 'a\nb');
  eq('保持原样：用文件自己的', EOL.choose('keep', 'crlf', 'lf'), 'crlf');
  eq('保持原样：新文件用默认', EOL.choose('keep', '', 'crlf'), 'crlf');
  eq('一律 LF', EOL.choose('lf', 'crlf', 'crlf'), 'lf');
  eq('一律 CRLF', EOL.choose('crlf', 'lf', 'lf'), 'crlf');
  const src = '# 标题\r\n\r\n- a\r\n- b\r\n';
  eq('CRLF 文件读入→写回逐字节不变', EOL.apply(EOL.toLF(src), EOL.choose('keep', EOL.sniff(src), 'lf')), src);
  const mixed = 'a\r\nb\nc\r';
  eq('保持原样保留混合换行', EOL.forSave('a\nb\nc\n', 'keep', mixed, 'lf'), mixed);
  eq('保持原样保留单独 CR', EOL.forSave('a\nb\n', 'keep', 'a\rb\r', 'lf'), 'a\rb\r');
  eq('插入一行仍保留后续各行的换行', EOL.forSave('a\nx\nb\nc\n', 'keep', mixed, 'lf'),
    'a\r\nx\r\nb\nc\r');
  eq('指定 LF 仍统一换行', EOL.forSave(mixed, 'lf', mixed, 'crlf'), 'a\nb\nc\n');
  const lf = EOL.toLF(src);
  eq('折成 LF 后解析再序列化无损', MD.serialize(MD.parse(lf)), lf);
}

console.log('\n行内公式开关');
{
  MD.setStrict(false);
  ok('默认 $x$ 是公式', /math-inline/.test(MD.renderBlocks(MD.parse('a $x^2$ b').blocks, true)));
  MD.setExt({ math: false });
  const h = MD.renderBlocks(MD.parse('a $x^2$ b').blocks, true);
  ok('关掉后不再是公式', !/math-inline/.test(h));
  ok('关掉后 $ 原样显示', h.indexOf('$x') >= 0);
  ok('关掉后导出 token 也不是公式', !Inline.tokenize('a $x$ b').some(t => t.t === 'math'));
  ok('块级 $$ 不受影响', MD.parse('$$\nx\n$$\n').blocks.some(b => b.type === 'math'));
  MD.setExt({ math: true });
  MD.setStrict(true);
  ok('严格模式不关行内公式', /math-inline/.test(MD.renderBlocks(MD.parse('a $x$ b').blocks, true)));
  MD.setStrict(false);
}

console.log('\n文件树排序 / 排除');
if (!W || !W.arrangeTree) { ok('Workbench.arrangeTree 可用', false); }
else {
  const tree = [
    { name: 'b-dir', path: '/r/b-dir', type: 'dir', mtime: 5, children: [
      { name: 'x.md', path: '/r/b-dir/x.md', type: 'file', mtime: 5 }] },
    { name: 'archive', path: '/r/archive', type: 'dir', mtime: 1, children: [
      { name: 'old.md', path: '/r/archive/old.md', type: 'file', mtime: 1 }] },
    { name: 'note10.md', path: '/r/note10.md', type: 'file', mtime: 3 },
    { name: 'note2.md', path: '/r/note2.md', type: 'file', mtime: 9 },
    { name: 'draft-a.md', path: '/r/draft-a.md', type: 'file', mtime: 7 }
  ];
  const names = t => t.map(n => n.name);
  eq('按名称、文件夹在前（数字按大小）', names(W.arrangeTree(tree, {})),
    ['archive', 'b-dir', 'draft-a.md', 'note2.md', 'note10.md']);
  eq('按名称降序', names(W.arrangeTree(tree, { order: 'desc' })),
    ['b-dir', 'archive', 'note10.md', 'note2.md', 'draft-a.md']);
  eq('按修改时间', names(W.arrangeTree(tree, { sort: 'mtime' })),
    ['archive', 'b-dir', 'note10.md', 'draft-a.md', 'note2.md']);
  eq('文件夹不排前面时混排', names(W.arrangeTree(tree, { sort: 'mtime', foldersFirst: false })),
    ['archive', 'note10.md', 'b-dir', 'draft-a.md', 'note2.md']);
  ok('不改入参', tree[0].children.length === 1 && tree.length === 5);
}

console.log('\n最近文件开关');
if (W && W.setRecordRecent && W.addRecent) {
  W.setRecordRecent(false);
  W.addRecent('/r/a.md', 'a.md');
  ok('关掉时不记录', !(store['scripleaf.recent'] || '').includes('/r/a.md'));
  W.setRecordRecent(true);
  W.addRecent('/r/a.md', 'a.md');
  ok('打开后照常记录', (store['scripleaf.recent'] || '').includes('/r/a.md'));
} else ok('Workbench 最近文件接口可用', false);

console.log('\n图片路径');
{
  const ctx = I.context('/u/doc/note.md', '');
  I.setOptions({ dir: 'assets', relative: true, dotSlash: false, escape: false });
  eq('默认', I.newHref('/u/doc/assets/a b.png', ctx), 'assets/a b.png');
  I.setOptions({ dotSlash: true });
  eq('加 ./', I.newHref('/u/doc/assets/a.png', ctx), './assets/a.png');
  eq('../ 开头的不加', I.newHref('/u/pic/a.png', ctx), '../pic/a.png');
  I.setOptions({ dotSlash: false, escape: true });
  eq('转义空格与中文', I.newHref('/u/doc/assets/图 1.png', ctx), 'assets/%E5%9B%BE%201.png');
  eq('转义括号', I.newHref('/u/doc/assets/a(1).png', ctx), 'assets/a%281%29.png');
  I.setOptions({ escape: false });
  const image = '![plot](assets/plot.png "caption" =200x100)';
  eq('跨目录另存为保留原图片及尺寸',
    I.saveImageContext(image, '/ws/old/note.md', '/ws/new/note.md', '', {}).content,
    '![plot](../old/assets/plot.png "caption" =200x100)');
  const stage = '/tmp/scripleaf-assets';
  const temp = stage + '/image.png';
  eq('首次保存识别待复制的临时图片',
    I.saveImageContext('![](' + temp + ')', '', '/ws/note.md', stage, {}).pending, [temp]);
  eq('首次保存使用已复制的图片路径',
    I.saveImageContext('![](' + temp + ')', '', '/ws/note.md', stage, { [temp]: '/ws/assets/image-2.png' }).content,
    '![](assets/image-2.png)');
  eq('另存为不改围栏示例',
    I.saveImageContext('```md\n' + image + '\n```', '/ws/old/note.md', '/ws/new/note.md', '', {}).content,
    '```md\n' + image + '\n```');
  eq('转义过的引用能还原成真实路径', I.absOf('assets/%E5%9B%BE%201.png', ctx), '/u/doc/assets/图 1.png');
  eq('含 % 但不是合法转义的保持原样', I.absOf('assets/100%.png', ctx), '/u/doc/assets/100%.png');
  const referenceImage = '![Plot][p]\r\n\r\n[p]: assets/plot.png "caption"\n';
  eq('另存为保留引用式图片与混合换行',
    I.saveImageContext(referenceImage, '/ws/old/note.md', '/ws/new/note.md', '', {}).content,
    '![Plot][p]\r\n\r\n[p]: ../old/assets/plot.png "caption"\n');
  eq('另存为不改行内代码里的示例',
    I.saveImageContext('`' + image + '`', '/ws/old/note.md', '/ws/new/note.md', '', {}).content,
    '`' + image + '`');
}

console.log('\nBridge + EOL 参数透传');
{
  const brSrc = fs.readFileSync(path.join(ROOT, 'app/js/bridge.js'), 'utf8');
  const posted = [];
  const brWin = {
    webkit: { messageHandlers: { bridge: { postMessage: m => posted.push(m) } } }
  };
  const B = new Function('TLEol', 'window', brSrc + '; return Bridge;')(EOL, brWin);
  B.setEol('crlf', 'crlf');
  B.save('/tmp/doc.md', 'a\nb', true, 'rev-1');
  const sMsg = posted[posted.length - 1];
  eq('Bridge.save 透传 requireExisting/expectedRevision 且转换换行符',
    [sMsg.method, sMsg.params.path, sMsg.params.content, sMsg.params.requireExisting, sMsg.params.expectedRevision],
    ['save', '/tmp/doc.md', 'a\r\nb', true, 'rev-1']);

  B.saveAs('out.md', 'x\ny', '/tmp/src.md', ['/tmp/other.md']);
  const saMsg = posted[posted.length - 1];
  eq('Bridge.saveAs 透传 sourcePath/otherPaths 且转换换行符',
    [saMsg.method, saMsg.params.name, saMsg.params.content, saMsg.params.sourcePath, saMsg.params.otherPaths],
    ['saveAs', 'out.md', 'x\r\ny', '/tmp/src.md', ['/tmp/other.md']]);

  B.docState('', 'note', false, 't1', 'note.txt');
  const dsMsg = posted[posted.length - 1];
  eq('Bridge.docState 透传 fileName', [dsMsg.method, dsMsg.params.name, dsMsg.params.fileName], ['docState', 'note', 'note.txt']);
}

console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
