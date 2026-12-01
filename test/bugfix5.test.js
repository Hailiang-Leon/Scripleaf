// bugfix5.test.js — regression coverage for cross-block deletion, moves, links and mixed EOL.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const MD = require(path.join(ROOT, 'app/js/md.js'));
const W = require(path.join(ROOT, 'app/js/workbench.js'));
const I = require(path.join(ROOT, 'app/js/imgman.js'));
const E = require(path.join(ROOT, 'app/js/eol.js'));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function eq(name, actual, expected) {
  ok(name, actual === expected, JSON.stringify(actual) + ' ≠ ' + JSON.stringify(expected));
}

console.log('跨块删除不会吞掉未选中的后续内容');
{
  const text = 'Para one\n\n```js\nline1\nline2\n```\n\nAfter para\n\nLast para';
  const model = MD.parse(text);
  const code = model.blocks.findIndex(b => b.type === 'code');
  const result = MD.deleteCrossSelection(model, { i: code - 1, off: 4 }, { i: code, off: model.blocks[code].raw.indexOf('line2') });
  const reparsed = MD.parse(MD.serialize(result));
  ok('删除后后续段落仍是普通段落', reparsed.blocks.some(b => b.type === 'para' && b.raw === 'After para'), JSON.stringify(reparsed.blocks.map(b => [b.type,b.raw])));
  ok('后续段落文字仍完整', reparsed.blocks.some(b => b.raw.includes('Last para')) && !reparsed.blocks.some(b => b.type === 'code' && b.raw.includes('After para')));
}

console.log('跨块围栏边界');
{
  const src = 'Before\n\n```js\nfirst\nsecond\n```\n\nAfter';
  const m = MD.parse(src);
  let r = MD.deleteCrossSelection(m, {i:0, off:0}, {i:1, off:0});
  eq('未选中代码块时完整保留围栏', MD.serialize(r), src.slice(src.indexOf('```js')));
  r = MD.deleteCrossSelection(m, {i:1, off:m.blocks[1].raw.indexOf('second')}, {i:2,off:2});
  ok('从代码内删向后段不留下未闭合围栏', !MD.parse(MD.serialize(r)).blocks.some(b => b.type === 'code' && b.unclosed));
  const stale = MD.parse(src);
  delete stale.blocks[1].type;
  r = MD.deleteCrossSelection(stale, {i:0, off:0}, {i:1,off:stale.blocks[1].raw.indexOf('second')});
  r = MD.deleteCrossSelection(m, {i:1, off:m.blocks[1].raw.length}, {i:2, off:2});
  eq('选区从闭合围栏之后开始时不重复补围栏', MD.serialize(r), 'Before\n\n```js\nfirst\nsecond\n```ter');
  r = MD.deleteCrossSelection(m, {i:1, off:m.blocks[1].raw.indexOf('second')}, {i:2, off:2});
  eq('从代码内删到后段：补闭合围栏、后段文字另起', MD.serialize(r), 'Before\n\n```js\nfirst\n```\n\nter');
  ok('raw 更新后的无类型块同样保护后续正文', !MD.parse(MD.serialize(r)).blocks.some(b => b.type === 'code' && b.raw.includes('After')));
}

console.log('改名只更新实际解析到目标笔记的 wiki 引用');
{
  const notes = [
    { path: '/ws/client/Index.md', content: '[[Plan]] and [[research/Plan]]' },
    { path: '/ws/client/Plan.md', content: 'client' },
    { path: '/ws/research/Plan.md', content: 'research' }
  ];
  const r = W.rewriteRefsForMove(notes, '/ws/research/Plan.md', '/ws/research/Experiment.md', '/ws');
  const index = r.changed.find(n => n.path === '/ws/client/Index.md');
  eq('client/Index 的裸 [[Plan]] 不改', index && index.content, '[[Plan]] and [[research/Experiment]]');
}

console.log('跨目录另存为保留 Markdown 相对链接目标');
{
  const src = '[Project](./project.md) and [Anchor](../shared.md#top)';
  eq('普通相对链接随目标文件路径迁移',
    I.saveImageContext(src, '/ws/a/note.md', '/ws/b/note.md', '', {}).content,
    '[Project](../a/project.md) and [Anchor](../shared.md#top)');
  eq('改写后链接仍定位到旧文件目标', W.resolveLink('../a/project.md', '/ws/b/note.md', '/ws'), '/ws/a/project.md');
  const fenced = '```md\r\n![](assets/chart.png)\r\n';
  eq('CRLF 未闭合围栏示例不被改写',
    I.saveImageContext(fenced, '/ws/a/note.md', '/ws/b/note.md', '', {}).content, fenced);
}

console.log('混合换行多处编辑保留未修改行的原始换行');
{
  const original = 'A\nB\rC\r\nD\nE';
  const edited = 'A\nX\nB\nC\nY\nD\nE';
  eq('两个不同位置插入时 B、C 原有换行不漂移', E.forSave(edited, 'keep', original, 'lf'), 'A\nX\nB\rC\r\nY\nD\nE');
}

console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
