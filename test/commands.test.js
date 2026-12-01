// commands.test.js —— Typora 式段落 / 格式命令的纯文本变换（CmdText）+ 键位表
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const C = require(path.join(ROOT, 'app/js/commands.js'));

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function eq(name, a, b) { ok(name, a === b, 'got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)); }
// 用 ¦ 标出光标，« » 标出选区（不和 Markdown 的方括号冲突）
function at(str) {
  const s = str.indexOf('«') >= 0 ? str.indexOf('«') : str.indexOf('¦');
  const clean = str.replace(/[¦«»]/g, '');
  const e = str.indexOf('»') >= 0 ? str.indexOf('»') - 1 : s;
  return [clean, s, e];
}
function show(r) {
  if (!r) return null;
  if (r.s === r.e) return r.v.slice(0, r.s) + '¦' + r.v.slice(r.s);
  return r.v.slice(0, r.s) + '«' + r.v.slice(r.s, r.e) + '»' + r.v.slice(r.e);
}
function run(fn, str, ...args) { const [v, s, e] = at(str); return show(fn(v, s, e, ...args)); }

console.log('标题');
eq('⌘2 把正文变二级标题，光标跟着平移', run(C.heading, 'he¦llo', 2), '## he¦llo');
eq('⌘0 把标题变回正文', run(C.heading, '### he¦llo', 0), 'he¦llo');
eq('⌘1 替换已有级别', run(C.heading, '#### x¦', 1), '# x¦');
eq('⌘= 正文 → H6', run(C.headingStep, 'a¦', 1), '###### a¦');
eq('⌘= H3 → H2', run(C.headingStep, '### a¦', 1), '## a¦');
eq('⌘= H1 不再升', run(C.headingStep, '# a¦', 1), '# a¦');
eq('⌘- H2 → H3', run(C.headingStep, '## a¦', -1), '### a¦');
eq('⌘- H6 → 正文', run(C.headingStep, '###### a¦', -1), 'a¦');
eq('⌘- 正文不动', run(C.headingStep, 'a¦', -1), 'a¦');

console.log('表格源码');
{
  const tv = '| A | B |\n|---|---|\n| a1 | b1 |\n| a2 | b2 |';
  const c = C.tableCell(tv, tv.indexOf('b1') + 1);
  eq('⌘E 选中光标所在单元格', tv.slice(c.a, c.b), 'b1');
  eq('⌘E 不在表格里返回 null', C.tableCell('plain | text', 3), null);
  eq('⌘⇧⌫ 删光标所在行，光标落到下一行', run(C.tableDeleteRow, '| A |\n|---|\n| a¦1 |\n| a2 |'), '| A |\n|---|\n¦| a2 |');
  eq('⌘⇧⌫ 删最后一行，光标落到上一行', run(C.tableDeleteRow, '| A |\n|---|\n| a1 |\n| a¦2 |'), '| A |\n|---|\n¦| a1 |');
  eq('⌘⇧⌫ 表头不删', C.tableDeleteRow(tv, 2), null);
  eq('⌘⇧⌫ 普通文字不处理', C.tableDeleteRow('a | b', 1), null);
}

console.log('引用 / 列表');
eq('⌥⌘Q 多行加引用', run(C.toggleQuote, '«a\nb»'), '«> a\n> b»');
eq('⌥⌘Q 已是引用则去掉', run(C.toggleQuote, '«> a\n> b»'), '«a\nb»');
eq('⌥⌘U 无序列表', run(C.setList, '«a\nb»', 'ul'), '«- a\n- b»');
eq('⌥⌘O 有序列表按顺序编号', run(C.setList, '«a\nb\nc»', 'ol'), '«1. a\n2. b\n3. c»');
eq('⌥⌘O 无序换成有序', run(C.setList, '«- a\n- b»', 'ol'), '«1. a\n2. b»');
eq('⌥⌘U 再按一次取消列表', run(C.setList, '«- a\n- b»', 'ul'), '«a\nb»');
eq('⌥⌘X 任务列表', run(C.setList, 'a¦', 'task'), '- [ ] a¦');
eq('任务状态切换', run(C.toggleTaskDone, '- [ ] a¦'), '- [x] a¦');
eq('⌘[ 列表缩进按标记宽度', run(C.indentList, '- a¦', 1), '  - a¦');
eq('⌘[ 有序列表缩进三格', run(C.indentList, '1. a¦', 1), '   1. a¦');
eq('⌘] 反缩进', run(C.indentList, '  - a¦', -1), '- a¦');
eq('非列表行不缩进', run(C.indentList, 'plain¦', 1), 'plain¦');

console.log('行内格式');
eq('⌘B 包选区', run(C.toggleWrap, 'a «b» c', '**', '**', 'x'), 'a **«b»** c');
eq('⌘B 再按去掉（标记在选区外侧）', run(C.toggleWrap, 'a **«b»** c', '**', '**', 'x'), 'a «b» c');
eq('⌘B 去掉（标记在选区内）', run(C.toggleWrap, 'a «**b**» c', '**', '**', 'x'), 'a «b» c');
eq('⌘B 没选区：插占位并选中', run(C.toggleWrap, 'a ¦c', '**', '**', '粗体'), 'a **«粗体»**c');
eq('⌘I 不会把 ** 当成 * 拆掉', run(C.toggleWrap, '**«b»**', '*', '*', 'x'), '***«b»***');
eq('⌘U 下划线用 <u>', run(C.toggleWrap, '«b»', '<u>', '</u>', 'x'), '<u>«b»</u>');
eq('⌘⇧` 行内代码', run(C.toggleCode, '«b»', 'x'), '`«b»`');
eq('含反引号时用双反引号', run(C.toggleCode, '«a`b»', 'x'), '`` «a`b» ``');
eq('⌘K 生成链接并选中 URL', run(C.link, '«文字»', 'x'), '[文字](«https://»)');
eq('⌘K 选中网址直接做链接', run(C.link, '«https://a.com»', 'x'), '[https://a.com](«https://a.com»)');
eq('⌘K 已是链接则还原', run(C.link, '«[t](u)»', 'x'), '«t»');
eq('⌘\\ 清除格式（选区）', run(C.clearFormat, '«**a** *b* ~~c~~ `d` [e](u) <u>f</u>»'), '«a b c d e f»');
eq('⌘\\ 清除格式（整行）', run(C.clearFormat, '==hi== the¦re'), '«hi there»');
eq('清除格式保留图片', run(C.clearFormat, '«**a** ![p](x.png)»'), '«a ![p](x.png)»');

console.log('块级插入');
eq('空文档插代码块', run(C.fence, '¦', '```', '```', null), '```\n¦\n```\n');
eq('段落后插代码块（另起一块）', run(C.fence, 'pa¦ra\n\nnext', '```', '```', null), 'para\n\n```\n¦\n```\n\nnext');
eq('选区包成代码块', run(C.fence, 'x\n\n«a\nb»\n\ny', '```', '```', null), 'x\n\n```\n«a\nb»\n```\n\ny');
eq('公式块', run(C.fence, 'a¦', '$$', '$$', null), 'a\n\n$$\n¦\n$$\n');
eq('空行处直接放块', run(C.insertBlock, 'a\n\n¦\n\nb', '---', 3, null), 'a\n\n---¦\n\nb');
eq('没在编辑：接到文末', show(C.insertBlock('a\n', -1, -1, '[TOC]', 5)), 'a\n\n[TOC]¦\n');
eq('渲染态按当前块范围插', show(C.insertBlock('- a\n- b\n\nz', 1, 1, '---', 3, { blockStart: 0, blockEnd: 7 })), '- a\n- b\n\n---¦\n\nz');
eq('YAML：没有就加在文首', show(C.frontMatter('body')), '---\n¦\n---\n\nbody');
eq('YAML：已有就进去', show(C.frontMatter('---\nt: 1\n---\nx')), '---\n¦t: 1\n---\nx');
eq('脚注：编号递增，光标到定义', run(C.footnote, 'a[^1] b¦\n\n[^1]: x'), 'a[^1] b[^2]\n\n[^1]: x\n\n[^2]: ¦');
eq('在段后插空段', run(C.insertParagraph, 'a¦b\n\nc', 'after', null), 'ab\n\n¦\n\nc');
eq('在段前插空段', run(C.insertParagraph, 'x\n\na¦b', 'before', null), 'x\n\n¦\n\nab');

console.log('选择 / 删除');
eq('⌘E 选中光标所在的加粗范围', run(C.styledScope, 'a **b¦c** d'), 'a «**bc**» d');
eq('⌘E 嵌套时取最小范围', run(C.styledScope, '**a `b¦` c**'), '**a «`b`» c**');
eq('⌘E 没有样式就选词', run(C.styledScope, 'hel¦lo world'), '«hello» world');
eq('⌘⇧D 删除光标所在的词', run(C.deleteWord, 'one tw¦o three'), 'one ¦three');
eq('删除整行', run(C.deleteLine, 'a\nb¦\nc'), 'a\n¦c');

function definedCommandIds(src) {
  const defined = new Set();
  src.replace(/'([a-z0-9-]+)': function/g, (m, id) => { defined.add(id); return m; });
  src.replace(/COMMANDS\['([a-z0-9-]+)'\]\s*=\s*function/g, (m, id) => { defined.add(id); return m; });
  src.replace(/\[\s*'([a-z0-9-]+)'\s*,\s*'[A-Za-z0-9_]+'\s*\]/g, (m, id) => { defined.add(id); return m; });
  for (let n = 1; n <= 6; n++) defined.add('heading-' + n);
  return defined;
}

console.log('键位表与 Typora 一致');
{
  const src = fs.readFileSync(path.join(ROOT, 'app/js/commands.js'), 'utf8');
  const km = {};
  src.replace(/'([cast]*\+?[A-Za-z0-9]+)': '([a-z0-9-]+)'/g, (m, k, id) => { km[k] = id; return m; });
  const want = {
    'c+Digit1': 'heading-1', 'c+Digit0': 'heading-0', 'c+Equal': 'heading-up', 'c+Minus': 'heading-down',
    'ca+KeyT': 'table', 'ca+KeyC': 'code-fence', 'ca+KeyB': 'math-block', 'ca+KeyQ': 'quote',
    'ca+KeyO': 'ol', 'ca+KeyU': 'ul', 'c+BracketLeft': 'indent', 'c+BracketRight': 'outdent',
    'c+KeyB': 'strong', 'c+KeyI': 'emphasis', 'c+KeyU': 'underline', 'cs+Backquote': 'code',
    'st+Backquote': 'strike', 'c+KeyK': 'link', 'c+Backslash': 'clear-format',
    'cs+KeyL': 'sidebar', 'ct+Digit1': 'panel-outline',
    'ct+Digit3': 'panel-files', 'F8': 'focus', 'F9': 'typewriter', 'c+KeyE': 'select-scope',
    'cs+KeyD': 'delete-word', 'c+KeyJ': 'jump-selection', 'c+Backquote': 'next-doc'
  };
  Object.keys(want).forEach(k => eq('键位 ' + k, km[k], want[k]));
  const ids = new Set(Object.values(km));
  const defined = definedCommandIds(src);
  const missing = [...ids].filter(id => !defined.has(id));
  ok('键位表里的命令都有实现', !missing.length, missing.join(', '));
}

console.log('原生菜单里的命令 id 都存在');
{
  const swift = fs.readFileSync(path.join(ROOT, 'native/main.swift'), 'utf8');
  const src = fs.readFileSync(path.join(ROOT, 'app/js/commands.js'), 'utf8');
  const defined = definedCommandIds(src);
  const used = [];
  swift.replace(/id: "([a-z0-9-]+)"/g, (m, id) => { used.push(id); return m; });
  swift.replace(/id: "heading-\\\(n\)"/g, () => { for (let n = 1; n <= 6; n++) used.push("heading-" + n); });
  swift.replace(/id: "theme-\\\(id\)"/g, () => { ["github","gothic","newsprint","night","pixyll","whitey"].forEach(t => used.push("theme-" + t)); });
  ok('菜单至少挂了 60 个命令', used.length >= 60, 'got ' + used.length);
  const bad = used.filter(id => !defined.has(id));
  ok('没有指向不存在命令的菜单项', !bad.length, bad.join(', '));
}

console.log('\n' + (fail ? '✗ ' : '✅ ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
