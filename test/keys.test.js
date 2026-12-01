// keys.test.js —— 自定义快捷键（偏好设置 → 快捷键）的纯逻辑
//   默认键位与 commands.js KEYMAP、native/main.swift 菜单逐项一致；显示、校验、
//   覆盖表清洗、占用让位、分发表。纯 Node，不需要 WKWebView。
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const K = require(path.join(ROOT, 'app/js/keys.js'));
const CmdText = require(path.join(ROOT, 'app/js/commands.js'));

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
// 对象按键名排序后再比，覆盖表的键顺序无关紧要
function canon(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = {};
    Object.keys(v).sort().forEach(k => { o[k] = canon(v[k]); });
    return o;
  }
  return v;
}
function eq(name, actual, expect) {
  ok(name, JSON.stringify(canon(actual)) === JSON.stringify(canon(expect)),
    'got: ' + JSON.stringify(actual) + '  want: ' + JSON.stringify(expect));
}

console.log('命令表');
{
  const ids = K.ACTIONS.map(a => a.id);
  eq('命令 id 不重复', ids.length, new Set(ids).size);
  const groups = K.GROUPS.map(g => g[0]);
  ok('每个命令都在已知分组里', K.ACTIONS.every(a => groups.indexOf(a.group) >= 0));
  ok('默认键都合法', K.ACTIONS.every(a => !a.key || K.valid(a.key)),
    K.ACTIONS.filter(a => a.key && !K.valid(a.key)).map(a => a.id).join(','));
  const seen = {}, dup = [];
  K.ACTIONS.forEach(a => { if (a.key) { if (seen[a.key]) dup.push(a.key); seen[a.key] = 1; } });
  eq('默认键之间没有冲突', dup, []);
  ok('默认键不占保留键', K.ACTIONS.every(a => !K.RESERVED[a.key]));
}

console.log('\n与现有实现一致');
{
  // commands.js 的 KEYMAP 在 Commands 里（浏览器全局），这里直接从源码里抠出来
  const src = fs.readFileSync(path.join(ROOT, 'app/js/commands.js'), 'utf8');
  const block = /var KEYMAP = \{([\s\S]*?)\n  \};/.exec(src)[1];
  const km = {};
  block.replace(/'([a-z]*\+?[A-Za-z0-9]+)':\s*'([a-z0-9-]+)'/g, function (_, k, id) { km[k] = id; });
  ok('从源码读到 KEYMAP', Object.keys(km).length > 30, Object.keys(km).length);
  const bad = Object.keys(km).filter(k => {
    const a = K.get(km[k]);
    return !a || a.key !== k;
  });
  eq('KEYMAP 每一项的默认键都在 keys.js 里', bad, []);

  // main.swift：cmd(..., id: "x", key: "k", mods: M) 与 addItem(..., "k", shift:, alt:, id: "x")
  const sw = fs.readFileSync(path.join(ROOT, 'native/main.swift'), 'utf8');
  const MODS = { '[.option]': 'a', C: 'c', CS: 'cs', CA: 'ca', CT: 'ct', '[.control, .shift]': 'st', '[.control]': 't', '[]': '' };
  function codeOfKey(k) {
    if (/^[a-z]$/.test(k)) return 'Key' + k.toUpperCase();
    if (/^[0-9]$/.test(k)) return 'Digit' + k;
    return { '=': 'Equal', '-': 'Minus', '[': 'BracketLeft', ']': 'BracketRight', '\\\\': 'Backslash',
      '/': 'Slash', '`': 'Backquote', 'up': 'ArrowUp', 'down': 'ArrowDown', 'fkey(8)': 'F8', 'fkey(9)': 'F9',
      '\\u{8}': 'Backspace' }[k] || '?' + k;
  }
  const native = {};
  sw.replace(/cmd\([^,]+,\s*(?:L\("[^"]*"\)(?:\s*\+\s*"[^"]*")?|"[^"]*"|name),\s*id:\s*"([a-z0-9-]+)"(?:,\s*key:\s*("(?:[^"\\]|\\.)*"|up|down|fkey\(\d\))(?:,\s*mods:\s*(\[[^\]]*\]|[A-Z]+))?)?\)/g,
    function (_, id, key, mods) {
      if (!key) { native[id] = ''; return; }
      const k = key.charAt(0) === '"' ? key.slice(1, -1) : key;
      const m = mods == null ? 'c' : MODS[mods];
      native[id] = (m ? m + '+' : '') + codeOfKey(k);
    });
  sw.replace(/addItem\([^,]+,\s*(?:L\("[^"]*"\)|"[^"]*"),\s*#selector\([^)]*\),\s*"([^"]*)"((?:,\s*(?:shift|alt):\s*true)*),\s*id:\s*"([a-z0-9-]+)"\)/g,
    function (_, key, flags, id) {
      let m = 'c';
      if (/alt/.test(flags)) m += 'a';
      if (/shift/.test(flags)) m += 's';
      native[id] = m + '+' + codeOfKey(key);
    });
  if (/identifier = NSUserInterfaceItemIdentifier\(KEY_ID_PREFIX \+ "insert-image"\)/.test(sw)) native['insert-image'] = 'ct+KeyI';
  // 循环生成的两组：标题 1–6（⌘1–⌘6）与主题（没有快捷键）
  if (/for n in 1\.\.\.6 \{ cmd\(paraMenu, [^\n]*id: "heading-\\\(n\)", key: "\\\(n\)", mods: C\) \}/.test(sw)) {
    for (let n = 1; n <= 6; n++) native['heading-' + n] = 'c+Digit' + n;
  }
  if (/cmd\(themeMenu, name, id: "theme-\\\(id\)"\)/.test(sw)) {
    K.ACTIONS.filter(a => a.group === 'theme').forEach(a => { native[a.id] = ''; });
  }
  const nIds = Object.keys(native).filter(id => id.indexOf('theme-') !== 0);
  ok('从 main.swift 读到菜单项', nIds.length > 80, nIds.length);
  const diff = nIds.filter(id => !K.get(id) || K.get(id).key !== native[id])
    .map(id => id + ' 菜单=' + native[id] + ' keys.js=' + (K.get(id) ? K.get(id).key : '缺'));
  eq('菜单上的每个命令与 keys.js 默认键一致', diff, []);
  const missing = K.ACTIONS.filter(a => !(a.id in native)).map(a => a.id);
  eq('keys.js 的每个命令在菜单上都有对应项（菜单要跟着改键位）', missing, []);
}

console.log('\n组合键');
{
  eq('comboOf ⌘⇧B', K.comboOf({ metaKey: true, shiftKey: true, code: 'KeyB' }), 'cs+KeyB');
  eq('comboOf 没有 code 时按 key 推', K.comboOf({ metaKey: true, key: '=' }), 'c+Equal');
  eq('comboOf ⌃⇧`', K.comboOf({ ctrlKey: true, shiftKey: true, code: 'Backquote' }), 'st+Backquote');
  eq('与 commands.js 的 comboOf 写法相同', K.comboOf({ metaKey: true, ctrlKey: true, code: 'Digit1' }), 'ct+Digit1');
  eq('显示 ⇧⌘B', K.display('cs+KeyB'), '⇧⌘B');
  eq('显示 ⌃⌥⇧⌘ 顺序', K.display('cast+KeyK'), '⌃⌥⇧⌘K');
  eq('显示方向键', K.display('c+ArrowUp'), '⌘↑');
  eq('显示 F8', K.display('F8'), 'F8');
  eq('显示 ⌘⇧⌫', K.display('cs+Backspace'), '⇧⌘⌫');
  eq('显示空', K.display(''), '');
  ok('修饰键单独按下', K.isModifierOnly({ code: 'ShiftLeft', key: 'Shift' }));
  ok('普通键不是修饰键', !K.isModifierOnly({ code: 'KeyA', key: 'a' }));
  ok('⌘B 合法', K.valid('c+KeyB'));
  ok('F5 单独合法', K.valid('F5'));
  ok('只有 ⇧ 不合法', !K.valid('s+KeyB'));
  ok('没有修饰键的字母不合法', !K.valid('KeyB'));
  ok('修饰键顺序不规范不合法', !K.valid('sc+KeyB'));
  ok('修饰键本身不合法', !K.valid('c+MetaLeft'));
  ok('乱写不合法', !K.valid('c+<b>'));
  eq('⌘C 是保留键', K.reserved('c+KeyC'), '复制');
  eq('⌘B 不是保留键', K.reserved('c+KeyB'), '');
}

console.log('\n覆盖表');
{
  eq('清洗：丢未知命令', K.normalize({ nope: 'c+KeyY' }), {});
  eq('清洗：丢非法组合', K.normalize({ strong: 'KeyY' }), {});
  eq('清洗：丢保留键', K.normalize({ strong: 'c+KeyC' }), {});
  eq('清洗：和默认一样的不存', K.normalize({ strong: 'c+KeyB' }), {});
  eq('清洗：没有默认键的命令设成空不存', K.normalize({ 'copy-plain': '' }), {});
  eq('清洗：取消默认键存成空', K.normalize({ strong: '' }), { strong: '' });
  eq('清洗：非对象', K.normalize('x'), {});

  let r = K.assign({}, 'copy-plain', 'cas+KeyC');
  eq('给没有默认键的命令绑新键', r.map, { 'copy-plain': 'cas+KeyC' });
  eq('没有让位', r.displaced, '');

  r = K.assign({}, 'highlight', 'c+KeyB');
  eq('抢占 ⌘B：加粗让出来', r.map, { highlight: 'c+KeyB', strong: '' });
  eq('让位的是加粗', r.displaced, 'strong');
  eq('生效表：高亮是 ⌘B', K.effective(r.map).highlight, 'c+KeyB');
  eq('生效表：加粗没有键', K.effective(r.map).strong, '');

  const r2 = K.assign(r.map, 'strong', null);
  eq('加粗恢复默认 ⌘B：高亮让出来', r2.map, { highlight: '' });
  eq('恢复默认时让位的是高亮', r2.displaced, 'highlight');

  eq('非法组合报错', K.assign({}, 'strong', 'KeyQ').error, 'invalid');
  eq('保留键报错', K.assign({}, 'strong', 'c+KeyV').error, 'reserved');
  eq('未知命令报错', K.assign({}, 'nope', 'c+KeyY').error, 'unknown');
  eq('取消快捷键', K.assign({}, 'strong', '').map, { strong: '' });
  eq('owner 找到当前主人', K.owner({}, 'c+KeyI'), 'emphasis');
}

console.log('\n分发表');
{
  eq('没改过时是空的', K.table({}).empty, true);
  let t = K.table({ strong: 'cs+KeyY' });
  eq('新键 → 命令', t.run['cs+KeyY'], 'strong');
  eq('换下来的 ⌘B 要拦住', t.mute['c+KeyB'], 'strong');
  t = K.table({ highlight: 'c+KeyB', strong: '' });
  eq('⌘B 已有新主人：只在 run 里', [t.run['c+KeyB'], t.mute['c+KeyB']], ['highlight', undefined]);
  eq('高亮原来的 ⇧⌘H 没主人了：拦住', t.mute['cs+KeyH'], 'highlight');
  t = K.table({ strong: '' });
  eq('只取消不重绑：run 为空', Object.keys(t.run).length, 0);
  eq('只取消不重绑：⌘B 拦住', t.mute['c+KeyB'], 'strong');
}

console.log('\n文件类命令也能按 id 运行');
{
  const src = fs.readFileSync(path.join(ROOT, 'app/js/commands.js'), 'utf8');
  ['new', 'new-tab', 'open', 'reopen-closed', 'save', 'save-as', 'close-tab', 'import', 'export-pdf',
   'export-html', 'export-docx', 'insert-image'].forEach(function (id) {
    ok('commands.js 接上 ' + id, src.indexOf("['" + id + "', '") >= 0);
  });
  ok('commands.js 接上 export-odt', src.indexOf("COMMANDS['export-odt']") >= 0);
  ok('CmdText 照常导出', typeof CmdText.setList === 'function');
}

console.log('\n' + (fail ? '❌' : '✅') + ' ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
