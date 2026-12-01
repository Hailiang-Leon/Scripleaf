// crossdrag.test.js —— 鼠标拖选跨块：源码契约（真实拖动由浏览器端的 Playwright / 实机验证）
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../app/js/editor.js'), 'utf8');
let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name); } }

console.log('跨块拖选');
ok('按下后登记拖动（编辑中的块与未编辑的块两条路径）', (src.match(/ startDrag\(e, i, (null|off)\)/g) || []).length === 2);
ok('指针拖进别的块才接管，先还原起点块', /if \(st\.editing >= 0\) exitEdit\(\);\s*drag\.active = true;/.test(src));
ok('用 setBaseAndExtent 从起点连到指针处', /sel\.setBaseAndExtent\(an\.node, an\.off, fo\.node, fo\.off\)/.test(src));
ok('起点 raw 偏移 → DOM 位置有逆映射', /function domPointForRaw\(i, off, anchorEdge\)/.test(src));
ok('拖到上下沿自动滚动', /function autoScrollDrag\(\)/.test(src) && /setInterval\(autoScrollDrag/.test(src));
ok('拖动中屏蔽 dragstart（否则浏览器会把选中的字当拖拽源）', /addEventListener\('dragstart', noDragStart, true\)/.test(src));
ok('⌘C / ⌘X 给 Markdown（保留块间空行）', /function crossMarkdown\(c\)/.test(src) && /setData\('text\/plain', crossMarkdown\(c\)\)/.test(src));
ok('Backspace / Delete / 打字替换整段选区', /function deleteCross\(c\)/.test(src) && /e\.key === 'Backspace' \|\| e\.key === 'Delete'/.test(src));
ok('删除时通过 Markdown 模型合并并维护块间隔', /MD\.deleteCrossSelection\(st\.model, c\.a, c\.b\)/.test(src) && /gaps\.splice\(first \+ 1, last - first\)/.test(fs.readFileSync(path.join(__dirname, '../app/js/md.js'), 'utf8')));
ok('点一下收掉旧的跨块选区', /if \(crossSelection\(\)\) window\.getSelection\(\)\.removeAllRanges\(\)/.test(src));
console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
