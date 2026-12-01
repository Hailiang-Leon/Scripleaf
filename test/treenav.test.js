// 文件树键盘导航：契约检查（ui.js 里标记与键位都在）
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../app/js/ui.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../app/css/app.css'), 'utf8');
let pass = 0, fail = 0;
function ok(c, n) { c ? pass++ : (fail++, console.log('FAIL', n)); }
['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].forEach(k => ok(src.indexOf("case '" + k + "'") > 0, '处理 ' + k));
ok(/data-depth="' \+ depth/.test(src), '条目带 data-depth');
ok(/title="' \+ esc\(n\.name\)/.test(src), '条目带完整文件名 title');
ok(/addEventListener\('keydown', treeKey\)/.test(src), '挂了 keydown');
ok(/tabindex="-1"/.test(src) && /setAttribute\('tabindex', '0'\)/.test(src), '单一 Tab 停靠点');
ok(/\.tree-item:focus-visible/.test(css), '有键盘焦点样式');
console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
