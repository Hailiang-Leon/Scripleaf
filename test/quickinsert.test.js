// @ 快速插入：触发判定、筛选、插入落点
const QI = require('../app/js/quickinsert.js');
let pass = 0, fail = 0;
function eq(a, b, name) { const ok = JSON.stringify(a) === JSON.stringify(b); ok ? pass++ : (fail++, console.log('FAIL', name, JSON.stringify(a), JSON.stringify(b))); }
const T = QI.triggerAt;

// 触发：只在行首
eq(T('@', 1), { start: 0, query: '' }, '空行 @');
eq(T('abc\n@ta', 7), { start: 4, query: 'ta' }, '第二行行首');
eq(T('  @h', 4), { start: 2, query: 'h' }, '缩进后');
eq(T('a@b.com', 7), null, '邮箱不触发');
eq(T('hi @user', 8), null, '行中不触发');
eq(T('@a b', 4), null, '敲了空格就结束');
eq(T('    @x', 6), null, '缩进 4 格是代码块，不触发');
eq(T('@@', 2), null, '连续 @');

// 围栏
eq(QI.inFence('```js\n@', 7), true, '围栏内');
eq(QI.inFence('```js\ncode\n```\n@', 16), false, '围栏已闭合');
eq(QI.inFence('~~~\n@', 5), true, '波浪围栏');

// 筛选
const ids = r => r.map(x => x.id);
eq(QI.filter('').length, QI.ITEMS.length, '空查询给全部');
eq(ids(QI.filter('h1'))[0], 'h1', 'h1 排第一');
eq(ids(QI.filter('table')), ['table'], 'table');
eq(ids(QI.filter('表格')), ['table'], '中文名');
eq(ids(QI.filter('math'))[0], 'math', 'math');
eq(ids(QI.filter('code')).indexOf('code') >= 0, true, 'code 在内');
eq(ids(QI.filter('code'))[0], 'code', 'code 排前面');
eq(QI.filter('zzzz').length, 0, '无匹配');
eq(ids(QI.filter('TODO')), ['todo'], '大小写不敏感');
eq(QI.filter('列表').length >= 3, true, '列表有 3 种');

// 插入
let r = QI.apply('@h1', 0, 3, QI.ITEMS.find(i => i.id === 'h1'));
eq(r, { value: '# ', caret: 2 }, 'h1 落点');
r = QI.apply('前\n@code', 2, 7, QI.ITEMS.find(i => i.id === 'code'));
eq(r.value, '前\n```\n\n```', 'code 文本');
eq(r.caret, 6, 'code 光标在两围栏之间');
r = QI.apply('@x', 0, 2, QI.ITEMS.find(i => i.id === 'math'));
eq(r.value, '$$\n\n$$', 'math 文本');
eq(r.caret, 3, 'math 光标');
r = QI.apply('@fn tail', 0, 3, QI.ITEMS.find(i => i.id === 'footnote'));
eq(r.value, '[^]:  tail', '脚注保留后文');
eq(r.caret, 2, '脚注光标在 [^ 之后');
eq(QI.ITEMS.every(i => i.text.split('‸').length <= 2), true, '每条最多一个光标标记');
eq(new Set(QI.ITEMS.map(i => i.id)).size, QI.ITEMS.length, 'id 不重复');
console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
