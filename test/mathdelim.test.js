// mathdelim.test.js —— LaTeX 写法的公式：行内 \( … \)、块 \[ … \]（纯 Node）
const vm = require('vm'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ctx = { console, window: {} }; ctx.self = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js/md.js'), 'utf8') + ';this.__MD=MD', ctx);
const M = ctx.__MD;
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
const inl = s => M.renderInline(s, 0, {});
const blocks = s => M.parse(s).blocks.map(b => [b.type, b.tex]);

console.log('行内 \\( … \\)');
ok('渲染成行内公式', /class="math-inline"/.test(inl('a \\(x^2\\) b')), inl('a \\(x^2\\) b'));
ok('一行两个', (inl('\\(a\\) and \\(b\\)').match(/math-inline/g) || []).length === 2);
ok('后面的强调不受影响', /<em/.test(inl('\\(5\\) *it*')));
ok('\\\\( 仍是转义的反斜杠，不算公式', !/math-inline/.test(inl('esc \\\\(c\\)')));
ok('空公式不算', !/math-inline/.test(inl('\\(  \\)')));
ok('不跨行', !/math-inline/.test(inl('\\(a\nb\\)')));
ok('没有 \\) 就是普通文字', !/math-inline/.test(inl('\\(a')));
ok('普通转义括号不变', inl('\\(a').indexOf('(a') >= 0);
M.setExt({ math: false });
ok('关掉公式扩展后不渲染', !/math-inline/.test(inl('\\(x\\)')));
M.setExt({ math: true });

console.log('块 \\[ … \\]');
let b = blocks('\\[\nE=mc^2\n\\]\n\nx');
ok('围栏写法', b[0][0] === 'math' && b[0][1] === 'E=mc^2' && b[1][0] === 'para', JSON.stringify(b));
b = blocks('\\[ a+b \\]');
ok('单行写法', b[0][0] === 'math' && b[0][1] === 'a+b', JSON.stringify(b));
b = blocks('\\[\nunclosed\n\ntext');
ok('没闭合就是段落', b[0][0] === 'para' && b.length === 2, JSON.stringify(b));
b = blocks('\\[\n\\begin{aligned} x &= 1 \\\\ &= 2 \\end{aligned}\n\\]');
ok('多行环境', b[0][0] === 'math' && /aligned/.test(b[0][1]), JSON.stringify(b));
const src = '\\[\nE\n\\]\n\nx\n';
ok('保存时原样写回', M.serialize(M.parse(src)) === src, JSON.stringify(M.serialize(M.parse(src))));
ok('$$ 写法不受影响', blocks('$$\nE\n$$')[0][0] === 'math');

console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
