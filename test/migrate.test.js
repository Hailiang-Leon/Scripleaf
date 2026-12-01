// migrate.test.js —— 改名后旧 localStorage 键（typoleaf.*）迁到新键（scripleaf.*）
const fs = require('fs');
const path = require('path');
const code = fs.readFileSync(path.join(__dirname, '../app/js/migrate.js'), 'utf8');
let pass = 0, fail = 0;
function ok(n, c) { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n); } }
function store(init) {
  const m = new Map(Object.entries(init));
  return { get length() { return m.size; }, key: i => Array.from(m.keys())[i],
    getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
}
function run(ls) { new Function('window', code)({ localStorage: ls }); }

console.log('localStorage 迁移');
{
  const ls = store({ 'typoleaf.prefs': '{"a":1}', 'typoleaf.theme': 'night', other: 'x' });
  run(ls);
  ok('偏好迁到新键', ls.getItem('scripleaf.prefs') === '{"a":1}');
  ok('主题迁到新键', ls.getItem('scripleaf.theme') === 'night');
  ok('旧键保留（可回退）', ls.getItem('typoleaf.prefs') === '{"a":1}');
  ok('无关键不动', ls.getItem('scripleaf.other') === null && ls.getItem('other') === 'x');
  const ls2 = store({ 'typoleaf.prefs': 'old', 'scripleaf.prefs': 'new' });
  run(ls2);
  ok('新键已有不覆盖', ls2.getItem('scripleaf.prefs') === 'new');
  let threw = false;
  try { new Function('window', code)({ get localStorage() { throw new Error('denied'); } }); } catch (e) { threw = true; }
  ok('localStorage 不可用时不抛', !threw);
}
console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
