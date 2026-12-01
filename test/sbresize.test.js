// 侧边栏可拖动：契约检查
const fs = require('fs'), path = require('path');
const R = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const js = R('app/js/ui.js'), css = R('app/css/app.css'), html = R('app/index.html');
let pass = 0, fail = 0;
function ok(c, n) { c ? pass++ : (fail++, console.log('FAIL', n)); }
ok(/id="sb-resizer"/.test(html), '有拖动条元素');
ok(/flex: 0 0 var\(--sb-w\)/.test(css), '宽度走 --sb-w');
ok(!/margin-left: -253px/.test(css), '收起偏移不再写死 253px');
ok(/margin-left: calc\(-1 \* var\(--sb-w\) - 1px\)/.test(css), '收起偏移跟着宽度走');
ok(/body\.sb-dragging #sidebar \{ transition: none; \}/.test(css), '拖动时关掉过渡动画');
ok(/sidebarWidth: 252/.test(js), '默认宽度 252');
ok(/SB_MIN = 180/.test(js), '最小宽度 180');
ok(/addEventListener\('dblclick'/.test(js) && /e\.key === 'ArrowLeft'/.test(js), '双击复位与键盘微调');
console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
