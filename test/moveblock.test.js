// moveblock.test.js —— ⌥↑ / ⌥↓：整块换位、表格行换位（纯 Node）
const vm = require('vm'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const T = require(path.join(ROOT, 'app/js/commands.js'));
const ctx = { console, window: {} }; ctx.self = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js/md.js'), 'utf8') + ';this.__MD=MD', ctx);
const parse = ctx.__MD.parse;
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a) + ' ≠ ' + JSON.stringify(b)); }

console.log('整块换位');
{
  const v = '# 标题\n\n第一段\n\n第二段\n\n第三段\n';
  let s = v.indexOf('第二段') + 1;
  let r = T.moveBlock(v, s, s, -1, parse);
  eq('第二段上移', r.v, '# 标题\n\n第二段\n\n第一段\n\n第三段\n');
  eq('光标跟着走', r.v.slice(r.s - 1, r.s + 2), '第二段'.slice(0, 3));
  ok('光标仍在「第二段」里', r.v.slice(0, r.s).endsWith('第') && r.v.slice(r.s).startsWith('二段'));
  r = T.moveBlock(v, s, s, 1, parse);
  eq('第二段下移', r.v, '# 标题\n\n第一段\n\n第三段\n\n第二段\n');
  ok('下移后光标仍在第二段', r.v.slice(0, r.s).endsWith('第') && r.v.slice(r.s).startsWith('二段'));
  eq('第一块上移到头', T.moveBlock(v, 1, 1, -1, parse), { edge: true });
  eq('最后一块下移到头', T.moveBlock(v, v.indexOf('第三段'), v.indexOf('第三段'), 1, parse), { edge: true });
  eq('没在编辑（s<0）什么也不做', T.moveBlock(v, -1, -1, 1, parse), null);
}
{
  const v = '甲\n\n```js\nlet a\n\nlet b\n```\n\n乙\n';
  const s = v.indexOf('let a');
  const r = T.moveBlock(v, s, s, 1, parse);
  eq('带空行的代码块整块下移', r.v, '甲\n\n乙\n\n```js\nlet a\n\nlet b\n```\n'.replace('\n\n乙\n\n', '\n\n乙\n\n'));
}
{
  const v = 'A\n\n\n\nB\n';          // 块间有多个空行：间隔原地不动
  const r = T.moveBlock(v, 0, 0, 1, parse);
  eq('块间空行保持', r.v, 'B\n\n\nA\n'.replace('B\n\n\nA\n', 'B\n\n\n\nA\n'));
}
{
  const v = '前\n\n- a\n- b\n\n后\n';
  const s = v.indexOf('- b');
  const r = T.moveBlock(v, s, s, -1, parse);
  eq('列表整体上移', r.v, '- a\n- b\n\n前\n\n后\n');
}
{
  const v = '一\n\n二\n';
  const r = T.moveBlock(v, 3, 4, -1, parse);
  ok('选区长度保留', r && r.e - r.s === 1, JSON.stringify(r));
}

console.log('\n表格行换位');
{
  const v = '| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 |\n';
  let s = v.indexOf('| 3');
  let r = T.tableMoveRow(v, s + 2, -1);
  eq('中间行上移', r.v, '| a | b |\n| - | - |\n| 3 | 4 |\n| 1 | 2 |\n| 5 | 6 |\n');
  ok('光标跟着那一行', r.v.slice(r.s - 2, r.s + 1) === '| 3'.slice(0, 2) + '3' || r.v.slice(0, r.s).endsWith('| ') );
  eq('光标落在「3」前', r.v.slice(r.s, r.s + 1), '3');
  r = T.tableMoveRow(v, s + 2, 1);
  eq('中间行下移', r.v, '| a | b |\n| - | - |\n| 1 | 2 |\n| 5 | 6 |\n| 3 | 4 |\n');
  eq('光标落在「3」前（下移）', r.v.slice(r.s, r.s + 1), '3');
  eq('第一条数据行不能上移到分隔行之上', T.tableMoveRow(v, v.indexOf('| 1') + 2, -1), { edge: true });
  eq('最后一行下移到头', T.tableMoveRow(v, v.indexOf('| 5') + 2, 1), { edge: true });
  eq('表头不能移', T.tableMoveRow(v, 2, 1), null);
  eq('分隔行不能移', T.tableMoveRow(v, v.indexOf('| -') + 2, 1), null);
  eq('不在表格里返回 null', T.tableMoveRow('普通文字\n', 1, 1), null);
  const w = '前\n\n| a |\n| - |\n| 1 |\n| 2 |\n\n后\n';
  r = T.tableMoveRow(w, w.indexOf('| 2') + 2, -1);
  eq('表格前后有正文也行', r.v, '前\n\n| a |\n| - |\n| 2 |\n| 1 |\n\n后\n');
}

console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
