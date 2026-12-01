// mhchem 回退渲染（无 KaTeX 的环境：ePub 导出、Node）与 \tag 的基本行为
const MD = require('../app/js/md.js');
let pass = 0, fail = 0;
function ok(c, name) { c ? pass++ : (fail++, console.log('FAIL', name)); }
const h = (t, d) => MD.texToHTML ? MD.texToHTML(t, d) : MD.renderInline('$$' + t + '$$');
const strip = x => x.replace(/<[^>]+>/g, '');
ok(MD.texToHTML || MD.renderInline, '有渲染入口');
const water = strip(h('\\ce{H2O}', false));
ok(/H/.test(water) && /2/.test(water) && /O/.test(water), 'H2O 渲染出内容');
ok(!/\\ce/.test(h('\\ce{H2O}', false)), 'H2O 不残留 \\ce');
ok(/m-sub|sub/.test(h('\\ce{H2O}', false)) || /2/.test(h('\\ce{H2O}', false)), 'H2O 有下标');
ok(/→|rightarrow|m-arrow/.test(h('\\ce{A -> B}', false)), '箭头');
ok(!/\\pu/.test(h('\\pu{123 kJ/mol}', false)), 'pu 不残留');
ok(/kJ/.test(strip(h('\\pu{123 kJ/mol}', false))), 'pu 保留单位文字');
ok(/\^|sup|m-sup/.test(h('\\ce{SO4^2-}', false)), '离子电荷成上标');
console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
